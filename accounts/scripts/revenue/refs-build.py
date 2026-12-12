"""Reference types (the part before the date) on repeating invoices, per org (owner, 28 Sep 2026: repeating only)."""
import collections
import json
import os
import re

import openpyxl
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "- growth")
LABEL = os.environ.get("REFS_LABEL", "Sep 2026")  # e.g. "Oct 2026"
OUT = os.environ.get("REFS_OUT") or os.path.join(OUT_DIR, f"Reference types - repeating ({LABEL}).xlsx")
data = json.load(open(os.path.join(OUT_DIR, "_inputs", "xa-refs.json"), encoding="utf-8"))
ORGS = [o for o in os.environ.get("REFS_ORGS", "SOR,TF").split(",") if o]  # owner, 28 Sep 2026: SOR and TF only

MONTHS = r"january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec"


def ref_type(ref: str) -> str:
    r = ref.strip()
    # Only the part before the date (owner): "C2 [Month Year]*" → "C2" — anything after "[" is dropped
    before = r.split("[", 1)[0].strip()
    if before:
        r = before
    r = re.sub(r"\[[^\]]*\]", " ", r)                       # [Month Year], [Week] … (when the date comes first)
    r = re.sub(r"\bmonth\s+year\]?", " ", r, flags=re.I)     # "Month Year]" typed without "["
    r = re.sub(rf"({MONTHS})\.?\s*,?\s*(\d{{4}}|\d{{2}})?\b", " ", r, flags=re.I)  # August 2026 (also glued: C3S4September)
    r = re.sub(r"\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b", " ", r)  # 01/08/2026
    r = re.sub(r"\b20\d{2}\b", " ", r)
    r = re.sub(r"\s{2,}", " ", r).strip(" -,/")
    return r or "(no reference)"


ARIAL = "Arial"
HEAD = Font(name=ARIAL, size=10, bold=True, color="FFFFFF")
FILL = PatternFill("solid", fgColor="1F4E78")
BODY = Font(name=ARIAL, size=10)
BOLD = Font(name=ARIAL, size=10, bold=True)
MUTED = Font(name=ARIAL, size=9, italic=True, color="7F7F7F")
TITLE = Font(name=ARIAL, size=14, bold=True)


def header(ws, row, names, widths):
    for j, (n, w) in enumerate(zip(names, widths), start=1):
        c = ws.cell(row, j, n)
        c.font = HEAD
        c.fill = FILL
        c.alignment = Alignment(horizontal="center", wrap_text=True)
        ws.column_dimensions[get_column_letter(j)].width = w
    ws.freeze_panes = ws.cell(row + 1, 1)


def text(cell, value, font):
    """Write text as text — names like '=Core Building' would otherwise be read as a (broken) formula."""
    cell.value = value
    if isinstance(value, str) and value.startswith(("=", "+", "-", "@")) and not value.startswith("=SUM("):
        cell.data_type = "s"
    cell.font = font
    return cell


wb = openpyxl.Workbook()
summary = wb.active
summary.title = "Summary"
per_org = {org: collections.Counter(ref_type(x["ref"]) for x in data[org]["repeating"]) for org in ORGS}
all_types = collections.Counter()
for org in ORGS:
    all_types.update(per_org[org])

