"""매칭 엔진: Xero 반복 인보이스 vs 서브 인보이스 시트.

입력
  - Xero 추출 파일: 'Repeating Invoices' 시트. 열: Client, reference, line_no, code, description, qty, Per month, Per Price, entity
    (Client 는 첫 라인에만 있음 → forward-fill)
  - 서브 인보이스 파일: 담당자별 시트. 1행 제목, 2행 헤더, C=Address, E=Schedule, F=Per week, G=Per Service, H=NOTE.
    아래쪽 'Extras Below' / 'Light Extra' / 'Extra' / 'New Job' 섹션.

출력: analyze_sheet() 가 돌려주는 ctx(dict). 쓰기는 writer.py 가 담당.

주 단위 환산: Xero = Per month × 12 / weeks, 서브 = Per week (없으면 Per Service × 연간횟수 / weeks).
"""
from __future__ import annotations
import collections
import datetime
import re

import openpyxl

from .rules import Rules

# ---------------------------------------------------------------- 텍스트 유틸

def num_key(s):
    if not s:
        return None
    m = re.search(r"\b(SP|DP|CT)\s*(\d+)", s, re.I)
    return m.group(2) if m else None


def first_line(d):
    return (d or "").strip().split("\n")[0].strip()


def parse_text_price(d, allow_bare=False):
    t = (d or "").replace(",", "")
    m = re.search(r"(\d+(?:\.\d+)?)\s*(?:per service|/service|/ service|per\b|/month|per month|per clean)", t, re.I)
    if m:
        return float(m.group(1))
    if allow_bare:  # 'Quarterly rooftop glass wash / Mar, Jun, Sep, Dec / 367.43' 처럼 숫자만 있는 마지막 줄
        bare = [l.strip() for l in t.split("\n") if re.match(r"^\s*\$?\d+(?:\.\d{1,2})?\s*$", l)]
        if bare:
            return float(bare[-1].lstrip("$"))
    return None


def norm_typos(t):
    t = t or ""
    for a, b in (("quaterly", "quarterly"), ("Quaterly", "Quarterly"), ("QUATERLY", "QUARTERLY"), ("monthyl", "monthly"), ("Monthyl", "Monthly"), ("fortnighly", "fortnightly"), ("anuum", "annum"), ("annun", "annum"), ("Anuum", "Annum")):
        t = t.replace(a, b)
    return t


def parse_dollar(t):
    m = re.search(r"\$\s*(\d+(?:\.\d+)?)", t or "")
    return float(m.group(1)) if m else None


def dates_in(t):
    out = set()
    for m in re.finditer(r"(\d{1,2}(?:\s*,\s*\d{1,2})*)/(\d{2})\b", t or ""):
        for d in re.split(r"\s*,\s*", m.group(1)):
            out.add((int(d), int(m.group(2))))
    return out


def to_num(v):
    """'$27.00' 같은 문자열 금액도 숫자로."""
    if isinstance(v, str):
        t = v.replace("$", "").replace(",", "").strip()
        try:
            return float(t)
        except ValueError:
            return None
    return v


MONTH_TEXT_RE = re.compile(r"(\d[\d,]*(?:\.\d+)?)\s*(?:per month|/\s*month)\b", re.I)


def month_text_price(desc):
    """설명에 적힌 고정 월액('419.25 per month', '=252.37/month'). 없으면 None."""
    m = MONTH_TEXT_RE.search((desc or "").replace(",", ""))
    return float(m.group(1)) if m else None


CARE_OF_RE = re.compile(r"\s*\bc\s*/\s*-", re.I)


def short_client(c):
    """Xero 고객명은 ')' 까지만 (뒤의 스트라타 매니저명 무시), 'c/-' 뒤도 무시('*BP Horsley Park c/- For Goodluck Pty Ltd').
    앞의 표식('- ', '-. ', '=')은 뗀다 ('*' 는 유지)."""
    if not c:
        return ""
    i = c.find(")")
    t = c[: i + 1] if i >= 0 else c
    m = CARE_OF_RE.search(t)
    if m and t[: m.start()].count("(") <= t[: m.start()].count(")"):   # 괄호 안의 c/- 는 그대로
        t = t[: m.start()]
    return re.sub(r"^[-=.\s]+", "", t.strip())


PRICE_LINE = re.compile(r"^\s*\d+(?:\.\d+)?\s*(?:per|/|=)|^\s*=?\s*\d+(?:\.\d+)?\s*/\s*(?:week|month|service)|^\s*\d+(?:\.\d+)?\s*$", re.I)
FREQ_RE = re.compile(r"((?:6|six|2|two)\s*monthly|quarterly|yearly|annual(?:ly)?|monthly|^[ \t]*(?:weekly|fortnightly)?[ \t]*green bins?)", re.I | re.M)
RX_HEAD = re.compile(r"^(quarterly|6 monthly|six monthly|2 monthly|two monthly|yearly|annual)")


class Text:
    """규칙에 따라 달라지는 텍스트 처리 묶음."""

    def __init__(self, R: Rules):
        self.R = R

    def norm_addr(self, s):
        if not s:
            return ""
        m = re.search(r"\(([^)]*)\)", s)
        a = (m.group(1) if m else s).lower()
        for pat, rep in self.R.abbr:
            a = pat.sub(rep, a)
        a = re.sub(r"\bnetural\b", "neutral", a)
        a = re.sub(r"[^a-z0-9 ]", " ", a)
        return re.sub(r"\s+", " ", a).strip()

    def addr_tokens(self, s):
        return {t for t in self.norm_addr(s).split() if t not in ("week1", "week2", "the")}

    def norm_name(self, c):
        t = re.sub(r"\s+", " ", (c or "")).strip().lower()
        for pat, rep in self.R.abbr:
            t = pat.sub(rep, t)
        return t

    def freq_of(self, text, default=52):
        t = norm_typos(text or "").lower()
        m = re.search(r"\b(\d+)\s*weekly\b", t)          # '8 weekly', '3 weekly' → 52/N 회
        if m and int(m.group(1)) > 1:
            return round(52 / int(m.group(1)))
        for w, f in self.R.freq_words:
            if w in t:
                return f
        if re.search(r"\bw[12]\b", t):
            return 26
        return default

    def subjects(self, t):
        t = (t or "").lower()
        return {s for s in self.R.subjects if s in t}

    def xero_code_cat(self, code):
        for prefix, cat in self.R.code_map:
            if code.startswith(prefix):
                return cat
        return None


# ---------------------------------------------------------------- Xero 로드

def load_xero(path_or_file, R: Rules):
    """Xero 추출 파일 → (xero_by_client, xero_by_num, xero_by_addr)."""
    T = Text(R)
    wb = openpyxl.load_workbook(path_or_file, read_only=True, data_only=True)
    sheet = R.settings.get("xero_sheet", "Repeating Invoices")
    ws = wb[sheet] if sheet in wb.sheetnames else (wb["All Entities"] if "All Entities" in wb.sheetnames else wb[wb.sheetnames[0]])
    rows = list(ws.iter_rows(values_only=True))[1:]
    by_client = collections.OrderedDict()
    client = None
    for r in rows:
        if not r or len(r) < 8:
            continue
        if r[0]:
            client = r[0]
        if client is None:
            continue
        ref, ln, code, desc, qty, pm, pp = r[1:8]
        ent = str(r[8] or "").strip().upper() if len(r) > 8 else ""
        if any(ig in str(client).lower() or ig in str(desc or "").lower() for ig in R.ignore_xero):
            continue
        pm_, pp_ = to_num(pm), to_num(pp)
        oneoff = False
        if str(desc or "").lstrip().startswith("*") and pp_ is not None and float(pp_).is_integer() and 1 <= pp_ <= 31 and pm_ is not None:
            pp_ = pm_; oneoff = True
        rec = dict(client=client, ref=ref, ln=ln, code=code or "", desc=desc or "", qty=qty, pm=pm_, pp=pp_, oneoff=oneoff, entity=ent)
        # 월간 라인인데 설명에 부분 가격이 여러 개고 월 합계가 청구액과 같으면 회당 = 월 합계 (예: 564.54/month + 141.14/service = 705.68/month)
        months = [float(v) for v in MONTH_TEXT_RE.findall(str(desc or "").replace(",", ""))]
        n_service = len(re.findall(r"\d[\d.]*\s*(?:/|per\s*)(?:service|visit)", str(desc or ""), re.I))
        if pp_ is not None and pm_ is not None and pp_ < pm_ * 0.98 and any(abs(v - pm_) <= pm_ * 0.02 for v in months) \
                and len(months) + n_service >= 3 and visits_per_year(desc, T, 12) == 12:
            rec["pp_parts"] = pp_; rec["pp"] = pm_
        # 설명에 고정 월액이 적혀 있는데 이번 달 청구액이 다르면(첫 달 1회분만 청구 등) 설명의 월액을 쓴다. d) 라인은 회당 청구라 제외
        # 조건: 이번 달 청구가 회당 1회분(pm == pp)이고, 설명의 월액이 회당 × 연간횟수/12 와 맞을 때만 (첫 달 부분 청구). d) 라인은 회당 청구라 제외
        mt = month_text_price(desc)
        if mt is not None and pm_ is not None and pp_ is not None and mt > pm_ + 0.01 and abs(pm_ - pp_) < 0.01 and not is_variable(rec, T):
            v = visits_per_year(desc, T, 12)
            if v >= 12 and abs(mt - pp_ * v / 12) <= mt * 0.05:
                rec["pm_inv"] = pm_; rec["pm"] = mt
        by_client.setdefault(client, []).append(rec)
    # 무가격 텍스트 라인 → 정기추가 후보(가상 라인)로 분리
    for c in list(by_client):
        extra = []
        for x in by_client[c]:
            for v in _split_text_lines(x):
                v["entity"] = x.get("entity", "")
                extra.append(v)
        by_client[c] += extra
    X = _index(by_client, T)
    X["entities"] = {x["entity"] for xl in by_client.values() for x in xl if x.get("entity")}
    X["views"] = {}
    return X


def _index(by_client, T):
    by_num = collections.defaultdict(list)
    by_addr = collections.defaultdict(list)
    for c in by_client:
        k = num_key(c)
        if k:
            by_num[k].append(c)
        by_addr[T.norm_addr(c)].append(c)
    return dict(by_client=by_client, by_num=by_num, by_addr=by_addr)


