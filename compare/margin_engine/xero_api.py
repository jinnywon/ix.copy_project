"""Xero 반복 인보이스를 API 로 직접 가져와 'Xero-SOR Invoices-날짜.xlsx' 와 같은 구조의 추출 파일을 만든다.

흐름 (OAuth2 authorization code + refresh token)
  1. 관리자가 Azure 앱 설정에 XERO_CLIENT_ID / XERO_CLIENT_SECRET 을 넣는다 (코드·저장소에는 절대 넣지 않음).
  2. 화면의 "Xero 연결" 링크 → Xero 로그인/동의(조직 여러 개 선택 가능) → 앱 주소(XERO_REDIRECT_URI)로 ?code=…&state=… 로 돌아옴.
  3. code 를 토큰으로 바꾸고, 조직(tenant)마다 조직 코드(SOR/TF/TCCS/TPM)와 사용 여부를 정한 뒤 refresh token 을 DATA_DIR/xero_token.json 에 저장.
  4. 이후 "가져오기" 버튼은 refresh token 으로 access token 을 받아 사용하는 조직 전부의 RepeatingInvoices 를 읽는다.
     Xero 는 refresh 할 때마다 새 refresh token 을 주므로 매번 다시 저장한다 (60일 안 쓰면 만료).

추출 파일 구조: 시트 'All Entities'(전체) + 조직별 시트 SOR, TF, TCCS, TPM 순. 삭제(DELETED)된 반복 인보이스는 제외.
열: Client(첫 라인만) | reference | line_no | code | description | qty | Per month | Per Price | entity
소모품(Consumables) 라인과 구분선/날짜만 있는 안내 줄은 넣지 않는다.
"""
from __future__ import annotations

import base64
import collections
import datetime
import io
import json
import os
import re
import secrets
import urllib.parse
from pathlib import Path

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill

AUTH_URL = "https://login.xero.com/identity/connect/authorize"
TOKEN_URL = "https://identity.xero.com/connect/token"
CONNECTIONS_URL = "https://api.xero.com/connections"
RI_URL = "https://api.xero.com/api.xro/2.0/RepeatingInvoices"
SCOPE = "offline_access accounting.invoices.read accounting.contacts.read"
ENTITY_ORDER = ["SOR", "TF", "TCCS", "TPM"]     # 조직별 시트 순서
HEADERS = ["Client", "reference", "line_no", "code", "description", "qty", "Per month", "Per Price", "entity"]
SKIP_CODES = ("consumables", "exgardening", "excleaning")     # 추출에서 빼는 코드 (사용자 확정 2026-09-18): 소모품, 가드닝/청소 엑스트라
_SEP_RE = re.compile(r"^[\s\-=_.*#~/,\d]*$")     # '------', '0126', '01, 04 / 07' 처럼 구분선·날짜만 있는 안내 줄


def _now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# ---------------------------------------------------------------- 설정 / 저장
def data_dir() -> Path:
    """토큰 저장 폴더. Azure App Service(Linux) 는 /home 이 재시작 후에도 남는다. 로컬은 ./data (git 제외)."""
    p = os.environ.get("XERO_DATA_DIR")
    if p:
        return Path(p)
    if Path("/home").is_dir() and os.environ.get("WEBSITE_SITE_NAME"):
        return Path("/home/data")
    return Path(__file__).resolve().parent.parent / "data"


def config() -> dict:
    return dict(
        client_id=os.environ.get("XERO_CLIENT_ID", "").strip(),
        client_secret=os.environ.get("XERO_CLIENT_SECRET", "").strip(),
        redirect_uri=os.environ.get("XERO_REDIRECT_URI", "https://ix.timelesscommercial.com.au/compare/").strip(),
    )


