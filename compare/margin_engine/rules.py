"""규칙(rules) 로더.

직원이 코드 없이 바꿀 수 있는 것들은 전부 rules/rules.xlsx 에 있다.
이 파일의 DEFAULTS 는 rules.xlsx 가 없거나 시트가 비어 있을 때 쓰는 기본값이며,
`python -m margin_engine.rules` 로 기본값에서 rules.xlsx 를 다시 만들 수 있다.
"""
from __future__ import annotations
import re
from dataclasses import dataclass, field
from pathlib import Path

import openpyxl
from openpyxl.styles import Font, PatternFill

HERE = Path(__file__).resolve().parent
DEFAULT_RULES_PATH = HERE.parent / "rules" / "rules.xlsx"

# ---------------------------------------------------------------- 기본값
DEFAULTS = {
    # 설정: key -> value
    "설정": [
        ("margin_low", 0.25, "이 미만이면 Margin 빨강"),
        ("margin_high", 0.40, "이 이상이면 Margin 노랑"),
        ("margin_error", 0.50, "이 이상이면 빨강+노랑 (계산 오류 의심)"),
        ("weeks_per_year", 52, "주당 환산 기준 (Per month × 12 / 52)"),
        ("skip_sheets", "Machine Report,Machine,Inspection,2025 old,Terminated", "인보이스 파일에서 건너뛸 시트 (쉼표 구분). 헤더(Address/Schedule 또는 CLIENT/WEEKLY)가 없는 시트는 자동으로 건너뜀"),
        ("other_entities", "TCCS,TPM", "entity 열이 없는 옛 Xero 추출 파일을 쓸 때 비교하지 않을 조직 코드. entity 열이 있으면 파일에 있는 조직은 자동으로 비교"),
        ("default_entity", "SOR", "서브 인보이스에 조직 표시가 없거나 S1/S2/S4 같은 참조 코드일 때 비교할 Xero 조직"),
        ("variable_prefix", "d)", "Xero 설명이 이걸로 시작하면 고정 월액이 아니라 그 달 횟수(qty)만큼 회당 청구하는 라인 → Per month 무시, 회당 가격 × 연간 횟수로 환산 (쉼표로 여러 개)"),
        ("review_suffix", " Review", "결과 시트 이름 뒤에 붙는 말"),
        ("collapse_columns", "2,3", "결과 시트 오른쪽 비교 열 중 접어둘 열 번호 (1=첫 열). 2,3 = Xero 매칭, Xero 라인"),
        ("xero_sheet", "Repeating Invoices", "Xero 추출 파일에서 읽을 시트"),
        ("summary_sheet", "요약", "통합 파일 맨 앞 요약 시트 이름"),
        ("list3_categories", "MAIN,GREEN,GREEN_TXT,RX,RX_TXT", "하단 3번 리스트에 보여줄 Xero 분류"),
        ("review_extras", "no", "'Extras Below' 아래(전구/엑스트라/영수증)도 Xero 와 비교할지 (yes/no). 기본 no = 정기 라인만 리뷰"),
    ],
    # 결과 시트 오른쪽 열 (J열부터): 제목 / 너비
    "열": [
        ("Incorrect Address/Client name", 40),
        ("Xero 매칭", 20),
        ("Xero 라인 (코드 | 설명 | Xero 단가)", 80),
        ("Per Service", 12),
        ("SUB Service", 12),
        ("XERO WEEK", 12),
        ("SUB WEEK", 12),
        ("Margin", 9),
    ],
    # 도로 약어: 같은 이름으로 취급 (원래 → 약어)
    "도로약어": [
        ("highway", "hwy"), ("road", "rd"), ("street", "st"), ("avenue", "ave"), ("crescent", "cres"), ("cre", "cres"),
        ("place", "pl"), ("parade", "pde"), ("drive", "dr"), ("terrace", "tce"), ("boulevard", "bvd"), ("court", "ct"), ("circuit", "cct"),
    ],
    # 주기 키워드 → 연간 횟수 (위에서부터 먼저 매칭)
    "주기": [
        ("6 monthly", 2), ("6monthly", 2), ("six monthly", 2), ("2 monthly", 6), ("2monthly", 6), ("two monthly", 6), ("two-monthly", 6), ("bi-monthly", 6), ("bi monthly", 6), ("bimonthly", 6), ("quarterly", 4),
        ("yearly", 1), ("annually", 1), ("annual", 1), ("fortnightly", 26), ("monthly", 12), ("4 weekly", 13), ("weekly", 52),
    ],
    # 정기추가 항목 매칭에 쓰는 주제 키워드
    "주제키워드": [
        ("bin",), ("wash",), ("pressure",), ("carpark",), ("garage",), ("tile",), ("glass",), ("balustrade",), ("skylight",), ("door",),
        ("awning",), ("void",), ("roof",), ("backyard",), ("pathway",), ("hose",), ("vacuum",), ("mop",), ("stair",), ("tape",), ("scrub",),
        ("window",), ("entrance",), ("light",), ("fire",), ("storage",), ("floor",), ("lobby",), ("lift",), ("walkway",), ("frame",),
        ("private",), ("carpet",), ("steam",), ("drain",),
        ("lawn",), ("mow",), ("hedg",), ("trim",), ("weed",), ("mulch",), ("fertil",), ("prun",), ("garden",), ("blow",), ("edge",), ("plant",), ("spray",), ("waste",), ("nature strip",),
    ],
    # Xero 코드 → 분류. 앞부분 일치(prefix). 분류: MAIN 정기 / RX 정기추가 / EXTRA 엑스트라 / LIGHT 전구 / CONSUM 소모품 / GARDEN 가드닝 / OTHER 기타
    "Xero코드": [
        ("ex", "EXTRA", "exCleaning, exGardening, exGreen Waste 등"),
        ("Rubbish", "EXTRA", ""),
        ("m1", "LIGHT", "전구 교체"), ("m2", "LIGHT", ""), ("m3", "LIGHT", ""), ("m4", "LIGHT", ""),
        ("Consumables", "CONSUM", ""), ("Washroom", "CONSUM", ""),
        ("Gardening", "GARDEN", "다른 담당"), ("rxGarden", "GARDEN", ""),
        ("rCleaning", "OTHER", "주거 청소"),
        ("rxClean", "RX", "정기추가"),
    ],
    # 무시 목록: 대상(서브/Xero) / 포함 문자열 → 해당 줄은 비교에서 제외
    "무시": [
        ("예시", "여기에 적으면 무시", "이 줄은 예시라 적용되지 않음"),
    ],
}

