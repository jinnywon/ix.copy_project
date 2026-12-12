"""Full Gardening 시트(담당자별 섹션, Address | Suburb | Schedule | Charge this week | Per Service | Original dates) 회귀 테스트. 가짜 데이터."""
import io

import openpyxl
import pytest

from margin_engine import run
from margin_engine.engine import detect_format

SHEET = "Full Gardening"

XERO_ROWS = [
    ("SP 100 (1 Lawn St Alpha) Alpha Strata", "S5 [Month Year]", 1, "Cleaning", "Weekly Cleaning\n\n100/week\n433.33/month", 1, 433.33, 100),
    ("", "S5 [Month Year]", 2, "Gardening", "Gardening/Lawn maintenance\n\n21 visits per annum\nMay to Aug – Monthly (4 visits)\nSep to Apr – Fortnightly (17 visits)\n\n252.75/service\n442.30/month", 1, 442.3, 252.75),
    ("SP 200 (2 Hedge Rd Beta) Beta Strata", "S5 [Month Year]", 1, "Gardening", "Monthly Weeding and Garden Bed Tidy Up\n\n267.41/service", 1, 267.41, 267.41),
    ("", "S5 [Month Year]", 2, "rxGarden", "Quarterly Trimming\n\n4 visits per annum\nDue Mar Jun Sep Dec\n\n616.46/service", 0.3333, 205.47, 616.46),
    ("SP 300 (3 Mulch Ave Gamma) Gamma Strata", "S5 [Month Year]", 1, "Gardening", "Monthly gardening\n\n150/month", 1, 150, 150),
    ("", "S5 [Month Year]", 2, "rxGarden", "Annually Mulching (loose-leaf woodchip)\n\n1200/service", 0, None, None),
    # 시즌별 단가가 따로 있는 라인 (Per month 는 이번 달 시즌 금액)
    ("SP 400 (4 Split Rd Delta) Delta Strata", "S5 [Month Year]", 1, "Gardening", "d) Garden Maintenance\nSep-Mar: 2 visits per month\n152.99 per visit\n\nApr-Aug: Monthly\n240.40 per visit", 1, 240.4, 240.4),
    # 같은 횟수의 가드닝 라인 2줄 (서브는 한 줄 가격)
    ("SP 500 (5 Combo St Eps) Eps Strata", "S5 [Month Year]", 1, "Gardening", "Garden maintenance l\n21 visits per annum\nMay - Aug: Monthly (4 visits)\nSep - April: Fortnightly (17 visits)\n\n217.42/service", 1.75, 380.49, 217.42),
    ("", "S5 [Month Year]", 2, "Gardening", "Extra garden work\npart of general gardening, weeding & drain cleaning\n\n21 visits per annum\n\n48.40/service", 1.75, 84.7, 48.4),
    # '*' 일회성 청구 라인: Per Price 열이 날짜(07/08 → 7) 로 잘못 들어감
    ("SP 600 (6 Star Ave Zeta) Zeta Strata", "S5 [Month Year]", 1, "rxClean", "*Quarterly Garage Floor Hose Wash\n\n07/08", 1, 120, 7),
    # 첫 줄이 주소인 2개월 주기 반복 인보이스 (Per month == Per Price = 회당 금액)
    ("SP 700 (7 Two St Eta) Eta Strata", "S5 [Month Year]", 1, "Gardening", "7 Two St Eta\n\n2 Monthly Gardening Services\nOdd month\n\n669.50 per", 1, 669.5, 669.5),
    # 서브 Schedule 에 주기가 없는 경우
    ("SP 800 (8 Free Rd Theta) Theta Strata", "S5 [Month Year]", 1, "Gardening", "Monthly Gardening services\nFirst Wed of every month\n\n104.76/service", 1, 104.76, 104.76),
    # 'd)' 라인: 고정 월액이 아니라 그 달 횟수(qty)만큼 회당 청구. Per month(=이번 달 qty 1 × 214.72)는 무시하고 회당 × 연 20회
    ("SP 900 (9 Var St Iota) Iota Strata", "S5 [Month Year]", 1, "Gardening", "d) Garden maintenance ll\n\n20 visits/annum\nMay - Aug: Monthly (4 visits)\nSep - Apr: 2 visits/month (16 visits)\n\n214.72 per service", 1, 214.72, 214.72),
    ("", "S5 [Month Year]", 2, "Cleaning", "d) Carpark blow cleaning ll\nFortnightly W2 Thursday\n\n226.01 per service\n\n*3 visits in Oct 26", 1, 226.01, 226.01),
    # 첫 달에 1회분만 청구된 라인: 이번 달 청구 279.50 이지만 설명의 고정 월액 419.25 를 쓴다
    ("SP 1000 (10 New St Kappa) Kappa Strata", "S5 [Month Year]", 1, "Gardening", "*Commenced as of 14/09/2026\n\nGardening/Lawn maintenance\n\n18 visits per annum\nApr to Sep – Monthly (6 visits)\nOct to Mar - 2 visits per month (12 visits)\n\n279.50 per service\n419.25 per month", 1, 279.5, 279.5),
]

