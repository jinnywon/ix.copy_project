"""Build a cleaner revenue workbook from the owner's revenue.xlsx + app figures for Jun 2026 onward.

- Keeps the original sheet untouched (renamed "Original").
- Adds one sheet per year (2026, 2025, 2024) with the same row layout, so YoY formulas line up.
- Inputs (typed numbers) are blue; formulas black; links to another sheet green.
"""
import json
import datetime as _dt
import os
import openpyxl
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

GROWTH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "- growth")
INPUTS = os.path.join(GROWTH, "_inputs")  # git-ignored: owner's original revenue.xlsx + app sales JSON
SRC = os.path.join(INPUTS, "revenue_src.xlsx")
OUT = os.environ.get("REVENUE_OUT") or os.path.join(GROWTH, "revenue (Sep 2026).xlsx")
SALES = json.load(open(os.path.join(INPUTS, os.environ.get("REVENUE_SALES", "xa-sales-2026-09.json")), encoding="utf-8"))

# Months filled from the Accounts app (index 5 = Jun). Add the new month here each month.
APP_MONTHS = (6, 7, 8, 9)
LATEST = 9  # Sep 2026 — the month this workbook is for

# Timeless Clean repeating per month, incl. GST (ix records, DATA_DIR/repeating-snapshots.json).
# Jun–Aug: backfilled with the totals of 27 Sep 2026 (owner's instruction).
# Sep: recorded on 1 Oct 2026 without the old bundles '- FOC (Residential)' / '- Invoices only' (owner, 1 Oct 2026).
TC_BACKFILL = {"foc": 10372.96, "cash": 63934.57, "invoices_only": 26153.65}
TC = {6: TC_BACKFILL, 7: TC_BACKFILL, 8: TC_BACKFILL,
      9: {"foc": 11214.39, "cash": 63934.57, "invoices_only": 27888.13}}  # ix, recorded 1 Oct 2026 (28 / 199 / 52 templates)
# Timeless Clean paid one-off jobs per month (incl. GST) — part of the www line from Sep 2026 (ix snapshot 'oneOffs')
ONE_OFFS = {9: 3316.50}  # Sep 2026: 7 paid jobs, 3,015.00 excl. GST

wb = openpyxl.load_workbook(SRC)
orig = wb["Sheet1"]
orig.title = "Original"
V = openpyxl.load_workbook(SRC, data_only=True)["Sheet1"]  # cached values (for reading only)


def v(ref):
    x = V[ref].value
    return x if isinstance(x, (int, float)) else None


MONTH_COLS = [get_column_letter(c) for c in range(2, 14)]  # B..M = Jan..Dec in the original

# ---------------- data per year: {row_key: [12 values or None]} ----------------
def row_from(orig_row):
    return [v(f"{c}{orig_row}") for c in MONTH_COLS]

data = {}
# 2024 (original rows 48–53; "Residential 2" = cash; no TPM residential split)
data[2024] = {"foc": row_from(48), "cash": row_from(49), "tpm": row_from(50), "tccs": row_from(51), "sor": row_from(52), "tf": row_from(53)}
# 2025 (rows 33–39)
data[2025] = {"tpm_home": row_from(33), "foc": row_from(34), "cash": row_from(35), "tpm": row_from(36), "tccs": row_from(37), "sor": row_from(38), "tf": row_from(39)}
# 2026 Jan–May from the sheet (rows 17–23)
data[2026] = {"tpm_home": row_from(17), "foc": row_from(18), "cash": row_from(19), "tpm": row_from(20), "tccs": row_from(21), "sor": row_from(22), "tf": row_from(23)}

# 2026 Jun–Aug from the app (Xero; voided invoices left out) + segments
seg_keys = {
    "TPM": {"home": "tpm_home"},
    "TCCS": {"home": "tccs_home"},
    "SOR": {"commercial": "sor_commercial", "strata": "sor_strata", "work": "sor_work", "gardening": "sor_gardening"},
    "TF": {"retail": "tf_retail", "commercial": "tf_commercial", "strata": "tf_strata", "gardening": "tf_gardening"},
}
d26 = data[2026]
for key in ["sor_work_all", "tccs_home", "sor_commercial", "sor_strata", "sor_work", "sor_gardening", "tf_retail", "tf_commercial", "tf_strata", "tf_gardening", "invoices_only"]:
    d26.setdefault(key, [None] * 12)
for c in SALES["cells"]:
    y, m = map(int, c["month"].split("-"))
    if y != 2026 or m not in APP_MONTHS:
        continue
    i = m - 1
    d26[c["org"].lower()][i] = c["gross"]
    for s in c["segments"]:
        target = seg_keys[c["org"]].get(s["key"])  # TPM/TCCS commercial is a formula (total − home)
        if target:
            d26[target][i] = s["gross"]
for c in SALES["cells"]:
    y, m = map(int, c["month"].split("-"))
    if y == 2026 and m in APP_MONTHS and m >= 7:
        cur = d26["sor_work_all"][m - 1] or 0
        d26["sor_work_all"][m - 1] = round(cur + c["ww"]["gross"] + c["www"]["gross"], 2)
for m in APP_MONTHS:
    if not TC.get(m):
        raise SystemExit(f"Timeless Clean record for month {m} missing — add it to TC from ix's snapshot")
    d26["foc"][m - 1] = TC[m]["foc"]
    d26["cash"][m - 1] = TC[m]["cash"]
    d26["invoices_only"][m - 1] = TC[m]["invoices_only"]