SHEET_HEADERS = {
    "설정": ("항목", "값", "설명"),
    "열": ("제목", "너비"),
    "도로약어": ("원래", "약어"),
    "주기": ("키워드", "연간횟수"),
    "주제키워드": ("키워드",),
    "Xero코드": ("코드(앞부분)", "분류", "설명"),
    "무시": ("대상(서브/Xero)", "포함 문자열", "메모"),
}


@dataclass
class Rules:
    settings: dict = field(default_factory=dict)
    columns: list = field(default_factory=list)
    abbr: list = field(default_factory=list)          # [(regex, repl)]
    freq_words: list = field(default_factory=list)    # [(word, per_year)]
    subjects: list = field(default_factory=list)
    code_map: list = field(default_factory=list)      # [(prefix, category)]
    ignore_sub: list = field(default_factory=list)
    ignore_xero: list = field(default_factory=list)
    source: str = "defaults"

    # ---- 편의 접근자
    @property
    def weeks(self) -> float:
        return float(self.settings.get("weeks_per_year", 52))

    @property
    def skip_sheets(self) -> set:
        return {s.strip() for s in str(self.settings.get("skip_sheets", "")).split(",") if s.strip()}

    @property
    def other_entities(self) -> set:
        return {s.strip().upper() for s in str(self.settings.get("other_entities", "")).split(",") if s.strip()}

    @property
    def collapse_offsets(self) -> list:
        out = []
        for tok in str(self.settings.get("collapse_columns", "")).split(","):
            tok = tok.strip()
            if tok.isdigit():
                out.append(int(tok) - 1)
            elif tok.upper() in ("K", "L"):      # 옛 설정(열 글자) 호환: teamforce 기준 K,L = 2,3번째
                out.append({"K": 1, "L": 2}[tok.upper()])
        return out

    @property
    def list3_categories(self) -> set:
        return {s.strip() for s in str(self.settings.get("list3_categories", "")).split(",") if s.strip()}

    def margin(self, key: str) -> float:
        return float(self.settings[key])