def xero_view(X, entity, T):
    """조직(entity)별로 걸러 본 Xero. 추출 파일에 entity 열이 없거나 entity 가 비어 있으면 전체."""
    ent = (entity or "").upper()
    if not ent or not X.get("entities"):
        return X
    if ent not in X["views"]:
        bc = collections.OrderedDict((c, [x for x in xl if x.get("entity") == ent]) for c, xl in X["by_client"].items())
        bc = collections.OrderedDict((c, xl) for c, xl in bc.items() if xl)
        X["views"][ent] = _index(bc, T)
    return X["views"][ent]


def sub_entity(code, X, R, sheet_entity=None):
    """서브 인보이스의 ENTITY 코드 → Xero 추출 파일의 조직 코드. 'S1/S2/S4' 같은 참조 코드는 기본 조직(SOR).
    Xero 파일에 그 조직이 없으면 None (비교 제외). ENTITY 가 비어 있으면 시트에서 추정한 조직(sheet_entity)."""
    c = (code or "").strip().upper()
    ents = X.get("entities") or set()
    default = str(R.settings.get("default_entity", "SOR")).strip().upper()
    if not ents:                      # entity 열 없는 옛 추출 파일: rules 의 other_entities 만 제외
        return None if c in R.other_entities else default
    if c in ents:
        return c
    if not c and sheet_entity in ents:
        return sheet_entity
    if not c or (c.startswith("S") and default in ents):
        return default if default in ents else next(iter(ents))
    return None


def infer_sheet_entity(title, rows, X, R, T):
    """ENTITY 열이 없는 시트(예: 'TF 현동 Paul H&Y Invoice' 가드닝 파일)가 어느 Xero 조직 것인지 추정한다.
    1) 시트 제목에 조직 코드가 하나만 있으면 그 조직 ('... TF 현동 ...' → TF)
    2) 없으면 주소가 정확히(SP 번호 또는 주소 전체) 맞는 고객 수를 조직별로 세어, 기본 조직보다 뚜렷하게 많은 조직
    추정이 안 되면 None (= rules 의 default_entity)."""
    ents = X.get("entities") or set()
    blank = [r for r in rows if not (r.get("entity") or "").strip()]
    if len(ents) < 2 or not blank:
        return None
    words = set(re.findall(r"[A-Za-z]+", str(title or "").upper()))
    named = [e for e in ents if e in words]
    if len(named) == 1:
        return named[0]
    default = str(R.settings.get("default_entity", "SOR")).strip().upper()
    hits = {}
    for e in ents:
        V = xero_view(X, e, T)
        n = 0
        for r in blank:
            k = num_key(r["addr"])
            if (k and k in V["by_num"]) or T.norm_addr(r["addr"]) in V["by_addr"]:
                n += 1
        hits[e] = n
    best = max(hits, key=lambda e: (hits[e], e == default))
    if best != default and hits[best] >= 3 and hits[best] >= 2 * hits.get(default, 0):
        return best
    return None


def _split_text_lines(x):
    d = x["desc"]
    out = []
    if x["code"] != "" or x["pm"] is not None or x["pp"] is not None:
        return out
    pos = [m.start() for m in FREQ_RE.finditer(d)]
    for i, p in enumerate(pos):
        seg = d[p : pos[i + 1] if i + 1 < len(pos) else len(d)]
        if re.search(r"\bhold\b", seg, re.I):
            continue
        price = parse_text_price(seg)
        if not price:
            continue
        mp = re.search(r"\d+(?:\.\d+)?\s*(?:per service|/service|/ service|per|/month|per month)", seg.replace(",", ""), re.I)
        head = seg[: mp.start()] if mp else seg
        onreq = bool(re.search(r"upon req|by request|as required|when needed|if required|when .* full", head, re.I))
        out.append(dict(client=x["client"], ref=x["ref"], ln="%s.%d" % (x["ln"], i + 1), code="(text)", desc=seg.strip(), qty=None, pm=None, pp=None, virtual=True, onreq=onreq))
    return out


def xero_cat(x, T: Text):
    code = x["code"]
    fl = first_line(x["desc"]).lower()
    priced = (x["pm"] is not None) or (x["pp"] is not None)
    mapped = T.xero_code_cat(code) if code else None
    if mapped in ("EXTRA", "LIGHT", "CONSUM", "GARDEN", "OTHER"):
        return mapped
    if x.get("virtual"):
        return "GREEN_TXT" if re.match(r"^(?:\w+\s+)?green bins?", fl) else "RX_TXT"
    if not priced:
        # rxClean 인데 가격이 텍스트로만 (qty 0) → 정기추가 텍스트 후보
        if mapped == "RX" and parse_text_price(x["desc"], allow_bare=True) and not re.search(r"\bhold\b", x["desc"], re.I):
            x["virtual"] = True; x["textprice"] = True
            return "RX_TXT"
        return "INFO"
    if re.match(r"^(?:\w+\s+)?green", fl):
        return "GREEN"
    if mapped == "RX":
        return "RX"
    if RX_HEAD.match(fl):
        return "RX"
    if fl.startswith("monthly"):
        w = fl.split()
        if len(w) > 1 and w[1].startswith("clean"):
            return "MAIN"
        return "RX"
    return "MAIN"


def is_variable(x, T: Text):
    """'d) …' 로 시작하는 라인: 고정 월액이 아니라 그 달에 한 횟수(qty)만큼 회당 가격으로 청구하는 라인 (사용자 확정 2026-09-18).
    Per month 는 이번 달 수량일 뿐이므로 쓰지 않고, 회당 가격 × 연간 횟수로 환산한다."""
    prefixes = tuple(p.strip().lower() for p in str(T.R.settings.get("variable_prefix", "d)")).split(",") if p.strip())
    head = re.sub(r"^[\s/\-.]+", "", x.get("desc") or "").lower()      # 앞의 '/', '-', '.' 표식과 빈 줄은 무시 ('/ d) Lawn Mowing')
    return bool(prefixes) and head.startswith(prefixes)


def xero_week(x, T: Text):
    W = T.R.weeks
    fl = first_line(x["desc"]).lower()
    sa = season_annual(x["desc"])
    if sa:                              # 시즌별 단가가 따로 적힌 라인이 우선 (d) 라인이어도 시즌 단가 × 횟수가 정확)
        x["season_annual"] = True
        return sa / W
    if is_variable(x, T) and x["pp"] is not None:
        x["variable"] = True
        return x["pp"] * visits_per_year(x["desc"], T, 12) / W
    if x["pm"] is not None and x["pp"] is not None and abs(x["pm"] - x["pp"]) < 0.01 and not re.search(r"per month|/\s*month", x["desc"], re.I):
        v = visits_per_year(x["desc"], T, 0)
        if 0 < v < 12:
            x["nonmonthly"] = True  # 분기/2·4·6개월/연 1~2회 반복 인보이스: Per month 열이 사실은 회당 금액
            return x["pp"] * v / W
    if x.get("oneoff") and x["pm"] is not None and re.search(r"quarterly|monthly|yearly|annual", x["desc"], re.I):
        return x["pm"] * visits_per_year(x["desc"], T, 12) / W      # 이번 달 인보이스에 붙은 분기/반기 일회성 청구 → 회당 금액 × 연간 횟수
    if x["pm"] is not None:
        return x["pm"] * 12 / W
    p = parse_text_price(x["desc"], allow_bare=bool(x.get("virtual")))
    if p:
        return p * visits_per_year(x["desc"], T, 12) / W
    return None


def xero_price_text(x):
    """Xero 원래 단위: 매주 = /week, 격주 이상 = /service."""
    pp, pm = x["pp"], x["pm"]
    if pp is None and pm is None:
        p = parse_text_price(x["desc"], allow_bare=bool(x.get("virtual")))
        return ("%.2f/service" % p) if p else ""
    if pp is None:
        return "%.2f/month" % pm
    if x.get("variable"):
        return "%.2f/service" % pp
    if pm is not None and abs(pm - pp * 52 / 12) < 0.05:
        return "%.2f/week" % pp
    return "%.2f/service" % pp


def xdesc_text(x, limit=120):
    lines = [l.strip() for l in (x["desc"] or "").split("\n") if l.strip()]
    lines = [l for l in lines if not PRICE_LINE.match(l)]
    return " | ".join(lines)[:limit]


def important_notes(note, garden=False):
    """하단 4번 리스트에 보여줄 노트. '!' 항목이 있으면 그것만, 없으면 가드닝 시트는 비움(참고용), 청소 시트는 전체."""
    items = [n.strip() for n in (note or "").split(" | ") if n.strip()]
    imp = [n[1:].strip() for n in items if n.startswith("!")]
    if imp:
        return imp
    if garden:
        return []
    return [n for n in items if not _INFO_NOTE_RE.match(n)]


# 문제가 아니라 설명인 노트 (서비스마다 줄이 따로 있는 양식에서는 늘 나옴) - 4번 리스트에 올리지 않는다
_INFO_NOTE_RE = re.compile(r"서브 라인 \d+개 합산$|서브 한 줄\(청소\+잔디\) = Xero 청소 \+ 가드닝 라인 합산$|서브 월 1회 작업 = Xero 월간 정기 라인$|서브는 (빈 서비스|청소)만 - Xero .* 라인만 비교$")


def xero_per_service(xs):
    """단일 라인: Per Price(텍스트 라인은 파싱 가격, 월액만 있으면 추정가). 복수 라인: 전부 같은 주기일 때만 회당 합산."""
    vals = []
    for x in xs:
        v = x["pp"] if x["pp"] is not None else parse_text_price(x["desc"])
        if v is None:
            v = x.get("ps_est")
        if v is None:
            return None
        vals.append((v, round(x["week"] / v, 3) if (x.get("week") and v) else None))   # 주당/회당 비율 = 연간 횟수/52
    if len(vals) == 1:
        return round(vals[0][0], 2)
    return round(sum(v for v, _ in vals), 2) if (all(w is not None for _, w in vals) and len({w for _, w in vals}) == 1) else None


