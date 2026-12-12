"""Classify incoming Outlook messages and commit each team's result atomically."""
import json
import re
from datetime import datetime
from uuid import uuid4
from zoneinfo import ZoneInfo


def initialize(db):
    db.execute("""CREATE TABLE IF NOT EXISTS mail_items (
        id INTEGER PRIMARY KEY, team TEXT NOT NULL, message_id TEXT NOT NULL,
        subject TEXT NOT NULL, body TEXT NOT NULL, link TEXT NOT NULL, draft TEXT NOT NULL,
        reasons TEXT NOT NULL, status TEXT NOT NULL, candidate TEXT REFERENCES quotes(id),
        quote_id TEXT REFERENCES quotes(id), UNIQUE(team,message_id))""")
    db.execute("""CREATE TABLE IF NOT EXISTS mail_sync (
        mailbox TEXT PRIMARY KEY, cursor TEXT NOT NULL, initial_cursor TEXT NOT NULL, checked TEXT, error TEXT)""")


def key(text):
    return " ".join(text.casefold().split())


def unique(values):
    return list({key(v): v.strip() for v in values if v.strip()}.values())


def labels(text, names):
    return unique(re.findall(r"^(?:" + names + r")[ \t]*:[ \t]*(.+)$", text, re.I | re.M))


