"""인재(PCW) Teamforce 변형 회귀 테스트. 가짜 데이터.

Address | Suburb | Schedule | UPDATED | 비고 | Per service | Per week | Per month 양식에
- 'Gardening (Cleaning + Gardening Sites)' / 'Gardening Only Sites' 섹션 제목 아래 가드닝 줄이 청소와 같은 시트에 있고
- 한 사이트를 요일별 여러 줄로 적되 Per week 는 첫 줄에만 사이트 합계로 적으며 (546 + 1554 = 2100)
- 'Q-…' 접두가 분기 작업, '6monthly' 처럼 붙여 쓴 주기가 있다.
2026-09-23 실제 사례: 가드닝 줄이 청소 그룹에 합산되고 Q- 줄이 매주로 계산돼 마진이 -1.6% 로 나왔다.
"""
import io

import openpyxl

from margin_engine import run

HEAD = ["Client", "reference", "line_no", "code", "description", "qty", "Per month", "Per Price", "entity"]
XERO_ROWS = [
    ("SP 100 (1 Clean St Alpha) Alpha Strata", "S4 [Month Year]", 1, "Cleaning", "Cleaning Services\nFortnightly W1 (Mon)\n\n92.00 per service", 1, 199.33, 92, "TF"),
    ("", "S4 [Month Year]", 2, "Gardening", "Gardening/Lawn maintenance\n18 visits per annum\nNov-Apr: 2 visits per month\nMay-Oct: Monthly\n\n185.00 per service", 1, 277.5, 185, "TF"),
    ("(Big Park) c/- Council", "S4 [Month Year]", 1, "Cleaning", "Cleaning Service\nMonday to Friday\nTeam 1\n\n6235.97 per month", 1, 6235.97, 6235.97, "TF"),
    ("", "S4 [Month Year]", 2, "Cleaning", "Cleaning Service\nMon, Wed, Fri\nTeam 2\n\n5833.36 per month", 1, 5833.36, 5833.36, "TF"),
    ("SP 300 (3 Scrub Ave Gamma) Gamma Strata", "S4 [Month Year]", 1, "Cleaning", "Cleaning Services\nWeekly (Friday)\n\n165.24 per week", 1, 716.04, 165.24, "TF"),
    ("", "S4 [Month Year]", 2, "rxCleaning", "d) Bi-annual floor scrubbing\n\n436.27 per service", 0.1667, 72.71, 436.27, "TF"),
]

ROWS = [  # Address | Suburb | Schedule | UPDATED | 비고 | Per service | Per week | Per month
    ("SP 100 (1 Clean St Alpha)", "Alpha", "Mon Clean W1 $60", "", "", 60, 30, 130),
    ("(Big Park)", "Beta", "Mon Clean $182", "", "Team 2", 546, 2100, 9100),
    ("(Big Park)", "Beta", "Wed Clean $182", "", "", None, None, None),
    ("(Big Park)", "Beta", "Mon Clean $310.80", "", "Team 1", 1554, None, None),
    ("(Big Park)", "Beta", "Tue Clean $310.80", "", "", None, None, None),
    ("(Big Park)", "Beta", "Q-Carpet cleaning in Chapel $600", "", "Mar, Jun, Sep, Dec", 600, None, None),
    ("SP 300 (3 Scrub Ave Gamma)", "Gamma", "Fri Clean $110", "", "", 110, 110, 476.67),
    ("SP 300 (3 Scrub Ave Gamma)", "Gamma", "6monthly floor scrubbing (Due Mar, Sep) $250", "", "", 250, None, 0),
    ("Gardening (Cleaning + Gardening Sites)", "", None, "", "", "Per service", "Per week", None),
    ("SP 100 (1 Clean St Alpha)", "Alpha", "Lawns & Gardens\n18/annum, Nov-Apr (2 visits per month), May-Oct (Monthly) $140", "", "", 140, 140 * 18 / 52, None),
]


def build_xero():
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "All Entities"
    ws.append(HEAD)
    for r in XERO_ROWS:
        ws.append(list(r))
    b = io.BytesIO(); wb.save(b); return b.getvalue()


def build_sub():
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "MASTER"
    ws.append(["14/09/26-20/09/26 Invoice 164 Tester (PCW) Week 2"])
    ws.append(["Address", "Suburb ", "Schedule", "UPDATED", "비고", "Per service", "Per week", "Per month"])
    for r in ROWS:
        ws.append(list(r))
    ws.append([]); ws.append(["Address", None, "Details", None, None, "Price"]); ws.append(["Light Extra"])
    ws.append(["SP 100 (1 Clean St Alpha)", None, "12/09 globe x2", None, None, 20])
    b = io.BytesIO(); wb.save(b); return b.getvalue()


def test_sections_site_totals_and_q_prefix():
    data, stats = run(build_xero(), build_sub(), sheets="ALL", xero_label="Xero-TPM+TF+TCCS+SOR Invoices-21-09-2026.xlsx")
    wb = openpyxl.load_workbook(io.BytesIO(data))
    ws = wb["MASTER Review"]
    hdr = [c.value for c in ws[2]]
    C = hdr.index("Xero 매칭") + 1
    st = stats[0]
    # 가드닝 섹션의 줄은 청소 그룹에 섞이지 않고 Xero Gardening 라인과 회당 비교 (185 vs 140)
    assert ws.cell(3, C).value.startswith("정기(청소/빈)") and abs(ws.cell(3, C + 4).value - 46) < 0.01 and abs(ws.cell(3, C + 5).value - 30) < 0.01
    assert ws.cell(12, C).value.startswith("가드닝") and ws.cell(12, C + 2).value == 185 and ws.cell(12, C + 3).value == 140
    # 사이트 합계: 첫 줄 Per week 2100 이 전체. 1554 줄은 참고 줄, 요일 줄도 참고 줄 → 서브 주당 2100 vs Xero (6235.97+5833.36)×12/52
    assert ws.cell(4, C).value.startswith("정기(청소/빈)") and abs(ws.cell(4, C + 5).value - 2100) < 0.01
    assert abs(ws.cell(4, C + 4).value - (6235.97 + 5833.36) * 12 / 52) < 0.05
    assert ws.cell(6, C).value == "매칭 없음" and "포함" in str(ws.cell(6, C + 1).value)
    # 'Q-' 는 분기 작업 (매주 600 이 아니라 600×4/52) - Xero 에 없으니 정기추가 미매칭
    assert ws.cell(8, C).value == "매칭 없음" and abs(ws.cell(8, C + 5).value - 600 * 4 / 52) < 0.05
    # '6monthly' = 연 2회
    assert ws.cell(10, C).value.startswith("정기추가") and abs(ws.cell(10, C + 5).value - 250 * 2 / 52) < 0.05
    assert st["sub_lines"] == 9 and st["margin"] > 0.2   # 섹션 제목 행은 줄로 세지 않음