def suggest_entity(tenant_name: str) -> str:
    """조직 이름 → 추출 파일의 entity 코드 제안 (SOR Services → SOR, Teamforce → TF, TCC… → TCCS, TPM… → TPM)."""
    n = (tenant_name or "").upper()
    for key, code in (("SOR", "SOR"), ("TEAMFORCE", "TF"), ("TEAM FORCE", "TF"), ("TCC", "TCCS"), ("COMMERCIAL CLEAN", "TCCS"), ("TPM", "TPM"), ("PROPERTY MANAGE", "TPM")):
        if key in n:
            return code
    words = re.findall(r"[A-Z0-9]+", n)
    code = ("".join(w[0] for w in words[:4]) or "ORG")[:6]
    for std in ENTITY_ORDER:
        if code.startswith(std):
            return std
    return code


class TokenStore:
    """refresh token + 조직 목록(코드·사용 여부). 파일 하나(JSON). 비밀값은 화면·로그에 절대 내보내지 않는다.
    tenants: [{tenantId, tenantName, entity, use}]"""

    def __init__(self, path: Path | None = None):
        self.path = Path(path) if path else data_dir() / "xero_token.json"

    def load(self) -> dict:
        try:
            return json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}

    def save(self, d: dict) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
        os.replace(tmp, self.path)
        try:
            os.chmod(self.path, 0o600)
        except OSError:
            pass

    def clear(self) -> None:
        try:
            self.path.unlink()
        except OSError:
            pass

    def tenants(self) -> list[dict]:
        out = []
        for t in self.load().get("tenants") or []:
            if "entity" not in t:      # 조직 하나만 저장하던 예전 형식 → 코드 제안 + 사용
                t = dict(t, entity=suggest_entity(t.get("tenantName", "")), use=True)
            sug = suggest_entity(t.get("tenantName", ""))
            if t.get("entity") not in ENTITY_ORDER and sug in ENTITY_ORDER:   # 자동 생성된 옛 코드 → 표준 코드
                t = dict(t, entity=sug)
            for std in ENTITY_ORDER:                                            # 'TPMP' → 'TPM', 'TCCSX' → 'TCCS'
                if str(t.get("entity", "")).upper().startswith(std) and t.get("entity") != std:
                    t = dict(t, entity=std)
            out.append(t)
        return out

    def active(self) -> list[dict]:
        return [t for t in self.tenants() if t.get("use") and t.get("entity")]

    def connected(self) -> bool:
        return bool(self.load().get("refresh_token") and self.active())


# ---------------------------------------------------------------- OAuth
def new_state(store: TokenStore) -> str:
    """CSRF 방지용 state. 리다이렉트 뒤에는 Streamlit 세션이 새로 열리므로 파일에 잠깐 둔다."""
    s = secrets.token_urlsafe(24)
    d = store.load(); d["pending_state"] = s; d["pending_at"] = _now()
    store.save(d)
    return s


def auth_url(cfg: dict, state: str) -> str:
    return AUTH_URL + "?" + urllib.parse.urlencode(
        dict(response_type="code", client_id=cfg["client_id"], redirect_uri=cfg["redirect_uri"], scope=SCOPE, state=state),
        quote_via=urllib.parse.quote)


def _basic(cfg: dict) -> str:
    return "Basic " + base64.b64encode(("%s:%s" % (cfg["client_id"], cfg["client_secret"])).encode()).decode()


def _post_token(cfg: dict, data: dict, session=None) -> dict:
    import requests
    s = session or requests
    r = s.post(TOKEN_URL, headers={"Authorization": _basic(cfg), "Content-Type": "application/x-www-form-urlencoded"}, data=data, timeout=30)
    if r.status_code != 200:
        raise RuntimeError("Xero 토큰 요청 실패 (%s): %s" % (r.status_code, r.text[:200]))
    return r.json()


def exchange_code(cfg: dict, code: str, session=None) -> dict:
    return _post_token(cfg, dict(grant_type="authorization_code", code=code, redirect_uri=cfg["redirect_uri"]), session)


