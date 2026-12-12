"""서식만 있고 값이 없는 빈 열이 XFC(16384열)까지 있는 시트도 빠르게 처리해야 한다 (셀 폭발 방지)."""
import io
import time

import openpyxl
from openpyxl.styles import PatternFill

from margin_engine import run
from tests.conftest import build_invoice_bytes, build_xero_bytes, TEST_SHEET


def test_wide_styled_sheet_is_fast():
    wb = openpyxl.load_workbook(io.BytesIO(build_invoice_bytes()))
    ws = wb[TEST_SHEET]
    fill = PatternFill("solid", fgColor="FFFF00")
    for r in range(1, 60):                       # 실제 파일처럼 행 전체에 서식만 깔린 상태를 흉내
        ws.cell(r, 16384).fill = fill
        ws.cell(r, 200).fill = fill
    b = io.BytesIO(); wb.save(b)
    t = time.time()
    data, stats = run(build_xero_bytes(), b.getvalue(), sheets=TEST_SHEET)
    assert time.time() - t < 20
    out = openpyxl.load_workbook(io.BytesIO(data))[TEST_SHEET + " Review"]
    assert out.cell(2, 10).value == "Incorrect Address/Client name"   # 값 없는 서식 셀은 열 위치 계산에 안 들어감
    assert stats[0]["sub_lines"] == 10
