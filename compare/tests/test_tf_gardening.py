"""TF 가드닝 파일(ENTITY 열 없음, Address | Schedule | 비고 | Per service | Attended on | Price) 회귀 테스트. 가짜 데이터.

2026-09-21 실제 사례: 'TF 현동 Paul H&Y Invoice' 의 고객은 전부 Xero TF 조직에 있는데, ENTITY 열이 없어서
기본 조직(SOR)에서만 찾아 90줄이 거의 다 "Xero 고객 없음" 으로 나왔고, 남은 몇 줄은 번지가 다른 SOR 건물에 잘못 붙었다.
"""
import io

import openpyxl

from margin_engine import run
from margin_engine.engine import Text, detect_format, find_clients, _index
from margin_engine.rules import load_rules

HEAD = ["Client", "reference", "line_no", "code", "description", "qty", "Per month", "Per Price", "entity"]

XERO_ROWS = [
    # TF 조직: 가드닝 고객
    ("sp (49 Gum Rd Alpha) c/- Agent", "G [Month Year]", 1, "Gardening", "Gardening/Lawn maintenance\nMonthly\n\n135.98 per service", 1, 135.98, 135.98, "TF"),
    ("SP 2222 (8 Fern St Beta) Beta Strata", "G [Month Year]", 1, "Gardening", "Gardening/Lawn maintenance\nMonthly\n\n140.00 per service", 1, 140, 140, "TF"),
    ("SP 3333 (243A Old Head Rd Gamma) Gamma Strata", "G [Month Year]", 1, "Gardening", "Gardening/Lawn maintenance\nMonthly\n\n99.00 per service", 1, 99, 99, "TF"),
    ("SP 4444 (2 Even St Delta) Delta Strata", "G [Month Year]", 1, "Gardening", "Gardening\nBi-monthly (even months)\n\n822.83 per service", 1, 822.83, 822.83, "TF"),
    # SOR 조직: 같은 거리의 다른 번지 (잘못 붙으면 안 됨) + 관계없는 청소 고객
    ("sp (395 Old Head Rd North Gamma) Other Strata", "S1 [Month Year]", 1, "Cleaning", "Weekly Cleaning\n\n100/week", 1, 433.33, 100, "SOR"),
    ("SP 9999 (1 Far St Omega) Omega Strata", "S1 [Month Year]", 1, "Cleaning", "Weekly Cleaning\n\n90/week", 1, 390, 90, "SOR"),
]

SUB_ROWS = [  # Address | Schedule | 비고 | Per service | Attended on | Price
    ("sp (49 Gum Rd Alpha)", "Monthly  Lawn & Garden $100", None, 100, None, None),
    ("SP 2222 (8 Fern St Beta)", "Monthly Lawn & Garden $95", "Front only", 95, "18/09/2026", 95),
    ("SP 3333 (243A Old Head Rd Gamma)", "Monthly Lawn & Garden $70", None, 70, None, None),
    ("SP 4444 (2 Even St Delta)", "Bi monthly Gardening (Even months) $596.25", None, 596.25, None, None),
]


def build_xero():
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "All Entities"
    ws.append(HEAD)
    for r in XERO_ROWS:
        ws.append(list(r))
    b = io.BytesIO(); wb.save(b); return b.getvalue()


def build_sub(title="14/09/2026 - 20/09/2026 TF Tester Invoice W1"):
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = "MASTER"
    ws.append([title])
    ws.append(["Address", "Schedule", "비고", "Per service", "Attended on", "Price"])
    for r in SUB_ROWS:
        ws.append(list(r))
    ws2 = wb.create_sheet("Terminated")
    ws2.append([title]); ws2.append(["Address", "Schedule", "비고", "Per service", "Attended on", "Price"])
    ws2.append(["SP 9999 (1 Far St Omega)", "Monthly Lawn $50", None, 50, None, None])
    b = io.BytesIO(); wb.save(b); return b.getvalue()


def review(title=None):
    data, stats = run(build_xero(), build_sub(title) if title else build_sub(), sheets="ALL", xero_label="Xero-TPM+TF+TCCS+SOR Invoices-21-09-2026.xlsx")
    return openpyxl.load_workbook(io.BytesIO(data)), stats


