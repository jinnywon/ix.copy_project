"""Repeating invoices whose reference has something after the date's "]" (e.g. 'S1 [Month Year]"', 'S4d [Month Year]-').

Input: - growth/_inputs/xa-refs.json (refs-gather.mjs). Owner, 28 Sep 2026: SOR and TF only.
Usage: REFS_LABEL="Sep 2026" python scripts/revenue/refs-after-date.py
"""
import collections
import json
import os

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

GROWTH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "- growth")
LABEL = os.environ.get("REFS_LABEL", "Sep 2026")
ORGS = [o for o in os.environ.get("REFS_ORGS", "SOR,TF").split(",") if o]
OUT = os.path.join(GROWTH, f"References with text after the date ({LABEL}).xlsx")
data = json.load(open(os.path.join(GROWTH, "_inputs", "xa-refs.json"), encoding="utf-8"))

HEAD = Font(name="Arial", size=10, bold=True, color="FFFFFF")
FILL = PatternFill("solid", fgColor="1F4E78")
BODY = Font(name="Arial", size=10)
BOLD = Font(name="Arial", size=10, bold=True)


def text(cell, value, font=BODY):
    cell.value = value if value != "" else None
    if isinstance(value, str) and value.startswith(("=", "+", "-", "@")):
        cell.data_type = "s"  # '-' or '=' on its own is text, not a formula
    cell.font = font


def header(ws, names, widths):
    for j, (n, w) in enumerate(zip(names, widths), start=1):
        c = ws.cell(1, j, n)
        c.font, c.fill = HEAD, FILL
        c.alignment = Alignment(horizontal="center", vertical="center")
        ws.column_dimensions[get_column_letter(j)].width = w
    ws.freeze_panes = "A2"


rows = []
for org in ORGS:
    for x in data[org]["repeating"]:
        ref = x["ref"]
        if "]" not in ref:
            continue
        after = ref.rsplit("]", 1)[1]
        if after.strip():
            rows.append((org, after.strip(), ref, x["contact"]))
rows.sort(key=lambda r: (r[0], r[1], r[3].casefold()))

wb = openpyxl.Workbook()
summary = wb.active
summary.title = "Summary"
header(summary, ["After ]"] + ORGS + ["Total"], [12] + [10] * len(ORGS) + [10])
counts = collections.Counter((r[1], r[0]) for r in rows)
marks = sorted({r[1] for r in rows}, key=lambda m: (-sum(counts[(m, o)] for o in ORGS), m))
r = 2
for m in marks:
    text(summary.cell(r, 1), m, BOLD)
    for j, org in enumerate(ORGS, start=2):
        if counts[(m, org)]:
            summary.cell(r, j, counts[(m, org)]).font = BODY
    summary.cell(r, 2 + len(ORGS), f"=SUM(B{r}:{get_column_letter(1 + len(ORGS))}{r})").font = BOLD
    r += 1
summary.cell(r, 1, "Total").font = BOLD
for j in range(2, 3 + len(ORGS)):
    col = get_column_letter(j)
    summary.cell(r, j, f"=SUM({col}2:{col}{r - 1})").font = BOLD

full = wb.create_sheet("List")
header(full, ["Company", "After ]", "Reference", "Contact"], [9, 10, 34, 60])
for i, row in enumerate(rows, start=2):
    for j, v in enumerate(row, start=1):
        text(full.cell(i, j), v)
full.auto_filter.ref = f"A1:D{len(rows) + 1}"

wb.save(OUT)
print("saved", OUT, "rows", len(rows), "marks", marks)
