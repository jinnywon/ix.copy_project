"""Revenue by account code (200, 202, …) per company, for a date range inside one month.

Input: - growth/_inputs/by-account-<yyyy-mm>.json (by-account-gather.mjs). Same documents as the Monthly sales total:
sales invoices (awaiting payment, paid — voided left out, owner 28 Sep 2026) minus credit notes, overpayments and
prepayments, by document date.
Usage: python scripts/revenue/by-account-build.py 2026-08 1 30
"""
import collections
import json
import os
import sys

import openpyxl
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

month = sys.argv[1] if len(sys.argv) > 1 else "2026-08"
d_from = int(sys.argv[2]) if len(sys.argv) > 2 else 1
d_to = int(sys.argv[3]) if len(sys.argv) > 3 else 30
GROWTH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "- growth")
data = json.load(open(os.path.join(GROWTH, "_inputs", f"by-account-{month}.json"), encoding="utf-8"))
ORGS = ["TPM", "TCCS", "SOR", "TF"]
y, m = map(int, month.split("-"))
MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]
LABEL = f"{d_from}-{d_to} {MON} {y}"
start, end = f"{month}-{d_from:02d}", f"{month}-{d_to:02d}"
OUT = os.path.join(GROWTH, f"Revenue by account ({LABEL}).xlsx")

ARIAL = "Arial"
HEAD = Font(name=ARIAL, size=10, bold=True, color="FFFFFF")
FILL = PatternFill("solid", fgColor="1F4E78")
BODY = Font(name=ARIAL, size=10)
BLUE = Font(name=ARIAL, size=10, color="0000FF")
BOLD = Font(name=ARIAL, size=10, bold=True)
MUTED = Font(name=ARIAL, size=9, italic=True, color="7F7F7F")
TITLE = Font(name=ARIAL, size=14, bold=True)
TOTAL_FILL = PatternFill("solid", fgColor="FFF2CC")
TOP = Border(top=Side(style="thin", color="000000"))
MONEY = '#,##0.00;(#,##0.00);"-"'
PCT = '0.0%;(0.0%);"-"'


def text(cell, value, font=BODY):
    if value == "":
        value = None  # an empty string cell makes Excel ask to repair the file
    cell.value = value
    if isinstance(value, str) and value.startswith(("=", "+", "-", "@")):
        cell.data_type = "s"  # contact names like "=Core Building" are text, not formulas
    cell.font = font
    return cell


def header(ws, row, names, widths, freeze_col=3):
    for j, (n, w) in enumerate(zip(names, widths), start=1):
        c = ws.cell(row, j, n)
        c.font = HEAD
        c.fill = FILL
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        ws.column_dimensions[get_column_letter(j)].width = w
    ws.row_dimensions[row].height = 30
    # set once only — freezing a sheet twice leaves duplicate selections that make Excel repair the file
    ws.freeze_panes = ws.cell(row + 1, freeze_col)


def code_key(code):
    return (0, int(code)) if code.isdigit() else (1, code)


# voided invoices are not sales (owner, 28 Sep 2026): kept aside, shown for reference only
VOIDED = {org: [l for l in data["orgs"][org]["lines"] if l["status"] == "VOIDED"] for org in ORGS}
for org in ORGS:
    o = data["orgs"][org]
    o["lines"] = [l for l in o["lines"] if l["status"] != "VOIDED"]
    o["check"] = {"gross": sum(l["sign"] * l["gross"] for l in o["lines"]), "net": sum(l["sign"] * l["net"] for l in o["lines"])}
in_range = {org: [l for l in data["orgs"][org]["lines"] if start <= l["date"] <= end] for org in ORGS}
names = {org: {a["code"]: a["name"] for a in data["orgs"][org]["accounts"]} for org in ORGS}
codes = sorted({l["account"] for org in ORGS for l in in_range[org]}, key=code_key)
# drop codes whose lines are all zero (e.g. text-only lines without an account)
codes = [c for c in codes if any(round(l["net"], 2) or round(l["gross"], 2) for org in ORGS for l in in_range[org] if l["account"] == c)]


