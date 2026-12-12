"""Xero 반복 인보이스 vs 서브 인보이스 마진 비교.

사용:
    from margin_engine import run
    out_bytes, results = run(xero_file, invoice_file, rules_path=None, sheets="ALL")
"""
from __future__ import annotations
import io
import re
from pathlib import Path

import openpyxl

from .engine import analyze_sheet, detect_format, load_xero
from .rules import Rules, load_rules
from .writer import write_sheet, write_summary

__all__ = ["run", "load_rules", "Rules"]


def _as_stream(f):
    """경로/bytes/파일객체 → openpyxl 이 두 번 읽을 수 있는 BytesIO."""
    if isinstance(f, (str, Path)):
        return io.BytesIO(Path(f).read_bytes())
    if isinstance(f, (bytes, bytearray)):
        return io.BytesIO(bytes(f))
    data = f.read()
    return io.BytesIO(data)


def _xero_date_from_name(name):
    m = re.search(r"(\d{2}-\d{2}-\d{4})", str(name or ""))
    return m.group(1).replace("-", "/") if m else ""


def run(xero_file, invoice_file, rules_path=None, sheets="ALL", xero_label=""):
    """비교 실행. 반환: (xlsx bytes, 담당자별 stats 리스트)."""
    R = load_rules(rules_path)
    X = load_xero(_as_stream(xero_file), R)
    inv = _as_stream(invoice_file)
    wb_data = openpyxl.load_workbook(inv, data_only=True)   # 값 읽기용
    inv.seek(0)
    wbo = openpyxl.load_workbook(inv)                        # 출력용 (원본 파일은 건드리지 않음)
    if isinstance(sheets, str) and sheets.upper() == "ALL":
        targets = [n for n in wb_data.sheetnames if n not in R.skip_sheets and detect_format(wb_data[n]) is not None]
    else:
        targets = [sheets] if isinstance(sheets, str) else list(sheets)
    if not targets:
        raise ValueError("비교할 시트를 찾지 못했습니다. 서브 인보이스 파일에 'Address/Schedule', 'CLIENT/WEEKLY' 또는 'SP Address/Freq/Per Service' 헤더가 있는 시트가 있어야 합니다.")
    for n in list(wbo.sheetnames):
        if n not in targets:
            del wbo[n]
    results = []
    xero_date = _xero_date_from_name(xero_label)
    for n in targets:
        ctx = analyze_sheet(n, wb_data[n], X, R)
        results.append(write_sheet(ctx, wbo, R, xero_date))
    order = []
    suffix = R.settings.get("review_suffix", " Review")
    for n in targets:
        order += [n + suffix, n]
    wbo._sheets = [wbo[t] for t in order]
    if len(targets) > 1 or any(st.get("by_provider") for st in results):
        write_summary(wbo, results, R)
    if wbo.calculation is None:       # 다른 프로그램이 만든 파일(MyRock 등)은 계산 설정이 없을 수 있다
        from openpyxl.workbook.properties import CalcProperties
        wbo.calculation = CalcProperties()
    wbo.calculation.fullCalcOnLoad = True
    buf = io.BytesIO()
    wbo.save(buf)
    return buf.getvalue(), results
