"""Home week → the weekly Excel in the owner's 새형식 format (.xlsm, 18 Nov 2026).

The template (home_template.xlsm) is the owner's checked file "15112026 Invoice 414 (W2) - Checked 16112026 -
새형식.xlsm" with the customer cells emptied. It keeps everything that file has: fonts and colours, the Extra and
OfficeStrata tables, the colour rules (with the selected-row highlight), the HLRow names, the row-highlight macro, the
comments and the "formula" guide sheet. This script lays the week's rows into it; every row number that moves (the
number of house lines and extra lines changes every week) is moved in the formulas, colour-rule ranges, tables and the
guide text the same way.

usage: python home_xlsm.py <template.xlsm> <out.xlsm>  (the week as JSON on stdin, see server/home.ts)
"""
import copy
import datetime
import json
import re
import sys

import openpyxl
from openpyxl.formatting.formatting import ConditionalFormattingList
from openpyxl.styles import PatternFill
from openpyxl.worksheet.cell_range import MultiCellRange
from openpyxl.worksheet.datavalidation import DataValidationList

# template layout: house lines 3..21, "Extra & One-off" 22, extra lines 23..24, "Office & Strata" 25, office line 26,
# 주간 요약 / 정산 27..38 (선지급금 in F37)
T_FIRST, T_LAST, T_XHEAD, T_X1, T_X2, T_OHEAD, T_OFFICE, T_SUM1, T_SUM2 = 3, 21, 22, 23, 24, 25, 26, 27, 38
PINK = PatternFill("solid", fgColor="FFFFC7CE")
CHOOSE = '=CHOOSE(WEEKDAY(A{r}),"일요일","월요일","화요일","수요일","목요일","금요일","토요일")'


def pct(r):
    return f'IF(AND(ISNUMBER(F{r}),F{r}<>0,ROUND(I{r},2)<>ROUND(F{r}*0.2,2)),"커미션 "&TEXT(I{r}/F{r},"0%")'


def q(s):
    return s.replace('"', '""')