def sub_per_service(ss):
    vals = []
    for s_ in ss:
        v = s_["ps"] if s_["ps"] is not None else parse_dollar(s_["sched"])
        if v is None:
            return None
        vals.append((v, isinstance(s_["pw"], (int, float)) and abs(s_["pw"] - v) < 0.01))
    if len(vals) == 1:
        return round(vals[0][0], 2)
    return round(sum(v for v, _ in vals), 2) if all(w for _, w in vals) else None


# ---------------------------------------------------------------- 서브 시트 로드

EXTRA_SECTIONS = ("Extras Below", "Light Extra", "Extra", "New Job")
LIGHT_SECTIONS = ("Light Extra", "Extras Below")


def detect_format(ws):
    """시트 양식 감지. 헤더 행을 찾아 열 위치를 돌려준다. 못 찾으면 None (그 시트는 건너뜀).

    teamforce: Date | Day | Address | Suburb | Schedule | Per week | Per Service | NOTE  (2행)
    master   : ENTITY | CLIENT | RATE | HOURS | DETAILS | WEEKLY | REMARKS          (헤더 행 위치는 파일마다 다름)
    """
    for r in range(1, min(ws.max_row, 30) + 1):
        vals = [str(ws.cell(r, c).value or "").strip().lower() for c in range(1, 20)]
        cols = {v: i + 1 for i, v in enumerate(vals) if v}
        if "sp address" in cols and "freq" in cols and "per service" in cols:
            # myrock (사재익 MyRock 마스터): Group | SP Address | Provider | Freq | Item | Schedule | … | Per Service | Confirm Price | Note | Per Week | Per Month
            return dict(kind="myrock", header_row=r, addr_col=cols["sp address"], sched_col=cols.get("item", cols["sp address"] + 3), detail_col=cols.get("schedule"),
                        ps_col=cols["per service"], pw_col=cols.get("per week"), note_col=cols.get("note"), freq_col=cols["freq"],
                        group_col=cols.get("group"), provider_col=cols.get("provider"))
        if "client" in cols and "weekly" in cols:
            return dict(kind="master", header_row=r, addr_col=cols["client"], sched_col=cols.get("details", cols["client"] + 3), pw_col=cols["weekly"],
                        rate_col=cols.get("rate"), hours_col=cols.get("hours"), note_col=cols.get("remarks"), entity_col=cols.get("entity", 1))
        if "address" in cols and "schedule" in cols and "per week" not in cols and (
                "charge this week" in cols or "original dates" in cols or "per service" in cols or "attended on" in cols):
            # 가드닝 양식 (회당 가격만 있고 Per week 가 없음). 두 가지 열 구성:
            #   Full Gardening : Address | . | Schedule | Charge this week | Per Service | Original dates
            #   TF 가드닝 파일 : Address | Schedule | 비고 | Per service | Attended on | Price
            hdr_rows = [rr for rr in range(1, ws.max_row + 1) if str(ws.cell(rr, cols["address"]).value or "").strip().lower() == "address"]
            note_col = cols.get("original dates") or cols.get("비고") or cols.get("note") or cols["schedule"] + 3
            return dict(kind="gardening", header_row=r, header_rows=hdr_rows, addr_col=cols["address"], sched_col=cols["schedule"],
                        ps_col=cols.get("per service", cols["schedule"] + 2), charge_col=cols.get("charge this week") or cols.get("price"), note_col=note_col)
        if "address" in cols and "schedule" in cols:
            return dict(kind="teamforce", header_row=r, addr_col=cols["address"], sched_col=cols["schedule"], pw_col=cols.get("per week", cols["schedule"] + 1),
                        ps_col=cols.get("per service", cols["schedule"] + 2), note_col=cols.get("note") or cols.get("비고") or cols["schedule"] + 3)
    return None


def _year_from_title(*texts):
    for t in texts:
        m = re.search(r"\d{1,2}/\d{1,2}/(\d{2,4})", str(t or ""))
        if m:
            y = int(m.group(1))
            return y + 2000 if y < 100 else y
    return datetime.date.today().year


def load_sub_sheet(ws, R: Rules, layout=None):
    """값 시트(data_only) → (title, sub_lines, extras, layout)."""
    layout = layout or detect_format(ws)
    if layout is None:
        return None, [], [], None
    if layout["kind"] == "master":
        return _load_master(ws, R, layout)
    if layout["kind"] == "myrock":
        return _load_myrock(ws, R, layout)
    if layout["kind"] == "gardening":
        return _load_gardening(ws, R, layout)
    return _load_teamforce(ws, R, layout)


_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
_MON = r"(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?"
_SEASON_RE = _MON + r"\s*(?:-|–|to)\s*" + _MON + r"\s*[:\-–]?\s*\(?([^\n)|/]*)\)?"


def _season_visits(t):
    """'Apr-Aug (Monthly)', 'Sep-Mar: 2 visits per month', 'May to Aug – Monthly (4 visits)' 같은 시즌 구간별 횟수 목록. 없으면 None."""
    out = []
    for m in re.finditer(_SEASON_RE, t):
        a, b, f = _MONTHS.index(m.group(1)), _MONTHS.index(m.group(2)), m.group(3)
        months = (b - a) % 12 + 1
        mv = re.search(r"(\d+)\s*visits?\b(?!\s*(?:per|/|a)\s*(?:month|week))", f)
        if mv:
            out.append(int(mv.group(1))); continue           # '(6 visits)' 명시
        mv = re.search(r"(\d+)\s*visits?\s*(?:per|/|a)\s*month", f)
        if mv:
            rate = int(mv.group(1))
        elif "fortnight" in f:
            rate = 26 / 12
        elif re.search(r"(\d+)\s*weekly", f):
            rate = 52 / 12 / int(re.search(r"(\d+)\s*weekly", f).group(1))
        elif "weekly" in f:
            rate = 52 / 12
        elif re.search(r"(\d+)\s*-?\s*monthly", f):
            rate = 1 / int(re.search(r"(\d+)\s*-?\s*monthly", f).group(1))
        elif re.search(r"two monthly|bi-?monthly", f):
            rate = 0.5
        elif "quarter" in f:
            rate = 1 / 3
        elif "month" in f:
            rate = 1
        else:
            continue
        out.append(int(round(months * rate)))
    return out or None


def season_annual(desc):
    """'Sep-Mar: 2 visits per month / 152.99 per visit / Apr-Aug: Monthly / 240.40 per visit' 처럼 시즌마다 단가가 따로 있으면 연간 금액. 아니면 None."""
    t = norm_typos(desc or "").lower()
    ms = list(re.finditer(_SEASON_RE, t))
    if len(ms) < 2:
        return None
    total = 0.0
    for i, m in enumerate(ms):
        seg = t[m.end(): ms[i + 1].start() if i + 1 < len(ms) else len(t)]
        pr = re.search(r"(\d+(?:\.\d+)?)\s*(?:per visit|per service|/\s*visit|/\s*service)", seg.replace(",", ""))
        vis = _season_visits(t[m.start(): m.end()])
        if not pr or not vis:
            return None
        total += vis[0] * float(pr.group(1))
    return total


def split_season_annum(text):
    """'19/annum, Apr-Aug (Monthly)' 처럼 연간 횟수 뒤에 시즌 하나만 적힌 분할 라인이면 그 연간 횟수(N). 아니면 None."""
    t = norm_typos(text or "").lower()
    m = re.match(r"^\s*(\d+)\s*(?:/|per)\s*annum\s*[,:]?\s*" + _SEASON_RE + r"\s*$", t)
    return int(m.group(1)) if m else None


def has_freq(text):
    """주기 정보가 적혀 있는지 (없으면 매주로 단정하지 않고 '모름' 취급)."""
    t = norm_typos(text or "").lower()
    return bool(re.search(r"annum|visits?\b|weekly|fortnight|monthly|quarter|yearly|annual|\bw[12]\b", t))


_ANNUM_RE = re.compile(r"(\d+)\s*(?:visits?|services?|times)?\s*(?:/|per|a)\s*(?:annum|year|yr)\b")


def visits_per_year(text, T, default=52):
    """연간 횟수. 우선순위: 'N/annum·N visits per annum·N services/annum' → biannual → 시즌 구간 합 → 'N visits'(4회 이상) → 주기 단어.
    '19/annum, Apr-Aug (Monthly)' 처럼 시즌 하나만 적힌 분할 라인은 그 시즌 횟수."""
    t = norm_typos(text or "").lower()
    seasons = _season_visits(t)
    m = _ANNUM_RE.search(t)
    if m:
        n = int(m.group(1))
        if split_season_annum(t) and seasons and len(seasons) == 1 and seasons[0] < n:
            return seasons[0]
        return n
    if re.search(r"bi-?annual|twice a year|twice yearly", t):
        return 2
    if seasons:
        return sum(seasons)
    m = re.search(r"(\d+)\s*visits?\b(?!\s*(?:in\b|per\b|/|a\b))", t)
    if m and int(m.group(1)) >= 4:
        return int(m.group(1))
    m = re.search(r"(?<![\d.])(\d+)\s*-?\s*monthly\b", t)
    if m and 2 <= int(m.group(1)) <= 12:
        return 12 // int(m.group(1)) if 12 % int(m.group(1)) == 0 else 12 / int(m.group(1))
    return T.freq_of(t, default)