def refresh_token(cfg: dict, refresh: str, session=None) -> dict:
    return _post_token(cfg, dict(grant_type="refresh_token", refresh_token=refresh), session)


def connections(access_token: str, session=None) -> list[dict]:
    """이 인증으로 접근 가능한 조직 목록: [{tenantId, tenantName}]"""
    import requests
    s = session or requests
    r = s.get(CONNECTIONS_URL, headers={"Authorization": "Bearer " + access_token, "Accept": "application/json"}, timeout=30)
    if r.status_code != 200:
        raise RuntimeError("Xero 조직 목록 실패 (%s): %s" % (r.status_code, r.text[:200]))
    return [dict(tenantId=c.get("tenantId"), tenantName=c.get("tenantName", "")) for c in r.json() if c.get("tenantType", "ORGANISATION") == "ORGANISATION"]


def _merge_tenants(old: list[dict], conns: list[dict]) -> list[dict]:
    """새 조직 목록에 예전 코드·사용 여부를 유지. 처음 보는 조직은 코드 제안 + 사용."""
    prev = {t.get("tenantId"): t for t in old or []}
    out = []
    for c in conns:
        p = prev.get(c["tenantId"], {})
        out.append(dict(tenantId=c["tenantId"], tenantName=c["tenantName"],
                        entity=p.get("entity") or suggest_entity(c["tenantName"]), use=p.get("use", True)))
    return out


def complete_connection(cfg: dict, store: TokenStore, code: str, state: str, session=None) -> list[dict]:
    """콜백 처리: state 확인 → 토큰 교환 → 조직 목록 저장(코드 제안). 조직 코드/사용 여부는 화면에서 확정."""
    d = store.load()
    if not d.get("pending_state") or d["pending_state"] != state:
        raise RuntimeError("state 가 맞지 않습니다. 'Xero 연결' 을 다시 눌러 주세요.")
    tok = exchange_code(cfg, code, session)
    conns = connections(tok["access_token"], session)
    tenants = _merge_tenants(d.get("tenants"), conns)
    store.save(dict(refresh_token=tok["refresh_token"], connected_at=_now(), tenants=tenants))
    return tenants


def set_tenants(store: TokenStore, tenants: list[dict]) -> None:
    d = store.load(); d["tenants"] = tenants; store.save(d)


def refresh_connections(cfg: dict, store: TokenStore, session=None) -> list[dict]:
    """조직을 새로 추가한 뒤(다시 연결) 목록만 갱신."""
    tok = access_token(cfg, store, session)
    tenants = _merge_tenants(store.tenants(), connections(tok, session))
    set_tenants(store, tenants)
    return tenants


def access_token(cfg: dict, store: TokenStore, session=None) -> str:
    """refresh token 으로 access token 을 받고, 새 refresh token 을 저장한다."""
    d = store.load()
    if not d.get("refresh_token"):
        raise RuntimeError("Xero 에 연결되어 있지 않습니다.")
    tok = refresh_token(cfg, d["refresh_token"], session)
    d["refresh_token"] = tok.get("refresh_token", d["refresh_token"]); d["refreshed_at"] = _now()
    store.save(d)
    return tok["access_token"]


def keep_alive(cfg: dict, store: TokenStore, session=None, min_hours: float = 20, now=None) -> str:
    """Xero refresh token 은 60일 안 쓰면 만료된다 → 서버가 하루 한 번 갱신해 연결을 살려 둔다 (2026-10-15, startup.sh).
    마지막 갱신이 min_hours 보다 오래됐을 때만 갱신. 결과는 짧은 상태 문자열 (비밀값 없음)."""
    d = store.load()
    if not d.get("refresh_token"):
        return "not connected"
    last = d.get("refreshed_at") or d.get("connected_at") or ""
    now = now or datetime.datetime.now(datetime.timezone.utc)
    try:
        age = (now - datetime.datetime.strptime(last, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=datetime.timezone.utc)).total_seconds() / 3600
    except ValueError:
        age = None
    if age is not None and age < min_hours:
        return "fresh (%.0fh ago)" % age
    access_token(cfg, store, session)
    return "refreshed"


