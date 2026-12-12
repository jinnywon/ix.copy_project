"""사재익(MyRock) 마스터 양식 회귀 테스트. 가짜 데이터.

한 시트에 전 사이트가 들어 있고 행마다 서비스 한 줄: Group | SP Address | Provider | Freq | Item | Schedule | … | Per Service | Confirm Price | Note | Per Week | Per Month.
Freq 코드가 주기(01 W / 02 F1 / 03 F2 / 04 M[-Q,6M,Y] / 05 G - N)이고, 95 NEW·98 HOLD·99 TTT 그룹과 가격 0 줄(건별 청구)은 이번 인보이스에 청구가 없다.
"""
import io

import openpyxl

from margin_engine import run
from margin_engine.engine import detect_format, myrock_visits

HEAD = ["Client", "reference", "line_no", "code", "description", "qty", "Per month", "Per Price", "entity"]
XERO_ROWS = [
    ("SP 100 (1 Clean St Alpha) Alpha Strata", "S3 [Month Year]", 1, "Cleaning", "Weekly Cleaning Tue\n\n120/week", 1, 520, 120, "SOR"),
    ("", "S3 [Month Year]", 2, "bm", "Weekly Bins service\nBins out/in - Mon/Tue\n\n40/week", 1, 173.33, 40, "SOR"),
    ("", "S3 [Month Year]", 3, "Gardening", "Gardening/Lawn maintenance\n12 visits per annum\n\n150 per service", 1, 150, 150, "SOR"),
    ("SP 200 (2 Combo Rd Beta) Beta Strata", "S3 [Month Year]", 1, "Cleaning", "Monthly Cleaning\n\n80/month", 1, 80, 80, "SOR"),
    ("", "S3 [Month Year]", 2, "Gardening", "Monthly Lawn mowing\n\n70 per service", 1, 70, 70, "SOR"),
    ("SP 300 (3 Quarter Ave Gamma) Gamma Strata", "S3 [Month Year]", 1, "Cleaning", "Fortnightly Cleaning W2\n\n90 per service", 1, 195, 90, "SOR"),
    ("", "S3 [Month Year]", 2, "rxCleaning", "Quarterly Pressure Cleaning\n\n400 per service", 0.3333, 133.32, 400, "SOR"),
    ("SP 400 (4 Team St Delta) Delta Strata", "TF [Month Year]", 1, "Cleaning", "Weekly Cleaning\n\n100/week", 1, 433.33, 100, "TF"),
]

ROWS = [  # Group | SP Address | Provider | Freq | Item | Schedule | SvcDay | Due | Comp | Last | Insp | Per Service | Confirm | Note | Per Week | Per Month
    ("01 - AAA", "SP 100 (1 Clean St Alpha)", "Abinash", "01 - W(1-7)", "Weekly Cleaning", "Weekly Cleaning - TUE", "", "", "", "", "", 80, 80, "", 80, 346.67),
    ("01 - AAA", "SP 100 (1 Clean St Alpha)", "Abinash", "01 - W(1-7)", "Weekly Bin Service", "Bins out/in: Mon/Tue", "", "", "", "", "", 30, 30, "", 30, 130),
    ("01 - AAA", "SP 100 (1 Clean St Alpha)", "송재홍", "05 - G - 12", "Gardening 12 x p.a.", "Gardening 12 x p.a. (incl. lawn)", "", "", "", "", "", 100, 23.08, "", 23.08, 100),
    ("01 - AAA", "SP 200 (2 Combo Rd Beta)", "Arjun", "04 - M", "Monthly Cleaning + Lawn", "Monthly Cleaning + Lawn", "", "", "", "", "", 110, 25.38, "", 25.38, 110),
    ("02 - JMC", "SP 300 (3 Quarter Ave Gamma)", "Arjun", "03 - F2", "Fortnightly Cleaning", "Fortnightly Cleaning W2 Fri", "", "", "", "", "", 60, 30, "", 30, 130),
    ("02 - JMC", "SP 300 (3 Quarter Ave Gamma)", "Arjun", "04 - M - Q", "Quarterly Pressure", "Quarterly Pressure (3 6 9 12)", "", "", "", "", "", 0, 0, "Charged per job", 0, 0),
    ("01 - AAA", "SP 400 (4 Team St Delta)", "Abinash", "01 - W(1-7)", "Weekly Cleaning", "Weekly Cleaning", "", "", "", "", "", 70, 70, "", 70, 303.33),
    ("95 - NEW", "SP 500 (5 New St Eps)", "Abinash", "01 - W(1-7)", "Weekly Cleaning", "Weekly Cleaning", "", "", "", "", "", 0, 0, "시작일 확인중", 90, 390),
    ("99 - TTT", "SP 600 (6 Gone St Zeta)", "Abinash", "99 - Terminated", "Weekly Cleaning", "Weekly Cleaning", "", "", "", "", "", 50, 0, "Terminated from 01/09/2026", 0, 0),
]


def build_xero():
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "All Entities"
    ws.append(HEAD)
    for r in XERO_ROWS:
        ws.append(list(r))
    b = io.BytesIO(); wb.save(b); return b.getvalue()