def _load_gardening(ws, R, L):
    """Full Gardening 시트: 담당자별 섹션(이름 행 → 헤더 행 → 라인). A 주소, C Schedule, D Charge this week, E Per Service, F Original dates."""
    title = "Full Gardening"
    sub, extras = [], []
    section = None      # 'Extras Below' 등 엑스트라 섹션 안이면 그 이름 (청소 양식과 같은 규칙 — 정기 리뷰에서 뺀다)
    ac, sc, psc, nc = L["addr_col"], L["sched_col"], L["ps_col"], L["note_col"]
    cc = L.get("charge_col")
    gardener = ""
    t1 = ws.cell(1, 1).value
    title_row = 1 if isinstance(t1, str) and "invoice" in t1.lower() else None
    if title_row:
        title = t1.strip()
    for r in range(1, ws.max_row + 1):
        if r == title_row:
            continue
        a = ws.cell(r, ac).value
        a_s = str(a).strip() if a is not None else ""
        if not a_s:
            if str(ws.cell(r, sc).value or "").strip().upper() == "TOTAL":
                break
            continue
        if a_s.lower() == "address":
            continue
        # 'Extras Below' 아래(TF Extra · TF Receipt …)는 정기 라인이 아니다 (2026-10-06: 919 Botany rd 'Quote $40' 이
        # 담당자 이름 아래 정기 라인으로 리뷰되어 '매칭 안 됨' 에 나왔다). 섹션 제목은 A열에 있을 수도 있다.
        first = str(ws.cell(r, 1).value or "").strip()
        if a_s in EXTRA_SECTIONS or a_s.lower().startswith("extras below") or first in EXTRA_SECTIONS or first.lower().startswith("extras below"):
            section = "Extras Below" if "extras below" in (a_s + " " + first).lower() else (a_s if a_s in EXTRA_SECTIONS else first)
            continue
        if section:
            if ws.cell(r, ac + 1).value is None and ws.cell(r, sc).value is None:
                continue        # 'TF Extra' / 'TF Receipt' 같은 소제목
            extras.append(dict(row=r, addr=a_s, entity="", sched=str(ws.cell(r, sc).value or ""), pw=None, ps=to_num(ws.cell(r, psc).value),
                               note=ws.cell(r, nc).value if nc else None, date=ws.cell(r, sc).value if isinstance(ws.cell(r, sc).value, datetime.datetime) else None,
                               section=section, garden=False))
            continue
        if ws.cell(r, ac + 1).value is None and ws.cell(r, sc).value is None:
            gardener = a_s          # 담당자 이름 행
            continue
        sched = str(ws.cell(r, sc).value or "")
        if _ignored(R, a_s, sched):
            continue
        sub.append(dict(row=r, addr=a_s, entity="", gardener=gardener, sched=sched, pw=None, ps=to_num(ws.cell(r, psc).value),
                        charge=to_num(ws.cell(r, cc).value) if cc else None, note=ws.cell(r, nc).value if nc else None, date=None, section=None, garden=True))
    return title, sub, extras, L


def _ignored(R, *texts):
    return any(ig in str(t or "").lower() for ig in R.ignore_sub for t in texts)


def _load_teamforce(ws, R, L):
    title = ws["A1"].value
    sub, extras = [], []
    section = None
    garden = False
    ac, sc, pwc, psc, nc = L["addr_col"], L["sched_col"], L["pw_col"], L["ps_col"], L["note_col"]
    for r in range(L["header_row"] + 1, ws.max_row + 1):
        a = ws.cell(r, 1).value
        c = ws.cell(r, ac).value
        if isinstance(a, str) and a.strip() in EXTRA_SECTIONS:
            section = a.strip(); garden = False
            continue
        if a == "INVOICE TOTAL" or ws.cell(r, sc).value == "INVOICE TOTAL":
            break
        if c is None or str(c).strip() == "":
            continue
        cs = str(c).strip()
        sched_v = ws.cell(r, sc).value
        # 'Gardening (Cleaning + Gardening Sites)' / 'Gardening Only Sites' 같은 섹션 제목 행: 아래 줄들은 가드닝 (인재 PCW 파일)
        if section is None and sched_v in (None, "") and to_num(ws.cell(r, pwc).value) is None and re.match(r"(?i)gardening|lawn", cs) and not num_key(cs):
            garden = True
            continue
        if cs.lower() == "address":
            continue
        if _ignored(R, c, sched_v):
            continue
        sched = str(sched_v or "")
        sched = re.sub(r"^\s*Q\s*-\s*", "Quarterly ", sched)      # 'Q-Carpet cleaning $600' → 분기 작업
        note_v = ws.cell(r, nc).value
        rec = dict(row=r, addr=cs, entity="", sched=sched, pw=to_num(ws.cell(r, pwc).value), ps=to_num(ws.cell(r, psc).value),
                   note=note_v, date=a if isinstance(a, datetime.datetime) else None, section=section, garden=garden and section is None)
        # 가드닝 줄이 청소 줄 사이에 날짜순으로 섞여 있는 파일(TF 마스터: '19/annum, Apr-Aug (Monthly)…' + NOTE '*Lawn Mowing&Gardening(…)').
        # 이런 줄을 청소로 보면 같은 고객의 청소 그룹에 더해져 SUB 가 부풀려진다 (2026-09-25 SP 3113: 360+420=780). 가드닝으로 표시하고,
        # Per week 칸에 회당 가격을 그대로 적어 둔 경우(pw == ps)는 주당이 아니므로 비운다 → 회당 × 연간 횟수 / 52 로 환산.
        if section is None and not rec["garden"] and _looks_like_garden_line(sched, note_v):
            rec["garden"] = True
            if rec["pw"] is not None and rec["ps"] is not None and abs(rec["pw"] - rec["ps"]) < 0.01:
                rec["pw"] = None
        (extras if section in EXTRA_SECTIONS else sub).append(rec)
    _fold_site_totals(sub, R)
    return title, sub, extras, L


_GARDEN_WORDS_RE = re.compile(r"lawn|garden|mow|hedg|weed|mulch|prun|trimming", re.I)


def _looks_like_garden_line(sched, note):
    """청소 시트 안의 가드닝 줄: 연간 횟수 표기('19/annum', '18 visits') 가 있거나, 잔디/가드닝 단어가 있고 'clean' 은 없는 줄."""
    t = "%s %s" % (sched or "", note or "")
    if re.search(r"\d+\s*/\s*annum|\bannum\b|\d+\s*visits\b", t, re.I) and "clean" not in (sched or "").lower():
        return True
    return bool(_GARDEN_WORDS_RE.search(t)) and "clean" not in (sched or "").lower() and not re.search(r"\bbins?\b", (sched or "").lower())


def _fold_site_totals(sub, R):
    """한 사이트를 요일별 여러 줄로 적고 Per week 는 첫 줄에만 사이트 합계로 적은 경우(Woronora: 546+1554 = 2100):
    합계에 이미 들어간 다른 줄의 Per service 는 지워서 참고 줄(INFO)로 만든다 (두 번 세지 않게)."""
    T = Text(R)
    by_addr = collections.OrderedDict()
    for s in sub:
        by_addr.setdefault(s["addr"], []).append(s)
    for addr, ss in by_addr.items():
        with_pw = [s for s in ss if isinstance(s["pw"], (int, float)) and s["pw"] > 0]
        if len(with_pw) != 1:
            continue
        head = with_pw[0]
        others = [s for s in ss if s is not head and s["pw"] is None and isinstance(s["ps"], (int, float)) and s["ps"] > 0
                  and T.freq_of(s["sched"], 52) == 52 and not s.get("garden")]
        if not others or not isinstance(head["ps"], (int, float)):
            continue
        if abs(head["ps"] + sum(s["ps"] for s in others) - head["pw"]) < 0.05:
            for s in others:
                s["ps"] = None; s["folded"] = head["row"]
                s["note"] = ("%s | " % s["note"] if s["note"] else "") + "%d행 Per week 합계(%.2f)에 포함" % (head["row"], head["pw"])


_MYROCK_FREQ = (("3 WEEKLY", 17), ("F1", 26), ("F2", 26), ("- Q", 4), ("- 6M", 2), ("- 4M", 3), ("- 2M", 6), ("- Y", 1), ("- 8W", 7))


def myrock_visits(freq, item):
    """MyRock Freq 코드 → (연간 횟수 또는 None, 가드닝 여부, 요청 시에만 여부).
    01 - W(1-7) 매주 | 02 - F1 / 03 - F2 격주 | 03 - 3 weekly | 04 - M 월간, 04 - M - Q/6M/2M/Y/N | 05 - G - N 가드닝 연 N회 | 99 - Terminated"""
    f = re.sub(r"\s+", " ", str(freq or "")).strip().upper()
    it = str(item or "").lower()
    garden = f.startswith("05") or bool(re.search(r"lawn|garden|hedg|mow|weed|mulch", it) and "clean" not in it)
    onreq = "REQUEST" in f or bool(re.search(r"on request|as[- ]required|as needed|upon request", it))
    m = re.search(r"-\s*(\d+)\s*$", f)
    if m:
        return int(m.group(1)), garden, onreq
    if f.startswith("01"):
        return 52, garden, onreq
    for k, n in _MYROCK_FREQ:
        if k in f:
            return n, garden, onreq
    if f == "04 - M":
        return 12, garden, onreq
    m = re.search(r"(\d+)\s*x\s*p\.?a", it)
    if m:
        return int(m.group(1)), garden, onreq
    return None, garden, onreq


def _load_myrock(ws, R, L):
    """사재익(MyRock) 마스터 양식: 한 시트에 전 사이트, 행마다 서비스 한 줄. Group(01 AAA/02 JMC/04 DY 정기, 95 NEW/98 HOLD/99 TTT 는 청구 없음),
    Provider(작업자), Freq 코드, Item(서비스), Schedule(상세), Per Service, Per Week, Note.
    Per Service·Per Week 가 둘 다 0 이면 이번 인보이스에 청구가 없는 줄(건별 청구/미시작/다른 줄에 포함) → 비교하지 않고 회색 표시."""
    title = "%s MyRock" % ws.title
    sub, skipped = [], []
    ac, sc, dc, psc, pwc, nc, fc = L["addr_col"], L["sched_col"], L.get("detail_col"), L["ps_col"], L.get("pw_col"), L.get("note_col"), L["freq_col"]
    gc, pc = L.get("group_col"), L.get("provider_col")
    for r in range(L["header_row"] + 1, ws.max_row + 1):
        a = ws.cell(r, ac).value
        addr = str(a).strip() if a is not None else ""
        if not addr:
            continue
        group = str(ws.cell(r, gc).value or "").strip() if gc else ""
        freq = str(ws.cell(r, fc).value or "").strip()
        item = str(ws.cell(r, sc).value or "").strip()
        detail = str(ws.cell(r, dc).value or "").strip() if dc else ""
        note = ws.cell(r, nc).value if nc else None
        ps, pw = to_num(ws.cell(r, psc).value), (to_num(ws.cell(r, pwc).value) if pwc else None)
        visits, garden, onreq = myrock_visits(freq, item)
        gcode = group.split("-")[0].strip()
        if "TERMINATED" in freq.upper() or gcode == "99":
            skipped.append(dict(row=r, reason="종료(Terminated) - 비교 제외")); continue
        if gcode == "95":
            skipped.append(dict(row=r, reason="신규(NEW) - 회당 가격 없음, 비교 제외" + (" (주당 %.2f)" % pw if pw else ""))); continue
        if gcode == "98":
            skipped.append(dict(row=r, reason="보류(HOLD) - 정기 청구 없음")); continue
        if _ignored(R, addr, item):
            continue
        if not (ps or pw):
            nt = str(note or "").lower()
            reason = "건별 청구(per job) - 정기 청구 없음" if ("per job" in nt or "charged per" in nt) else "가격 0 - 다른 줄 가격에 포함되거나 미시작"
            skipped.append(dict(row=r, reason=reason)); continue
        if onreq or (ps and not pw):
            skipped.append(dict(row=r, reason="요청 시/건별 작업 - 정기 청구 없음 (회당 %.2f)" % (ps or 0))); continue
        sched = item if (not detail or detail.lower().startswith(item.lower())) else item + " | " + detail
        if detail and detail.lower().startswith(item.lower()) and len(detail) > len(item):
            sched = detail
        sub.append(dict(row=r, addr=addr, entity="", sched=sched, pw=pw, ps=ps, note=note, date=None, section=None,
                        garden=garden, visits=visits, provider=str(ws.cell(r, pc).value or "").strip() if pc else "", group=group))
    L["skipped"] = skipped
    return title, sub, [], L