# ---------------- styles ----------------
ARIAL = "Arial"
BLUE = Font(name=ARIAL, size=10, color="0000FF")
BLACK = Font(name=ARIAL, size=10)
BOLD = Font(name=ARIAL, size=10, bold=True)
GREEN = Font(name=ARIAL, size=10, color="008000")
MUTED = Font(name=ARIAL, size=9, italic=True, color="7F7F7F")
TITLE = Font(name=ARIAL, size=14, bold=True)
HEAD = Font(name=ARIAL, size=10, bold=True, color="FFFFFF")
HEAD_FILL = PatternFill("solid", fgColor="1F4E78")
SECTION_FILL = PatternFill("solid", fgColor="DDEBF7")
TOTAL_FILL = PatternFill("solid", fgColor="FFF2CC")
thin = Side(style="thin", color="BFBFBF")
TOP = Border(top=Side(style="thin", color="000000"))
MONEY = '#,##0.00;(#,##0.00);"-"'
PCT = '0.0%;(0.0%);"-"'

# Row layout (identical on every year sheet)
R = {
    "head": 4,
    "res_h": 5, "res_mom": 6, "res_yoy": 7,
    "foc": 8, "cash": 9, "res_total": 10, "invoices_only": 11,
    "tpm": 13, "tpm_mom": 14, "tpm_yoy": 15, "tpm_home": 16, "tpm_comm": 17,
    "tccs": 19, "tccs_mom": 20, "tccs_yoy": 21, "tccs_home": 22, "tccs_comm": 23,
    "sor": 25, "sor_mom": 26, "sor_yoy": 27, "sor_commercial": 28, "sor_strata": 29, "sor_work": 30, "sor_work_all": 31,
    "sor_gardening": 32,
    "tf": 34, "tf_mom": 35, "tf_yoy": 36, "tf_retail": 37, "tf_commercial": 38, "tf_strata": 39, "tf_gardening": 40,
    "monthly": 42, "annual": 43, "exgst": 44, "mom": 45, "yoy": 46,
    "counts": 48,  # counts block (2026 sheet) runs from here
    "assump": 75, "factor": 76,
}
# growth rows shown under each block from 2026 (owner, 28 Sep 2026)
BLOCK_GROWTH = {"res_h": ("res_mom", "res_yoy"), "tpm": ("tpm_mom", "tpm_yoy"), "tccs": ("tccs_mom", "tccs_yoy"),
                "sor": ("sor_mom", "sor_yoy"), "tf": ("tf_mom", "tf_yoy")}
LABELS = {
    "res_h": "RESIDENTIAL total (FOC + Timeless Clean only + TPM home + TCCS home)",
    "foc": "   FOC (Timeless Clean)", "cash": "   Timeless Clean only", "res_total": "Timeless Clean (FOC + Timeless Clean only) — in Monthly total",
    "invoices_only": "   memo: Invoices only (not counted)",
    "tpm": "TPM", "tpm_home": "   Home only (202+2021)", "tpm_comm": "   Commercial",
    "tccs": "TCCS", "tccs_home": "   Home only (202+2021)", "tccs_comm": "   Commercial",
    "sor": "SOR", "sor_commercial": "   Commercial", "sor_strata": "   Strata", "sor_work": "   Work",
    "sor_work_all": "   memo: Work (ww, www included)",
    "sor_gardening": "   memo: Gardening (212+2002+2022) — inside the lines above",
    "tf": "TF", "tf_retail": "   Retail (_)", "tf_commercial": "   Commercial (*)", "tf_strata": "   Strata",
    "tf_gardening": "   memo: Gardening (212+2002+2022) — inside the lines above",
    "monthly": "Monthly total", "annual": "Annualized (×12)", "exgst": "Annualized ex GST",
    "mom": "Growth vs previous month (ex GST)", "yoy": "Growth vs same month last year (ex GST)",
    **{k: "   Growth vs previous month" for k in ("res_mom", "tpm_mom", "tccs_mom", "sor_mom", "tf_mom")},
    **{k: "   Growth vs same month last year" for k in ("res_yoy", "tpm_yoy", "tccs_yoy", "sor_yoy", "tf_yoy")},
}
COLS = [get_column_letter(c) for c in range(2, 14)]  # B..M