def test_detect_tf_gardening_layout():
    wb = openpyxl.load_workbook(io.BytesIO(build_sub()), data_only=True)
    L = detect_format(wb["MASTER"])
    assert L["kind"] == "gardening" and L["addr_col"] == 1 and L["sched_col"] == 2 and L["ps_col"] == 4
    assert L["note_col"] == 3 and L["charge_col"] == 6 and L["header_rows"] == [2]


def test_entity_from_title_and_terminated_skipped():
    wb, stats = review()
    assert wb.sheetnames == ["MASTER Review", "MASTER"]            # Terminated 시트는 건너뜀
    st = stats[0]
    assert st["garden"] and st["sub_lines"] == 4 and st["unmatched"] == 0
    ws = wb["MASTER Review"]
    hdr = [c.value for c in ws[2]]
    c_match, c_margin = hdr.index("Xero 매칭") + 1, hdr.index("Margin") + 1
    for r in (3, 4, 5, 6):
        assert str(ws.cell(r, c_match).value).startswith("가드닝"), ws.cell(r, 1).value
    assert abs(ws.cell(3, c_margin).value - (135.98 - 100) / 135.98) < 0.001


def test_entity_by_vote_when_title_has_no_code():
    """제목에 조직 코드가 없어도, 주소가 정확히 맞는 고객이 TF 에 몰려 있으면 TF 로 본다."""
    wb, stats = review("14/09/2026 - 20/09/2026 Tester Invoice W1")
    assert stats[0]["unmatched"] == 0


def test_bi_monthly_without_hyphen_is_six_visits():
    wb, _ = review()
    ws = wb["MASTER Review"]
    text = " ".join(str(c.value) for row in ws.iter_rows(min_row=7) for c in row if c.value)
    assert "연간 횟수 불일치" not in text


def test_street_number_with_letter_is_a_number():
    """'243A' 는 번지수다 — 같은 거리의 395 번지 고객에 붙으면 안 된다. SP 번호가 서로 다르면 다른 건물."""
    T = Text(load_rules())
    V = _index({"sp (395 Old Head Rd North Gamma) Other Strata": [], "SP 10916 (24 Lamrock Ave Bondi Beach) X": []}, T)
    assert find_clients(dict(addr="sp (243A Old Head Rd Gamma)"), V, T) == []
    assert find_clients(dict(addr="SP 14038 (11A Lamrock Ave Bondi Beach)"), V, T) == []
    V2 = _index({"sp (243 Old Head Rd Gamma) Same Strata": []}, T)
    assert find_clients(dict(addr="sp (243A Old Head Rd Gamma)"), V2, T) == ["sp (243 Old Head Rd Gamma) Same Strata"]


def test_extras_below_is_not_reviewed():
    """2026-10-06 실제 사례: TF 가드닝 파일 아래쪽 'Extras Below' 의 '919 Botany rd Roseberry … Quote $40' 줄이
    정기 라인으로 리뷰되어 '서브에는 있는데 Xero 에서 매칭 안 됨' 에 나왔다. Extras Below 아래는 리뷰하지 않는다."""
    import datetime
    wb = openpyxl.load_workbook(io.BytesIO(build_sub()))
    ws = wb["MASTER"]
    for row in (["Extras Below"], ["Address", "Date", "Details", "Price"], ["TF Extra"],
                ["919 Botany rd Roseberry", datetime.datetime(2026, 10, 2), "Quote", 40]):
        ws.append(row)
    b = io.BytesIO(); wb.save(b)
    data, stats = run(build_xero(), b.getvalue(), sheets="ALL", xero_label="Xero-TPM+TF+TCCS+SOR Invoices-21-09-2026.xlsx")
    assert stats[0]["sub_lines"] == 4 and stats[0]["unmatched"] == 0
    out = openpyxl.load_workbook(io.BytesIO(data))
    # the sheet itself is copied into the review — the line must only be there once (not again in the findings lists)
    hits = [r for r in out["MASTER Review"].iter_rows(values_only=True) if any("919 Botany" in str(v) for v in r)]
    assert len(hits) == 1
    master = out["MASTER"]
    assert not any("Xero 고객 없음" in str(c.value or "") for row in master.iter_rows() for c in row)
