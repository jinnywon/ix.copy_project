"""테스트용 가짜 데이터 (실제 고객/단가 아님).

실제 파일 구조를 그대로 흉내 낸 작은 Xero 추출 파일과 서브 인보이스 파일을 만든다.
케이스마다 어떤 규칙을 검증하는지 주석에 적어 두었다. 규칙을 바꾸면 여기와 test_engine.py 의 기대값도 같이 바꿔야 한다.
"""
import datetime
import io

import openpyxl
import pytest

XERO_HDR = ["Client", "reference", "line_no", "code", "description", "qty", "Per month", "Per Price", "entity"]

# (client, ref, line_no, code, description, qty, per_month, per_price)
XERO_ROWS = [
    # SP 100: 매주 청소 + bm 별도 라인 → 서브 'Bins, Clean' 한 줄과 합산 비교. 월 빈 워시(RX)는 서브에 없음 → Xero만 있음
    ("SP 100 (1 Test St Alpha) Alpha Strata", "S1 [Month Year]", 1, "Cleaning", "Weekly Cleaning Services\nMon\n\n120/week\n520/month", 1, 520, 120),
    ("", "S1 [Month Year]", 2, "bm", "Weekly Bins Service\n\nBins out/in - Sun/Mon\n\n30/week\n130/month", 1, 130, 30),
    ("", "S1 [Month Year]", 3, "Cleaning", "Monthly Bins Wash Service\n\n60/service", 1, 60, 60),
    ("", "S1 [Month Year]", 4, "m1", "*A light tube/globe replaced\n\n31/08", 1, 23, 31),
    # SP 200: 격주 청소. 주소 표기 Road vs Rd 는 같은 이름
    ("SP 200 (1 Long Rd Beta) Beta Strata", "S1 [Month Year]", 1, "Cleaning", "Fortnightly Cleaning Services\nW1 Mon\n\n90/service=195/month", 1, 195, 90),
    # SP 300: 주소가 실제로 다름(5 vs 5-7) → C열 교체. 분기 스카이라이트 rxClean
    ("SP 300 (5-7 Short St Gamma) Gamma Strata", "S1 [Month Year]", 1, "Cleaning", "Weekly Cleaning Service\nThu\n\n100/week\n433.33/month", 1, 433.33, 100),
    ("", "S1 [Month Year]", 2, "rxClean", "Quarterly skylight clean\n\n4 visits per annum\nDue Mar Jun Sep Dec\n\n105.85 per", 0.3333, 35.28, 105.85),
    # SP 400: 그린빈이 무가격 텍스트 라인에만 있음 (요청 시)
    ("SP 400 (9 Green Ave Delta) Delta Strata", "S1 [Month Year]", 1, "Cleaning", "Weekly Cleaning Service\nWed\n\n80/week\n346.67/month", 1, 346.67, 80),
    ("", "S1 [Month Year]", 2, "", "Green bins service\nwhen 3 green bins are full\n\nBin - W1 Sun/ W2 Mon\n\n45 per", None, None, None),
    # SP 500: 서브는 일요일 빈 아웃만 → Xero bm 라인만 비교. 엑스트라(exCleaning) 날짜 매칭
    ("SP 500 (2 Sun Rd Epsilon) Epsilon Strata", "S1 [Month Year]", 1, "Cleaning", "Weekly Cleaning Services\nMon\n\n100/week\n433.33/month", 1, 433.33, 100),
    ("", "S1 [Month Year]", 2, "bm", "Weekly bins service\nBins out/in - Sun/Mon\n\n50/week\n216.67/month", 1, 216.67, 50),
    ("", "S1 [Month Year]", 3, "exCleaning", "**Extra bin room tidy-up\n\n31/08", 1, 20, 31),
    # SP 600: 분기 반복 인보이스 (Per month == Per Price) → Per Price × 4 / 52
    ("SP 600 (3 Quarter St Zeta) Zeta Strata", "S3 [Month Year]", 1, "Cleaning", "Quarterly Cleaning Services\n\n4 visits per annum\nDue Jan Apr Jul Oct\n\n400/service", 1, 400, 400),
    # SP 700: 연 1회 프레셔는 Xero 에 없음 (서브만 있음). 보류(hold) 텍스트는 후보에서 제외
    ("SP 700 (4 Hold St Eta) Eta Strata", "S1 [Month Year]", 1, "Cleaning", "Weekly Cleaning Service\nFri\n\n70/week\n303.33/month", 1, 303.33, 70),
    ("", "S1 [Month Year]", 2, "", "Quarterly carpark vacuum\n\nOn hold from Jan 2026\n\n300/service", None, None, None),
    # 가드닝만 있는 다른 고객 (이 담당자와 무관)
    ("SP 900 (1 Lawn St Theta) Theta Strata", "G2 [Month Year]", 1, "Gardening", "Monthly Gardening\n\n200/month", 1, 200, 200),
]

