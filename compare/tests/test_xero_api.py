"""Xero API 추출(xero_api) 테스트. 네트워크 없이 가짜 API 응답으로 검증한다."""
import io

import openpyxl
import pytest

from margin_engine import run
from margin_engine.xero_api import (TokenStore, auth_url, build_export, complete_connection, config, export_filename, fetch_export,
                                    new_state, per_price, set_tenants, suggest_entity, to_rows)

# 실제 Xero RepeatingInvoices 응답 모양의 가짜 데이터 (실제 고객 아님)
FAKE = [
    dict(Type="ACCREC", Status="AUTHORISED", Reference="S1 [Month Year]", Contact=dict(Name="SP 100 (1 Test St Alpha) Alpha Strata"),
         Schedule=dict(Period=1, Unit="MONTHLY"),
         LineItems=[
             dict(Description="Weekly Cleaning Services\nMon\n\n120/week\n520/month", Quantity=1, UnitAmount=520, LineAmount=520, ItemCode="Cleaning"),
             dict(Description="Weekly Bins Service\n\n30/week\n130/month", Quantity=1, UnitAmount=130, LineAmount=130, ItemCode="bm"),
             dict(Description="Green bins service\nwhen full\n\n45 per", Quantity=None, UnitAmount=None, LineAmount=None, ItemCode=None),
             dict(Description="*A light tube/globe replaced\n\n31/08", Quantity=1, UnitAmount=23, LineAmount=23, ItemCode="m1"),
             dict(Description="------------------------------", Quantity=None, UnitAmount=None, LineAmount=None, ItemCode=None),   # 구분선 → 제외
             dict(Description="0126", Quantity=None, UnitAmount=None, LineAmount=None, ItemCode=None),                             # 날짜만 → 제외
             dict(Description="Toilet paper", Quantity=1, UnitAmount=1.5, LineAmount=1.5, ItemCode="Consumables"),                # 소모품 → 제외
             dict(Description="*Extra hedge trim\n\n12/09", Quantity=1, UnitAmount=180, LineAmount=180, ItemCode="exGardening"),  # 엑스트라 → 제외
             dict(Description="**Extra bin room clean\n\n05/09", Quantity=1, UnitAmount=50, LineAmount=50, ItemCode="exCleaning"),
             dict(Description="=== Note: bins moved ===\nCall first", Quantity=None, UnitAmount=None, LineAmount=None, ItemCode=None),  # '=' 시작 글자
         ]),
    dict(Type="ACCREC", Status="AUTHORISED", Reference="S5 [Month Year]", Contact=dict(Name="SP 200 (2 Lawn Rd Beta) Beta Strata"),
         LineItems=[
             dict(Description="Garden maintenance\n18 visits per annum\nApr-Sep: Monthly\nOct-Mar: 2 visits per month", Quantity=1.5, UnitAmount=100, LineAmount=150, ItemCode="Gardening"),
             dict(Description="Lawn Maintenance\n\n16 visits per annum", Quantity=1, UnitAmount=266.67, LineAmount=266.67, ItemCode="Gardening"),
             dict(Description="Quarterly Trimming\n\n4 visits per annum\nDue Mar Jun Sep Dec\n\n616.46/service", Quantity=0.3333, UnitAmount=616.46, LineAmount=205.47, ItemCode="rxGarden"),
         ]),
    dict(Type="ACCREC", Status="DRAFT", Reference="S3 [Month Year]", Contact=dict(Name="SP 300 (3 Quarter St Gamma) Gamma Strata"),
         LineItems=[dict(Description="*Quarterly Garage Floor Hose Wash\n\n07/08", Quantity=1, UnitAmount=120, LineAmount=120, ItemCode="rxClean")]),
    dict(Type="ACCPAY", Status="AUTHORISED", Reference="BILL", Contact=dict(Name="Supplier"), LineItems=[dict(Description="x", Quantity=1, UnitAmount=1, LineAmount=1)]),
    dict(Type="ACCREC", Status="DELETED", Reference="S1 [Month Year]", Contact=dict(Name="SP 900 (old) Gone Strata"), LineItems=[dict(Description="Weekly clean\n\n50/week", Quantity=1, UnitAmount=216, LineAmount=216, ItemCode="Cleaning")]),
]
FAKE_TF = [
    dict(Type="ACCREC", Status="AUTHORISED", Reference="C2 [Month Year]", Contact=dict(Name="TENANT A - 101"),
         LineItems=[dict(Description="Weekly office clean\n\n60/week\n260/month", Quantity=1, UnitAmount=260, LineAmount=260, ItemCode="Cleaning")]),
]


