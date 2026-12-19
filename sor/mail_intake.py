"""Classify incoming Outlook messages and commit each team's result atomically."""
import json
import re
from datetime import datetime
from difflib import SequenceMatcher
from uuid import uuid4
from zoneinfo import ZoneInfo

from mail_extract import PLAN, REQUEST, extract_request, key, service_name, street_key, unique
from quote_options import OPTIONS, canonical_service


def initialize(db):
    db.execute("""CREATE TABLE IF NOT EXISTS mail_items (
        id INTEGER PRIMARY KEY, team TEXT NOT NULL, message_id TEXT NOT NULL,
        subject TEXT NOT NULL, body TEXT NOT NULL, link TEXT NOT NULL, draft TEXT NOT NULL,
        reasons TEXT NOT NULL, status TEXT NOT NULL, candidate TEXT REFERENCES quotes(id),
        quote_id TEXT REFERENCES quotes(id), UNIQUE(team,message_id))""")
    if "revision" not in {row[1] for row in db.execute("PRAGMA table_info(mail_items)")}:
        db.execute("ALTER TABLE mail_items ADD COLUMN revision INTEGER NOT NULL DEFAULT 1")
    db.execute("""CREATE TABLE IF NOT EXISTS mail_sync (
        mailbox TEXT PRIMARY KEY, cursor TEXT NOT NULL, initial_cursor TEXT NOT NULL, checked TEXT, error TEXT)""")


def scope_key(value):
    return re.sub(r"[^\w]+", " ", key(value)).strip()


def request_key(value):
    """Keep leading zeroes, tolerate spacing and punctuation around QR identifiers."""
    text = key(value).lstrip("#").strip()
    if text in {"-", "n/a", "tbd", "tbc", "none", "미정", "없음"}:
        return ""
    return re.sub(r"^qr[\s#-]+(?=\d)", "qr", re.sub(r"\s*([/-])\s*", r"\1", text))


def identities(row):
    site = key(row["site"])
    plans = set(PLAN.findall(site))
    if site.isdecimal():
        plans.add(site)
    return plans, street_key(site), request_key(row["request_number"]), site


def keys(identity):
    plans, street, ref, site = identity
    yield from (("plan", plan) for plan in plans)
    for name, value in (("street", street), ("ref", ref), ("site", site)):
        if value:
            yield name, value


class QuoteIndex:
    """Match a queue against one consistent register snapshot, including late arrivals."""

    def __init__(self, db):
        self.lookup = {}
        for row in db.execute("""SELECT id,version,team,number,received_date,site,request_number,
                                      service,description FROM quotes ORDER BY received_date,id"""):
            identity = identities(row)
            for token in keys(identity):
                self.lookup.setdefault(token, []).append((row, identity))

    def find(self, draft):
        identity = identities(draft)
        plans, street, ref, site = identity
        service = key(canonical_service(draft["service"]))
        scope = scope_key(draft["description"])
        seen = set()
        matches = []
        for token in keys(identity):
            for q, (other_plans, other_street, other_ref, other_site) in self.lookup.get(token, ()):
                if q["id"] in seen:
                    continue
                seen.add(q["id"])
                same_ref = bool(ref and ref == other_ref)
                same_plan = bool(plans & other_plans)
                same_street = bool(street and street == other_street)
                different_plan = plans and other_plans and not same_plan
                different_street = street and other_street and not same_street
                other_service = key(canonical_service(q["service"]))
                other_scope = scope_key(q["description"])
                different_service = service and other_service and service != other_service
                different_scope = scope and other_scope and scope != other_scope
                # Tree jobs used to be classified as Gardening. Keep a likely
                # resend for review without rewriting history or auto-linking it.
                legacy_tree = (service == "tree services" and other_service == "gardening"
                               and service_name(q["description"]) == "Tree services")
                # A rephrased question is weak evidence of a new job. A different explicit
                # scope or service can stand alone unless the same reference was supplied.
                changed_job = (different_scope and not (REQUEST.search(scope) or REQUEST.search(other_scope))
                               and SequenceMatcher(None, scope[:300], other_scope[:300]).ratio() < 0.85)
                if not (same_ref or different_plan or different_street) and (
                        (different_service and not legacy_tree) or changed_job):
                    continue
                conflicts = [name for name, conflict in (
                    ("SP", different_plan), ("주소", different_street), ("서비스", different_service),
                    ("요청번호", ref and other_ref and not same_ref)) if conflict]
                basis = [label for label, same in (
                    ("요청번호", same_ref), ("SP", same_plan), ("주소", same_street)) if same]
                matches.append(dict(q, conflicts=conflicts, basis=basis or ["현장"]))
        matches.sort(key=lambda q: (bool(q["conflicts"]), "요청번호" not in q["basis"], q["received_date"], q["id"]))
        return matches


def link_options(db, draft, fields=None):
    """Supplement missing identifiers, but never bypass conflicts with the original mail."""
    index = QuoteIndex(db)
    if not fields:
        return index.find(draft)
    filled = dict(draft)
    for field, limit in (("site", 300), ("request_number", 80), ("service", 150)):
        value = fields.get(field, "")
        if not isinstance(value, str) or len(value) > limit:
            return []
        if value.strip():
            filled[field] = value.strip()
    original = index.find({**filled, **{k: v for k, v in draft.items() if v}})
    allowed = {row["id"] for row in original if not row["conflicts"]}
    return [row for row in index.find(filled) if row["id"] in allowed and not row["conflicts"]]