def build(year):
    ws = wb.create_sheet(str(year), index=[2026, 2025, 2024].index(year))
    d = data[year]
    ws["A1"] = f"Timeless Group — monthly revenue {year}"
    ws["A1"].font = TITLE
    ws["A2"] = "AUD incl. GST, by invoice date (1st to last day of each month). Blue = typed figures, black = formulas, green = linked from another year."
    ws["A2"].font = MUTED

    ws.cell(R["head"], 1, "Line").font = HEAD
    for i, col in enumerate(COLS):
        c = ws[f"{col}{R['head']}"]
        c.value = _dt.date(year, i + 1, 1)
        c.number_format = "mmm yy"
        c.font = HEAD
        c.alignment = Alignment(horizontal="right")
    for col in ["A"] + COLS:
        ws[f"{col}{R['head']}"].fill = HEAD_FILL

    for key, label in LABELS.items():
        ws.cell(R[key], 1, label).font = BOLD if not label.startswith("   ") else (MUTED if "memo" in label else BLACK)
    for col in COLS:
        r5 = lambda k: f"{col}{R[k]}"  # noqa: E731
        c = ws[f"{col}{R['res_h']}"]
        c.value = (f'=IF(COUNT({r5("foc")},{r5("cash")},{r5("tpm_home")},{r5("tccs_home")})=0,"",'
                   f'N({r5("foc")})+N({r5("cash")})+N({r5("tpm_home")})+N({r5("tccs_home")}))')
        c.font = BOLD
        c.number_format = MONEY
    ws[f"A{R['res_h']}"].comment = Comment(
        "All residential work: Timeless Clean FOC + Timeless Clean only, plus TPM and TCCS home lines (accounts 202 + 2021). "
        "For reference only — the home amounts are already inside TPM/TCCS, so only FOC + Timeless Clean only is added to the Monthly total.", "Claude")
    for key in ["res_h", "tpm", "tccs", "sor", "tf"]:
        for col in ["A"] + COLS:
            ws[f"{col}{R[key]}"].fill = SECTION_FILL

    # typed inputs
    inputs = ["foc", "cash", "invoices_only", "tpm", "tpm_home", "tccs", "tccs_home",
              "sor", "sor_commercial", "sor_strata", "sor_work", "sor_work_all", "sor_gardening",
              "tf", "tf_retail", "tf_commercial", "tf_strata", "tf_gardening"]
    for key in inputs:
        vals = d.get(key, [None] * 12)
        for i, col in enumerate(COLS):
            if vals[i] is not None:
                c = ws[f"{col}{R[key]}"]
                c.value = round(vals[i], 2)
                c.font = MUTED if key in ("invoices_only", "sor_work_all", "sor_gardening", "tf_gardening") else BLUE
                c.number_format = MONEY

    prev = str(year - 1) if year > 2024 else None
    for i, col in enumerate(COLS):
        r = lambda k: f"{col}{R[k]}"  # noqa: E731
        f = {}
        f["res_total"] = f'=IF(AND({r("foc")}="",{r("cash")}=""),"",N({r("foc")})+N({r("cash")}))'
        f["tpm_comm"] = f'=IF(OR({r("tpm")}="",{r("tpm_home")}=""),"",{r("tpm")}-{r("tpm_home")})'
        f["tccs_comm"] = f'=IF(OR({r("tccs")}="",{r("tccs_home")}=""),"",{r("tccs")}-{r("tccs_home")})'
        f["monthly"] = (f'=IF(COUNT({r("tpm")},{r("tccs")},{r("sor")},{r("tf")})=0,"",'
                        f'N({r("res_total")})+N({r("tpm")})+N({r("tccs")})+N({r("sor")})+N({r("tf")}))')
        f["annual"] = f'=IF({r("monthly")}="","",{r("monthly")}*12)'
        f["exgst"] = f'=IF({r("annual")}="","",{r("annual")}*$B${R["factor"]})'
        if i == 0:
            prev_ex = f"'{prev}'!M{R['exgst']}" if prev else None
        else:
            prev_ex = f"{COLS[i-1]}{R['exgst']}"
        if prev_ex:
            f["mom"] = f'=IF(OR({r("exgst")}="",{prev_ex}=""),"",{r("exgst")}/{prev_ex}-1)'
        if prev:
            ly = f"'{prev}'!{col}{R['exgst']}"
            f["yoy"] = f'=IF(OR({r("exgst")}="",{ly}=""),"",{r("exgst")}/{ly}-1)'
        for key, formula in f.items():
            c = ws[f"{col}{R[key]}"]
            c.value = formula
            c.font = GREEN if ("!" in formula and key in ("mom", "yoy") and (i == 0 or key == "yoy")) else BLACK
            c.number_format = PCT if key in ("mom", "yoy") else MONEY

    if year >= 2026:
        for base, (mk, yk) in BLOCK_GROWTH.items():
            ws.cell(R[mk], 1).font = MUTED
            ws.cell(R[yk], 1).font = MUTED
            for i, col in enumerate(COLS):
                cur = f"{col}{R[base]}"
                prev_m = f"{COLS[i-1]}{R[base]}" if i else f"'{year-1}'!M{R[base]}"
                last_y = f"'{year-1}'!{col}{R[base]}"
                for key, ref in ((mk, prev_m), (yk, last_y)):
                    c = ws[f"{col}{R[key]}"]
                    c.value = f'=IF(OR(N({cur})=0,N({ref})=0),"",{cur}/{ref}-1)'
                    c.number_format = PCT
                    c.font = Font(name=ARIAL, size=9, italic=True, color="008000" if "!" in ref else "595959")

    for key in ["res_total", "monthly"]:
        for col in ["A"] + COLS:
            ws[f"{col}{R[key]}"].font = Font(name=ARIAL, size=10, bold=True, color=ws[f"{col}{R[key]}"].font.color)
            ws[f"{col}{R[key]}"].border = TOP
    for col in ["A"] + COLS:
        ws[f"{col}{R['monthly']}"].fill = TOTAL_FILL

    if year == 2026:
        build_counts(ws)

    # assumptions + notes
    ws.cell(R["assump"], 1, "Assumptions").font = BOLD
    ws.cell(R["factor"], 1, "ex-GST factor").font = BLACK
    fc = ws.cell(R["factor"], 2, 0.909)
    fc.font = BLUE
    fc.fill = PatternFill("solid", fgColor="FFFF00")
    fc.number_format = "0.000"
    fc.comment = Comment("From the original sheet (Annual × 0.909). Exact ex-GST would be ÷1.1 = 0.90909…", "Claude")
    notes = [
        "Monthly total = Residential (FOC + Timeless Clean only) + TPM + TCCS + SOR + TF — same as the original sheet (Invoices only and TPM Home are not added again).",
    ]
    if year == 2026:
        notes += [
            "Jan–May: figures from the original sheet. Jun–Sep: Xero via the Accounts app — sales invoices awaiting payment and paid "
            "(voided left out, owner 28 Sep 2026) − credit notes − overpayments − prepayments, by invoice date.",
            "SOR to Jun 2026: Commercial = reference starting C1–C5, Work = reference containing 'ww', Strata = the rest. "
            "Jul 2026: Commercial = contact starting '*', Work = reference containing 'ww'. "
            "From Aug 2026: Commercial = contact starting '*', Work = reference containing 'www'.",
            "Jul 2026: 22,497.75 of SOR invoices are both Commercial (*) and Work (ww) and are counted in both lines.",
            "Aug 2026: 1,724.25 of SOR invoices are both Commercial (*) and Work (www) and are counted in both lines.",
            "Timeless Clean has no invoices: FOC / Timeless Clean only / Invoices only come from repeating invoices. Jun–Aug 2026 had no record, so they use "
            "the repeating totals of 27 Sep 2026 (owner's instruction). From Sep 2026 the Accounts app records them on the 1st of the next month: "
            "FOC = contact starting '-', Invoices only = contact starting '- ..', the old bundles '- FOC (Residential)' / '- Invoices only' left out (owner, 1 Oct 2026).",
            "TF: Retail = contact starting '_', Commercial = contact starting '*', Strata = the rest. TPM/TCCS Home = lines on accounts 202 + 2021; Gardening = lines on 212 + 2002 + 2022 (owner, 28 Sep 2026).",
        ]
    for j, n in enumerate(notes):
        ws.cell(R["factor"] + 2 + j, 1, n).font = MUTED

    ws.column_dimensions["A"].width = 46
    for col in COLS:
        ws.column_dimensions[col].width = 14
    ws.freeze_panes = "B5"
    ws.sheet_view.showGridLines = False
    return ws