def test_per_price_rules():
    assert per_price("Weekly Cleaning\n\n120/week\n520/month", 1, 520, 520) == 120           # 텍스트 가격 우선 (/month 는 제외)
    assert per_price("Fortnightly Cleaning (W1 Fri)\n\n48.92/Service\n106/Month", 1, 106, 106) == 48.92
    assert per_price("d) Cleaning\n260 per service", 2, 520, 260) == 260
    assert per_price("Lawn Maintenance\n\n16 visits per annum", 1, 266.67, 266.67) == 200    # 월 청구액 × 12 / 16
    assert per_price("Weekly Cleaning Service\nThur\nUnits: 12", 1, 835.38, 835.38) == round(835.38 * 12 / 52, 2)
    assert per_price("Fortnightly cleaning W2", 1, 106, 106) == round(106 * 12 / 26, 2)
    assert per_price("Monthly garden maintenance", 1, 104.21, 104.21) == 104.21               # 단가 그대로
    assert per_price("*Quarterly Garage Floor Hose Wash\n\n07/08", 1, 120, 120) == 120       # 날짜를 가격으로 읽지 않음
    assert per_price("Green bins when full\n45 per", None, None, None) is None
    assert per_price("8 weekly lawn mowing", 1, 16.25, 16.25) == 16.25                      # 'N weekly' 는 매주가 아님
    # 한 라인에 회당 가격 2개(가드닝+잔디 합쳐진 라인): 합계가 청구액(872.17 = 550.84 × 19/12)과 맞으면 합산
    assert per_price("/19 Visits Garden Maintenance\n\n463.16/service=733.34/month\n\n19 Visits Lawn mowing\n87.68/service", 1.583, 872.17, 550.84) == 550.84
    assert per_price("Winter 170/visit\nSummer 210/visit", 1, 170, 170) == 170             # 합계가 청구액과 안 맞으면 첫 값
    assert per_price("Monthly garden maintenance\n564.54/month\n\nGreen waste removal\n141.14/service\n\n705.68/month", 1, 705.68, 705.68) == 705.68   # 월간: 부분 가격 합 = 월 합계
    assert per_price("463.16/service=733.34/month\n87.68/service=138.83/month\n19 Visits per annum\nTOTAL\n550.84/service=872.17/month", 1, 872.17, 872.17) == 550.84   # 합계 줄 우선


def test_suggest_entity():
    assert suggest_entity("SOR Services Pty Ltd") == "SOR" and suggest_entity("Teamforce Cleaning Pty Ltd") == "TF"
    assert suggest_entity("TCC Services") == "TCCS" and suggest_entity("Timeless Property Management Pty Ltd") == "TPM" and suggest_entity("Other Co") == "OC" and suggest_entity("T P M Pty") == "TPM"


def test_rows_and_export_structure():
    rows = to_rows(FAKE, "SOR")
    assert len(rows) == 9 and all(r[8] == "SOR" for r in rows)                  # ACCPAY·DELETED·소모품·구분선 제외
    assert rows[0][0].startswith("SP 100") and rows[1][0] == "" and rows[0][2] == 1 and rows[1][2] == 2
    assert rows[0][6] == 520 and rows[0][7] == 120 and rows[2][5] is None and rows[2][6] is None and rows[2][7] is None
    assert [r[4][:6] for r in rows[:5]] == ["Weekly", "Weekly", "Green ", "*A lig", "=== No"] and len(rows[0]) == 9
    data = build_export(FAKE, "SOR")
    wb = openpyxl.load_workbook(io.BytesIO(data))
    assert wb.sheetnames == ["All Entities", "SOR"]
    ws = wb["All Entities"]
    assert [c.value for c in ws[1]] == ["Client", "reference", "line_no", "code", "description", "qty", "Per month", "Per Price", "entity"]
    assert ws.max_row == 10 and ws.cell(6, 5).data_type == "s" and ws.cell(6, 5).value.startswith("===")   # 수식이 아니라 글자
    assert ws.cell(3, 5).alignment.wrap_text and ws.cell(3, 3).alignment.horizontal == "center"
    merged = {str(m) for m in ws.merged_cells.ranges}
    assert "A2:A6" in merged and "A7:A9" in merged and ws.cell(2, 1).value.startswith("SP 100")   # 같은 인보이스의 Client 셀 병합
    assert export_filename("SOR", __import__("datetime").date(2026, 9, 18)) == "Xero-SOR Invoices-18-09-2026.xlsx"
    assert export_filename(["SOR", "TF", "TCCS", "TPM"], __import__("datetime").date(2026, 9, 18)) == "Xero-SOR+TF+TCCS+TPM Invoices-18-09-2026.xlsx"