# ---------------------------------------------------------------- 가져오기
def fetch_repeating_invoices(token: str, tenant_id: str, session=None) -> list[dict]:
    """판매(ACCREC) 반복 인보이스 전체. RepeatingInvoices 는 페이지 없이 한 번에 온다."""
    import requests
    s = session or requests
    r = s.get(RI_URL, headers={"Authorization": "Bearer " + token, "xero-tenant-id": tenant_id, "Accept": "application/json"}, timeout=120)
    if r.status_code != 200:
        raise RuntimeError("Xero 반복 인보이스 조회 실패 (%s): %s" % (r.status_code, r.text[:200]))
    return _live(r.json().get("RepeatingInvoices", []))


_PRICE_RE = re.compile(r"(\d[\d,]*(?:\.\d+)?)\s*(?:/|per\s*)(?:week|wk|service|visit|clean|hour|hr|each|unit|bag|carton|day)\b", re.I)
_ANNUM_RE = re.compile(r"(\d+)\s*(?:visits?|services?)?\s*(?:/|per|a)\s*(?:annum|year|yr)\b", re.I)


def per_price(desc: str, qty, line_amount, unit_amount):
    """회당(Per Price) 금액. 기존 추출 파일과 같은 뜻: 설명의 '120/week', '252.75/service', '260 per service' 가 있으면 그 값,
    'N visits per annum' 이면 월 청구액 × 12 / N, weekly/fortnightly 는 월 청구액을 주/격주로, 그 외(월간·분기·일회성)는 단가."""
    d = desc or ""
    if unit_amount in (None, "") and line_amount in (None, ""):
        return None        # 금액 없는 안내 텍스트 라인('Quarterly … 301.21 per service' 비청구 안내)은 예전 파일처럼 비워 둔다 → 엔진이 텍스트 후보로 읽음
    la = float(line_amount) if line_amount not in (None, "") else None
    found = [float(v.replace(",", "")) for v in _PRICE_RE.findall(d)]
    if found:
        # 한 라인에 회당 가격이 여러 개('463.16/service … 87.68/service' = 가드닝+잔디 합침)면, 합계가 청구액과 맞을 때만 합산
        if len(found) > 1 and la:
            m = _ANNUM_RE.search(d) or re.search(r"(\d+)\s*visits?\b", d, re.I)      # '19 Visits Garden Maintenance' 도 연간 횟수
            n = int(m.group(1)) if m and int(m.group(1)) > 0 else 12
            expect = la * 12 / n                      # 청구액으로 역산한 회당가
            for v in found:                           # 'TOTAL 550.84/service' 처럼 합계가 적혀 있으면 그것
                if v and abs(v - expect) <= v * 0.02:
                    return v
            total = sum(found)
            if abs(total - expect) <= total * 0.02:  # 합계가 없으면 부분 가격들의 합
                return round(total, 2)
        # 월간 라인에 '564.54/month + 141.14/service = 705.68/month' 처럼 월 합계가 청구액과 같으면 회당 = 월 합계
        if la and re.search(r"(\d[\d,]*(?:\.\d+)?)\s*(?:/|per\s*)month", d, re.I):
            months = [float(v.replace(",", "")) for v in re.findall(r"(\d[\d,]*(?:\.\d+)?)\s*(?:/|per\s*)month", d, re.I)]
            monthly_only = not _ANNUM_RE.search(d) and not re.search(r"weekly|fortnight|\bw[12]\b|quarter|6 monthly|2 monthly|yearly|annual", d, re.I)
            if monthly_only and any(abs(v - la) <= la * 0.02 for v in months) and found[0] < la * 0.98 and (len(months) + len(found)) >= 3:
                return round(la, 2)
        return found[0]
    m = _ANNUM_RE.search(d)
    if m and la and int(m.group(1)) > 0:
        return round(la * 12 / int(m.group(1)), 2)
    dl = d.lower()
    if la and re.search(r"\bweekly\b|\bper week\b", dl) and not re.search(r"\d\s*weekly", dl):
        return round(la * 12 / 52, 2)
    if la and "fortnight" in dl:
        return round(la * 12 / 26, 2)
    if unit_amount not in (None, "") and float(unit_amount) != 0:
        return round(float(unit_amount), 2)
    return None