def _load_master(ws, R, L):
    """승현 MASTERFILE 양식. 정기 라인은 헤더 아래부터 'Extras Below' 전까지, 엑스트라는 그 아래 'EXTRAS - 조직' / 'SUPPLY' 섹션."""
    title = " ".join(str(ws.cell(1, c).value or "") for c in range(1, 8)).strip()
    year = _year_from_title(*[ws.cell(1, c).value for c in range(1, 8)])
    sub, extras = [], []
    ac, sc, pwc, nc, ec = L["addr_col"], L["sched_col"], L["pw_col"], L["note_col"], L["entity_col"]
    rc, hc = L.get("rate_col"), L.get("hours_col")
    in_extras = False
    ex_kind, ex_entity = "EXTRA", ""
    for r in range(L["header_row"] + 1, ws.max_row + 1):
        b = ws.cell(r, ac).value
        bs = str(b).strip() if b is not None else ""
        e = ws.cell(r, sc).value
        es = str(e).strip() if e is not None else ""
        if bs.lower().startswith("extras below"):
            in_extras = True
            continue
        if not in_extras:
            if not bs:
                continue
            rate = to_num(ws.cell(r, rc).value) if rc else None
            hrs = to_num(ws.cell(r, hc).value) if hc else None
            pw = to_num(ws.cell(r, pwc).value)
            if pw is None and rate is None and hrs is None and not es:
                continue  # 건물명만 있는 구분 행
            if _ignored(R, bs, es):
                continue
            sub.append(dict(row=r, addr=bs, entity=str(ws.cell(r, ec).value or "").strip(), sched=es, pw=pw, ps=None, rate=rate, hours=hrs,
                            note=ws.cell(r, nc).value if nc else None, date=None, section=None))
        else:
            up = bs.upper()
            if up.startswith("EXTRAS"):
                ex_kind, ex_entity = "EXTRA", up.replace("EXTRAS", "").strip(" -:").strip()
                continue
            if up.startswith("SUPPLY"):
                ex_kind = "CONSUM"
                continue
            if "EXTRA TOTAL" in es.upper() or "EXTRA TOTAL" in up:
                break
            if not bs and not es:
                continue
            total = to_num(ws.cell(r, pwc).value)
            if not bs or (total is None and not es):
                continue
            m = re.match(r"^\s*(\d{1,2})/(\d{1,2})\b", es)
            date = None
            if m:
                try:
                    date = datetime.datetime(year, int(m.group(2)), int(m.group(1)))
                except ValueError:
                    date = None
            extras.append(dict(row=r, addr=bs, entity=ex_entity, sched=es, pw=total, ps=None, note=ws.cell(r, nc).value if nc else None, date=date, section=ex_kind))
    # Per Service 역산: 시급×시간 = WEEKLY 면 매주 작업, 아니면 주기 단어로 역산 (WEEKLY 열이 주당 환산값이므로)
    T = Text(R)
    for s_ in sub:
        if s_["pw"] is None:
            continue
        rh = (s_.get("rate") or 0) * (s_.get("hours") or 0)
        if rh and abs(rh - s_["pw"]) < 0.05:
            s_["ps"] = s_["pw"]
            continue
        f = T.freq_of(s_["sched"], 52)
        s_["ps"] = round(s_["pw"] * R.weeks / f, 2) if f != 52 else s_["pw"]
    return title, sub, extras, L


def sub_cat(s, T: Text):
    t = norm_typos(s["sched"] or "").lower().strip()
    if s.get("rate") is not None and s.get("hours") and s.get("pw") is not None and not re.match(r"^\W*(quarterly|6 monthly|2 monthly|monthly|yearly|annual)", t):
        return "MAIN"   # master 양식: 시급 × 시간으로 매주 하는 일
    if t.startswith("green"):
        return "GREEN"
    if t.startswith("bins") or t.startswith("bin ") or t.startswith("clean"):
        return "MAIN"
    m_ = re.search(r"quarterly|6 monthly|2 monthly|yearly|annual|monthly", t)
    if m_ and re.search(r"\b(mon|tue|wed|thu|thur|fri|sat|sun|clean|cleaning|bins?)\b", t[: m_.start()]) \
            and not re.search(r"\(\s*$", t[: m_.start()]) and not re.match(r"\s*\)", t[m_.end():]):
        return "MAIN"   # 'Mon - Cleaning | Monthly Bins wash' 처럼 정기 청소 뒤에 주기 작업이 덧붙은 줄. '(2 Monthly)' 처럼 괄호 안 주기는 그 줄 전체가 주기 작업
    if re.search(r"quarterly|6 monthly|2 monthly|yearly|annual", t):
        return "RX"
    if "monthly" in t:
        if T.subjects(t) - {"lift"}:
            return "RX"
        return "MAIN"
    if s["ps"] is None and s["pw"] is None:
        return "INFO"
    return "MAIN"


def sub_visits(s, T: Text, default=52):
    """서브 라인의 연간 횟수. 파일이 횟수를 주면(MyRock Freq 코드) 그것, 아니면 Schedule 글에서."""
    v = s.get("visits")
    return v if v else visits_per_year(s["sched"], T, default)


def sub_freq(s, T: Text):
    v = s.get("visits")
    return v if v else T.freq_of(s["sched"], 52)


def sub_week(s, T: Text):
    f, g = s["pw"], s["ps"]
    if s.get("garden"):
        if isinstance(f, (int, float)) and f > 0:
            return float(f)
        return (g * sub_visits(s, T, 52) / T.R.weeks) if isinstance(g, (int, float)) else None
    if isinstance(f, (int, float)) and f > 0:
        return float(f)
    if g is None:
        g = parse_dollar(s["sched"])
        if g is None:
            return None
    return g * T.freq_of(s["sched"], 52) / T.R.weeks


# ---------------------------------------------------------------- 고객 매칭

WEAK_TOKENS = {"st", "rd", "ave", "hwy", "cres", "pl", "pde", "dr", "tce", "ct", "ln", "cct", "bvd", "sp", "dp", "ct", "the", "and", "c", "o", "pty", "ltd", "strata", "unit", "level", "l"}


STREET_TYPES = {"st", "rd", "ave", "hwy", "cres", "pl", "pde", "dr", "tce", "ct", "ln", "cct", "bvd", "way", "lane", "close", "esplanade", "grove", "circuit"}


def _street_names(norm):
    """정규화된 주소에서 거리명(거리 종류 단어 바로 앞 단어)만 뽑는다: '2 6 parraween st cremorne' → {'parraween'}"""
    w = norm.split()
    return {w[i - 1] for i, t in enumerate(w) if t in STREET_TYPES and i > 0 and not w[i - 1].isdigit()}


def _street_nums(toks):
    """번지수 토큰의 숫자 부분: '243a' → '243', '11a' → '11' (글자가 붙은 번지도 번지수다)."""
    return {m.group(1) for m in (re.fullmatch(r"(\d+)[a-z]?", t) for t in toks) if m}


def find_clients(s, X, T: Text):
    k = num_key(s["addr"])
    toks = T.addr_tokens(s["addr"])
    cands = X["by_num"].get(k, []) if k else []
    if not cands:
        cands = X["by_addr"].get(T.norm_addr(s["addr"]), [])
    nums = _street_nums(toks)
    strong = {t for t in toks if not re.fullmatch(r"\d+[a-z]?", t) and t not in WEAK_TOKENS}
    streets = _street_names(T.norm_addr(s["addr"]))

    def num_ok(c):   # 번지수가 다르면 같은 거리라도 다른 건물 (2-6 vs 8-10 Parraween St). 거리명이 있으면 거리명이 겹쳐야 함
        ct = T.addr_tokens(c)
        cn = _street_nums(ct)
        if nums and cn and not (nums & cn):
            return False
        ck = num_key(c)
        if k and ck and k != ck:      # SP/DP 번호가 둘 다 있는데 다르면 다른 건물 (SP 14038 ≠ SP 10916)
            return False
        cs = _street_names(T.norm_addr(c))
        if streets and cs:
            return bool(streets & cs)
        return not strong or bool(strong & ct)

    if not cands:
        cands = [c for c in X["by_client"] if toks and len(toks & T.addr_tokens(c)) / len(toks) >= 0.8 and num_ok(c)]
    if not cands and toks:
        scored = sorted(((len(toks & T.addr_tokens(c)) / len(toks), len(toks & T.addr_tokens(c)), c) for c in X["by_client"] if num_ok(c)), reverse=True)
        if scored and scored[0][0] >= 0.6 and scored[0][1] >= 3:
            cands = [scored[0][2]]
    if len(cands) > 1:
        scored = [(len(toks & T.addr_tokens(c)) / max(1, len(toks)), c) for c in cands]
        good = [c for sc, c in scored if sc >= 0.6]
        if good:
            cands = good
        else:
            mx = max(scored)[0]
            cands = [c for sc, c in scored if sc == mx]
    return cands


# ---------------------------------------------------------------- 분석 본체