def build_sub():
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Master"
    ws.append(["Subtotal", 12345])
    ws.append(["Group", "SP Address", "Provider", "Freq", "Item", "Schedule", "Svc Day", "Due Date", "Comp Date", "Last Date", "Insp Date",
               "Per Service", "Confirm Price", "Note", "Per Week", "Per Month"])
    for r in ROWS:
        ws.append(list(r))
    ex = wb.create_sheet("Extra")
    ex.append(["Price Charged Total", 100]); ex.append(["Group", "Job Type", "Check", "Admin", "Provider", "Provider Name", "Site Address", "Schedule", "Completion Date", "Price Charged", "Note"])
    ex.append(["01 - AAA", "extra work", "", "Yes", "Yes", "Abinash", "1 Clean St Alpha", "Quarterly trim", "2026-09-22", 60, "Charged per job"])
    b = io.BytesIO(); wb.save(b); return b.getvalue()


def test_freq_codes():
    assert myrock_visits("01 - W(1-7)", "Weekly Cleaning") == (52, False, False)
    assert myrock_visits("03 - F2", "Fortnightly Cleaning")[0] == 26
    assert myrock_visits("03 - 3 weekly", "3 Weekly Cleaning")[0] == 17
    assert myrock_visits("04 - M", "Monthly Cleaning")[0] == 12
    assert myrock_visits("04 - M - Q", "Quarterly Pressure")[0] == 4
    assert myrock_visits("04 - M - 6M", "6 Monthly Pressure")[0] == 2
    assert myrock_visits("04 - M - Y", "Yearly Pressure")[0] == 1
    assert myrock_visits("05 - G - 18", "Gardening 18 x p.a.") == (18, True, False)
    assert myrock_visits("05 - G", "Gardening 5 x p.a.") == (5, True, False)
    assert myrock_visits("04 - M - On request", "Wall mark cleaning as required")[2] is True
    assert myrock_visits("03 - F2", "Fortnightly Lawns & Gardens")[1] is True


def test_detect():
    wb = openpyxl.load_workbook(io.BytesIO(build_sub()), data_only=True)
    L = detect_format(wb["Master"])
    assert L["kind"] == "myrock" and L["addr_col"] == 2 and L["sched_col"] == 5 and L["ps_col"] == 12 and L["pw_col"] == 15 and L["freq_col"] == 4
    assert detect_format(wb["Extra"]) is None


def test_compare():
    data, stats = run(build_xero(), build_sub(), sheets="ALL", xero_label="Xero-TPM+TF+TCCS+SOR Invoices-21-09-2026.xlsx")
    wb = openpyxl.load_workbook(io.BytesIO(data))
    assert wb.sheetnames == ["요약", "Master Review", "Master"]
    st = stats[0]
    assert st["sub_lines"] == 6 and st["skipped"] == 3 and st["unmatched"] == 0
    ws = wb["Master Review"]
    hdr = [c.value for c in ws[2]]
    C = hdr.index("Xero 매칭") + 1          # 결과 열은 원본 16열 다음(Q)부터
    assert C == 18
    # 청소 + 빈 두 줄 → Xero Cleaning + bm 합산 (주당 160 vs 110)
    assert ws.cell(3, C).value.startswith("정기(청소/빈)") and ws.cell(4, C).value.startswith("그룹")
    assert abs(ws.cell(3, C + 4).value - 160) < 0.01 and abs(ws.cell(3, C + 5).value - 110) < 0.01
    # 같은 사이트의 가드닝 줄은 Xero Gardening 라인과 회당 비교 (150 vs 100)
    assert ws.cell(5, C).value.startswith("가드닝") and ws.cell(5, C + 2).value == 150 and ws.cell(5, C + 3).value == 100
    # '청소 + 잔디' 한 줄 = Xero 청소 + 가드닝 두 줄 합산 (월 150 → 주당 34.62)
    assert "L1" in ws.cell(6, C + 1).value and "L2" in ws.cell(6, C + 1).value and abs(ws.cell(6, C + 4).value - 150 * 12 / 52) < 0.05
    # 건별 청구(가격 0)·NEW·종료 줄은 회색 '비교 제외'
    for r in (8, 10, 11):
        assert ws.cell(r, C).value == "비교 제외", (r, ws.cell(r, C).value)
    assert "건별" in ws.cell(8, C + 1).value and "신규" in ws.cell(10, C + 1).value and "종료" in ws.cell(11, C + 1).value
    # SOR 파일에 없고 TF 에만 있는 사이트는 TF 와 비교
    assert ws.cell(9, C).value.startswith("정기(청소/빈)") and abs(ws.cell(9, C + 4).value - 100) < 0.01
    # 작업자별 요약
    sm = wb["요약"]
    names = [str(sm.cell(r, 1).value or "") for r in range(1, 8)]
    assert any("Abinash" in n for n in names) and any("송재홍" in n for n in names) and any("Arjun" in n for n in names)
    assert sum(p["n"] for p in st["by_provider"]) == 6 and {p["name"] for p in st["by_provider"]} == {"Abinash", "송재홍", "Arjun"}
