"""Refresh the owner's reference renaming plan (Admin "Reference types.xlsx") with today's Xero counts — in place.

Owner, 29 Sep 2026. Their Summary sheet: A current reference · B Update to · C SOR · D (SOR team) · F TPM · H TF ·
I/J (people) · K/L (teams) · M Total =SUM(C:H) · O–U staff table. This script only writes:
  C/E/F/H counts (E = TCCS, new) = sites still on the current name + sites already renamed to "Update to"
  N "Old name left" = sites still on the current name (when it differs from Update to)
  new rows (below the list, notes moved down) for types that are in Xero but not in the plan
  the generated sheets (per company + All references), rebuilt from today's data
Everything else (their notes, teams, people, the staff table, formatting) is left as it is.

Usage: python scripts/revenue/refs-update-plan.py <plan.xlsx in> <plan.xlsx out>
Input data: - growth/_inputs/xa-refs.json (refs-gather.mjs).
"""
import collections
from copy import copy
import json
import os
import sys

import openpyxl
from openpyxl.styles import Font, PatternFill

src, out = sys.argv[1], sys.argv[2]
HERE = os.path.dirname(os.path.abspath(__file__))
code = open(os.path.join(HERE, "refs-build.py"), encoding="utf-8").read()
ns = {"__file__": os.path.join(HERE, "refs-build.py")}
exec(code[: code.index("ARIAL =")], ns)  # ref_type() and the data loader, same rules as the reference file
ref_type = ns["ref_type"]
data = json.load(open(os.path.join(HERE, "..", "..", "- growth", "_inputs", "xa-refs.json"), encoding="utf-8"))

ORGS = ["TPM", "TCCS", "SOR", "TF"]
COL = {"SOR": 3, "TCCS": 5, "TPM": 6, "TF": 8}  # C, E (new), F, H
LEFT = 14  # N
counts = {o: collections.Counter(ref_type(x["ref"]).lower() for x in data[o]["repeating"]) for o in ORGS}
display = {}  # lower → how it is written in Xero (most common spelling)
for o in ORGS:
    for x in data[o]["repeating"]:
        display.setdefault(ref_type(x["ref"]).lower(), ref_type(x["ref"]))

wb = openpyxl.load_workbook(src)
ws = wb["Summary"]

# plan rows: from the row after "current reference | Update to" to the first empty A
start = next(r for r in range(1, ws.max_row + 1)
             if isinstance(ws.cell(r, 1).value, str) and "reference" in ws.cell(r, 1).value.lower()
             and isinstance(ws.cell(r, 2).value, str) and "update" in ws.cell(r, 2).value.lower()) + 1
rows = []
r = start
while isinstance(ws.cell(r, 1).value, str) and ws.cell(r, 1).value.strip():
    a = ws.cell(r, 1).value.strip()
    b = (ws.cell(r, 2).value or "").strip() if isinstance(ws.cell(r, 2).value, str) else ""
    old = {o: ws.cell(r, COL[o]).value if o != "TCCS" else None for o in ORGS}
    rows.append((r, a, b, old))
    r += 1
end = r - 1  # last plan row

# Each name's sites go to one row per company: the first row that had sites in that company, else the first row.
claimed: dict[tuple[str, str], int] = {}


def owner(org: str, name: str, row: int, had: bool) -> bool:
    key = (org, name.lower())
    if key not in claimed:
        candidates = [x for x in rows if name.lower() in (x[1].lower(), x[2].lower())]
        pick = next((x[0] for x in candidates if isinstance(x[3].get(org), (int, float)) and x[3][org]), candidates[0][0])
        claimed[key] = pick
    return claimed[key] == row


matched = set()
for row, a, b, _old in rows:
    left_total = 0
    for org in ORGS:
        n = 0
        if owner(org, a, row, True):
            n_old = counts[org][a.lower()]
            n += n_old
            if b and b.lower() != a.lower():
                left_total += n_old
        if b and b.lower() != a.lower() and owner(org, b, row, True):
            n += counts[org][b.lower()]
        c = ws.cell(row, COL[org])
        c.value = n or None
    ws.cell(row, LEFT).value = left_total or None
    matched.update({a.lower(), b.lower()} - {""})

