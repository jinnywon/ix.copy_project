"""엔진 회귀 테스트.

여기 기대값은 지금까지 확정된 규칙을 숫자로 못 박은 것이다.
규칙을 일부러 바꾸는 PR 이 아니라면 이 테스트가 깨지면 안 된다.
"""
import io

import openpyxl
import pytest

from margin_engine import load_rules, run
from tests.conftest import TEST_SHEET, sub_row

COL = dict(J=10, K=11, L=12, M=13, N=14, O=15, P=16, Q=17)  # J Incorrect Address | K 매칭 | L Xero 라인 | M Per Service | N SUB Service | O XERO WEEK | P SUB WEEK | Q Margin


@pytest.fixture(scope="module")
def result(xero_bytes, invoice_bytes, rules_extras_yes):
    data, stats = run(xero_bytes, invoice_bytes, rules_path=rules_extras_yes, sheets="ALL", xero_label="Xero-SOR Invoices-09-09-2026.xlsx")
    wb = openpyxl.load_workbook(io.BytesIO(data))
    return wb, stats


def test_extras_not_reviewed_by_default(xero_bytes, invoice_bytes):
    """기본 설정(review_extras=no): Extras Below 아래 행은 오른쪽 열에 아무것도 안 쓰고 통계에도 안 잡힌다."""
    data, stats = run(xero_bytes, invoice_bytes, sheets=TEST_SHEET)
    ws = openpyxl.load_workbook(io.BytesIO(data))[TEST_SHEET + " Review"]
    assert stats[0]["extras"] == 0 and stats[0]["extras_unmatched"] == 0
    ex_rows = [r for r in range(1, 60) if "Extras Below" in (str(ws.cell(r, 1).value or "") + str(ws.cell(r, 3).value or ""))]
    assert ex_rows
    for r in range(ex_rows[0], ex_rows[0] + 12):
        assert all(ws.cell(r, c).value in (None, "") for c in range(COL["J"], COL["Q"] + 1))


def cell(wb, row, col):
    return wb[TEST_SHEET + " Review"].cell(row, COL[col]).value


def test_sheets_and_skip(result):
    wb, stats = result
    assert wb.sheetnames == [TEST_SHEET + " Review", TEST_SHEET]   # Machine Report 는 제외, 시트 1개면 요약 없음
    assert stats[0]["sheet"] == TEST_SHEET and stats[0]["sub_lines"] == 10


def test_weekly_clean_plus_bins_grouped(result):
    wb, _ = result
    r = sub_row("SP 100 (1 Test St Alpha)", "Bins-Sun/Mon, Clean Mon")
    assert cell(wb, r, "K") == "정기(청소/빈)"
    assert cell(wb, r, "O") == 150.0 and cell(wb, r, "P") == 100.0          # Xero 120 + 30 vs 서브 100
    assert cell(wb, r, "M") == 150.0 and cell(wb, r, "N") == 100.0          # 둘 다 매주라 per service 합산
    assert abs(cell(wb, r, "Q") - (50 / 150)) < 1e-4
    assert "120.00/week" in cell(wb, r, "L") and "30.00/week" in cell(wb, r, "L")


def test_fortnightly_and_abbreviation_same_name(result):
    wb, _ = result
    r = sub_row("SP 200 (1 Long Road Beta)", "Clean W1 Mon $60")
    assert cell(wb, r, "J") in ("", None)                                  # Road = Rd → 같은 이름, 수정 없음
    assert wb[TEST_SHEET].cell(r, 3).value == "SP 200 (1 Long Road Beta)"
    assert cell(wb, r, "O") == 45.0 and cell(wb, r, "P") == 30.0            # 90/service 격주 → 45/주
    assert cell(wb, r, "M") == 90.0 and cell(wb, r, "N") == 60.0
    assert "90.00/service" in cell(wb, r, "L") and "(격주)" not in cell(wb, r, "L")


def test_address_replaced_and_original_kept(result):
    wb, stats = result
    r = sub_row("SP 300 (5 Short St Gamma)", "Bins-Wed/Thur, Clean")
    for sh in (TEST_SHEET + " Review", TEST_SHEET):
        assert wb[sh].cell(r, 3).value == "SP 300 (5-7 Short St Gamma)"     # ')' 까지만, 매니저명 제외
    assert cell(wb, r, "J") == "SP 300 (5 Short St Gamma)"
    assert wb[TEST_SHEET + " Review"].cell(2, COL["J"]).value == "Incorrect Address/Client name"
    assert stats[0]["name_fix"] == 2                                       # SP 300 행 2개 모두 수정


def test_quarterly_rx_per_service(result):
    wb, _ = result
    r = sub_row("SP 300 (5 Short St Gamma)", "Quarterly Skylight Clean $75")
    assert cell(wb, r, "K").startswith("정기추가")
    assert cell(wb, r, "M") == 105.85 and cell(wb, r, "N") == 75.0
    assert abs(cell(wb, r, "O") - 35.28 * 12 / 52) < 0.01 and abs(cell(wb, r, "P") - 75 * 4 / 52) < 0.01
    assert "105.85/service" in cell(wb, r, "L") and "4 visits per annum" in cell(wb, r, "L")