def analyze_sheet(sheet_name, ws_values, X, R: Rules):
    """서브 시트 하나를 Xero 와 비교. 결과 ctx(dict) 반환 (writer 가 사용)."""
    T = Text(R)
    W = R.weeks
    title, sub_all, extras_all, layout = load_sub_sheet(ws_values, R)
    sheet_ent = infer_sheet_entity(title, sub_all, X, R, T)
    for s in sub_all + extras_all:
        s["xent"] = sub_entity(s.get("entity", ""), X, R, sheet_ent)     # 비교할 Xero 조직 (None = 이 Xero 파일에 없는 조직)
    ents = X.get("entities") or set()
    if len(ents) > 1:
        for s in sub_all:
            if (s.get("entity") or "").strip() or s["xent"] is None:
                continue
            k, nk = num_key(s["addr"]), T.norm_addr(s["addr"])
            V = xero_view(X, s["xent"], T)
            if (k and k in V["by_num"]) or nk in V["by_addr"]:
                continue
            hits = [e for e in sorted(ents) if e != s["xent"] and ((k and k in xero_view(X, e, T)["by_num"]) or nk in xero_view(X, e, T)["by_addr"])]
            if len(hits) == 1:     # 같은 파일 안에서 다른 조직(TF 등)에만 있는 사이트 → 그 조직과 비교
                s["xent"] = hits[0]
    other_sub = [s for s in sub_all if s["xent"] is None]
    other_ex = [e for e in extras_all if e["xent"] is None]
    sub = [s for s in sub_all if s not in other_sub]
    extras = [e for e in extras_all if e not in other_ex]
    if str(R.settings.get("review_extras", "no")).strip().lower() not in ("yes", "y", "true", "1", "예", "on"):
        extras, other_ex = [], []      # 'Extras Below' 아래(전구/엑스트라/영수증)는 리뷰하지 않음 (사용자 확정 2026-09-18)

    groups = collections.OrderedDict()
    for s in sub:
        cl = tuple(find_clients(s, xero_view(X, s["xent"], T), T)); s["clients"] = cl
        groups.setdefault((s["xent"], cl), dict(sub=[], ex=[], xent=s["xent"]))["sub"].append(s)
    for e in extras:
        cl = tuple(find_clients(e, xero_view(X, e["xent"], T), T)); e["clients"] = cl
        groups.setdefault((e["xent"], cl), dict(sub=[], ex=[], xent=e["xent"]))["ex"].append(e)

    xero_only, sub_only, ex_rows, summary, grp_list = [], [], [], [], []
    GID = [0]

    def emit_group(gname, ss, xs, note=""):
        GID[0] += 1; gid = GID[0]
        sw = sum(s["week"] or 0 for s in ss); xw = sum(x["week"] or 0 for x in xs)
        grp_list.append(dict(gid=gid, name=gname, subs=list(ss), xs=list(xs), sw=sw, xw=xw, note=note))
        for s_ in ss:
            s_["gid"] = gid; s_["used"] = True
        for x in xs:
            x["used"] = True
        return sw, xw

    garden_mode = bool(layout and layout["kind"] == "gardening")
    for (_ent, cl), g in groups.items():
        xl = []
        for c in cl:
            xl += xero_view(X, g.get("xent"), T)["by_client"][c]
        # 같은 Xero 라인 dict 가 여러 담당자 시트에서 재사용되므로 시트마다 상태 초기화
        for x in xl:
            x["cat"] = xero_cat(x, T); x.pop("nonmonthly", None); x.pop("season_annual", None); x.pop("variable", None); x["week"] = xero_week(x, T); x["used"] = False; x["exused"] = False
            x["ps_est"] = None
            if x["pp"] is None and x["pm"] is not None and parse_text_price(x["desc"]) is None and has_freq(x["desc"]):
                v = visits_per_year(x["desc"], T, 12)
                x["ps_est"] = round(x["pm"] * 12 / v, 2) if v else None
        for s in g["sub"]:
            s["cat"] = "GARDEN" if (garden_mode or s.get("garden")) else sub_cat(s, T); s["week"] = sub_week(s, T); s["used"] = False
        if garden_mode:
            label = " + ".join(cl) if cl else "(Xero 미발견)"
            key = num_key(g["sub"][0]["addr"]) if g["sub"] else ""
            tot_s, tot_x = _match_garden(g, xl, T, key, label, emit_group, sub_only, xero_only, grp_list)
            # 서브에 Per week 가 없는 시트: 주당 환산을 만들지 않고 회당 가격끼리 합산해 비교 (사용자 확정 2026-09-18)
            ids = {id(s_) for s_ in g["sub"]}
            tot_s = tot_x = 0.0
            for gg in grp_list:
                if not any(id(s_) in ids for s_ in gg["subs"]):
                    continue
                gg["xps"], gg["sps"] = xero_per_service(gg["xs"]), sub_per_service(gg["subs"])
                if gg["xps"] is not None and gg["sps"] is not None:
                    tot_x += gg["xps"]; tot_s += gg["sps"]
                else:                                   # 회당 합산이 안 되는 그룹(주기 다른 여러 줄)만 주당 환산으로
                    tot_x += gg["xw"]; tot_s += gg["sw"]
            summary.append(dict(key=key, addr=g["sub"][0]["addr"], client=label, nsub=len(g["sub"]), sw=tot_s, xw=tot_x, basis="service",
                                flags="Xero 고객 미발견" if not cl else "", unmatched_sub=sum(1 for s in g["sub"] if not s["used"]),
                                unmatched_x=sum(1 for x in xl if not x["used"] and x["cat"] == "GARDEN")))
            continue
        label = " + ".join(cl) if cl else "(Xero 미발견)"
        key = num_key(g["sub"][0]["addr"]) if g["sub"] else (num_key(g["ex"][0]["addr"]) if g["ex"] else "")
        gall = g["sub"]
        g["sub"] = [s for s in gall if not s.get("garden")]      # 청소/빈/정기추가 줄 먼저, 가드닝 줄은 아래에서 따로
        flags = []
        if not cl:
            flags.append("Xero 고객 미발견")
        if len(cl) > 1:
            flags.append("Xero 고객 %d건 합산" % len(cl))
        tot_s = tot_x = 0

        # ---- 정기(청소/빈)
        sm = [s for s in g["sub"] if s["cat"] == "MAIN"]; xm = [x for x in xl if x["cat"] == "MAIN"]
        xg_all = [x for x in xl if x["cat"] == "GREEN"]
        if sm and not xm and xg_all:
            xm = xg_all
        if sm and xm:
            note = []
            stxt = " ".join(((s["sched"] or "") + " " + str(s["note"] or "")).lower() for s in sm)
            if re.search(r"internal only|inside only|interior only", stxt):
                note.append("서브는 내부(Internal ONLY)만 - Xero는 전체 범위일 수 있음")
            has_bin = bool(re.search(r"\bbins?\b", stxt)); has_clean = "clean" in stxt
            if has_bin and not has_clean:
                xb = [x for x in xm if x["code"] == "bm" or "bin" in first_line(x["desc"]).lower()]
                if xb and len(xb) < len(xm):
                    xm = xb; note.append("서브는 빈 서비스만 - Xero bm/빈 라인만 비교")
            elif has_clean and not has_bin:
                xc = [x for x in xm if x["code"] != "bm"]
                if xc and len(xc) < len(xm):
                    xm = xc; note.append("서브는 청소만 - Xero 청소 라인만 비교")
            xtxt = " ".join(x["desc"].lower() for x in xm)
            if re.search(r"\bout\b", stxt) and not re.search(r"\bin\b", stxt) and re.search(r"out\s*/\s*in|in\s*/\s*out", xtxt):
                note.append("서브는 bins OUT만, Xero는 out/in - 범위 확인")
            if re.search(r"\bin\b", stxt) and not re.search(r"\bout\b", stxt) and re.search(r"out\s*/\s*in|in\s*/\s*out", xtxt):
                note.append("서브는 bins IN만, Xero는 out/in - 범위 확인")
            m_ = re.search(r"twice a week|(\d)\s*days?(?: a| per)? week|(\d)\s*days? cleaning|mon\s*-\s*fri|mon to fri", xtxt)
            if m_ and has_clean:
                sdays = len(re.findall(r"\b(mon|tue|wed|thur?|fri|sat|sun)\b", stxt))
                xd = 2 if "twice" in m_.group(0) else (int(m_.group(1) or m_.group(2)) if (m_.group(1) or m_.group(2)) else 5)
                if sdays and sdays < xd:
                    note.append("Xero 주 %d회 청소, 서브 Schedule은 %d일 - 범위 확인" % (xd, sdays))
            if sum(1 for x in xm if x["code"] == "Cleaning" and "bin" not in first_line(x["desc"]).lower()) >= 2:
                note.append("Xero Cleaning 라인 2개 이상 - 범위 확인 필요")
            elif len(xm) > len(sm) and not (has_bin and has_clean):
                note.append("Xero 정기라인 %d개 합산 - 범위 확인 필요" % len(xm))
            if any(x.get("nonmonthly") for x in xm):
                note.append("Xero 반복주기 비월간(분기 등)으로 보임 - Per Price×연간횟수로 환산")
            if xm is xg_all:
                note.append("Xero 그린빈 전용 사이트로 매칭")
            if len(sm) > 1:
                note.append("서브 라인 %d개 합산" % len(sm))
            a, b = emit_group("정기(청소/빈)", sm, xm, " | ".join(note)); tot_s += a; tot_x += b

        # ---- 그린빈
        sg = [s for s in g["sub"] if s["cat"] == "GREEN"]; xg = [x for x in xl if x["cat"] in ("GREEN", "GREEN_TXT")]
        if sg and xg:
            note = "Xero 텍스트 가격(비청구 라인)" if all(x["cat"] == "GREEN_TXT" for x in xg) else ""
            if any(x.get("onreq") for x in xg):
                note += " | Xero: 요청 시에만 청구"
            if any(s_["ps"] is None and s_["week"] is not None for s_ in sg):
                note += " | 서브 가격을 Schedule 텍스트($)에서 추출"
            gtxt = " ".join(((s_["sched"] or "") + " " + str(s_["note"] or "")).lower() for s_ in sg); gx = " ".join(x["desc"].lower() for x in xg)
            if re.search(r"\bout\b", gtxt) and not re.search(r"\bin\b", gtxt) and re.search(r"out\s*/\s*in|in\s*/\s*out", gx):
                note += " | 서브는 그린빈 OUT만, Xero는 out/in - 범위 확인"
            a, b = emit_group("그린빈", sg, xg, note.strip(" |")); tot_s += a; tot_x += b

        # ---- 정기추가 (주기 + 주제 키워드로 1:1)
        sr = [s for s in g["sub"] if s["cat"] == "RX"]; xr = [x for x in xl if x["cat"] in ("RX", "RX_TXT")]
        pairs = []
        for s in sr:
            if s["week"] is None:
                continue
            fs = sub_freq(s, T); ss_ = T.subjects(s["sched"])
            for x in xr:
                fx = T.freq_of(x["desc"], 12); sx = T.subjects(x["desc"])
                sc = len(ss_ & sx) * 2 + (3 if fs == fx else 0)
                if len(ss_ & sx) == 0 and fs != fx:
                    continue
                pairs.append((sc, s["row"], str(x["ln"]), s, x))
        pairs.sort(key=lambda p: -p[0])   # 점수 높은 순, 동점이면 서브 행 순서(안정 정렬)
        for sc, _, _, s, x in pairs:
            if s["used"] or x["used"]:
                continue
            note = []
            if sub_freq(s, T) != T.freq_of(x["desc"], 12):
                note.append("주기 불일치 (서브 %s / Xero %s)" % (first_line(s["sched"])[:25], first_line(x["desc"])[:25]))
            if x["cat"] == "RX_TXT":
                note.append("Xero 텍스트 가격(비청구 라인)")
            if x.get("onreq"):
                note.append("Xero: 요청 시에만 청구")
            if x.get("nonmonthly"):
                note.append("Xero 반복주기 비월간(분기 등)으로 보임 - Per Price×연간횟수로 환산")
            a, b = emit_group("정기추가: " + first_line(s["sched"])[:40], [s], [x], " | ".join(note)); tot_s += a; tot_x += b

        # ---- 서브에 정기 라인이 없고 주기 작업(월 1회 등)만 있는데 Xero 정기 라인이 남아 있으면 그게 곧 정기 서비스
        left_rx = [s_ for s_ in sr if not s_["used"] and s_["week"] is not None and sub_freq(s_, T) in (12, 13)]
        xm_monthly = [x for x in xm if not x["used"] and re.search(r"monthly|4 weekly", x["desc"], re.I)]
        if not sm and left_rx and xm_monthly and len(xm_monthly) == len([x for x in xm if not x["used"]]):
            a, b = emit_group("정기(월간)", left_rx, xm_monthly, "서브 월 1회 작업 = Xero 월간 정기 라인"); tot_s += a; tot_x += b

        # ---- 서브만 있음
        for s in g["sub"]:
            if s["used"]:
                continue
            reason = {"INFO": "가격 없음(참고 라인)", "MAIN": "Xero 정기 라인 없음", "GREEN": "Xero 그린빈 라인 없음", "RX": "Xero 해당 정기추가 라인 없음"}[s["cat"]]
            if s["cat"] == "INFO":
                dup = [o for o in g["sub"] if o is not s and o["used"] and o["cat"] == "MAIN"]
                if s.get("folded"):
                    reason = "%d행 Per week 사이트 합계에 포함된 줄 (참고)" % s["folded"]
                elif dup:
                    reason = "가격 없는 참고 라인 - %d행 정기 라인과 같은 사이트(중복 표기)" % dup[0]["row"]
            if s["cat"] == "RX" and any(("inc" in x["desc"].lower()) and (T.subjects(s["sched"]) & T.subjects(x["desc"])) for x in xl if x["cat"] == "MAIN"):
                reason = "Xero 정기 청소 단가에 포함(Inc.)된 것으로 보임 - 서브는 별도 청구"
            if s["week"] is None and s["cat"] != "INFO":
                cand = [x for x in xl if x["cat"] in ("RX", "RX_TXT") and not x["used"] and (T.subjects(s["sched"]) & T.subjects(x["desc"]))]
                reason = "서브 가격 없음(확인 필요)" + (" - Xero 후보: %s (%s)" % (first_line(cand[0]["desc"])[:40], parse_text_price(cand[0]["desc"], allow_bare=True) or cand[0]["pp"] or cand[0]["pm"] or "가격 없음") if cand else "")
            sub_only.append(dict(key=key, addr=s["addr"], client=label, row=s["row"], sched=s["sched"], ps=s["ps"], pw=s["pw"], week=s["week"], note=s["note"], reason=reason))

        # ---- 엑스트라 (날짜 + 종류로 매칭)
        xe = [x for x in xl if x["cat"] in ("EXTRA", "LIGHT", "CONSUM")]
        for e in g["ex"]:
            amt = e["pw"] if e["pw"] is not None else e["ps"]
            ed = (e["date"].day, e["date"].month) if e["date"] else None
            want = "CONSUM" if e["section"] == "CONSUM" else ("LIGHT" if e["section"] in LIGHT_SECTIONS else "EXTRA")
            cands = [x for x in xe if not x["exused"]]
            hit = None
            if ed:
                dm = [x for x in cands if ed in dates_in(x["desc"])]
                dm = [x for x in dm if x["cat"] == want] or [x for x in dm if x["cat"] != "CONSUM"]
                if dm:
                    hit = dm[0]
            note = ""
            if hit is None and want != "CONSUM":   # 소모품은 날짜가 맞을 때만 (월 정기 소모품 라인과 섞이지 않게)
                same = [x for x in cands if x["cat"] == want]
                if len(same) == 1:
                    hit = same[0]; note = "날짜 불일치, 유일 후보로 매칭"
            if hit:
                hit["exused"] = True
            miss = {"CONSUM": "Xero 소모품 라인 없음(날짜 매칭 안 됨)", "LIGHT": "Xero 전구 라인 없음", "EXTRA": "Xero 엑스트라 라인 없음"}[want]
            ex_rows.append(dict(key=key, addr=e["addr"], client=label, clients=e["clients"], section=e["section"], date=e["date"], row=e["row"], sched=e["sched"], note=e["note"], amt=amt,
                                xln=hit["ln"] if hit else None, xcode=hit["code"] if hit else "", xdesc=hit["desc"] if hit else "", xamt=hit["pm"] if hit else None,
                                mnote=note if hit else miss))

        # ---- 가드닝 줄 (같은 시트에 청소와 섞여 있는 경우): 남은 Xero 라인과 가드닝 매칭
        sgard = [s for s in gall if s.get("garden")]
        g["sub"] = gall
        if sgard:
            # 청소 줄이 같은 시트에 있으므로 Xero 청소(MAIN) 라인은 가드닝 후보에서 뺀다
            a, b = _match_garden(dict(sub=sgard), xl, T, key, label, emit_group, sub_only, xero_only, grp_list, allow_main=False); tot_s += a; tot_x += b
        # ---- 'Monthly Cleaning + Lawn' 처럼 서브 한 줄이 청소와 잔디를 같이 하는데 Xero 는 청소 + 가드닝 두 줄: 같은 주기의 남은 가드닝 라인을 그 그룹에 합산
        gids = {id(s_) for s_ in gall}
        for gg in grp_list:
            if not any(id(s_) in gids for s_ in gg["subs"]):
                continue
            if any(s_.get("garden") for s_ in gg["subs"]) or not re.search(r"lawn|garden|mow|hedg", " ".join(s_["sched"].lower() for s_ in gg["subs"])):
                continue
            fs = {sub_freq(s_, T) for s_ in gg["subs"]}
            for x in xl:
                if x["cat"] == "GARDEN" and not x["used"] and x["week"] is not None and visits_per_year(x["desc"], T, 12) in fs:
                    gg["xs"].append(x); gg["xw"] += x["week"]; x["used"] = True; tot_x += x["week"]
                    gg["note"] = (gg["note"] + " | " if gg["note"] else "") + "서브 한 줄(청소+잔디) = Xero 청소 + 가드닝 라인 합산"
                    xero_only[:] = [o for o in xero_only if not (o.get("cat") == "GARDEN" and o["ln"] == x["ln"] and o["client"] == x["client"])]

        # ---- Xero 만 있음
        for x in xl:
            if sgard and x["cat"] == "GARDEN":
                continue           # 가드닝 매칭에서 이미 적음
            if not x["used"] and not x["exused"] and x["cat"] != "INFO":
                reason = {"MAIN": "정기 청소/빈 (서브 인보이스에 없음)", "GREEN": "그린빈 (서브에 없음)", "GREEN_TXT": "그린빈 텍스트 (서브에 없음)", "RX": "정기추가 (서브에 없음)",
                          "RX_TXT": "정기추가 텍스트 라인 (서브에 없음)", "GARDEN": "가드닝 (다른 담당)", "CONSUM": "소모품", "EXTRA": "Xero 엑스트라 청구", "LIGHT": "전구 교체", "OTHER": "기타"}[x["cat"]]
                xero_only.append(dict(key=key, client=x["client"], ln=x["ln"], code=x["code"], desc=x["desc"], pp=x["pp"], pm=x["pm"], week=x["week"], cat=x["cat"], reason=reason))
        if g["sub"]:
            summary.append(dict(key=key, addr=g["sub"][0]["addr"], client=label, nsub=len(g["sub"]), sw=tot_s, xw=tot_x, flags=" | ".join(flags),
                                unmatched_sub=sum(1 for s in g["sub"] if not s["used"]),
                                unmatched_x=sum(1 for x in xl if not x["used"] and x["cat"] in ("MAIN", "GREEN", "RX", "GREEN_TXT", "RX_TXT"))))

    by_provider = []
    if any(s.get("provider") for s in sub):
        pv = collections.OrderedDict()
        for s in sub:
            d = pv.setdefault(s.get("provider") or "(없음)", dict(name=s.get("provider") or "(없음)", n=0, unmatched=0, sw=0.0, xw=0.0))
            d["n"] += 1
            if not s.get("used"):
                d["unmatched"] += 1
        for gg in grp_list:
            p = gg["subs"][0].get("provider") or "(없음)"
            if p in pv:
                pv[p]["sw"] += gg["sw"]; pv[p]["xw"] += gg["xw"]
        for d in pv.values():
            d["margin"] = (d["xw"] - d["sw"]) / d["xw"] if d["xw"] else None
            by_provider.append(d)
    ts = sum(s_["sw"] for s_ in summary); tx = sum(s_["xw"] for s_ in summary)
    stats = dict(sheet=sheet_name, sub_lines=len(sub), garden=garden_mode, basis="service" if garden_mode else "week", unmatched=len([o for o in sub_only if "중복 표기" not in o["reason"]]),
                 flags=sum(1 for g in grp_list if important_notes(g["note"], garden_mode)), sw=ts, xw=tx, margin=((tx - ts) / tx if tx else None),
                 extras=len(ex_rows), extras_unmatched=sum(1 for e in ex_rows if e["xln"] is None),
                 other_lines=len(other_sub), other_extras=len(other_ex), kind=layout["kind"] if layout else None,
                 skipped=len((layout or {}).get("skipped", [])), by_provider=by_provider)
    return dict(sheet=sheet_name, title=title, sub=sub, extras=extras, other_sub=other_sub, other_ex=other_ex, layout=layout, groups=groups, grp_list=grp_list,
                skipped=(layout or {}).get("skipped", []),
                xero_only=xero_only, sub_only=sub_only, ex_rows=ex_rows, summary=summary, stats=stats, T=T, garden=garden_mode)