def ingest(db, team, mail, files=(), issues=(), domain=""):
    """Caller owns the write transaction, including the delta checkpoint."""
    if db.execute("SELECT 1 FROM mail_items WHERE team=? AND message_id=?", (team, mail["id"])).fetchone():
        return
    subject = mail.get("subject") or ""
    body = (mail.get("body") or {}).get("content") or ""
    content = "\n".join([subject, body, *files])
    if not re.search(r"quot(?:e|ation)|견적|\bRFQ\b", content, re.I) and not issues:
        return
    reasons = list(issues)
    # Read the newest explicit work scope first. An older thread can describe a different job.
    # Retain the forwarded request below its headers, but discard signature address blocks.
    sections = re.split(r"^(?:From|보낸 사람):", content, flags=re.I | re.M)
    text = "\n".join(re.split(r"^(?:kind regards|best regards|regards[,! ]*$|cheers[,! ]*$|ABN\s*[:\d])", section,
                              maxsplit=1, flags=re.M | re.I)[0] for section in sections)
    request = re.search(r"quote request|quotation request|request for (?:a )?quot|(?:please|can you|could you).{0,40}quot|견적\s*요청|\bRFQ\b", text, re.I)
    if not request:
        reasons.append("확인할 견적 요청인지 판단이 필요합니다.")
    plans = unique(re.findall(r"\b(?:SP\s*[#-]?|Strata Plan (?:No\.?|Number)\s*:?)\s*(\d+)\b", text, re.I))
    addresses = labels(text, r"(?:site |property |work )?address|현장\s*주소|주소")
    streets = re.findall(r"\b\d+[\w/-]*\s+(?:[A-Za-z'-]+\s+){1,5}(?:Street|St|Road|Rd|Avenue|Ave|Drive|Dr|Lane|Ln|Crescent|Cres|Court|Ct)\b",text,re.I)
    if len(plans)>1 or len(addresses)>1 or len(unique(streets))>1:
        reasons.append("여러 현장 주소 또는 SP 번호가 있습니다.")
    if not addresses:
        addresses = unique(streets)
    site = " ".join(v for v in [("SP "+plans[0]) if len(plans)==1 else "", addresses[0] if len(addresses)==1 else ""] if v)
    services = labels(text, "service|서비스")
    if not services:
        services = unique(re.findall(r"\b(?:cleaning|gardening|tree removal|carpet cleaning)\b", text, re.I))
    description_keys = r"description|scope of work|scope|work description|작업\s*내용"
    descriptions = labels(text, description_keys)
    if not descriptions:
        descriptions = unique(re.findall(r"^(?:please (?:provide|send) (?:a )?quot(?:e|ation) for|"
                                         r"(?:quote|quotation) request for|견적 요청 내용\s*:)\s*(.{5,})$",
                                         text, re.I | re.M))
    current = sections[0] if len(sections)>1 else ""
    if labels(current,description_keys):
        descriptions = labels(current,description_keys)
        services = labels(current,"service|서비스") or services
    # Unlabelled prose can contain additional work instructions. Keep these for human review.
    heading = re.search(r"This is a Request for a Quotation only[ \t]*\n[ \t]*([^\n]+)",text,re.I)
    if heading and not services:
        services = [heading.group(1).strip()]
    if not site or len(services)!=1 or len(descriptions)!=1:
        reasons.append("현장, 서비스 또는 작업 설명을 확인해 주세요.")
    refs = labels(text, r"external request number|request number|QR No\.?|요청번호")
    received = datetime.fromisoformat(mail["receivedDateTime"].replace("Z","+00:00")).astimezone(ZoneInfo("Australia/Sydney")).date().isoformat()
    draft = dict(team=team,site=site,service=services[0] if len(services)==1 else "",
                 description=descriptions[0] if len(descriptions)==1 else "",received_date=received,
                 request_number=refs[0] if len(refs)==1 else "")
    if len(refs)>1:
        reasons.append("외부 요청번호가 여러 개입니다.")
    matches = []
    for q in db.execute("SELECT * FROM quotes ORDER BY received_date,id"):
        same_site = key(site)==key(q["site"]) or any(re.search(r"\bSP\s*[#-]?\s*"+p+r"\b",q["site"],re.I) for p in plans)
        same_ref = draft["request_number"] and key(draft["request_number"])==key(q["request_number"])
        if not (same_site or same_ref):
            continue
        if any(draft[f] and q[f] and key(draft[f])!=key(q[f]) for f in ("service","description")):
            continue
        if not all(draft[f] and q[f] for f in ("service","description")):
            reasons.append("기존 요청과 작업 내용을 비교해 주세요.")
        matches.append(q)
    candidate = matches[0] if len(matches)==1 else None
    for q in matches:
        reasons.append(f"{q['received_date']} {q['team']}팀 견적과 유사합니다. 새 견적으로 추가할까요?")
        if q["team"]!=team:
            reasons.append(f"기존 담당은 {q['team']}팀이며 이번 메일은 {team}팀에 도착했습니다.")
    # Use only internal addressees in forwarded headers, never arbitrary addresses in signatures.
    if domain and not matches and len(sections)>1 and not labels(current,description_keys):
        recipients = re.findall(r"^(?:To|받는 사람):([^\n]+)", "\n".join(sections[1:]),re.I|re.M)
        routed = unique("S"+n for line in recipients for n in re.findall(
            r"\bstrata([1-5])@"+re.escape(domain)+r"(?![\w.-])",line,re.I))
        if len(routed)==1 and routed[0]!=team:
            reasons.append(f"전달 원문 수신팀은 {routed[0]}이며 이번 메일은 {team}에 도착했습니다.")
    if len(matches)>1:
        reasons.append("기존 견적 후보가 여러 건입니다.")
    if any(len(draft[k])>n for k,n in [('site',300),('service',150),('description',4000),('request_number',80)]):
        reasons.append("추출된 항목의 길이를 확인해 주세요.")
    quote_id = None
    if not reasons:
        quote_id = str(uuid4())
        db.execute("""INSERT INTO quotes (id,team,site,service,description,received_date,request_number,
                   number,contact,manager,kind,sent_date,approved_date,approved)
                   VALUES (:id,:team,:site,:service,:description,:received_date,:request_number,'','','','','','',0)""",
                   dict(draft,id=quote_id))
    db.execute("""INSERT INTO mail_items(team,message_id,subject,body,link,draft,reasons,status,candidate,quote_id)
               VALUES(?,?,?,?,?,?,?,?,?,?)""", (team,mail["id"],subject,body,mail.get("webLink",""),json.dumps(draft),
               json.dumps(unique(reasons)), "review" if reasons else "registered",candidate["id"] if candidate else None,quote_id))