def to_rows(invoices: list[dict], entity: str = "SOR") -> list[list]:
    """API 결과 → 추출 파일 행. 고객명 순, 라인 순서는 Xero 그대로. Client 는 첫 라인에만."""
    out = []
    for ri in sorted(invoices, key=lambda x: (str((x.get("Contact") or {}).get("Name", "")).lower(), x.get("Reference") or "")):
        if ri.get("Type", "ACCREC") != "ACCREC" or ri.get("Status") == "DELETED":      # 매입(ACCPAY)·삭제된 것 제외
            continue
        client = (ri.get("Contact") or {}).get("Name", "") or ""
        ref = ri.get("Reference") or ""
        first = True
        for i, li in enumerate(ri.get("LineItems") or [], 1):
            code = li.get("ItemCode") or ""
            qty = li.get("Quantity")
            la = li.get("LineAmount")
            ua = li.get("UnitAmount")
            desc = li.get("Description") or ""
            if code.lower().startswith(SKIP_CODES):
                continue
            if not code and qty in (None, 0) and la in (None, 0) and _SEP_RE.match(desc):
                continue
            pm = float(la) if la not in (None, "") and float(la) != 0 else None
            pp = per_price(desc, qty, la, ua)
            out.append([client if first else "", ref, i, code, desc, qty, pm, pp, entity])
            first = False
    return out


def build_export(invoices, entity: str = "SOR") -> bytes:
    """기존 'Xero-SOR Invoices-날짜.xlsx' 와 같은 구조의 통합 파일 (메모리).
    invoices: 반복 인보이스 목록(한 조직) 또는 [(entity, 목록), …] (여러 조직 → entity 열로 구분)."""
    if invoices and isinstance(invoices[0], tuple):
        rows = []
        for ent, inv in sorted(invoices, key=lambda t: (ENTITY_ORDER.index(t[0]) if t[0] in ENTITY_ORDER else len(ENTITY_ORDER), str(t[0]))):
            rows += to_rows(inv, ent)
    else:
        rows = to_rows(invoices, entity)
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "All Entities"
    hf = Font(name="Arial", size=10, bold=True); fill = PatternFill("solid", fgColor="DDEBF7"); f = Font(name="Arial", size=10)
    mid = Alignment(vertical="center"); cen = Alignment(horizontal="center", vertical="center"); wrap = Alignment(vertical="center", wrap_text=True)
    CENTER = {2, 3, 4, 6, 9}

    def put(ws_, rs):
        ws_.append(HEADERS)
        for c in range(1, len(HEADERS) + 1):
            ws_.cell(1, c).font = hf; ws_.cell(1, c).fill = fill; ws_.cell(1, c).alignment = cen
        start = None
        for i, r in enumerate(rs, 2):
            for c, v in enumerate(r, 1):
                cell = ws_.cell(i, c, v); cell.font = f
                if isinstance(v, str):
                    cell.data_type = "s"        # '=', '-' 로 시작하는 글도 수식이 아니라 글자로 (Excel 복구 오류 방지)
                cell.alignment = wrap if c == 5 else (cen if c in CENTER else mid)
                if c in (7, 8) and v is not None:
                    cell.number_format = "#,##0.00"
            if r[0]:                              # 새 인보이스 시작 → 이전 인보이스의 Client 셀 병합
                if start is not None and i - 1 > start:
                    ws_.merge_cells(start_row=start, start_column=1, end_row=i - 1, end_column=1)
                start = i
        if start is not None and len(rs) + 1 > start:
            ws_.merge_cells(start_row=start, start_column=1, end_row=len(rs) + 1, end_column=1)
        for col, w in zip("ABCDEFGHI", (44, 16, 8, 12, 62, 6, 11, 11, 8)):
            ws_.column_dimensions[col].width = w
        ws_.freeze_panes = "A2"

    put(ws, rows)
    # 조직(entity)별 시트 하나씩: 'Repeating Invoices'(전체) + SOR, TF, TCCS, TPM …
    ents = list(collections.OrderedDict((r[8], 1) for r in rows))
    ents.sort(key=lambda e: (ENTITY_ORDER.index(e) if e in ENTITY_ORDER else len(ENTITY_ORDER), str(e)))
    for e in ents:
        name = re.sub(r"[\[\]\*\?/\\:]", "_", str(e or "ORG"))[:31]
        if name in wb.sheetnames:
            name = (name + "_")[:31]
        put(wb.create_sheet(name), [r for r in rows if r[8] == e])
    b = io.BytesIO(); wb.save(b)
    return b.getvalue()