def _match_garden(g, xl, T, key, label, emit_group, sub_only, xero_only, grp_list=None, allow_main=True):
    """가드닝 시트: 서브 라인 ↔ Xero Gardening/rxGarden 라인을 연간 횟수 + 주제 키워드로 매칭.
    - 시즌 분할 서브 라인('19/annum, Apr-Aug (Monthly)' + '19/annum, Sep-Mar (…)')은 한 단위로 합쳐 비교
    - 서브 한 줄 가격이 Xero 여러 줄(가드닝+잔디 등)을 덮으면 같은 횟수의 남은 Xero 라인을 그 그룹에 합산
    - 서브에 주기가 없으면 매칭된 Xero 라인의 주기를 서브 주당 환산에 적용"""
    W = T.R.weeks
    subs = [s for s in g["sub"] if s["week"] is not None]
    xs = [x for x in xl if x["cat"] == "GARDEN" and x["week"] is not None]
    GARDEN_WORDS = ("lawn", "mow", "hedg", "trim", "weed", "mulch", "fertil", "prun", "garden", "blow", "edge", "plant", "spray", "nature strip",
                    "outside", "external", "exterior", "path", "driveway", "leaf", "leaves")
    others = [x for x in xl if x["cat"] in ("MAIN", "RX", "RX_TXT", "GREEN_TXT") and x["week"] is not None and (allow_main or x["cat"] != "MAIN")]
    tot_s = tot_x = 0
    made = []

    # 서브 라인 단위 만들기 (시즌 분할 라인 합치기)
    units, by_n, merged = [], {}, set()
    for s in subs:
        n = split_season_annum(s["sched"])
        if n:
            by_n.setdefault(n, []).append(s)
    for n, ss in by_n.items():
        if len(ss) >= 2 and sum(visits_per_year(s["sched"], T, 52) for s in ss) == n:
            units.append(dict(subs=ss, sched=" + ".join(s["sched"] for s in ss), visits=n, known=True, split=True)); merged.update(id(s) for s in ss)
    for s in subs:
        if id(s) not in merged:
            units.append(dict(subs=[s], sched=s["sched"], visits=sub_visits(s, T, 52), known=bool(s.get("visits")) or has_freq(s["sched"]), split=False))
    units.sort(key=lambda u: u["subs"][0]["row"])

    def u_used(u):
        return any(s["used"] for s in u["subs"])

    pairs = []
    for u in units:
        vs, ss, st, known = u["visits"], T.subjects(u["sched"]), u["sched"].lower(), u["known"]
        for x in xs:
            vx = visits_per_year(x["desc"], T, 12); sx = T.subjects(x["desc"])
            sc = (3 if (known and vs == vx) else 0) + 2 * len(ss & sx)
            if known and vs in (1, 2, 4, 6) and x["code"].startswith("rxGarden"):
                sc += 1
            if sc > 0:
                pairs.append((sc, u, x))
        for x in others:
            xd = x["desc"].lower()
            gardenish = any(w in xd for w in GARDEN_WORDS)
            cleanish = ("clean" in st or "blow" in st) and x["code"] == "Cleaning"
            if x["cat"] == "MAIN" and not (gardenish or cleanish):
                continue
            vx = visits_per_year(x["desc"], T, 12); sx = T.subjects(x["desc"])
            if x["cat"] == "MAIN" and known and vs != vx:
                continue           # 매주 청소 라인(설명에 'gardening' 한마디)을 연 12회 가드닝에 붙이지 않는다
            sc = (3 if (known and vs == vx) else 0) + 2 * len(ss & sx)
            if x["cat"] != "MAIN" and vs != vx and not (ss & sx):
                continue
            if sc > 0:
                pairs.append((sc - 1, u, x))     # 가드닝 코드 라인보다 한 단계 후순위
    pairs.sort(key=lambda p: -p[0])

    def _note_for(u, x):
        """노트 항목. '!' 로 시작하는 것만 하단 4번 리스트(확인 필요)에 나온다. 나머지는 참고용."""
        note = []
        vs, vx = u["visits"], visits_per_year(x["desc"], T, 12)
        if u["known"] and vs != vx:
            note.append("!연간 횟수 불일치 (서브 %s회 / Xero %s회)" % (vs, vx))
        if x["pm"] is None and x["pp"] is None:
            note.append("Xero 청구 라인 없음 - 설명에 가격만 적혀 있음 (필요 시 별도 청구)")
        if x.get("variable"):
            note.append("Xero 'd)' 라인: 그 달 횟수만큼 회당 청구 → 회당 %.2f × 연 %s회로 환산" % (x["pp"], vx))
        if x.get("pm_inv") is not None:
            note.append("Xero 이번 달 청구액 %.2f 대신 설명의 월액 %.2f 사용 (첫 달/부분 청구)" % (x["pm_inv"], x["pm"]))
        if x["pm"] is not None and x["pp"] and vx and not x.get("nonmonthly") and not x.get("season_annual") and not x.get("variable") and not x.get("oneoff"):
            implied_pp = x["pm"] * 12 / vx            # 월 청구액으로 역산한 회당가
            if abs(implied_pp - x["pp"]) > x["pp"] * 0.1:
                note.append("!Xero 회당가 확인: 월 청구액 %.2f × 12 ÷ 연 %s회 = 회당 %.2f 인데 표시된 회당가는 %.2f" % (x["pm"], vx, implied_pp, x["pp"]))
        if x.get("oneoff"):
            note.append("Xero 일회성 청구 라인(*) 기준")
        if x.get("season_annual"):
            note.append("Xero 시즌별 단가 × 횟수 연간 합산")
        return note

    def _emit(name, u, x):
        nonlocal tot_s, tot_x
        vx = visits_per_year(x["desc"], T, 12)
        note = _note_for(u, x)
        if not u["known"]:
            for s_ in u["subs"]:
                if isinstance(s_["ps"], (int, float)):
                    s_["week"] = s_["ps"] * vx / W
            note.append("서브 Schedule에 주기 없음 → Xero 주기(연 %s회) 적용" % vx)
        if u["split"]:
            note.append("시즌 분할 라인 %d줄 합산 (연 %d회)" % (len(u["subs"]), u["visits"]))
        a, b = emit_group(name, u["subs"], [x], " | ".join(note)); tot_s += a; tot_x += b
        if grp_list:
            made.append((u, grp_list[-1]))

    for sc, u, x in pairs:
        if u_used(u) or x["used"]:
            continue
        _emit("가드닝: " + first_line(u["sched"])[:40], u, x)

    # 서브 라인이 다 매칭됐는데 같은 횟수의 Xero 가드닝 라인이 남으면 서브 한 줄 가격이 그것까지 덮는 것 → 주제가 겹치는 그룹(없으면 첫 그룹)에 합산
    left_u = [u for u in units if not u_used(u)]
    if not left_u and made:
        for x in [x for x in xs if not x["used"]]:
            vx = visits_per_year(x["desc"], T, 12); sx = T.subjects(x["desc"])
            cands = [(u, g_) for u, g_ in made if u["known"] and u["visits"] == vx]
            if not cands:
                continue
            cands.sort(key=lambda c: -len(T.subjects(c[0]["sched"]) & sx))
            u, g_ = cands[0]
            g_["xs"].append(x); g_["xw"] += x["week"]; x["used"] = True; tot_x += x["week"]
            g_["note"] = (g_["note"] + " | " if g_["note"] else "") + "같은 주기 Xero 라인 합산 (서브 1줄 = Xero %d줄)" % len(g_["xs"])
    left_x = [x for x in xs if not x["used"]]
    if left_u and left_x:
        if len(left_u) == 1 and len(left_x) == 1:
            _emit("가드닝", left_u[0], left_x[0])
        else:
            note = "!가드닝 라인 합산 비교 (서브 %d줄 / Xero %d줄) - 1:1 매칭 안 됨" % (sum(len(u["subs"]) for u in left_u), len(left_x))
            a, b = emit_group("가드닝(합산)", [s_ for u in left_u for s_ in u["subs"]], left_x, note); tot_s += a; tot_x += b
    for s in g["sub"]:
        if not s["used"]:
            if s["week"] is None:
                reason = "서브 가격 없음(확인 필요)"
            else:
                cand = [x for x in xs + others if not x["used"]]
                reason = "Xero 가드닝 라인 없음" + ((" - 주기 안 맞는 Xero 후보: " + "; ".join("L%s %s (%s)" % (x["ln"], first_line(x["desc"])[:30], xero_price_text(x)) for x in cand[:2])) if cand else "")
            sub_only.append(dict(key=key, addr=s["addr"], client=label, row=s["row"], sched=s["sched"], ps=s["ps"], pw=s["pw"], week=s["week"], note=s["note"], reason=reason))
    for x in xl:
        if x["cat"] == "GARDEN" and not x["used"]:
            xero_only.append(dict(key=key, client=x["client"], ln=x["ln"], code=x["code"], desc=x["desc"], pp=x["pp"], pm=x["pm"], week=x["week"], cat="GARDEN", reason="가드닝 (서브 인보이스에 없음)"))
    return tot_s, tot_x