ROWS = [  # (gardener section, Address, Suburb, Schedule, Charge this week, Per Service, Original dates)
    ("Kushal", "SP 100 (1 Lawn Street Alpha)", "Alpha", "21/annum, May-Aug (Monthly), Sep-Apr (Fortnightly)", 180, 180, "*Lawn Mowing&Gardening(30/04, 27/05)"),
    ("Kushal", "SP 200 (2 Hedge Rd Beta)", "Beta", "Monthly", "", 195, "*Gardening(30/04)"),
    ("Kushal", "SP 200 (2 Hedge Rd Beta)", "Beta", "Quarterly Trimming", "", 450, "*Trimming(10/06)"),
    ("Manish", "SP 300 (3 Mulch Ave Gamma)", "Gamma", "Monthly Gardening", 100, 100, "*Gardening(01/05)"),
    ("Manish", "SP 300 (3 Mulch Ave Gamma)", "Gamma", "Upon request", "", None, "*Mulching"),
    ("Manish", "SP 999 (9 Nowhere Pl Delta)", "Delta", "Fortnightly", 80, 80, "*Lawn"),
    ("Manish", "SP 400 (4 Split Rd Delta)", "Delta", "19/annum, Apr-Aug (Monthly)", "", 180, "*Lawn Mowing&Gardening(04/05)"),          # 12행
    ("Manish", "SP 400 (4 Split Rd Delta)", "Delta", "19/annum, Sep-Mar (2 visits per Month)", "", 115, "*Lawn Mowing&Gardening(26/08)"),  # 13행
    ("Manish", "SP 500 (5 Combo St Eps)", "Eps", "21/annum, May-Aug (Monthly), Sep-Apr (Fortnightly)", 171, 171, "*Lawn Mowing&Gardening"),  # 14행
    ("Manish", "SP 600 (6 Star Ave Zeta)", "Zeta", "Quarterly", "", 95, "*Garage hose wash(07/08)"),                                  # 15행
    ("Manish", "SP 700 (7 Two St Eta)", "Eta", "2 Monthly", "", 745, "*Lawn Mowing&Gardening"),                                        # 16행
    ("Manish", "SP 800 (8 Free Rd Theta)", "Theta", "Weeding, Pathway Clean up (Prune, Hedging)", "", 80, "*Weeding"),                # 17행
    ("Manish", "SP 900 (9 Var St Iota)", "Iota", "20/annum, May-Aug (Monthly), Sep-Apr (2 visits per month)", "", 135, "*Gardening"),  # 18행
    ("Manish", "SP 900 (9 Var St Iota)", "Iota", "Fortnightly W2", "", 148.5, "*Cleaning Car Park/Blow Clean"),                        # 19행
    ("Manish", "SP 1000 (10 New St Kappa)", "Kappa", "18/annum, Apr-Sep (Monthly), Oct-Mar (2 visits per Month)", "", 215, "*Gardening(14/09)"),  # 20행
]


def build_gardening():
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = SHEET
    cur = None
    for g, addr, sub, sch, charge, ps, note in ROWS:
        if g != cur:
            if cur is not None:
                ws.append([])
            ws.append([g]); ws.append(["Address", "Suburb", "Schedule", "Charge this week", "Per Service", "Original dates"]); cur = g
        ws.append([addr, sub, sch, charge, ps, note])
    ws.append([]); ws.append([None, None, "TOTAL", 360])
    ws2 = wb.create_sheet("Machine Report"); ws2["A1"] = "x"
    b = io.BytesIO(); wb.save(b); return b.getvalue()