def export_filename(entities, today: datetime.date | None = None) -> str:
    today = today or datetime.date.today()
    if isinstance(entities, str):
        entities = [entities]
    label = "+".join(entities) if len(entities) <= 4 else "ALL"
    return "Xero-%s Invoices-%s.xlsx" % (label, today.strftime("%d-%m-%Y"))


# ---- Accounts 앱을 통해 읽기 (2026-10-19 대표 요청: "다운로드 없이, 4개 조직 항상 다") ----
# Accounts(Next.js)는 같은 컨테이너의 127.0.0.1:3100 에서 돌고 SOR/TF/TCCS/TPM 4개 조직이 전부 연결돼 있다.
# Repeating check 와 같은 저장본(10분 이내)을 /api/repeating-export 로 받는다. 로그인은 Azure Easy Auth 헤더를
# 그대로 넘긴다(Accounts 는 컨테이너 밖에서 직접 닿지 않음). 4개 중 하나라도 없으면 실패로 본다.
ACCOUNTS_URL = os.environ.get("ACCOUNTS_URL", "http://127.0.0.1:3100/accounts")
REQUIRED_ENTITIES = tuple(ENTITY_ORDER) + ("TC",)   # SOR, TF, TCCS, TPM + TC(Timeless Clean) — 항상 5개 다 (대표 2026-11-17)


def _live(invoices: list[dict]) -> list[dict]:
    return [ri for ri in invoices if ri.get("Type", "ACCREC") == "ACCREC" and ri.get("Status") != "DELETED"]


# 마지막 추출 파일을 디스크에 남긴다 (data_dir()/accounts_export.json). 화면을 열 때 이 사본이 EXPORT_KEEP_SEC 안이면
# Accounts 에 묻지 않고 바로 보여준다 (대표 2026-10-30: "저장된 게 있는데 왜 항상 로딩"). 앱이 재시작돼도 남는다.
EXPORT_KEEP_SEC = 2 * 60 * 60
REVIEW_HOUR = 12   # 매일 12시(시드니)에 읽고, 다음 12시까지 그 사본을 씁다 (대표 2026-11-17: "매일 12시, 들어가면 로딩 없이")


def last_review_slot(now=None):
    """가장 최근의 매일 12:00 (시드니) 시각 (UTC aware datetime)."""
    import datetime
    from zoneinfo import ZoneInfo
    tz = ZoneInfo("Australia/Sydney")
    now = (now or datetime.datetime.now(datetime.timezone.utc)).astimezone(tz)
    slot = now.replace(hour=REVIEW_HOUR, minute=0, second=0, microsecond=0)
    if slot > now:
        slot = (now - datetime.timedelta(days=1)).replace(hour=REVIEW_HOUR, minute=0, second=0, microsecond=0)
    return slot.astimezone(datetime.timezone.utc)