# ---------------- invoice counts + 2035 targets (2026 sheet) ----------------
COUNT_DATA = {}  # (org, key) -> {month_index: invoices}
for c in SALES["cells"]:
    y, m = map(int, c["month"].split("-"))
    if y == 2026 and m in APP_MONTHS and m >= 7:
        for sg in c["segments"]:
            COUNT_DATA.setdefault((c["org"], sg["key"]), {})[m - 1] = sg["invoices"]
WW = {}   # ref contains "ww" but not "www"
WWW = {}  # ref contains "www" (owner, 28 Sep 2026: shown separately)
for c in SALES["cells"]:
    y, m = map(int, c["month"].split("-"))
    if y == 2026 and m in APP_MONTHS and m >= 7:
        WW[m - 1] = WW.get(m - 1, 0) + c["ww"]["gross"]
        WWW[m - 1] = WWW.get(m - 1, 0) + c["www"]["gross"]
for m, amount in ONE_OFFS.items():  # + Timeless Clean paid one-off jobs (from Sep 2026)
    WWW[m - 1] = WWW.get(m - 1, 0) + amount
# TPM/TCCS repeating invoices ("..": residential, "....": both, others commercial) — counted 27 Sep 2026
TEMPLATES = {  # (org, key) -> {month index: count} — owner, 28 Sep 2026:
    # Jul: invoices repeating invoices generated that month (SOR / TF strata: regular invoices, no "*" / "_", no ww/www ref)
    # Aug: the repeating list as it was on 28 Sep 2026; Sep: ix's record of 1 Oct 2026
    ("SOR", "strata"): {6: 2797, 7: 2893, 8: 2893}, ("SOR", "commercial"): {6: 217, 7: 222, 8: 221},
    ("TF", "strata"): {6: 1007, 7: 1016, 8: 1013}, ("TF", "retail"): {6: 51, 7: 57, 8: 57}, ("TF", "commercial"): {6: 29, 7: 29, 8: 29},
    ("TPM", "commercial"): {6: 274, 7: 272, 8: 272}, ("TPM", "residential"): {6: 49, 7: 45, 8: 45},
    ("TCCS", "commercial"): {6: 294, 7: 297, 8: 297}, ("TCCS", "residential"): {6: 4, 7: 4, 8: 4},
}
# Timeless Clean 'only' repeating invoices (ix snapshot count)
CASH_TEMPLATES = {6: 199, 7: 199, 8: 199}

GROUPS = [
    ("Strata", 10000, [("SOR strata", ("tpl", "SOR", "strata")), ("TF strata", ("tpl", "TF", "strata"))]),
    ("Commercial", 4000, [("TF retail (_)", ("tpl", "TF", "retail")), ("TF commercial (*)", ("tpl", "TF", "commercial")),
                          ("SOR commercial (*)", ("tpl", "SOR", "commercial")), ("TCCS commercial", ("tpl", "TCCS", "commercial")),
                          ("TPM commercial", ("tpl", "TPM", "commercial"))]),
    ("Residential", 1000, [("TPM residential (..)", ("tpl", "TPM", "residential")),
                           ("TCCS residential (..)", ("tpl", "TCCS", "residential")),
                           ("Timeless Clean repeating", "cash")]),  # FOC row removed (owner, 1 Oct 2026)
]