# Owner's layout (28 Sep 2026): header on row 1, "(no reference)" first then A→Z, a Description column for notes.
# DESCRIPTIONS = the owner's own notes (typed in the file on 28 Sep 2026); add more here to keep them on rebuilds.
DESCRIPTIONS = {
    "ACC": "do not count",
    "C2": "Commercial c2 담당",
    "C2C4": "commercial FOC",
    "C2S2": "Commercial & S2",
    "C2S3": "Commercial & S3",
    "C2S4j": "Commercial & S4",
    "C2S5": "Commercial & S5",
    "C4": "Commercial c4 담당",
    "C4 204": "Commercial - Tenancy invoice",
    "C4 302": "Commercial - Tenancy invoice",
    "C4 303": "Commercial - Tenancy invoice",
    "C4 304": "Commercial - Tenancy invoice",
    "C4 305": "Commercial - Tenancy invoice",
    "C4 COMMON": "Commercial - common area invoice",
    "C4 CONSUMABLES": "Commercial - consumables invoice",
}
# The owner's notes from an earlier copy of this file (REFS_NOTES_FROM = its path): every text column after "Total"
# on its Summary sheet is carried over by reference type. Types written with a trailing mark there ('S2 "', 'S1 *')
# are merged into the plain type; the plain type's own note wins.
NOTE_COLS = ["Description"]
NOTES = {t: [d] for t, d in DESCRIPTIONS.items()}
merged_notes = []  # (old type, note) that could not be kept because the plain type already had one
notes_from = os.environ.get("REFS_NOTES_FROM")
if notes_from:
    old = openpyxl.load_workbook(notes_from)["Summary"]
    head = [c.value for c in old[1]]
    tot = head.index("Total") + 1
    extra = max(old.max_column - tot, 1)
    NOTE_COLS = ["Description"] + [f"Note {k + 1}" for k in range(1, extra)]
    imported, variants = {}, {}
    for row in old.iter_rows(min_row=2):
        name = row[0].value
        if not isinstance(name, str) or name == "Total":
            continue
        vals = [c.value.strip() if isinstance(c.value, str) and not c.value.startswith("=") else "" for c in row[tot:tot + extra]]
        vals += [""] * (extra - len(vals))
        if not any(vals):
            continue
        base = name.rstrip(' "*-=}]').strip()
        (imported if base == name else variants).setdefault(base, vals if base == name else (name, vals))
    for base, (name, vals) in variants.items():
        if base in imported:
            if vals != imported[base]:
                merged_notes.append((name, " / ".join(v for v in vals if v)))
        else:
            imported[base] = vals
    NOTES = {**{t: [d] + [""] * (extra - 1) for t, d in DESCRIPTIONS.items()}, **imported}

# The owner's renaming plan (REFS_UPDATE_FROM = their working file, 29 Sep 2026): Summary rows under the header
# "current reference" | "Update to". A type can map to several targets (e.g. TL → ESMP / WMP / C). Types that are
# already a target (renamed in Xero) show "✔ updated".
UPDATE_TO: dict[str, list[str]] = {}
update_from = os.environ.get("REFS_UPDATE_FROM")
if update_from:
    plan_ws = openpyxl.load_workbook(update_from, data_only=True)["Summary"]
    started = False
    for a, b, *_ in plan_ws.iter_rows(values_only=True):
        if not started:
            started = isinstance(a, str) and "reference" in a.lower() and isinstance(b, str) and "update" in b.lower()
            continue
        if not isinstance(a, str) or not a.strip():
            break
        if isinstance(b, str) and b.strip() and b.strip() not in UPDATE_TO.setdefault(a.strip(), []):
            UPDATE_TO[a.strip()].append(b.strip())
    targets = {v for vs in UPDATE_TO.values() for v in vs}

    def update_for(t: str) -> str:
        if t in UPDATE_TO:
            vals = UPDATE_TO[t]
            return "✔ same" if vals == [t] else " / ".join(vals)
        return "✔ updated" if t in targets else ""

    NOTE_COLS = ["Update to"] + NOTE_COLS
    NOTES = {t: [update_for(t)] + NOTES.get(t, [""] * (len(NOTE_COLS) - 1)) for t in set(all_types) | set(NOTES)}