def test_multi_entity_export():
    data = build_export([("TF", FAKE_TF), ("SOR", FAKE)])    # 순서는 SOR, TF, TCCS, TPM 고정
    wb = openpyxl.load_workbook(io.BytesIO(data))
    ws = wb["All Entities"]
    ents = [ws.cell(r, 9).value for r in range(2, ws.max_row + 1)]
    assert ents.count("SOR") == 9 and ents.count("TF") == 1 and wb.sheetnames == ["All Entities", "SOR", "TF"]
    assert ents[0] == "SOR" and ents[-1] == "TF"                         # All Entities 는 SOR, TF, TCCS, TPM 순
    assert wb["TF"].max_row == 2 and wb["SOR"].max_row == 10


def test_export_feeds_engine(tmp_path):
    """API 로 만든 추출 파일을 그대로 엔진에 넣어도 기존 파일과 같은 규칙으로 읽힌다."""
    from tests.conftest import build_invoice_bytes  # teamforce 가짜 인보이스 (SP 100 매주 청소+빈)
    data = build_export(FAKE, "SOR")
    out, stats = run(data, build_invoice_bytes(), sheets="ALL")
    assert stats and stats[0]["sub_lines"] > 0
    ws = openpyxl.load_workbook(io.BytesIO(out))[stats[0]["sheet"] + " Review"]
    texts = [str(ws.cell(r, 12).value or "") for r in range(3, 12)]
    assert any("120.00/week" in t for t in texts)          # 매주 라인은 /week 로 표시


class FakeSession:
    """requests 대용: 토큰 교환 / 조직 / 반복 인보이스 응답을 흉내 낸다."""
    def __init__(self):
        self.calls = []

    class R:
        def __init__(self, j, code=200):
            self._j, self.status_code, self.text = j, code, ""

        def json(self):
            return self._j

    def post(self, url, headers=None, data=None, timeout=None):
        self.calls.append(("post", url, dict(data)))
        assert headers["Authorization"].startswith("Basic ")
        if data["grant_type"] == "authorization_code":
            return self.R(dict(access_token="AT1", refresh_token="RT1"))
        assert data["refresh_token"] == "RT1"
        return self.R(dict(access_token="AT2", refresh_token="RT2"))

    def get(self, url, headers=None, timeout=None):
        self.calls.append(("get", url))
        if url.endswith("/connections"):
            return self.R([dict(tenantId="T1", tenantName="SOR Services Pty Ltd", tenantType="ORGANISATION"),
                           dict(tenantId="T2", tenantName="Teamforce Pty Ltd", tenantType="ORGANISATION"),
                           dict(tenantId="T3", tenantName="TCC Services Pty Ltd", tenantType="ORGANISATION")])
        assert headers["Authorization"] == "Bearer AT2"
        return self.R(dict(RepeatingInvoices=FAKE if headers["xero-tenant-id"] == "T1" else FAKE_TF))