def test_green_bins_from_text_line(result):
    wb, _ = result
    r = sub_row("SP 400 (9 Green Ave Delta)", "Green Bins-W1 Sun/W2 Mon $30")
    assert cell(wb, r, "K") == "그린빈"
    assert cell(wb, r, "M") == 45.0 and cell(wb, r, "N") == 30.0
    assert abs(cell(wb, r, "O") - 45 * 26 / 52) < 0.01 and cell(wb, r, "P") == 15.0


def test_bins_only_uses_bm_line_only(result):
    wb, _ = result
    r = sub_row("SP 500 (2 Sun Rd Epsilon)", "Bins-Sun")
    assert cell(wb, r, "O") == 50.0 and cell(wb, r, "P") == 20.0            # Cleaning 100 은 제외
    assert "50.00/week" in cell(wb, r, "L") and "100.00/week" not in cell(wb, r, "L")


def test_non_monthly_repeating_invoice(result):
    wb, _ = result
    r = sub_row("SP 600 (3 Quarter St Zeta)", "Quarterly Cleaning $295")
    assert abs(cell(wb, r, "O") - 400 * 4 / 52) < 0.01                      # Per month == Per Price → 회당 × 4
    assert abs(cell(wb, r, "P") - 295 * 4 / 52) < 0.01


def test_sub_only_and_hold_excluded(result):
    wb, stats = result
    r = sub_row("SP 700 (4 Hold St Eta)", "Yearly Pressure Clean $580")
    assert cell(wb, r, "K") == "매칭 없음" and "정기추가" in cell(wb, r, "L")
    assert stats[0]["unmatched"] == 1
    ws = wb[TEST_SHEET + " Review"]
    texts = [str(ws.cell(r_, 5).value or "") for r_ in range(1, ws.max_row + 1)]
    assert not any("On hold" in t for t in texts)                            # 보류 항목은 후보/리스트에 없음


def test_extras_matched(result):
    wb, stats = result
    ws = wb[TEST_SHEET + " Review"]
    # 엑스트라 행 찾기: K열이 '엑스트라'
    ex = [r_ for r_ in range(3, 40) if ws.cell(r_, COL["K"]).value == "엑스트라"]
    assert len(ex) == 2 and stats[0]["extras_unmatched"] == 0
    vals = sorted((ws.cell(r_, COL["O"]).value, ws.cell(r_, COL["P"]).value) for r_ in ex)
    assert vals == [(20, 15), (23, 20)]


def test_xero_only_list_excludes_gardening_and_includes_rx(result):
    wb, _ = result
    ws = wb[TEST_SHEET + " Review"]
    texts = [" ".join(str(ws.cell(r_, c).value or "") for c in range(1, 10)) for r_ in range(1, ws.max_row + 1)]
    assert any("Monthly Bins Wash Service" in t and "60.00/service" in t for t in texts)   # SP 100 의 월 빈 워시 → 3-c
    assert not any("3-g)" in t or "가드닝" in t for t in texts)                            # 가드닝 섹션 없음
    assert not any("Theta" in t for t in texts)                                          # 무관한 고객은 안 나옴


def test_columns_collapsed_and_margin_rules(result):
    wb, _ = result
    ws = wb[TEST_SHEET + " Review"]
    assert ws.column_dimensions["K"].hidden and ws.column_dimensions["L"].hidden
    assert [ws.cell(2, c).value for c in range(10, 18)] == ["Incorrect Address/Client name", "Xero 매칭", "Xero 라인 (코드 | 설명 | Xero 단가)", "Per Service", "SUB Service", "XERO WEEK", "SUB WEEK", "Margin"]
    ranges = [str(cf.sqref) for cf in ws.conditional_formatting]
    assert any(r_.startswith("Q3:Q") for r_ in ranges)
    assert "25%" in ws.cell(1, 10).value and "50%" in ws.cell(1, 10).value


def test_rules_override(tmp_path, xero_bytes, invoice_bytes):
    """rules.xlsx 의 설정 시트에서 margin 기준을 바꾸면 범례 문구가 바뀐다."""
    from margin_engine.rules import write_default_rules
    p = write_default_rules(tmp_path / "rules.xlsx")
    wb = openpyxl.load_workbook(p); ws = wb["설정"]
    for r_ in range(2, ws.max_row + 1):
        if ws.cell(r_, 1).value == "margin_low":
            ws.cell(r_, 2).value = 0.30
    wb.save(p)
    R = load_rules(p)
    assert R.margin("margin_low") == 0.30 and R.source.endswith("rules.xlsx")
    data, _ = run(xero_bytes, invoice_bytes, rules_path=p, sheets=TEST_SHEET)
    out = openpyxl.load_workbook(io.BytesIO(data))
    assert "30% 미만" in out[TEST_SHEET + " Review"].cell(1, 10).value


def test_original_sheet_untouched_except_address(result, invoice_bytes):
    wb, _ = result
    src = openpyxl.load_workbook(io.BytesIO(invoice_bytes))[TEST_SHEET]
    out = wb[TEST_SHEET]
    diffs = [(r_, c) for r_ in range(1, 25) for c in range(1, 10) if src.cell(r_, c).value != out.cell(r_, c).value]
    assert diffs == [(sub_row("SP 300 (5 Short St Gamma)", "Bins-Wed/Thur, Clean"), 3), (sub_row("SP 300 (5 Short St Gamma)", "Quarterly Skylight Clean $75"), 3)]