def build_xero():
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Repeating Invoices"
    ws.append(["Client", "reference", "line_no", "code", "description", "qty", "Per month", "Per Price", "entity"])
    for r in XERO_ROWS:
        ws.append(list(r) + ["SOR"])
    b = io.BytesIO(); wb.save(b); return b.getvalue()


@pytest.fixture(scope="module")
def out():
    data, stats = run(build_xero(), build_gardening(), sheets="ALL", xero_label="Xero-SOR Invoices-09-09-2026.xlsx")
    return openpyxl.load_workbook(io.BytesIO(data)), stats


def test_detect():
    wb = openpyxl.load_workbook(io.BytesIO(build_gardening()), data_only=True)
    L = detect_format(wb[SHEET])
    assert L["kind"] == "gardening" and L["addr_col"] == 1 and L["sched_col"] == 3 and L["ps_col"] == 5
    assert L["header_rows"] == [2, 8]


def test_lines_and_sections(out):
    wb, stats = out
    assert wb.sheetnames == [SHEET + " Review", SHEET]
    assert stats[0]["garden"] and stats[0]["sub_lines"] == 15


def test_split_season_and_season_prices(out):
    """분할 시즌 서브 2줄 = 한 단위(연 19회), Xero 시즌별 단가 × 횟수 연간 합산."""
    wb, _ = out
    ws = wb[SHEET + " Review"]; C0 = 8
    assert ws.cell(12, C0 + 1).value.startswith("가드닝") and ws.cell(13, C0 + 1).value.startswith("그룹")
    xw, sw = (14 * 152.99 + 5 * 240.4) / 52, (5 * 180 + 14 * 115) / 52          # 회당 합산이 안 되는 그룹(단가 다른 2줄)은 연간 환산으로 마진
    assert abs(ws.cell(12, C0 + 7).value - (xw - sw) / xw) < 0.001


def test_absorb_same_frequency_lines(out):
    """서브 한 줄(21회) ↔ Xero 21회 가드닝 라인 2줄 합산."""
    wb, _ = out
    ws = wb[SHEET + " Review"]; C0 = 8
    assert "L1" in ws.cell(14, C0 + 2).value and "L2" in ws.cell(14, C0 + 2).value
    assert ws.cell(14, C0 + 3).value == round(217.42 + 48.4, 2) and ws.cell(14, C0 + 4).value == 171


def test_oneoff_star_price_and_nonmonthly(out):
    """'*' 일회성 라인은 Per Price(날짜) 대신 Per month 를 회당 금액으로; 주소가 첫 줄인 '2 Monthly' 는 회당 × 6."""
    wb, _ = out
    ws = wb[SHEET + " Review"]; C0 = 8
    assert ws.cell(15, C0 + 3).value == 120 and abs(ws.cell(15, C0 + 7).value - (120 - 95) / 120) < 0.001
    assert ws.cell(16, C0 + 3).value == 669.5 and abs(ws.cell(16, C0 + 7).value - (669.5 - 745) / 669.5) < 0.001


def test_margin_is_per_service_and_no_wrap(out):
    """Margin 은 회당 가격 기준. 오른쪽 열에 wrap/줄바꿈 없음(원본 행 높이 유지). 합산 그룹은 같은 주기일 때 회당 합산."""
    wb, _ = out
    ws = wb[SHEET + " Review"]; C0 = 8
    assert abs(ws.cell(3, C0 + 7).value - (252.75 - 180) / 252.75) < 0.001
    assert ws.cell(14, C0 + 3).value == round(217.42 + 48.4, 2)     # 21회 라인 2줄 회당 합산
    assert abs(ws.cell(14, C0 + 7).value - (265.82 - 171) / 265.82) < 0.001
    assert not any(c.alignment.wrap_text for (r, col), c in ws._cells.items() if col >= C0)
    assert not any(isinstance(c.value, str) and "\n" in c.value for (r, col), c in ws._cells.items() if col >= C0)


def test_variable_d_lines_use_per_service_times_visits(out):
    """'d)' 라인은 Per month 를 쓰지 않는다: 주당 = 회당 × 연간 횟수 / 52. 회당 마진과 주당 마진이 같아진다."""
    wb, _ = out
    ws = wb[SHEET + " Review"]; C0 = 8
    assert ws.cell(18, C0 + 3).value == 214.72
    assert abs(ws.cell(18, C0 + 7).value - (214.72 - 135) / 214.72) < 0.001 and "214.72/service" in ws.cell(18, C0 + 2).value
    assert ws.cell(19, C0 + 3).value == 226.01   # '*3 visits in Oct' 는 무시, 격주 26회
    assert abs(ws.cell(19, C0 + 7).value - (226.01 - 148.5) / 226.01) < 0.001