def build_counts(ws):
    r = R["counts"]
    for col in ["A"] + COLS + ["N", "O", "P"]:
        ws[f"{col}{r}"].fill = HEAD_FILL
        ws[f"{col}{r}"].font = HEAD
    ws[f"A{r}"] = "SITE COUNTS — repeating invoices (from Jul 2026) & 2035 TARGETS"
    for col, h in (("N", "Target 2035"), ("O", "Progress (latest)"), ("P", "Needed per year")):
        ws[f"{col}{r}"] = h
        ws[f"{col}{r}"].alignment = Alignment(horizontal="right", wrap_text=True)
    ws.row_dimensions[r].height = 28
    r += 1
    for gname, target, items in GROUPS:
        first = r
        for label, src in items:
            ws.cell(r, 1, "   " + label).font = BLACK
            for i, col in enumerate(COLS):
                if src == "cash":
                    v = CASH_TEMPLATES.get(i)
                elif src[0] == "tpl":
                    v = TEMPLATES[(src[1], src[2])].get(i)
                else:
                    v = COUNT_DATA.get(src, {}).get(i)
                if v is not None:
                    c = ws[f"{col}{r}"]
                    c.value = v
                    c.font = BLUE
                    c.number_format = "#,##0"
            r += 1
        last = r - 1
        ws.cell(r, 1, f"{gname} total").font = BOLD
        for col in COLS:
            c = ws[f"{col}{r}"]
            c.value = f'=IF(COUNT({col}{first}:{col}{last})=0,"",SUM({col}{first}:{col}{last}))'
            c.font = BOLD
            c.number_format = "#,##0"
        t = ws[f"N{r}"]
        t.value = target
        t.font = BLUE
        t.fill = PatternFill("solid", fgColor="FFFF00")
        t.number_format = "#,##0"
        # latest filled month in this row, and the growth per year needed to reach the target by 31 Dec 2035
        latest = f"LOOKUP(2,1/(B{r}:M{r}<>\"\"),B{r}:M{r})"
        latest_date = f"LOOKUP(2,1/(B{r}:M{r}<>\"\"),$B${R['head']}:$M${R['head']})"
        ws[f"O{r}"] = f'=IFERROR({latest}/N{r},"")'
        ws[f"O{r}"].number_format = PCT
        ws[f"P{r}"] = f'=IFERROR((N{r}/{latest})^(1/((DATE(2035,12,31)-({latest_date}+14))/365.25))-1,"")'
        ws[f"P{r}"].number_format = PCT
        for col in ["A"] + COLS + ["N", "O", "P"]:
            ws[f"{col}{r}"].border = TOP
            ws[f"{col}{r}"].fill = TOTAL_FILL
        r += 2
    for label, amounts in (("ww invoices — total amount (ref ww, not www; all companies)", WW),
                           ("www invoices — total amount (ref www, all companies + Timeless Clean paid one-off jobs)", WWW)):
        ws.cell(r, 1, label).font = BOLD
        for i, col in enumerate(COLS):
            if i in amounts:
                c = ws[f"{col}{r}"]
                c.value = round(amounts[i], 2)
                c.font = BLUE
                c.number_format = MONEY
        r += 1
    ws.cell(r, 1, "Counts = repeating invoices Xero lists (not deleted). SOR: * commercial, others strata · TF: _ retail, * commercial, others strata · "
                      "TPM/TCCS: '..' residential, '....' one commercial + one residential, others commercial. Jul: reconstructed from the invoices "
                      "the repeating invoices generated that month (SOR/TF strata: regular invoices without */_ and ww/www); Aug: the repeating list on 28 Sep 2026; "
                      "from Sep 2026 the repeating list recorded on the 1st of the next month. Timeless Clean repeating = its repeating invoices that are not "
                      "FOC ('-') or Invoices only ('- ..'). The FOC row was removed (owner, 1 Oct 2026). Sales by team and sites by code: ix → Accounts → Monthly sales.").font = MUTED
    for col in ("N", "O", "P"):
        ws.column_dimensions[col].width = 13


# ---------------- Growth since 2014 ----------------
import datetime as _dt
from openpyxl.chart import BarChart, Reference


