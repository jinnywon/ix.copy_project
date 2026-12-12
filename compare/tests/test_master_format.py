"""승현 MASTERFILE 양식(ENTITY | CLIENT | RATE | HOURS | DETAILS | WEEKLY | REMARKS) 회귀 테스트. 가짜 데이터."""
import io

import openpyxl
import pytest

from margin_engine import run
from margin_engine.engine import detect_format

SHEET = "2026"

XERO_ROWS = [
    ("*Alpha Tower - 1 Test St Surry Hills", "C2 [Month Year]", 1, "Cleaning", "Cleaning Services\n5 days\n\n600/week\n2600/month", 1, 2600, 600),
    ("", "C2 [Month Year]", 2, "Cleaning", "Monthly glass wash\n\n120", 1, 120, None),
    ("", "C2 [Month Year]", 3, "rxClean", "*Quaterly rooftop glass wash\nMar, Jun, Sep, Dec\n367.43", 0, None, None),
    ("", "C2 [Month Year]", 4, "exCleaning", "**BBQ clean\n\n06/09", 1, 135, 6),
    ("", "C2 [Month Year]", 5, "Consumables", "Toilet papers", 1, 49, None),
    ("SP 500 (9 Beta Rd Redfern) Beta Strata", "S4 [Month Year]", 1, "Cleaning", "Cleaning Services\nMon-Fri\n\n500/week\n2166.67/month", 1, 2166.67, 500),
    ("*Gamma Pty Ltd - 7 Gamma Ln", "C2 [Month Year]", 1, "Cleaning", "Cleaning Services\nMonthly common stairs\n\n80/month", 1, 80, None),
]


def build_master_invoice():
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = SHEET
    ws["B1"] = "INVOICE NO.:549"; ws["C1"] = "INVOICE DATE: "; ws["E1"] = "07/09/26~13/09/26"
    ws["B2"] = "승현 MASTERFILE"
    ws.append([]); ws.append(["", "ENTITY", "WEEKLY", "EXTRA", " TOTAL"]); ws.append(["", "SOR ", 1000, 100, 1100])
    for _ in range(6):
        ws.append([])
    ws.append(["ENTITY", "CLIENT", "RATE", "HOURS", "DETAILS", "WEEKLY", "REMARKS"])   # 12행 헤더
    ws.append(["SOR", "*Alpha Tower - 1 Test St Surry Hills", 30, 14, "Mon-Fri 2.8h daily", 420, None])
    ws.append(["SOR", "*Alpha Tower - 1 Test St Surry Hills", 30, 1, "Weekly B1 storeroom", 30, None])
    ws.append(["SOR", "*Alpha Tower - 1 Test St Surry Hills", None, None, "Monthly glasses - 3.00 x 4 = 120", 120 * 12 / 52, None])
    ws.append(["SOR", "*Alpha Tower - 1 Test St Surry Hills", None, None, "Quaterly rooftop glasses", None, "봉주팀"])
    ws.append(["S4", "SP 500 (9 Beta Rd) Beta Strata", 30, 12, "Mon-Fri", 360, None])
    ws.append(["SOR", "*Gamma Pty Ltd - 7 Gamma Lane", 35, 1, "Monthyl 1st Sat (common stairs)", 35 * 12 / 52, None])
    ws.append([None, "2-8 Some St Paddington", None, None, None, None, None])          # TCCS 건물 구분 행
    ws.append(["TCCS", "TENANT A - 101", 30, 2, "Weekly 2", 60, None])
    ws.append(["TPM", "TENANT B - 202", 30, 1.5, "W2 주말 1.5", 22.5, None])
    ws.append([])
    ws.append([None, "Extras Below"])
    ws.append([None, "EXTRAS - SOR", "Rate", "Hour", "Details", "Total", None])
    ws.append([None, "*Alpha Tower - 1 Test St Surry Hills", 35, 3, "6/9 BBQ ", 105, "Invoiced"])
    ws.append([None, "SUPPLY ($3 p/box)", "Rate", "Qty", "Details", "Total", None])
    ws.append([None, "*Alpha Tower - 1 Test St Surry Hills", None, None, "6/9 2ply 6boxes", 18, "Invoiced"])
    ws.append([None, "EXTRAS - TCCS ", "Rate", "Hour", "Details", "Total", None])
    ws.append([None, "TENANT A - 101", None, None, "7/9 첫 청소", 40, "c3"])
    ws.append([])
    ws.append([None, None, None, None, "WEEKLY EXTRA TOTAL", 163, "!!! Check"])
    ws2 = wb.create_sheet("2025 old"); ws2["A1"] = "old"
    ws3 = wb.create_sheet("Machine"); ws3["B2"] = "Commercial"
    b = io.BytesIO(); wb.save(b); return b.getvalue()