def test_first_month_partial_billing_uses_text_month_price(out):
    """이번 달 청구액(279.50, 1회분)과 설명의 월액(419.25)이 다르면 설명의 월액으로 주당 환산. 회당은 279.50."""
    wb, _ = out
    ws = wb[SHEET + " Review"]; C0 = 8
    assert ws.cell(20, C0 + 3).value == 279.5
    assert abs(ws.cell(20, C0 + 7).value - (279.5 - 215) / 279.5) < 0.001


def test_site_totals_are_per_service(out):
    """가드닝 시트의 요약/사이트 합계는 회당 합산 (SP 900: Xero 214.72+226.01 vs 서브 135+148.5)."""
    wb, stats = out
    assert stats[0]["basis"] == "service"
    ws = wb[SHEET + " Review"]
    for r in range(20, ws.max_row + 1):
        if str(ws.cell(r, 1).value or "").startswith("5)"):
            assert "회당" in ws.cell(r, 1).value
            rows = {ws.cell(rr, 1).value: (ws.cell(rr, 4).value, ws.cell(rr, 5).value) for rr in range(r + 2, r + 30) if ws.cell(rr, 1).value}
            assert rows["SP 900 (9 Var St Iota)"] == (round(214.72 + 226.01, 2), round(135 + 148.5, 2))
            break
    else:
        assert False, "5) 리스트 없음"


def test_no_frequency_adopts_xero(out):
    """서브 Schedule 에 주기가 없으면 매칭된 Xero 라인의 주기(월 1회)로 서브 주당 환산."""
    wb, _ = out
    ws = wb[SHEET + " Review"]; C0 = 8
    assert ws.cell(17, C0 + 3).value == 104.76 and abs(ws.cell(17, C0 + 7).value - (104.76 - 80) / 104.76) < 0.001


def test_visits_based_weekly_and_pairing(out):
    wb, _ = out
    ws = wb[SHEET + " Review"]
    C0 = 8  # H열부터 (Schedule C + 5)
    assert ws.cell(2, C0).value == "Incorrect Address/Client name" and ws.cell(8, C0).value == "Incorrect Address/Client name"
    # 3행: 21/annum × 180 → 72.69/주, Xero 442.30/month → 102.07/주, per service 252.75 vs 180
    assert ws.cell(3, C0 + 1).value.startswith("가드닝")
    assert ws.cell(3, C0 + 6).value is None and ws.cell(3, C0 + 5).value is None      # 가드닝: 주당 환산 열은 비움 (회당끼리 비교)
    assert ws.cell(3, C0 + 3).value == 252.75 and ws.cell(3, C0 + 4).value == 180
    assert ws.cell(3, 1).value == "SP 100 (1 Lawn Street Alpha)" and ws.cell(3, C0).value in ("", None)   # Street=St 는 같은 이름 → 수정 없음
    # 4행 Monthly ↔ Xero 월간 가드닝(267.41), 5행 Quarterly Trimming ↔ rxGarden(616.46)
    assert ws.cell(4, C0 + 3).value == 267.41 and ws.cell(4, C0 + 4).value == 195
    assert ws.cell(5, C0 + 3).value == 616.46 and ws.cell(5, C0 + 4).value == 450


def test_unpriced_and_missing(out):
    wb, stats = out
    ws = wb[SHEET + " Review"]
    C0 = 8
    assert ws.cell(10, C0 + 1).value == "매칭 없음" and "가격 없음" in ws.cell(10, C0 + 2).value      # Upon request, Per Service 없음
    assert ws.cell(11, C0).value == "(Xero 고객 없음)" and ws.cell(11, C0 + 1).value == "매칭 없음"    # SP 999 Xero 에 없음
    assert stats[0]["unmatched"] == 2
    texts = [" ".join(str(ws.cell(r, c).value or "") for c in range(1, 8)) for r in range(12, 80)]
    assert any("Annually Mulching" in t and "가드닝 (서브 인보이스에 없음)" in t for t in texts)   # Xero 에만 있는 가드닝
    assert not any("Weekly Cleaning" in t for t in texts)                                   # 청소 라인은 가드닝 시트 리스트에 안 나옴