def acct_name(code, orgs=ORGS):
    if not code:
        return "(no account code)"
    seen = []
    for org in orgs:
        n = names[org].get(code)
        if n and n not in seen:
            seen.append(n)
    return " / ".join(seen) or "(unknown)"


def per(org, field, pred=lambda l: True):
    c = collections.defaultdict(float)
    for l in in_range[org]:
        if pred(l):
            c[l["account"]] += l["sign"] * l[field]
    return c


wb = openpyxl.Workbook()


def summary(ws, field, title):
    ws["A1"] = f"Revenue by account code — {LABEL} ({title})"
    ws["A1"].font = TITLE
    ws["A2"] = ("Sales invoices (awaiting payment and paid; voided left out) minus credit notes, overpayments and prepayments, by "
                f"document date {start} to {end} — the same rule as the Monthly sales tab. Xero, read {data['month']} data on 28 Sep 2026.")
    ws["A2"].font = MUTED
    header(ws, 4, ["Code", "Account"] + ORGS + ["Total", "% of total"], [8, 34, 15, 15, 16, 15, 16, 10])
    vals = {org: per(org, field) for org in ORGS}
    r = 5
    for code in codes:
        text(ws.cell(r, 1), code or "—", BOLD)
        text(ws.cell(r, 2), acct_name(code))
        for j, org in enumerate(ORGS, start=3):
            v = round(vals[org].get(code, 0), 2)
            if v:
                c = ws.cell(r, j, v)
                c.font = BLUE
                c.number_format = MONEY
        ws.cell(r, 7, f"=SUM(C{r}:F{r})").number_format = MONEY
        ws.cell(r, 7).font = BOLD
        r += 1
    last = r - 1
    for rr in range(5, last + 1):
        ws.cell(rr, 8, f"=IFERROR(G{rr}/$G${last + 1},\"\")").number_format = PCT
    ws.cell(r, 1, "Total").font = BOLD
    for j in range(3, 8):
        col = get_column_letter(j)
        c = ws.cell(r, j, f"=SUM({col}5:{col}{last})")
        c.font = BOLD
        c.number_format = MONEY
    for j in range(1, 9):
        ws.cell(r, j).fill = TOTAL_FILL
        ws.cell(r, j).border = TOP
    return r


tot_row = summary(wb.active, "net", "excl. GST")
wb.active.title = "Summary ex GST"
summary(wb.create_sheet("Summary inc GST"), "gross", "incl. GST")

# per company
for org in ORGS:
    ws = wb.create_sheet(org)
    ws["A1"] = f"{org} — revenue by account code, {LABEL}"
    ws["A1"].font = TITLE
    header(ws, 3, ["Code", "Account", "Invoices ex GST", "Credit notes etc. ex GST", "Revenue ex GST", "Revenue inc GST",
                   "Voided (inc GST, not counted)", "Lines"], [8, 30, 16, 18, 16, 16, 16, 8])
    inv = per(org, "net", lambda l: l["sign"] > 0)
    cred = per(org, "net", lambda l: l["sign"] < 0)
    gross = per(org, "gross")
    void = collections.defaultdict(float)
    for l in VOIDED[org]:
        if start <= l["date"] <= end:
            void[l["account"]] += l["gross"]
    count = collections.Counter(l["account"] for l in in_range[org])
    r = 4
    for code in [c for c in codes if any(l["account"] == c for l in in_range[org])]:
        text(ws.cell(r, 1), code or "—", BOLD)
        text(ws.cell(r, 2), names[org].get(code, "(no account code)" if not code else "(unknown)"))
        for j, v in ((3, inv.get(code, 0)), (4, cred.get(code, 0)), (6, gross.get(code, 0)), (7, void.get(code, 0))):
            if round(v, 2):
                c = ws.cell(r, j, round(v, 2))
                c.font = BLUE
                c.number_format = MONEY
        ws.cell(r, 5, f"=N(C{r})+N(D{r})").number_format = MONEY
        ws.cell(r, 5).font = BOLD
        ws.cell(r, 8, count[code]).font = BODY
        r += 1
    ws.cell(r, 1, "Total").font = BOLD
    for j in range(3, 9):
        col = get_column_letter(j)
        c = ws.cell(r, j, f"=SUM({col}4:{col}{r - 1})")
        c.font = BOLD
        c.number_format = MONEY if j < 8 else "#,##0"
    for j in range(1, 9):
        ws.cell(r, j).fill = TOTAL_FILL
        ws.cell(r, j).border = TOP
    ws.cell(r + 2, 1, "Credit notes etc. = credit notes, overpayments and prepayments (negative). Voided invoices are not counted "
                      "(owner, 28 Sep 2026); the voided column shows them for reference. Xero's Receivable Invoice Summary includes them.").font = MUTED

