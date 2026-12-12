"""로컬 실행용 CLI.

    python run_local.py <Xero추출.xlsx> <서브인보이스.xlsx> [출력.xlsx] [시트명|ALL] [rules.xlsx]
"""
import sys
from pathlib import Path

from margin_engine import run


def main(argv):
    if len(argv) < 3:
        print(__doc__)
        return 1
    xero, inv = argv[1], argv[2]
    out = argv[3] if len(argv) > 3 else str(Path(inv).with_name(Path(inv).stem + "_Xero_Margin.xlsx"))
    sheets = argv[4] if len(argv) > 4 else "ALL"
    rules = argv[5] if len(argv) > 5 else None
    data, results = run(xero, inv, rules_path=rules, sheets=sheets, xero_label=Path(xero).name)
    try:
        Path(out).write_bytes(data)
    except PermissionError:
        out = out.replace(".xlsx", "_v2.xlsx"); Path(out).write_bytes(data)
        print("출력 파일이 열려 있어 다른 이름으로 저장:", out)
    for st in results:
        print("  %-16s 서브 %3d줄 | 미매칭 %2d | 주소수정 %2d | 확인 %2d | sub/wk %9.2f xero/wk %9.2f margin %s" % (
            st["sheet"], st["sub_lines"], st["unmatched"], st.get("name_fix", 0), st["flags"], st["sw"], st["xw"],
            ("%.1f%%" % (st["margin"] * 100)) if st["margin"] is not None else "-"))
    print("saved", out)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