def main():
    tpl, out = sys.argv[1], sys.argv[2]
    w = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    wb = openpyxl.load_workbook(tpl, keep_vba=True)
    ws, guide = wb.worksheets[0], wb.worksheets[1]

    n_home = sum(len(d["rows"]) for d in w["days"])
    L = T_FIRST + max(n_home, 1) - 1
    X1 = L + 2
    X2 = X1 + max(len(w["extras"]), 1) - 1
    OH, O = X2 + 1, X2 + 2
    shift = O - T_OFFICE

    def new_row(r):
        if r < T_FIRST:
            return r
        if r < T_LAST:
            return min(r, L)
        return {T_LAST: L, T_XHEAD: L + 1, T_X1: X1, T_X2: X2, T_OHEAD: OH, T_OFFICE: O}.get(r, r + shift)

    ref = re.compile(r"(?<![A-Za-z0-9_\[])(\$?[A-J]\$?)(\d{1,2})(?![A-Za-z0-9])")

    def remap(text):
        if not isinstance(text, str):
            return text
        text = ref.sub(lambda m: m.group(1) + str(new_row(int(m.group(2)))), text)
        return re.sub(r"(\d+)~(\d+)행", lambda m: f"{new_row(int(m.group(1)))}~{new_row(int(m.group(2)))}행", text)

    # ---- what we keep from the template sheet, then empty it
    style = {(r, c): copy.copy(ws.cell(r, c)._style) for r in range(1, T_SUM2 + 1) for c in range(1, 11)}
    height = {r: ws.row_dimensions[r].height for r in range(1, T_SUM2 + 1)}
    value = {(r, c): ws.cell(r, c).value for r in [1, 2, T_XHEAD, T_OHEAD, *range(T_SUM1, T_SUM2 + 1)] for c in range(1, 11)}
    comments = {"A1": ws["A1"].comment, "F37": ws["F37"].comment}
    rules = [(str(cf.sqref), list(cf.rules)) for cf in ws.conditional_formatting]
    dv = ws.data_validations.dataValidation[0]
    for m in list(ws.merged_cells.ranges):
        ws.unmerge_cells(str(m))
    ws._cells.clear()
    for r in list(ws.row_dimensions):
        del ws.row_dimensions[r]

    def put(r, tr, values=None):
        """Row r gets template row tr's styles and height; values {col: value}."""
        for c in range(1, 11):
            ws.cell(r, c)._style = copy.copy(style[(tr, c)])
        ws.row_dimensions[r].height = height[tr]
        for c, v in (values or {}).items():
            ws.cell(r, c).value = v

    # ---- title and header
    put(1, 1, {c: value[(1, c)] for c in range(1, 11)})
    y, mo, d = map(int, w["sunday"].split("-"))
    ws["A1"].value = datetime.datetime(y, mo, d)
    ws["A1"].number_format = "dd/mm/yyyy"  # assigning a date resets the format
    ws["C1"].value = value[(1, 3)].replace("Invoice 0414", f"Invoice {w['number']:04d}")
    put(2, 2, {c: value[(2, c)] for c in range(1, 11)})
    ws.title = w["sheet"]

    def line(r, row, tr, offset, first):
        vals = {
            3: row["name"], 4: row["address"] or None, 5: row["week"] or None, 6: row["price"],
            7: f"=F{r}-H{r}", 8: row["invoice"] or None, 9: f"=F{r}*{row['rate']:g}" if row["rate"] > 0 else None,
        }
        note = row.get("excelNote", "")
        vals[10] = f'={pct(r)}&", ","")&"{q(note)}"' if note else f'={pct(r)},"")'
        if first:
            vals[1] = f"=$A$1-{offset}"
            vals[2] = CHOOSE.format(r=r)
        put(r, tr, vals)
        if row.get("check"):
            ws.cell(r, 3).fill = copy.copy(PINK)
            ws.cell(r, 4).fill = copy.copy(PINK)

    # ---- house lines, one merged date/day per day
    r = T_FIRST
    for day in w["days"]:
        start, n = r, len(day["rows"])
        for i, row in enumerate(day["rows"]):
            tr = T_FIRST if i == 0 else (6 if i == n - 1 else 4)
            line(r, row, tr, day["offset"], i == 0)
            for c in range(3, 11):  # the last house line keeps the template's last-line look
                if r == L:
                    ws.cell(r, c)._style = copy.copy(style[(T_LAST, c)])
                    if row.get("check") and c in (3, 4):
                        ws.cell(r, c).fill = copy.copy(PINK)
            r += 1
        if n > 1:
            ws.merge_cells(f"A{start}:A{r - 1}")
            ws.merge_cells(f"B{start}:B{r - 1}")
    if n_home == 0:
        put(T_FIRST, T_FIRST, {7: f"=F{T_FIRST}-H{T_FIRST}", 10: f"={pct(T_FIRST)},\"\")"})

    # ---- Extra & One-off (table "Extra")
    put(L + 1, T_XHEAD, {c: value[(T_XHEAD, c)] for c in range(1, 11)})
    sx = "Extra[[#This Row],[집 가격]]"
    for i, ex in enumerate(w["extras"] or [None]):
        rr = X1 + i
        tr = T_X2 if (i and i == len(w["extras"]) - 1) else T_X1
        vals = {7: f"={sx}-Extra[[#This Row],[Invoice]]", 9: f"={sx}*0.2"}
        base = f"IF(AND(ISNUMBER({sx}),{sx}<>0,ROUND(Extra[[#This Row],[커미션]],2)<>ROUND({sx}*0.2,2)),\"커미션 \"&TEXT(Extra[[#This Row],[커미션]]/{sx},\"0%\")"
        vals[10] = f"={base},\"\")"
        if ex:
            vals.update({1: f"=$A$1-{ex['offset']}", 2: CHOOSE.format(r=rr), 3: ex["name"], 4: ex["address"] or None,
                         5: ex["week"] or None, 6: ex["price"], 8: ex["invoice"] or None})
            if ex["rate"] != 0.2:
                vals[9] = f"={sx}*{ex['rate']:g}" if ex["rate"] > 0 else None
            if ex.get("excelNote"):
                vals[10] = f'={base}&", ","")&"{q(ex["excelNote"])}"'
        put(rr, tr, vals)
    ws.tables["Extra"].ref = f"A{X1}:J{X2}"

    # ---- Office & Strata (table "OfficeStrata"): one empty line to fill in
    put(OH, T_OHEAD, {c: value[(T_OHEAD, c)] for c in range(1, 11)})
    put(O, T_OFFICE, {8: "=OfficeStrata[[#This Row],[집 가격]]-OfficeStrata[[#This Row],[Cash]]"})
    ws.tables["OfficeStrata"].ref = f"A{O}:J{O}"

    # ---- 주간 요약 / 정산
    for tr in range(T_SUM1, T_SUM2 + 1):
        put(tr + shift, tr, {c: remap(value[(tr, c)]) for c in range(1, 11)})
    ws[f"F{37 + shift}"].value = w["advance"]

    # ---- comments, colour rules, Week drop-down
    ws["A1"].comment = copy.copy(comments["A1"])
    ws[f"F{37 + shift}"].comment = copy.copy(comments["F37"])
    ws.conditional_formatting = ConditionalFormattingList()
    for sqref, rs in rules:
        for rule in rs:
            ws.conditional_formatting.add(" ".join(remap(p) for p in sqref.split()), rule)
    ws.data_validations = DataValidationList()
    dv.sqref = MultiCellRange(f"E3:E{L} E{X1}:E{X2} E{O}")
    ws.data_validations.append(dv)

    # ---- the guide sheet describes this file's rows
    for row in guide.iter_rows():
        for c in row:
            if isinstance(c.value, str) and "SOR_Extra" not in c.value and "B34:F35" not in c.value:
                v = remap(c.value).replace("Week 2", w["sheet"])
                c.value = v.replace("Invoice 0414", f"Invoice {w['number']:04d}")
    wb.active = 0
    wb.save(out)


def customers(path):
    """The house lines of a weekly Excel (old or 새형식) as JSON: name, address, week, price, commission cell."""
    ws = openpyxl.load_workbook(path).worksheets[0]
    cols, out = None, []
    for row in ws.iter_rows():
        vals = [c.value for c in row]
        if cols is None:
            names = {str(v).strip(): i for i, v in enumerate(vals) if v is not None}
            if "이름" in names and "주소" in names:
                cols = names
            continue
        if isinstance(vals[0], str) and vals[0].strip().lower().startswith("extra"):
            break
        get = lambda *keys: next((vals[cols[k]] for k in keys if k in cols and cols[k] < len(vals)), None)
        name, addr = get("이름"), get("주소")
        if not name or not addr or not isinstance(name, str):
            continue
        price, k = get("집 가격", "Rate"), get("커미션")
        out.append({
            "name": name.strip(), "address": str(addr).strip(), "week": str(get("Week", "Week type") or "").strip(),
            "price": price if isinstance(price, (int, float)) else None,
            "kFormula": k if isinstance(k, str) and k.startswith("=") else "",
            "kValue": k if isinstance(k, (int, float)) else None,
        })
    sys.stdout.buffer.write(json.dumps(out, ensure_ascii=False).encode("utf-8"))


if __name__ == "__main__":
    if sys.argv[1] == "--customers":
        customers(sys.argv[2])
    else:
        main()