def match_notes(matches, team):
    if len(matches) > 1:
        return ["기존 견적 후보가 여러 건입니다. 팀과 작업 내용을 비교해 주세요."]
    if not matches:
        return []
    q = matches[0]
    notes = [f"{q['received_date']} {q['team']}팀 견적과 유사합니다. 기존 작업인지 확인해 주세요."]
    if q["team"] != team:
        notes.append(f"기존 담당은 {q['team']}팀이며 이번 메일은 {team}팀에 도착했습니다.")
    if q["conflicts"]:
        notes.append("기존 견적과 현장, 서비스 또는 요청번호가 달라 확인이 필요합니다.")
    return notes


def sole_candidate(matches):
    if len(matches) == 1 and not matches[0]["conflicts"]:
        return matches[0]["id"]
    return None


def mailbox_view(db):
    rows = db.execute("""SELECT id,team,subject,body,link,draft,reasons,status,quote_id,revision
                         FROM mail_items ORDER BY id DESC""")
    items, sources, dismissed = [], [], []
    index = None
    for row in rows:
        draft = json.loads(row["draft"])
        draft["service"] = canonical_service(draft["service"])
        summary = {k: row[k] for k in ("id", "team", "subject", "link", "revision", "status")}
        summary.update({k: draft[k] for k in ("received_date", "site", "request_number", "service")})
        if row["quote_id"]:
            sources.append(dict(summary, quote_id=row["quote_id"]))
            continue
        if row["status"] == "dismiss":
            dismissed.append(summary)
            continue
        if row["status"] != "review":
            continue
        if index is None:
            index = QuoteIndex(db)
        matches = index.find(draft)
        # Earlier versions kept the matching hint in the stored reasons. Replace just
        # that hint when a quote was added, edited or moved to another team.
        reasons = [r for r in json.loads(row["reasons"]) if not re.match(
            r"^(?:\d{4}-\d\d-\d\d S[1-5]팀 견적과 유사|기존 담당은 |기존 견적 후보가 여러|기존 견적과 현장,)", r)]
        flags = []
        if matches:
            flags.append("duplicate")
        if any(q["team"] != row["team"] for q in matches) or any("전달 원문 수신팀" in r for r in reasons):
            flags.append("forward")
        if any(re.search(r"첨부|판독|이미지|파일|페이지|PDF|MB 초과", r, re.I) for r in reasons):
            flags.append("file")
        if not all(draft[k] for k in ("site", "service", "description", "received_date")):
            flags.append("missing")
        reasons.extend(match_notes(matches, row["team"]))
        items.append(dict(summary, body=row["body"], draft=draft, flags=flags, matches=matches,
                          reasons=unique(reasons) or ["기존 견적이 변경됐습니다. 요청을 다시 확인해 주세요."],
                          candidate=sole_candidate(matches)))
    return dict(items=items, sources=sources, dismissed=dismissed)


def sydney_day(value):
    try:
        stamp = datetime.fromisoformat((value or "").replace("Z", "+00:00"))
        if stamp.tzinfo is not None:
            return stamp.astimezone(ZoneInfo("Australia/Sydney")).date().isoformat()
    except (ValueError, OverflowError):
        pass
    return ""


def ingest(db, team, mail, files=(), issues=(), domain=""):
    """Caller owns the write transaction, including the delta checkpoint."""
    if db.execute("SELECT 1 FROM mail_items WHERE team=? AND message_id=?", (team, mail["id"])).fetchone():
        return
    subject = mail.get("subject") or ""
    body = (mail.get("body") or {}).get("content") or ""
    result = extract_request(subject, body, files, issues, team, domain)
    if result is None:
        return
    draft, reasons = result
    draft.update(team=team, received_date=sydney_day(mail.get("receivedDateTime")))
    draft["service"] = canonical_service(draft["service"])
    if draft["service"] and draft["service"] not in OPTIONS[team]["service"]:
        reasons.append(f"{team}팀에서 제공하는 서비스 중 하나를 선택해 주세요.")
    if not draft["received_date"]:
        reasons.append("메일 수신일을 확인할 수 없습니다. 원본에서 확인해 주세요.")
    matches = QuoteIndex(db).find(draft)
    reasons.extend(match_notes(matches, team))
    candidate = sole_candidate(matches)
    quote_id = None
    if not reasons:
        quote_id = str(uuid4())
        db.execute("""INSERT INTO quotes (id,team,site,service,description,received_date,request_number,
                   number,contact,manager,kind,sent_date,approved_date,approved)
                   VALUES (:id,:team,:site,:service,:description,:received_date,:request_number,'','','','','','',0)""",
                   dict(draft,id=quote_id))
    db.execute("""INSERT INTO mail_items(team,message_id,subject,body,link,draft,reasons,status,candidate,quote_id)
               VALUES(?,?,?,?,?,?,?,?,?,?)""", (team,mail["id"],subject,body,mail.get("webLink") or "",json.dumps(draft),
               json.dumps(unique(reasons)), "review" if reasons else "registered",candidate,quote_id))