SUB_HDR = ["Date", "Day", "Address", "Suburb", "Schedule", "Per week", "Per Service", "NOTE"]
SUB_ROWS = [  # (Address, Suburb, Schedule, Per week, Per Service, NOTE)
    ("SP 100 (1 Test St Alpha)", "Alpha", "Bins-Sun/Mon, Clean Mon", 100, 100, None),
    ("SP 200 (1 Long Road Beta)", "Beta", "Clean W1 Mon $60", 30, 60, None),
    ("SP 300 (5 Short St Gamma)", "Gamma", "Bins-Wed/Thur, Clean", 70, 70, None),
    ("SP 300 (5 Short St Gamma)", "Gamma", "Quarterly Skylight Clean $75", 75 * 4 / 52, 75, "*3, 6, 9, 12월"),
    ("SP 400 (9 Green Ave Delta)", "Delta", "Bins-Tue/Wed, Clean", 55, 55, None),
    ("SP 400 (9 Green Ave Delta)", "Delta", "Green Bins-W1 Sun/W2 Mon $30", 15, 30, None),
    ("SP 500 (2 Sun Rd Epsilon)", "Epsilon", "Bins-Sun", 20, 20, "*Out"),
    ("SP 600 (3 Quarter St Zeta)", "Zeta", "Quarterly Cleaning $295", 295 * 4 / 52, 295, "*1, 4, 7, 10월"),
    ("SP 700 (4 Hold St Eta)", "Eta", "Clean Fri", 50, 50, None),
    ("SP 700 (4 Hold St Eta)", "Eta", "Yearly Pressure Clean $580", None, 580, "*7월"),
]
EXTRA_LIGHT = [(datetime.datetime(2026, 8, 31), "Mon", "SP 100 (1 Test St Alpha)", "Alpha", "Bins-Sun/Mon, Clean Mon", 20, None, "*Compact Fluorescent Lamp x1")]
EXTRA_OTHER = [(datetime.datetime(2026, 8, 31), "Mon", "SP 500 (2 Sun Rd Epsilon)", "Epsilon", "Rubbish tidy up", 15, 15, None)]

TEST_SHEET = "테스트(Test)"


def build_xero_bytes():
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Repeating Invoices"
    ws.append(XERO_HDR)
    for r in XERO_ROWS:
        ws.append(list(r) + ["SOR"])
    b = io.BytesIO(); wb.save(b); return b.getvalue()


def build_invoice_bytes():
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = TEST_SHEET
    ws["A1"] = "31/08/26-06/09/26 Invoice 1 테스트(Test) WEEK 2"
    ws.append(SUB_HDR)
    for addr, sub, sch, pw, ps, note in SUB_ROWS:
        ws.append([None, None, addr, sub, sch, pw, ps, note])
    ws.append([]); ws.append(["Extras Below"]); ws.append(["Light Extra"])
    for row in EXTRA_LIGHT:
        ws.append(list(row))
    ws.append(["Extra"])
    for row in EXTRA_OTHER:
        ws.append(list(row))
    ws.append(["New Job"]); ws.append([])
    ws.append([None, None, None, None, "INVOICE TOTAL", "=SUM(F3:F20)"])
    ws2 = wb.create_sheet("Machine Report"); ws2["A1"] = "skip me"
    b = io.BytesIO(); wb.save(b); return b.getvalue()


@pytest.fixture(scope="session")
def xero_bytes():
    return build_xero_bytes()


@pytest.fixture(scope="session")
def invoice_bytes():
    return build_invoice_bytes()


def sub_row(addr, sched):
    """SUB_ROWS 기준 시트 행 번호 (3행부터)."""
    for i, r in enumerate(SUB_ROWS, 3):
        if r[0] == addr and r[2] == sched:
            return i
    raise KeyError((addr, sched))


@pytest.fixture(scope="module")
def rules_extras_yes(tmp_path_factory):
    """기본 규칙 + review_extras=yes (Extras Below 아래도 비교). 기본값은 no 라 엑스트라 테스트는 이 규칙으로 돌린다."""
    from margin_engine.rules import write_default_rules
    p = write_default_rules(tmp_path_factory.mktemp("rules") / "rules.xlsx")
    wb = openpyxl.load_workbook(p); ws = wb["설정"]
    for r_ in range(2, ws.max_row + 1):
        if ws.cell(r_, 1).value == "review_extras":
            ws.cell(r_, 2).value = "yes"
    wb.save(p)
    return str(p)