# TCCS / Old name left headers (row 1, like SOR / TPM / TF)
ws.cell(1, COL["TCCS"]).value = "TCCS"
ws.cell(1, LEFT).value = "Old name left"
for c in (COL["TCCS"], LEFT):
    ws.cell(1, c).font = copy(ws.cell(1, COL["SOR"]).font)
    ws.cell(1, c).fill = copy(ws.cell(1, COL["SOR"]).fill)
    ws.cell(1, c).alignment = copy(ws.cell(1, COL["SOR"]).alignment)

# types in Xero that the plan doesn't have → new rows right after the list (the notes below move down)
all_types = collections.Counter()
for o in ORGS:
    all_types.update(counts[o])
missing = sorted((t for t in all_types if t not in matched), key=lambda t: (t != "(no reference)", t))
if missing:
    ws.insert_rows(end + 1, len(missing))
    new_fill = PatternFill("solid", fgColor="FFF2CC")
    for i, t in enumerate(missing):
        rr = end + 1 + i
        ws.cell(rr, 1).value = display[t]
        ws.cell(rr, 1).data_type = "s"
        ws.cell(rr, 1).fill = new_fill
        for org in ORGS:
            ws.cell(rr, COL[org]).value = counts[org][t] or None
        ws.cell(rr, 13).value = f"=SUM(C{rr}:H{rr})"
        ws.cell(rr, 13).font = Font(bold=True)
    note_row = end + len(missing) + 1
    ws.cell(note_row, 1).value = None
last = end + len(missing)
ws.auto_filter.ref = f"A1:N{last}"

# generated sheets: per company + All references, from today's data
for name in ["SOR", "TF", "TPM", "TCCS", "All references"]:
    if name in wb.sheetnames:
        del wb[name]
HEAD = Font(name="Arial", size=10, bold=True, color="FFFFFF")
FILL = PatternFill("solid", fgColor="1F4E78")
for org in ORGS:
    s = wb.create_sheet(org)
    s.append(["Reference type", "Repeating", "Example reference", "Example contact"])
    ex = {}
    for x in data[org]["repeating"]:
        ex.setdefault(ref_type(x["ref"]), (x["ref"], x["contact"]))
    c = collections.Counter(ref_type(x["ref"]) for x in data[org]["repeating"])
    for t, n in sorted(c.items(), key=lambda kv: (-kv[1], kv[0])):
        s.append([t, n, ex[t][0], ex[t][1]])
    for cell in s[1]:
        cell.font, cell.fill = HEAD, FILL
    for col, w in zip("ABCD", (24, 11, 36, 60)):
        s.column_dimensions[col].width = w
    s.freeze_panes = "A2"
full = wb.create_sheet("All references")
full.append(["Company", "Reference type", "Reference", "Contact"])
for org in ORGS:
    for x in sorted(data[org]["repeating"], key=lambda x: (ref_type(x["ref"]), x["contact"])):
        full.append([org, ref_type(x["ref"]), x["ref"], x["contact"]])
for cell in full[1]:
    cell.font, cell.fill = HEAD, FILL
for col, w in zip("ABCD", (9, 22, 40, 60)):
    full.column_dimensions[col].width = w
full.freeze_panes = "A2"
full.auto_filter.ref = f"A1:D{full.max_row}"
for sh in wb.worksheets:  # contact names like "=Core Building" are text
    for row in sh.iter_rows(min_row=2):
        for cell in row:
            if isinstance(cell.value, str) and cell.value.startswith(("=", "+", "-", "@")) and not cell.value.startswith("=SUM("):
                cell.data_type = "s"

wb.save(out)
print("rows", len(rows), "new rows", len(missing), [display[t] for t in missing])