def _rows_from_sheet(ws):
    rows = []
    for r in ws.iter_rows(min_row=2, values_only=True):
        if r is None or all(v is None or str(v).strip() == "" for v in r):
            continue
        rows.append(tuple(r))
    return rows


def _build(data: dict, source: str) -> Rules:
    R = Rules(source=source)
    for k, v, *_ in data["설정"]:
        R.settings[str(k).strip()] = v
    R.columns = [(str(t), float(w)) for t, w, *_ in data["열"]]
    R.abbr = [(re.compile(r"\b%s\b" % re.escape(str(a).strip().lower())), str(b).strip().lower()) for a, b, *_ in data["도로약어"]]
    R.freq_words = [(str(w).strip().lower(), int(n)) for w, n, *_ in data["주기"]]
    R.subjects = [str(w[0]).strip().lower() for w in data["주제키워드"] if w and w[0]]
    R.code_map = [(str(p).strip(), str(c).strip().upper()) for p, c, *_ in data["Xero코드"]]
    for target, text, *_ in data["무시"]:
        t = str(target or "").strip(); s = str(text or "").strip()
        if not s or t == "예시":
            continue
        if t.lower().startswith("xero"):
            R.ignore_xero.append(s.lower())
        else:
            R.ignore_sub.append(s.lower())
    return R


def load_rules(path: str | Path | None = None) -> Rules:
    """rules.xlsx 를 읽어 Rules 를 만든다. 파일이 없으면 기본값."""
    p = Path(path) if path else DEFAULT_RULES_PATH
    if not p.exists():
        return _build(DEFAULTS, "defaults")
    wb = openpyxl.load_workbook(p, data_only=True)
    data = {}
    for sheet, default_rows in DEFAULTS.items():
        if sheet in wb.sheetnames:
            rows = _rows_from_sheet(wb[sheet])
            data[sheet] = rows if rows else default_rows
        else:
            data[sheet] = default_rows
    return _build(data, str(p))


def write_default_rules(path: str | Path | None = None) -> Path:
    """기본값으로 rules.xlsx 를 새로 만든다 (기존 파일은 덮어씀)."""
    p = Path(path) if path else DEFAULT_RULES_PATH
    p.parent.mkdir(parents=True, exist_ok=True)
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    hf = Font(name="Arial", size=10, bold=True); fill = PatternFill("solid", fgColor="DDEBF7"); f = Font(name="Arial", size=10)
    for sheet, rows in DEFAULTS.items():
        ws = wb.create_sheet(sheet)
        for i, h in enumerate(SHEET_HEADERS[sheet], 1):
            c = ws.cell(1, i, h); c.font = hf; c.fill = fill
        for r, row in enumerate(rows, 2):
            for i, v in enumerate(row, 1):
                c = ws.cell(r, i, v); c.font = f
        for col, w in zip("ABCD", (28, 40, 60, 20)):
            ws.column_dimensions[col].width = w
        ws.freeze_panes = "A2"
    wb.save(p)
    return p


if __name__ == "__main__":
    print("written:", write_default_rules())