def _export_cache_path() -> Path:
    return data_dir() / "accounts_export.json"


def load_saved_export(max_age_sec=None, now=None):
    """디스크 사본 (bytes, 파일명, counts, at). 기본: Xero 읽은 시각(at)이 마지막 12시 이후이고 5개 조직이 다 있으면
    그대로(로딩 없음), 아니면 None. max_age_sec 를 주면 나이로만 본다."""
    import base64, datetime, json
    p = _export_cache_path()
    try:
        if not p.is_file():
            return None
        j = json.loads(p.read_text(encoding="utf-8"))
        at = j.get("at") or ""
        when = datetime.datetime.fromisoformat(at.replace("Z", "+00:00"))
        if when.tzinfo is None:
            when = when.replace(tzinfo=datetime.timezone.utc)
        now = now or datetime.datetime.now(datetime.timezone.utc)
        age = (now - when).total_seconds()
        if age < 0:
            return None
        if max_age_sec is not None:
            if age > max_age_sec:
                return None
        elif when < last_review_slot(now) or any(e not in (j.get("counts") or {}) for e in REQUIRED_ENTITIES):
            return None
        return base64.b64decode(j["xlsx"]), j["name"], j["counts"], at
    except Exception:
        return None


def save_export(xlsx: bytes, name: str, counts: dict, at: str) -> None:
    import base64, json
    try:
        p = _export_cache_path()
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps({"xlsx": base64.b64encode(xlsx).decode("ascii"), "name": name, "counts": counts, "at": at}), encoding="utf-8")
    except Exception:
        pass


def fetch_from_accounts(user_email: str, fresh: bool = False, session=None) -> tuple[bytes, str, dict, str]:
    """Accounts 저장본으로 추출 파일을 만든다. (bytes, 파일명, 조직별 인보이스 수, 가장 오래된 읽은 시각 ISO)."""
    import requests
    s = session or requests
    url = ACCOUNTS_URL.rstrip("/") + "/api/repeating-export" + ("?fresh=1" if fresh else "")
    r = s.get(url, headers={"X-MS-CLIENT-PRINCIPAL-NAME": user_email or "", "Accept": "application/json"}, timeout=180)
    if r.status_code != 200:
        raise RuntimeError("Accounts 에서 읽기 실패 (%s): %s" % (r.status_code, r.text[:200]))
    j = r.json()
    orgs = j.get("orgs") or {}
    missing = [e for e in REQUIRED_ENTITIES if e not in orgs]
    if missing:
        errs = "; ".join(j.get("errors") or [])
        raise RuntimeError("조직을 못 읽었습니다: %s%s" % (", ".join(missing), (" (" + errs + ")") if errs else ""))
    per = [(e, _live(orgs[e])) for e in REQUIRED_ENTITIES]
    counts = {e: len(inv) for e, inv in per}
    at = min((j.get("at") or {}).get(e) or "" for e in REQUIRED_ENTITIES)
    out = build_export(per), export_filename(list(REQUIRED_ENTITIES)), counts, at
    save_export(*out)
    return out


def fetch_export(cfg: dict, store: TokenStore, session=None) -> tuple[bytes, str, dict]:
    """사용하는 조직 전부의 반복 인보이스를 받아 추출 파일 bytes, 파일명, 조직별 인보이스 수를 돌려준다."""
    active = store.active()
    if not active:
        raise RuntimeError("사용할 조직이 없습니다. 조직 목록에서 사용 여부와 코드를 확인하세요.")
    tok = access_token(cfg, store, session)
    per = []
    counts = {}
    for t in active:
        inv = fetch_repeating_invoices(tok, t["tenantId"], session)
        per.append((t["entity"], inv)); counts[t["entity"]] = len(inv)
    ents = [t["entity"] for t in active]
    data = build_export(per if len(per) > 1 else per[0][1], ents[0])
    return data, export_filename(ents), counts