def build_xero():
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Repeating Invoices"
    ws.append(["Client", "reference", "line_no", "code", "description", "qty", "Per month", "Per Price", "entity"])
    for r in XERO_ROWS:
        ws.append(list(r) + ["SOR"])
    b = io.BytesIO(); wb.save(b); return b.getvalue()


@pytest.fixture(scope="module")
def out(rules_extras_yes):
    data, stats = run(build_xero(), build_master_invoice(), rules_path=rules_extras_yes, sheets="ALL", xero_label="Xero-SOR Invoices-09-09-2026.xlsx")
    return openpyxl.load_workbook(io.BytesIO(data)), stats


def test_detect_format():
    wb = openpyxl.load_workbook(io.BytesIO(build_master_invoice()), data_only=True)
    L = detect_format(wb[SHEET])
    assert L["kind"] == "master" and L["header_row"] == 12 and L["addr_col"] == 2 and L["sched_col"] == 5 and L["pw_col"] == 6
    assert detect_format(wb["2025 old"]) is None and detect_format(wb["Machine"]) is None


def test_sheets_only_detected(out):
    wb, stats = out
    assert wb.sheetnames == [SHEET + " Review", SHEET]
    assert stats[0]["kind"] == "master" and stats[0]["sub_lines"] == 6 and stats[0]["other_lines"] == 2 and stats[0]["other_extras"] == 1


def test_right_columns_start_after_used_and_header_on_row12(out):
    wb, _ = out
    ws = wb[SHEET + " Review"]
    assert ws.cell(12, 10).value == "Incorrect Address/Client name"       # J열부터 (E+5)
    assert ws.cell(12, 17).value == "Margin"
    assert ws.column_dimensions["K"].hidden and ws.column_dimensions["L"].hidden


def test_hourly_lines_grouped_as_main_and_monthly_as_rx(out):
    wb, _ = out
    ws = wb[SHEET + " Review"]
    # 13행: Alpha 정기 2줄 합산 (420+30) vs Xero 600
    assert ws.cell(13, 11).value == "정기(청소/빈)"
    assert ws.cell(13, 15).value == 600.0 and ws.cell(13, 16).value == 450.0
    assert ws.cell(14, 11).value.startswith("그룹")
    assert ws.cell(13, 14).value == 450.0 and ws.cell(14, 14).value == 30.0    # SUB Service: 시급×시간 = 주급
    # 15행: 월 유리 → 정기추가, Per Service 120 역산, Xero 120/month → 27.69/주
    assert ws.cell(15, 11).value.startswith("정기추가")
    assert ws.cell(15, 14).value == 120.0 and abs(ws.cell(15, 15).value - 120 * 12 / 52) < 0.01
    # 16행: 가격 없는 분기 유리 → 매칭 없음 + Xero 후보(텍스트 가격 367.43) 안내
    assert ws.cell(16, 11).value == "매칭 없음" and "367.43" in ws.cell(16, 12).value


def test_other_entities_marked_not_compared(out):
    wb, stats = out
    ws = wb[SHEET + " Review"]
    assert ws.cell(20, 11).value.startswith("다른 조직(TCCS)") and ws.cell(21, 11).value.startswith("다른 조직(TPM)")
    assert ws.cell(20, 16).value == 60
    assert abs(stats[0]["sw"] - (450 + 120 * 12 / 52 + 360 + 35 * 12 / 52)) < 0.01   # TCCS/TPM 제외