def build_growth():
    ws = wb.create_sheet("Growth since 2014", index=0)
    ws["A1"] = "Timeless Group — revenue growth since 2014"
    ws["A1"].font = TITLE
    ws["A2"] = ("Monthly revenue at each point in time, AUD incl. GST. Points to Sep 2023 are from the original revenue.xlsx (rows 60–65); "
                "from 2024 they link to the year sheets. TeamForce (TF) joined in 2024 — shown separately so the Timeless line stays comparable.")
    ws["A2"].font = MUTED
    heads = ["Point", "Residential", "TPM", "TCCS", "SOR", "Timeless total", "TF (TeamForce)", "Group total",
             "Annualized (×12)", "Annualized ex GST", "Annual growth"]
    HR = 4
    for j, h in enumerate(heads, start=1):
        c = ws.cell(HR, j, h)
        c.font = HEAD
        c.fill = HEAD_FILL
        c.alignment = Alignment(horizontal="center" if j == 1 else "right", wrap_text=True)
    ws.row_dimensions[HR].height = 30

    # (date, residential, tpm, tccs, sor, tf) — typed history from the Original sheet (None = not recorded)
    hist = [
        (_dt.date(2014, 12, 1), None, 62113.87, None, 91967.93, None),
        (_dt.date(2018, 4, 1), None, 103199.75, 126391.23, 262974.61, None),
        (_dt.date(2020, 1, 1), 50000, 162830.79, 171630.95, 477149, None),
        (_dt.date(2021, 1, 1), 50000, 143331, 170465.7, 631066, None),
        (_dt.date(2022, 1, 1), 60000, 176299, 169087, 917664, None),
        (_dt.date(2023, 1, 1), 70000, 273326, 285421, 1506852, None),
        (_dt.date(2023, 9, 1), 70000, 274748.73, 317196.7, 1870973.39, None),
    ]
    # Linked points: (date, sheet, column) — residential = Timeless Clean FOC + Timeless Clean only (the row counted in the Monthly total)
    linked = [
        (_dt.date(2024, 1, 1), "2024", "B"),
        (_dt.date(2025, 1, 1), "2025", "B"),
        (_dt.date(2026, 1, 1), "2026", "B"),
        (_dt.date(2026, LATEST, 1), "2026", get_column_letter(LATEST + 1)),  # TEMP: latest month until Jan 2027 is added
    ]
    TEMP_ROW_DATE = _dt.date(2026, LATEST, 1)
    row = HR + 1
    first = row
    for d, res, tpm, tccs, sor, tf in hist:
        ws.cell(row, 1, d)
        for j, val in zip(range(2, 7), (res, tpm, tccs, sor)):
            if val is not None:
                c = ws.cell(row, j, val)
                c.font = BLUE
        row += 1
    linked_rows = {}
    for d, sheet, col in linked:
        linked_rows[row] = (sheet, col)
        ws.cell(row, 1, d)
        refs = {2: R["res_h"], 3: R["tpm"], 4: R["tccs"], 5: R["sor"], 7: R["tf"]}  # residential = RESIDENTIAL total (incl. 202)
        for j, rr in refs.items():
            c = ws.cell(row, j, f"='{sheet}'!{col}{rr}")
            c.font = GREEN
        row += 1
    last = row - 1

    # numeric TPM / TCCS in hidden columns P / Q (used by the Timeless total and the by-company chart)
    ws.cell(HR, 16, "TPM")
    ws.cell(HR, 17, "TCCS")
    for r in range(first, last + 1):
        if r in linked_rows:
            sh, cl = linked_rows[r]
            ws.cell(r, 16, f"='{sh}'!{cl}{R['tpm']}")
            ws.cell(r, 17, f"='{sh}'!{cl}{R['tccs']}")
        else:
            ws.cell(r, 16, f"=C{r}")
            ws.cell(r, 17, f"=D{r}")
        if ws.cell(r, 1).value >= _dt.date(2026, 7, 1):
            sh, cl = linked_rows[r]
            for col, key_total, key_comm in ((3, "tpm", "tpm_comm"), (4, "tccs", "tccs_comm")):
                c = ws.cell(r, col, f"=TEXT('{sh}'!{cl}{R[key_total]},\"#,##0.00\")&\" (\"&TEXT('{sh}'!{cl}{R[key_comm]},\"#,##0.00\")&\")\"")
                c.font = GREEN
                c.alignment = Alignment(horizontal="right")
    ws.column_dimensions["P"].hidden = True
    ws.column_dimensions["Q"].hidden = True

    temp_row = None
    for r in range(first, last + 1):
        ws.cell(r, 1).number_format = "mmm yyyy"
        if ws.cell(r, 1).value == TEMP_ROW_DATE:
            temp_row = r
            ws.cell(r, 1).number_format = '"Temp ("mmm yy")"'
            ws.cell(r, 1).comment = Comment("Temporary latest point (last full month). Points from 2027 are January of each year.", "Claude")
        ws.cell(r, 1).alignment = Alignment(horizontal="left")
        if r in linked_rows:
            # Residential (col B) includes TPM 202 + TCCS 202, which are also inside TPM/TCCS — count them once.
            sh, cl = linked_rows[r]
            ws.cell(r, 6, f"=N(B{r})+P{r}+Q{r}+N(E{r})-N('{sh}'!{cl}{R['tpm_home']})-N('{sh}'!{cl}{R['tccs_home']})")
        else:
            ws.cell(r, 6, f"=SUM(B{r}:E{r})")
        ws.cell(r, 8, f"=F{r}+N(G{r})")
        ws.cell(r, 9, f"=H{r}*12")
        ws.cell(r, 10, f"=I{r}*$B${last + 5}")  # ex-GST factor cell in the Summary block below
        if r > first and r != temp_row:
            ws.cell(r, 11, f"=F{r}/F{r-1}-1")
        for j in range(2, 11):
            ws.cell(r, j).number_format = MONEY
        for j in (6, 8, 9, 10, 11):  # formula columns
            if ws.cell(r, j).value is not None:
                ws.cell(r, j).font = BOLD if j in (6, 8) else BLACK
        ws.cell(r, 11).number_format = PCT
        for j in range(1, 12):
            ws.cell(r, j).border = Border(bottom=thin)

    # Summary
    S = last + 2
    ws.cell(S, 1, "Summary").font = BOLD
    ws.cell(S + 1, 1, "Timeless total: first point → latest")
    ws.cell(S + 1, 2, f"=F{last}/F{first}").number_format = '0.0"x"'
    ws.cell(S + 1, 3, f'="from "&TEXT(F{first},"#,##0")&" to "&TEXT(F{last},"#,##0")&" a month"')
    ws.cell(S + 2, 1, "Timeless total: average growth per year")
    ws.cell(S + 2, 2, f"=(F{last}/F{first})^(1/((A{last}-A{first})/365.25))-1").number_format = PCT
    ws.cell(S + 2, 3, f'="over "&TEXT((A{last}-A{first})/365.25,"0.0")&" years"')
    ws.cell(S + 3, 1, "ex-GST factor")
    ws.cell(S + 1, 5, "Annual growth = Timeless total (excl. TF) vs the point above. Temp = latest month, no growth shown "
                      "until Jan 2027. From Jul 2026 TPM / TCCS show total (commercial = without 202 home).").font = MUTED
    fc = ws.cell(S + 3, 2, 0.909)
    fc.font = BLUE
    fc.fill = PatternFill("solid", fgColor="FFFF00")
    fc.number_format = "0.000"
    ws.cell(S + 1, 2).font = BOLD
    ws.cell(S + 2, 2).font = BOLD
    assert S + 3 == last + 5  # the ex-GST factor row referenced in column J

    # Notes carried over from the Original sheet
    N = S + 5
    ws.cell(N, 1, "Notes from the original revenue.xlsx").font = BOLD
    notes = [
        "Residential before 2024 is approximate (original revenue.xlsx: 'Residential (approx.)'). From 2024 it is the RESIDENTIAL total of the year sheets "
        "(FOC + Timeless Clean only + TPM 202 + TCCS 202). The 202 part is also inside TPM/TCCS, so the Timeless total subtracts it once (no double counting).",
        "TCCS had no figure in Dec 2014; Residential had none before 2020 — both count as 0 in the Timeless total for those points.",
        "Recorded growth (original revenue.xlsx): 2015→2018 +231.25% (77% p.a.) · 2018→2020 +75.47% (37.5% p.a.) · 2020→2021 +16.13% · "
        "2021→2022 +33.33% · 2022→2023 +61.81% · 2023→2024 +67.81% · 2014–2023: 1.6m → 38m, average 42.18% p.a.",
        "Past 5 years (original revenue.xlsx): SOR commercial ≈ +250%, TPM ≈ +100%, TCCS ≈ +85%; Timeless as a whole ≈ +350%, plus TeamForce added. "
        "Strata cleaning & gardening grew much faster than commercial.",
        "ATOZ Cleaning merged in 2023 (TPM/TCCS jump in Jan 2023). TPM figures include about 8% residential.",
        "Planned acquisitions (original revenue.xlsx): Aust Wide ≈ 4M, Millers Maintenance ≈ 6M.",
        "Market (original revenue.xlsx): strata schemes in NSW ≈ 89,000 (Nov 2024), Greater Sydney ≈ 45,000; ≈ 2.5% a year growth.",
    ]
    for i, n in enumerate(notes):
        ws.cell(N + 1 + i, 1, n).font = MUTED

    ws.column_dimensions["A"].width = 34
    for j in range(2, 14):
        ws.column_dimensions[get_column_letter(j)].width = 15
    ws.column_dimensions["K"].width = 14
    ws.freeze_panes = "B5"
    ws.sheet_view.showGridLines = False