TOT, DESC = 2 + len(ORGS), 3 + len(ORGS)  # columns after the per-company counts
LAST_ORG = get_column_letter(1 + len(ORGS))
header(summary, 1, ["Reference type"] + ORGS + ["Total"] + NOTE_COLS, [26] + [10] * len(ORGS) + [10, 44] + [14] * (len(NOTE_COLS) - 1))
summary["A1"].comment = Comment(
    "Reference type = the part of the reference before the date ([Month Year], 'August 2026', 01/08/2026 …); "
    "anything after the date (e.g. a trailing \" or *) is shown in 'All references' → 'After date'. "
    "Counts = repeating invoices (sales, not deleted). Xero, " + LABEL + ".", "Claude")
order = sorted(all_types, key=lambda t: (t != "(no reference)", t.casefold()))
r = 2
for t in order:
    text(summary.cell(r, 1), t, BOLD if t != "(no reference)" else MUTED)
    for j, org in enumerate(ORGS, start=2):
        if per_org[org].get(t):
            summary.cell(r, j, per_org[org][t]).font = BODY
    summary.cell(r, TOT, f"=SUM(B{r}:{LAST_ORG}{r})").font = BOLD
    for k, v in enumerate(NOTES.get(t, [])):
        if v:
            text(summary.cell(r, DESC + k), v, BODY)
    r += 1
summary.cell(r, 1, "Total").font = BOLD
for j in range(2, TOT + 1):
    col = get_column_letter(j)
    summary.cell(r, j, f"=SUM({col}2:{col}{r - 1})").font = BOLD
summary.auto_filter.ref = f"A1:{get_column_letter(DESC + len(NOTE_COLS) - 1)}{r - 1}"
if merged_notes:
    r += 2
    summary.cell(r, 1, "Notes on the old 'type + mark' rows (now merged into the plain type):").font = MUTED
    for name, note in merged_notes:
        r += 1
        text(summary.cell(r, 1), name, MUTED)
        text(summary.cell(r, 2), note, MUTED)

# one sheet per org
for org in ORGS:
    ws = wb.create_sheet(org)
    rep = per_org[org]
    ws["A1"] = f"{org} — reference types (repeating invoices)"
    ws["A1"].font = TITLE
    header(ws, 3, ["Reference type", "Repeating", "Example reference", "Example contact"], [26, 12, 38, 50])
    examples = {}
    for x in data[org]["repeating"]:
        examples.setdefault(ref_type(x["ref"]), (x["ref"], x["contact"]))
    r = 4
    for t in sorted(rep, key=lambda k: (-rep[k], k)):
        text(ws.cell(r, 1), t, BOLD if t != "(no reference)" else MUTED)
        ws.cell(r, 2, rep[t]).font = BODY
        ex_ref, ex_contact = examples[t]
        text(ws.cell(r, 3), ex_ref, MUTED)
        text(ws.cell(r, 4), ex_contact, MUTED)
        r += 1
    ws.cell(r, 1, "Total").font = BOLD
    ws.cell(r, 2, f"=SUM(B4:B{r - 1})").font = BOLD

# full list
full = wb.create_sheet("All references")
full_cols = ["Company", "Reference type"] + (["Update to"] if UPDATE_TO else []) + ["After date", "Reference", "Contact"]
header(full, 1, full_cols, [9, 22] + ([16] if UPDATE_TO else []) + [11, 40, 50])
r = 2
for org in ORGS:
    for x in sorted(data[org]["repeating"], key=lambda x: (ref_type(x["ref"]), x["contact"])):
        after = x["ref"].split("]", 1)[1].strip() if "[" in x["ref"] and "]" in x["ref"] else ""
        t = ref_type(x["ref"])
        vals = [org, t] + ([NOTES.get(t, [""])[0]] if UPDATE_TO else []) + [after, x["ref"], x["contact"]]
        for j, v in enumerate(vals, start=1):
            text(full.cell(r, j), v, BODY)
        r += 1
full.auto_filter.ref = f"A1:{get_column_letter(len(full_cols))}{r - 1}"

os.makedirs(OUT_DIR, exist_ok=True)
wb.save(OUT)
print("saved", OUT, "types:", len(all_types))