def test_connect_and_fetch_flow(tmp_path, monkeypatch):
    monkeypatch.setenv("XERO_CLIENT_ID", "cid"); monkeypatch.setenv("XERO_CLIENT_SECRET", "sec")
    monkeypatch.setenv("XERO_REDIRECT_URI", "https://example.test/")
    cfg = config(); store = TokenStore(tmp_path / "tok.json"); s = FakeSession()
    state = new_state(store)
    url = auth_url(cfg, state)
    assert "client_id=cid" in url and "redirect_uri=https%3A%2F%2Fexample.test%2F" in url and "state=" + state in url
    with pytest.raises(RuntimeError):
        complete_connection(cfg, store, "code1", "wrong-state", s)
    tenants = complete_connection(cfg, store, "code1", state, s)
    assert [t["entity"] for t in tenants] == ["SOR", "TF", "TCCS"] and all(t["use"] for t in tenants) and store.connected()
    d = store.load(); assert d["refresh_token"] == "RT1" and "pending_state" not in d
    # 조직 하나는 빼고 저장
    tenants[2]["use"] = False; set_tenants(store, tenants)
    assert [t["entity"] for t in store.active()] == ["SOR", "TF"]
    data, name, counts = fetch_export(cfg, store, s)
    assert counts == {"SOR": 3, "TF": 1} and name.startswith("Xero-SOR+TF Invoices-") and store.load()["refresh_token"] == "RT2"   # refresh token 회전 저장
    wb = openpyxl.load_workbook(io.BytesIO(data)); assert wb["All Entities"].max_row == 11 and wb.sheetnames == ["All Entities", "SOR", "TF"]
    store.clear(); assert not store.connected()


def test_keep_alive_refreshes_once_a_day(tmp_path, monkeypatch):
    import datetime as dt
    from margin_engine.xero_api import keep_alive
    monkeypatch.setenv("XERO_CLIENT_ID", "cid"); monkeypatch.setenv("XERO_CLIENT_SECRET", "sec")
    cfg = config(); store = TokenStore(tmp_path / "tok.json"); s = FakeSession()
    assert keep_alive(cfg, store, s) == "not connected"
    store.save(dict(refresh_token="RT1", refreshed_at="2026-10-14T00:00:00Z"))
    now = dt.datetime(2026, 10, 14, 10, tzinfo=dt.timezone.utc)
    assert keep_alive(cfg, store, s, now=now).startswith("fresh") and not s.calls      # 10 hours: left alone
    now = dt.datetime(2026, 10, 15, 1, tzinfo=dt.timezone.utc)
    assert keep_alive(cfg, store, s, now=now) == "refreshed" and store.load()["refresh_token"] == "RT2"


class _Resp:
    def __init__(self, status, body):
        self.status_code, self._body, self.text = status, body, str(body)

    def json(self):
        return self._body


class _AccountsSession:
    def __init__(self, body, status=200):
        self.body, self.status, self.calls = body, status, []

    def get(self, url, headers=None, timeout=None):
        self.calls.append((url, headers))
        return _Resp(self.status, self.body)


def test_fetch_from_accounts_all_five():
    from margin_engine.xero_api import fetch_from_accounts
    body = dict(orgs=dict(SOR=FAKE, TF=FAKE_TF, TCCS=[], TPM=FAKE_TF, TC=[]), errors=[],
                at=dict(SOR="2026-10-19T01:02:00.000Z", TF="2026-10-19T00:58:00.000Z", TCCS="2026-10-19T01:00:00.000Z", TPM="2026-10-19T01:01:00.000Z", TC="2026-10-19T01:03:00.000Z"))
    s = _AccountsSession(body)
    data, name, counts, at = fetch_from_accounts("staff@example.test", fresh=True, session=s)
    url, headers = s.calls[0]
    assert url.endswith("/accounts/api/repeating-export?fresh=1") and headers["X-MS-CLIENT-PRINCIPAL-NAME"] == "staff@example.test"
    assert counts == {"SOR": 3, "TF": 1, "TCCS": 0, "TPM": 1, "TC": 0}       # ACCPAY / DELETED 제외
    assert name.startswith("Xero-ALL Invoices-") and at == "2026-10-19T00:58:00.000Z"
    wb = openpyxl.load_workbook(io.BytesIO(data))
    assert wb.sheetnames == ["All Entities", "SOR", "TF", "TPM"]


def test_fetch_from_accounts_needs_all_four():
    from margin_engine.xero_api import fetch_from_accounts
    s = _AccountsSession(dict(orgs=dict(SOR=FAKE, TF=FAKE_TF, TCCS=[]), errors=["TPM: Xero 429"], at={}))
    with pytest.raises(RuntimeError, match="TPM"):
        fetch_from_accounts("a@b", session=s)
    with pytest.raises(RuntimeError, match="401"):
        fetch_from_accounts("a@b", session=_AccountsSession(dict(error="Not signed in"), status=401))