# ---------------- Growth chart (same idea as 'Growth 2004-2024 & 2029-2035.xlsx') ----------------
from openpyxl.chart import LineChart
from openpyxl.chart.shapes import GraphicalProperties
from openpyxl.drawing.line import LineProperties


def style_axes(ch, y_fmt):
    """Show both axes (newer Excel hides openpyxl axes unless delete=False) and use light grey gridlines."""
    ch.x_axis.delete = False
    ch.y_axis.delete = False
    ch.y_axis.numFmt = y_fmt
    ch.y_axis.majorGridlines.spPr = GraphicalProperties(ln=LineProperties(solidFill="D9D9D9"))


def build_chart():
    g = wb["Growth since 2014"]
    ws = wb.create_sheet("Growth chart", index=1)
    ws["A1"] = "Timeless Group — annual revenue: actual, targets and plan path ($M)"
    ws["A1"].font = TITLE
    ws["A2"] = ("Actual = monthly revenue × 12, AUD incl. GST, $ millions (TeamForce from 2024); points as in the growth file "
                "(Dec 2014, Apr 2018, then January; 2026 = Sep 2026). Targets: $100M by 2030, $150M by 2035 (owner, Sep 2026).")
    ws["A2"].font = MUTED
    heads = ["Year", "Actual ($M)", "Target ($M)", "Plan path ($M)", "Plan growth", "Actual vs plan", "Earlier plan (2025 file)"]
    for j, h in enumerate(heads, start=1):
        c = ws.cell(4, j, h)
        c.font = HEAD
        c.fill = HEAD_FILL
        c.alignment = Alignment(horizontal="center", wrap_text=True)
    ws.row_dimensions[4].height = 30

    GR = {"2014": 5, "2018": 6, "2020": 7, "2021": 8, "2022": 9, "2023": 10, "2024": 12, "2025": 13, "2026": 15}
    old_plan = {"2025": 55, "2026": 60, "2027": 65, "2028": 80, "2029": 100}
    targets = {"2030": 100, "2035": 150}
    # suggested growth: fast first, easing off; 2030 and 2035 are solved so the path lands exactly on the targets
    growth = {"2027": 0.20, "2028": 0.18, "2029": 0.16, "2031": 0.10, "2032": 0.09, "2033": 0.08, "2034": 0.075}
    years = ["2004", "2014", "2018", "2020", "2021", "2022", "2023", "2024", "2025", "2026"] + [str(y) for y in range(2027, 2036)]
    row_of = {}
    for i, y in enumerate(years):
        r = 5 + i
        row_of[y] = r
        ws.cell(r, 1, y).alignment = Alignment(horizontal="center")
        if y == "2004":
            c = ws.cell(r, 2, 0.4)
            c.font = BLUE
            c.comment = Comment("From the growth file (no monthly data for 2004).", "Claude")
        elif y in GR:
            ws.cell(r, 2, f"='Growth since 2014'!I{GR[y]}/1000000").font = GREEN
        if y in targets:
            t = ws.cell(r, 3, targets[y])
            t.font = BLUE
            t.fill = PatternFill("solid", fgColor="FFFF00")
        if y in old_plan:
            ws.cell(r, 7, old_plan[y]).font = MUTED
        for j in (2, 3, 4, 7):
            ws.cell(r, j).number_format = "0.0"
        ws.cell(r, 5).number_format = PCT
        ws.cell(r, 6).number_format = PCT
        for j in range(1, 8):
            ws.cell(r, j).border = Border(bottom=thin)

    r26 = row_of["2026"]
    ws.cell(r26, 4, f"=B{r26}").font = BLACK  # the path starts from today's actual
    for y in [str(y) for y in range(2027, 2036)]:
        r = row_of[y]
        if y == "2030":
            ws.cell(r, 5, f"=C{r}/D{r-1}-1").font = BLACK  # solved: lands on the 2030 target
        elif y == "2035":
            ws.cell(r, 5, f"=C{r}/D{r-1}-1").font = BLACK  # solved: lands on the 2035 target
        else:
            e = ws.cell(r, 5, growth[y])
            e.font = BLUE
            e.fill = PatternFill("solid", fgColor="FFFF00")
        ws.cell(r, 4, f"=D{r-1}*(1+E{r})").font = BOLD
    for y in ("2025", "2026"):
        r = row_of[y]
        ws.cell(r, 6, f'=IF(OR(B{r}="",G{r}=""),"",B{r}/G{r}-1)')  # vs the earlier plan, the only plan those years had
    last = 5 + len(years) - 1

    # summary: average growth needed
    S = last + 2
    ws.cell(S, 1, "Growth needed (average per year)").font = BOLD
    lines = [
        ("2026 → 2030 ($100M)", f"=(C{row_of['2030']}/B{r26})^(1/4)-1"),
        ("2030 → 2035 ($150M)", f"=(C{row_of['2035']}/C{row_of['2030']})^(1/5)-1"),
        ("2026 → 2035 overall", f"=(C{row_of['2035']}/B{r26})^(1/9)-1"),
        ("For comparison: achieved Dec 2014 → Sep 2026 (Timeless)", "='Growth since 2014'!B19"),
    ]
    for i, (label, f) in enumerate(lines):
        ws.cell(S + 1 + i, 1, label)
        c = ws.cell(S + 1 + i, 4, f)
        c.number_format = PCT
        c.font = BOLD
    ws.cell(S + 6, 1, "Plan path: blue/yellow growth rates are suggestions — change any of them; 2030 and 2035 are solved so the path "
                      "still lands on $100M and $150M. 'Actual vs plan' for 2025–2026 compares with the earlier plan in the 2025 growth file.").font = MUTED

    def line_chart(title, max_row, series_cols):
        ch = LineChart()
        ch.title = title
        ch.height, ch.width = 9, 20
        for col, color, dash in series_cols:
            ch.add_data(Reference(ws, min_col=col, min_row=4, max_row=max_row), titles_from_data=True)
            sr = ch.series[-1]
            sr.graphicalProperties.line.solidFill = color
            sr.graphicalProperties.line.width = 32000
            if dash:
                sr.graphicalProperties.line.dashStyle = "dash"
            sr.smooth = False
        ch.set_categories(Reference(ws, min_col=1, min_row=5, max_row=max_row))
        style_axes(ch, "0")
        if len(series_cols) > 1:
            ch.legend.position = "r"
            ch.legend.overlay = False
        else:
            ch.legend = None
        return ch

    ws.add_chart(line_chart("Actual and plan path to 2035 ($M a year)", last, [(4, "A5A5A5", True), (2, "ED7D31", False)]), "I4")
    ws.add_chart(line_chart("Actual, 2004–2026 ($M a year)", r26, [(2, "ED7D31", False)]), "I23")

    bc = BarChart()
    bc.type = "col"
    bc.grouping = "stacked"
    bc.overlap = 100
    bc.title = "Monthly revenue by company (AUD incl. GST)"
    for col in (2, 16, 17, 5, 7):  # Residential, TPM, TCCS (numeric P/Q), SOR, TF
        bc.add_data(Reference(g, min_col=col, min_row=4, max_row=15), titles_from_data=True)
    ws.cell(4, 26, "Point").font = MUTED
    for i in range(11):
        ws.cell(5 + i, 26, f"=IF('Growth since 2014'!A{5 + i}=DATE(2026,9,1),\"Temp (Sep 26)\",TEXT('Growth since 2014'!A{5 + i},\"mmm yy\"))").font = MUTED
    bc.set_categories(Reference(ws, min_col=26, min_row=5, max_row=15))
    bc.gapWidth = 60
    bc.visible_cells_only = False  # TPM / TCCS come from hidden numeric columns on the growth sheet
    style_axes(bc, "#,##0")
    bc.height, bc.width = 9, 20
    bc.legend.position = "r"
    bc.legend.overlay = False
    ws.add_chart(bc, "I42")

    ws.column_dimensions["A"].width = 16
    for col in "BCDEFG":
        ws.column_dimensions[col].width = 13
    ws.sheet_view.showGridLines = False

for y in (2026, 2025, 2024):
    build(y)
build_growth()
build_chart()
wb.remove(orig)
wb.active = 0
wb.save(OUT)
print("saved", OUT)