def test_monthly_only_site_uses_xero_main_line(out):
    wb, _ = out
    ws = wb[SHEET + " Review"]
    assert ws.cell(18, 11).value == "정기(월간)"                       # Gamma: 월 1회 작업 = 그 사이트의 정기 서비스
    assert abs(ws.cell(18, 15).value - 80 * 12 / 52) < 0.01 and abs(ws.cell(18, 16).value - 35 * 12 / 52) < 0.01


def test_address_fix_strips_xero_markers(out):
    wb, _ = out
    ws = wb[SHEET + " Review"]
    assert ws.cell(18, 2).value == "*Gamma Pty Ltd - 7 Gamma Ln"        # Lane=Ln 은 같은 이름이지만 표기는 Xero 로 (약어 목록에 lane 없음 → 교체)
    assert ws.cell(17, 2).value == "SP 500 (9 Beta Rd Redfern) Beta Strata" and ws.cell(17, 10).value == "SP 500 (9 Beta Rd) Beta Strata"


def test_extras_and_supplies(out):
    wb, _ = out
    ws = wb[SHEET + " Review"]
    rows = {ws.cell(r, 5).value: r for r in range(24, 34) if ws.cell(r, 5).value}
    bbq = rows["6/9 BBQ "]; sup = rows["6/9 2ply 6boxes"]; ten = rows["7/9 첫 청소"]
    assert ws.cell(bbq, 11).value == "엑스트라" and ws.cell(bbq, 15).value == 135 and ws.cell(bbq, 16).value == 105
    assert ws.cell(sup, 11).value == "매칭 없음" and "소모품" in ws.cell(sup, 12).value
    assert ws.cell(ten, 11).value.startswith("다른 조직(TCCS)")


def test_bottom_lists_layout(out):
    wb, _ = out
    ws = wb[SHEET + " Review"]
    texts = {r: str(ws.cell(r, 1).value or "") for r in range(30, 120)}
    r0 = next(r for r, t in texts.items() if t.startswith("0)"))
    assert ws.cell(r0 + 2, 1).value == "TCCS" and ws.cell(r0 + 2, 5).value == 60 and ws.cell(r0 + 2, 7).value == 40
    assert any(t.startswith("1)") for t in texts.values()) and any(t.startswith("5)") for t in texts.values())


def test_original_sheet_only_address_changed(out):
    wb, _ = out
    src = openpyxl.load_workbook(io.BytesIO(build_master_invoice()))[SHEET]
    o = wb[SHEET]
    diffs = [(r, c) for r in range(1, 35) for c in range(1, 8) if src.cell(r, c).value != o.cell(r, c).value]
    assert diffs == [(17, 2), (18, 2)]


def test_entity_in_xero_file_is_compared(rules_extras_yes):
    """Xero 추출 파일에 TCCS 조직 라인이 있으면 TCCS 줄도 비교하고, 없는 TPM 만 '다른 조직' 으로 뺀다. 같은 이름의 고객이 다른 조직에 있어도 섞이지 않는다."""
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Repeating Invoices"
    ws.append(["Client", "reference", "line_no", "code", "description", "qty", "Per month", "Per Price", "entity"])
    for r in XERO_ROWS:
        ws.append(list(r) + ["SOR"])
    ws.append(["TENANT A - 101", "C2 [Month Year]", 1, "Cleaning", "Weekly 2 clean\n\n80/week\n346.67/month", 1, 346.67, 80, "TCCS"])
    ws.append(["TENANT A - 101", "C2 [Month Year]", 1, "Cleaning", "Weekly clean (other org)\n\n999/week", 1, 4329, 999, "TF"])
    b = io.BytesIO(); wb.save(b)
    data, stats = run(b.getvalue(), build_master_invoice(), rules_path=rules_extras_yes, sheets="ALL")
    st = stats[0]
    assert st["sub_lines"] == 7 and st["other_lines"] == 1          # TCCS 1줄 비교에 포함, TPM 1줄만 제외
    rv = openpyxl.load_workbook(io.BytesIO(data))[SHEET + " Review"]
    row = next(r for r in range(13, 30) if rv.cell(r, 1).value == "TCCS")
    assert rv.cell(row, 13).value == 80 and abs(rv.cell(row, 17).value - (80 - 60) / 80) < 0.001   # TCCS 조직의 80/week 와 비교 (TF 의 999 아님)
