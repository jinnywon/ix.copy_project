"""Teamforce 청소 시트에 가드닝 줄이 날짜순으로 섞여 있는 파일(TF 마스터). 가짜 데이터.
2026-09-25 피드백 #4 (SP 3113): 가드닝 줄 420 이 청소 360 과 합산돼 SUB 780, 마진 -62% 로 나왔다. 가드닝 줄은 Xero Gardening 라인과 회당 비교해야 한다."""
import io

import openpyxl

from margin_engine import run

HEAD = ["Client", "reference", "line_no", "code", "description", "qty", "Per month", "Per Price", "entity"]
XERO_ROWS = [
    ("SP 3113 (72-74 Prince St Mosman) Jamesons", "S4 [Month Year]", 1, "Cleaning", "Cleaning Services\n3 times Weekly\n(Mon, Wed, Fri)\n\n480.00 per week\n2080.00 per month", 1, 2080, 480, "TF"),
    ("", "S4 [Month Year]", 2, "Gardening", "Gardening/Lawn maintenance\n\n19 visits per annum\nApr-Aug: Monthly (5 visits)\nSep-Mar: 2 visits per month (14 visits)\n\n560.00 per service", 1, 886.67, 560, "TF"),
]


def build_sub():
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Master"
    ws.append(["14/09/26-20/09/26 Invoice 162 Teamforce WEEK 2"])
    ws.append(["Date", "Day", "Address", "Suburb", "Schedule", "Per week", "Per Service", "NOTE"])
    ws.append([None, None, "SP 3113 (72-74 Prince St Mosman)", "Mosman", "Clean Mon, Wed, Fri", 360, 360, "WASH BINS (Wed)"])
    ws.append(["2026-09-16", "Wed", "SP 3113 (72-74 Prince St Mosman)", "Mosman", "19/annum, Apr-Aug (Monthly), Sep-Mar (2 visits per month)", 420, 420, "*Lawn Mowing&Gardening(21/05, 19/06, 30/07, 02/09, 16/09)"])
    b = io.BytesIO(); wb.save(b); return b.getvalue()


def build_xero():
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "All Entities"
    ws.append(HEAD)
    for r in XERO_ROWS:
        ws.append(list(r))
    b = io.BytesIO(); wb.save(b); return b.getvalue()


def test_inline_garden_line_not_added_to_cleaning():
    data, stats = run(build_xero(), build_sub(), sheets="ALL", xero_label="Xero-TPM+TF+TCCS+SOR Invoices-21-09-2026.xlsx")
    ws = openpyxl.load_workbook(io.BytesIO(data))["Master Review"]
    hdr = [c.value for c in ws[2]]
    C = hdr.index("Xero 매칭") + 1
    # 청소 줄: Xero 480/week vs 서브 360/week, 회당 480 vs 360 → 25%
    assert ws.cell(3, C).value.startswith("정기(청소/빈)")
    assert ws.cell(3, C + 2).value == 480 and ws.cell(3, C + 3).value == 360 and abs(ws.cell(3, C + 5).value - 360) < 0.01
    assert abs(ws.cell(3, C + 6).value - 0.25) < 0.001
    # 가드닝 줄: Xero Gardening 560/service vs 서브 420/service → 25%, 주당은 420×19/52
    assert ws.cell(4, C).value.startswith("가드닝") and ws.cell(4, C + 2).value == 560 and ws.cell(4, C + 3).value == 420
    assert abs(ws.cell(4, C + 5).value - 420 * 19 / 52) < 0.05
    assert stats[0]["unmatched"] == 0