# every line in the range
ws = wb.create_sheet("Lines")
header(ws, 1, ["Company", "Date", "Type", "Status", "Number", "Contact", "Reference", "Code", "Account", "Description",
               "Ex GST", "Inc GST"], [9, 11, 12, 11, 12, 40, 22, 7, 22, 50, 13, 13], freeze_col=1)
r = 2
for org in ORGS:
    for l in sorted(in_range[org], key=lambda l: (l["account"], l["date"], l["number"])):
        vals = [org, l["date"], l["kind"], l["status"], l["number"], l["contact"], l["reference"], l["account"],
                names[org].get(l["account"], ""), l["description"][:200]]
        for j, v in enumerate(vals, start=1):
            text(ws.cell(r, j), v)
        for j, f in ((11, "net"), (12, "gross")):
            c = ws.cell(r, j, round(l["sign"] * l[f], 2))
            c.number_format = MONEY
            c.font = BODY
        r += 1
ws.auto_filter.ref = f"A1:L{r - 1}"

# reconciliation with the whole month
s = wb["Summary ex GST"]
r = tot_row + 2
s.cell(r, 1, "Check").font = BOLD
r += 1
header_row = r
for j, h in enumerate(["", "", *ORGS], start=1):
    s.cell(r, j, h).font = BOLD
rows = [
    (f"Whole month inc GST (1-{max(l['date'] for o in ORGS for l in data['orgs'][o]['lines'])[8:]} {MON}, = Monthly sales tab)",
     lambda org: data["orgs"][org]["check"]["gross"]),
    (f"of which dated after {end} (not in this file), inc GST",
     lambda org: sum(l["sign"] * l["gross"] for l in data["orgs"][org]["lines"] if l["date"] > end)),
    (f"of which dated before {start} (not in this file), inc GST",
     lambda org: sum(l["sign"] * l["gross"] for l in data["orgs"][org]["lines"] if l["date"] < start)),
]
for label, f in rows:
    r += 1
    s.cell(r, 2, label).font = BODY
    for j, org in enumerate(ORGS, start=3):
        c = s.cell(r, j, round(f(org), 2))
        c.font = BLUE
        c.number_format = MONEY
r += 1
text(s.cell(r, 2), f"= this file ({LABEL}) inc GST", BOLD)
for j in range(3, 7):
    col = get_column_letter(j)
    c = s.cell(r, j, f"={col}{r - 3}-{col}{r - 2}-{col}{r - 1}")
    c.font = BOLD
    c.number_format = MONEY
r += 1
s.cell(r, 2, "'Summary inc GST' total (should match the line above)").font = MUTED
for j in range(3, 7):
    col = get_column_letter(j)
    c = s.cell(r, j, f"='Summary inc GST'!{col}{tot_row}")
    c.font = Font(name=ARIAL, size=10, color="008000")
    c.number_format = MONEY

wb.save(OUT)
print("saved", OUT, "codes", len(codes))
