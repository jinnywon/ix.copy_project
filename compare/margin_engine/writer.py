"""엑셀 쓰기: 서브 시트 복사본에 J열부터 비교 열 + 하단 리스트, 그리고 통합 요약 시트."""
from __future__ import annotations

import openpyxl
from openpyxl.formatting.rule import CellIsRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from .engine import important_notes, xero_per_service, sub_per_service, first_line, parse_dollar, parse_text_price, short_client, xdesc_text, xero_price_text
from .rules import Rules

FONT = Font(name="Arial", size=10)
FONTB = Font(name="Arial", size=10, bold=True)
FONTR = Font(name="Arial", size=10, color="FF0000", bold=True)
HFILL = PatternFill("solid", fgColor="DDEBF7")
YF = PatternFill("solid", fgColor="FFF2CC")
RF = PatternFill("solid", fgColor="FCE4D6")
GF = PatternFill("solid", fgColor="E2EFDA")
HL = PatternFill("solid", fgColor="FFFF00")
_thin = Side(style="thin", color="BFBFBF")
BD = Border(top=_thin, bottom=_thin, left=_thin, right=_thin)
GREY = PatternFill("solid", fgColor="EDEDED")


def _sub_short(a):
    i = (a or "").find(")")
    return ((a[: i + 1]) if i >= 0 else (a or "")).strip()


_xero_per_service = xero_per_service
_sub_per_service = sub_per_service


def _xline(x):
    return "%s %s | %s | %s" % ("L%s" % x["ln"], x["code"] or "-", xdesc_text(x, 110), xero_price_text(x))


def _margin_cf(ws, rng, R: Rules):
    ws.conditional_formatting.add(rng, CellIsRule(operator="greaterThanOrEqual", formula=[str(R.margin("margin_error"))], font=FONTR, fill=HL, stopIfTrue=True))
    ws.conditional_formatting.add(rng, CellIsRule(operator="greaterThanOrEqual", formula=[str(R.margin("margin_high"))], fill=HL, stopIfTrue=True))
    ws.conditional_formatting.add(rng, CellIsRule(operator="lessThan", formula=[str(R.margin("margin_low"))], font=FONTR))


def write_sheet(ctx, wbo, R: Rules, xero_date=""):
    """ctx(analyze_sheet 결과)를 wbo 의 해당 시트에 쓴다. 시트를 'X Review' 로 바꾸고 주소 수정된 원본 복사본 'X' 를 만든다."""
    SHEET = ctx["sheet"]; T = ctx["T"]; L_ = ctx["layout"]
    sub, extras, grp_list, sub_only, xero_only, ex_rows, summary = (ctx[k] for k in ("sub", "extras", "grp_list", "sub_only", "xero_only", "ex_rows", "summary"))
    other_sub, other_ex = ctx.get("other_sub", []), ctx.get("other_ex", [])
    wo = wbo[SHEET]
    wo.title = SHEET + R.settings.get("review_suffix", " Review")
    wo_orig = wbo.copy_worksheet(wo); wo_orig.title = SHEET
    ADDR = L_["addr_col"]; SCHED = L_["sched_col"]; HDR = L_["header_row"]
    # 오른쪽 비교 열은 원본에서 쓰지 않는 첫 열부터 (teamforce = J, master = H)
    # 주의: iter_rows() 는 서식만 있는 빈 열(XFC 까지)마다 셀 객체를 만들어 수천만 개가 생기므로, 값 있는 셀만 직접 본다.
    filled = [(r_, c_) for (r_, c_), cell_ in wo._cells.items() if cell_.value is not None]
    used_max = max((c_ for _, c_ in filled), default=0)
    C0 = max(used_max + 1, SCHED + 5)

    HEAD = R.columns
    for hr in L_.get("header_rows", [HDR]):     # 가드닝 시트는 담당자 섹션마다 헤더 행이 있음
        for i, (h, w) in enumerate(HEAD):
            col = C0 + i
            c = wo.cell(hr, col, h); c.font = FONTB; c.fill = HFILL; c.border = BD; c.alignment = Alignment(wrap_text=False, vertical="center")
    for i, (h, w) in enumerate(HEAD):
        wo.column_dimensions[get_column_letter(C0 + i)].width = w
    for off in R.collapse_offsets:
        _c = get_column_letter(C0 + off)
        wo.column_dimensions.group(_c, _c, hidden=True)
    for i, (h, w) in enumerate(HEAD):  # group() 이 너비를 지우므로 다시
        wo.column_dimensions[get_column_letter(C0 + i)].width = w

    def wcell(r, i, v, fmt=None, font=None, fill=None):
        c = wo.cell(r, C0 + i, v); c.font = font or FONT; c.border = BD
        c.alignment = Alignment(vertical="top", wrap_text=False)   # 줄바꿈 금지: 원본 행 높이가 자동이라 wrap 하면 행이 늘어남
        if fmt:
            c.number_format = fmt
        if fill:
            c.fill = fill
        return c

    def L(i):
        return get_column_letter(C0 + i)

    name_mismatch = []

    def write_name(r, cl, addr):
        xname = short_client(cl[0]) if cl else ""
        if not cl:
            wcell(r, 0, "(Xero 고객 없음)", font=FONTR)
        elif T.norm_name(xname) != T.norm_name(_sub_short(addr)):
            tail = addr[addr.find(")") + 1:] if ")" in addr else ""
            newaddr = xname + (" " + tail.strip() if tail.strip() else "")
            wo.cell(r, ADDR).value = newaddr; wo_orig.cell(r, ADDR).value = newaddr   # 주소 열 교체(서식 유지)
            wcell(r, 0, addr); name_mismatch.append((r, xname, addr))
        else:
            wcell(r, 0, "")

    garden = bool(ctx.get("garden"))
    gidx = {g["gid"]: g for g in grp_list}
    seen_gid = set()
    for s in sub:
        r = s["row"]; write_name(r, s["clients"], s["addr"])
        g = gidx.get(s.get("gid"))
        if g:
            first = g["gid"] not in seen_gid; seen_gid.add(g["gid"])
            wcell(r, 1, g["name"] if first else "그룹 #%d 합산 ↑" % g["gid"])
            if first:
                wcell(r, 2, "  ‖  ".join(_xline(x) for x in g["xs"]))
                xps, sps = _xero_per_service(g["xs"]), _sub_per_service(g["subs"])
                g["xps"], g["sps"] = xps, sps
                wcell(r, 3, xps, "#,##0.00"); wcell(r, 4, sps, "#,##0.00")
                if garden:      # 서브에 주당 가격이 없는 시트: 주당 환산 열은 비워 둔다
                    wcell(r, 5, None); wcell(r, 6, None)
                else:
                    wcell(r, 5, round(g["xw"], 2), "#,##0.00"); wcell(r, 6, round(g["sw"], 2), "#,##0.00")
                # Margin 은 회당 가격 기준 (Per Service vs SUB Service). 회당 가격이 없을 때만 주당 환산 기준.
                mw = ((g["xw"] - g["sw"]) / g["xw"]) if g["xw"] else None
                if xps and sps is not None:
                    g["margin"] = round((xps - sps) / xps, 4)
                    if not garden and mw is not None and abs(mw - g["margin"]) > 0.05:
                        g["note"] = (g["note"] + " | " if g["note"] else "") + "연간 기준 마진 %.1f%% (Xero 주당 %.2f vs 서브 주당 %.2f - Xero 청구 횟수와 서브 청구 횟수가 다름)" % (mw * 100, g["xw"], g["sw"])
                else:
                    g["margin"] = round(mw, 4) if mw is not None else None
                wcell(r, 7, g["margin"], "0.0%")
            else:
                for i in (2, 3, 5, 6, 7):
                    wcell(r, i, None)
                wcell(r, 4, _sub_per_service([s]), "#,##0.00")
        else:
            so = [o for o in sub_only if o["row"] == r]
            wcell(r, 1, "매칭 없음", font=FONTR, fill=RF)
            wcell(r, 2, so[0]["reason"] if so else "미매칭", fill=RF)
            wcell(r, 3, None); wcell(r, 4, _sub_per_service([s]), "#,##0.00"); wcell(r, 5, None)
            wcell(r, 6, None if (s["week"] is None or garden) else round(s["week"], 2), "#,##0.00"); wcell(r, 7, None)
    for s in other_sub + other_ex:
        r = s["row"]
        wcell(r, 0, ""); wcell(r, 1, "다른 조직(%s) - 이 Xero 파일에 없음" % s.get("entity", ""), fill=GREY)
        for i in range(2, 8):
            wcell(r, i, None, fill=GREY)
        wcell(r, 6, s["pw"], "#,##0.00", fill=GREY)
    for k in ctx.get("skipped", []):       # 이번 인보이스에 청구가 없는 줄(MyRock: NEW/HOLD/종료/건별 청구) - 비교 안 함
        r = k["row"]
        wcell(r, 0, ""); wcell(r, 1, "비교 제외", fill=GREY); wcell(r, 2, k["reason"], fill=GREY)
        for i in range(3, 8):
            wcell(r, i, None, fill=GREY)
    for e in ex_rows:
        r = e["row"]; write_name(r, e["clients"], e["addr"])
        if e["xln"] is not None:
            wcell(r, 1, "엑스트라"); wcell(r, 2, "L%s %s | %s | %.2f" % (e["xln"], e["xcode"], first_line(e["xdesc"])[:70], e["xamt"] or 0))
            wcell(r, 3, e["xamt"], "#,##0.00"); wcell(r, 4, e["amt"], "#,##0.00")
            wcell(r, 5, e["xamt"], "#,##0.00"); wcell(r, 6, e["amt"], "#,##0.00")
            wcell(r, 7, (round(((e["xamt"] or 0) - (e["amt"] or 0)) / e["xamt"], 4) if e["xamt"] else None), "0.0%")
        else:
            wcell(r, 1, "매칭 없음", font=FONTR, fill=RF); wcell(r, 2, e.get("mnote") or "Xero 엑스트라 라인 없음", fill=RF)
            wcell(r, 3, None); wcell(r, 4, e["amt"], "#,##0.00"); wcell(r, 5, None); wcell(r, 6, e["amt"], "#,##0.00"); wcell(r, 7, None)

    # ------------------------------------------------ 하단 리스트 (넓은 열 C/E/H 사용, 줄바꿈 없음)
    last = max((r_ for (r_, c_), cell_ in wo._cells.items() if c_ < C0 and cell_.value is not None), default=3)
    r = last + 3
    ncols = C0 + len(HEAD)

    def title(r, t):
        c = wo.cell(r, 1, t); c.font = Font(name="Arial", size=11, bold=True)
        for col in range(1, ncols):
            wo.cell(r, col).fill = HFILL

    def sub_title(r, t):
        wo.cell(r, 1, t).font = FONTB

    def hdr(r, d):
        for col, h in d.items():
            c = wo.cell(r, col, h); c.font = FONTB; c.border = BD; c.fill = GF

    def row(r, d, fmts=None, font=None):
        for col, v in d.items():
            c = wo.cell(r, col, v); c.font = font or FONT; c.border = BD; c.alignment = Alignment(vertical="top", wrap_text=False)
            if fmts and col in fmts:
                c.number_format = fmts[col]

    # 열 배치: A 행번호 | 주소열 | 주소열+1 코드 | 스케줄열 설명 | +1,+2 금액 | +3 사유 | +4 Margin  (teamforce: C D E F G H I / master: B C E F G H I)
    A = 1 if ADDR > 1 else 2; C = ADDR; D = ADDR + 1; E = SCHED; F = SCHED + 1; G = SCHED + 2; H = SCHED + 3; I = SCHED + 4
    MF = {F: "#,##0.00", G: "#,##0.00", I: "0.0%"}

    title(r, "■ 확인 필요 / 미매칭 / 누락 리스트  (Xero 반복 인보이스 %s 기준)" % (xero_date or "")); r += 2

    if other_sub or other_ex:
        title(r, "0) 이 Xero 추출 파일에 없는 조직(엔티티) 라인 - 비교하지 않음"); r += 1
        hdr(r, {A: "조직", C: "라인 수", E: "주당 합계", F: "엑스트라 수", G: "엑스트라 합계"}); r += 1
        ents = sorted({s_.get("entity", "") for s_ in other_sub} | {e_.get("entity", "") for e_ in other_ex})
        for ent in ents:
            ls = [s_ for s_ in other_sub if s_.get("entity", "") == ent]; es = [e_ for e_ in other_ex if e_.get("entity", "") == ent]
            row(r, {A: ent, C: len(ls), E: round(sum(s_["pw"] or 0 for s_ in ls), 2), F: len(es), G: round(sum(e_["pw"] or 0 for e_ in es), 2)}, {E: "#,##0.00", G: "#,##0.00"}); r += 1
        r += 1

    title(r, "1) Address 수정된 행 - C열을 Xero 고객명으로 바꿈, 원래 주소는 J열(Incorrect Address)에 남김"); r += 1
    hdr(r, {A: "행", C: "원래 서브 주소 (Incorrect)", E: "Xero 고객명 (수정 후)"}); r += 1
    seen = set()
    for rr, xn, sa in name_mismatch:
        if rr in seen:
            continue
        seen.add(rr); row(r, {A: rr, C: sa, E: xn}); r += 1
    if not name_mismatch:
        row(r, {A: "-", C: "없음"}); r += 1
    r += 1

    title(r, "2) 서브 인보이스에는 있는데 Xero에서 매칭 안 됨"); r += 1
    hdr(r, {A: "행", C: "서브 주소", E: "Schedule", F: "Per Service", G: "Per Week", H: "사유"}); r += 1
    cnt = 0
    for o in sub_only:
        row(r, {A: o["row"], C: o["addr"], E: o["sched"], F: o["ps"], G: o["pw"], H: o["reason"]}, MF); r += 1; cnt += 1
    for e in ex_rows:
        if e["xln"] is None:
            row(r, {A: e["row"], C: e["addr"], E: "(엑스트라) " + str(e["sched"]), G: e["amt"], H: e.get("mnote") or "Xero 엑스트라 라인 없음"}, MF); r += 1; cnt += 1
    if not cnt:
        row(r, {A: "-", C: "없음"}); r += 1
    r += 1

    title(r, "3) Xero에는 있는데 서브 인보이스에 없음 (이 담당자 사이트 기준)"); r += 1
    hdr(r, {C: "Xero 고객", D: "코드", E: "Xero 설명", F: "Per Price", G: "Per Month", H: "분류"}); r += 1
    order = {"MAIN": 0, "GREEN": 1, "GREEN_TXT": 1, "RX": 2, "RX_TXT": 3, "EXTRA": 4, "LIGHT": 5, "CONSUM": 6, "GARDEN": 7, "OTHER": 8}
    cat_title = {0: "3-a) 정기 청소/빈 라인", 1: "3-b) 그린빈", 2: "3-c) 정기추가 (분기/6개월/연간 등)", 3: "3-c) 정기추가 - Xero 텍스트(비청구) 라인",
                 4: "3-d) Xero 엑스트라 청구 (서브 엑스트라와 미매칭)", 5: "3-e) 전구 교체 (서브와 미매칭)", 6: "3-f) 소모품", 7: "3-g) 가드닝 (다른 담당)", 8: "3-h) 기타"}
    show = {"GARDEN"} if ctx.get("garden") else R.list3_categories
    if ctx.get("garden"):
        cat_title[7] = "3-a) 가드닝 라인 (서브 인보이스에 없음)"
    cur = None
    for x in sorted([x for x in xero_only if x["cat"] in show], key=lambda x: (order[x["cat"]], x["client"], str(x["ln"]))):
        o = order[x["cat"]]
        if o != cur:
            cur = o; sub_title(r, cat_title[o]); r += 1
        isex = x["cat"] in ("EXTRA", "LIGHT")
        pt = xero_price_text(x)
        row(r, {C: short_client(x["client"]), D: x["code"], E: xdesc_text(x) + ((" | " + pt) if not isex and pt else ""), F: None if isex else x["pp"], G: x["pm"], H: x["reason"]},
            MF, font=FONTR if (o <= 2 or ctx.get("garden")) else None); r += 1
    r += 1

    title(r, "4) 확인 필요 - 횟수가 안 맞거나, Xero 에 청구 라인이 없거나, Xero 회당가가 이상한 경우" if garden else
          "4) 매칭은 됐지만 확인 필요 - Xero 범위가 더 크거나, 주기가 다르거나, Xero 가격이 텍스트로만 있는 경우 (Margin 50% 이상 / 25% 미만인 이유)"); r += 1
    hdr(r, {A: "행", C: "서브 주소", E: "Xero 매칭", F: "XERO SERVICE" if garden else "XERO WEEK", G: "SUB SERVICE" if garden else "SUB WEEK", H: "확인 사유", I: "Margin"}); r += 1
    r4s = r; cnt = 0
    for g in grp_list:
        imp = important_notes(g["note"], garden)
        if imp:
            fx = g.get("xps") if garden and g.get("xps") is not None else round(g["xw"], 2)
            fs = g.get("sps") if garden and g.get("sps") is not None else round(g["sw"], 2)
            row(r, {A: g["subs"][0]["row"], C: g["subs"][0]["addr"], E: g["name"], F: fx, G: fs, H: " | ".join(imp),
                    I: g.get("margin", (round((g["xw"] - g["sw"]) / g["xw"], 4) if g["xw"] else None))}, MF); r += 1; cnt += 1
    for e in ex_rows:
        if e["xln"] is not None and e["mnote"]:
            row(r, {A: e["row"], C: e["addr"], E: "엑스트라", F: e["xamt"], G: e["amt"], H: e["mnote"],
                    I: (round(((e["xamt"] or 0) - (e["amt"] or 0)) / e["xamt"], 4) if e["xamt"] else None)}, MF); r += 1; cnt += 1
    if not cnt:
        row(r, {A: "-", C: "없음"}); r += 1
    r4e = r - 1
    r += 1

    title(r, "5) 사이트별 Margin 낮은 순 (매칭된 라인 회당 합산)" if garden else "5) 사이트별 Margin 낮은 순 (매칭된 라인 합산, 주당 기준)"); r += 1
    hdr(r, {C: "서브 주소", E: "Xero 고객", F: "XERO SERVICE" if garden else "XERO WEEK", G: "SUB SERVICE" if garden else "SUB WEEK", H: "비고", I: "Margin"}); r += 1
    rs = r
    for s_ in sorted(summary, key=lambda s_: (s_["xw"] - s_["sw"]) / s_["xw"] if s_["xw"] else 9):
        row(r, {C: s_["addr"], E: short_client(s_["client"].split(" + ")[0]), F: round(s_["xw"], 2), G: round(s_["sw"], 2), H: s_["flags"],
                I: (round((s_["xw"] - s_["sw"]) / s_["xw"], 4) if s_["xw"] else None)}, MF); r += 1
    if not garden:      # 회당 합산 시트는 합계 행을 적지 않음 (회당 가격을 더한 값은 의미가 없음)
        TS = sum(s_["sw"] for s_ in summary); TX = sum(s_["xw"] for s_ in summary)
        row(r, {C: "합계", F: round(TX, 2), G: round(TS, 2), I: (round((TX - TS) / TX, 4) if TX else None)}, MF, font=FONTB); r += 1

    _margin_cf(wo, "%s%d:%s%d" % (L(7), HDR + 1, L(7), last), R)
    _margin_cf(wo, "I%d:I%d" % (rs, r - 1), R)
    _margin_cf(wo, "I%d:I%d" % (r4s, r4e), R)
    lo, hi, er = (int(round(R.margin(k) * 100)) for k in ("margin_low", "margin_high", "margin_error"))
    wo.cell(max(1, HDR - 1), C0, "Margin 표시: %d%% 미만 = 빨강 / %d%% 이상 = 노랑 / %d%% 이상 = 빨강+노랑(계산 오류 의심, 하단 4번 리스트 확인)" % (lo, hi, er)).font = FONTB
    st = ctx["stats"]
    n_sub = st["sub_lines"]; n_unm = st["unmatched"]; n_ex = st["extras"]; n_exun = st["extras_unmatched"]
    extra_txt = ("  |  다른 조직 라인 %d개(비교 제외)" % len(other_sub)) if other_sub else ""
    ex_part = ("  |  엑스트라 %d개 중 매칭 %d개, 미매칭 %d개" % (n_ex, n_ex - n_exun, n_exun)) if n_ex else "  |  Extras Below 아래는 리뷰하지 않음"
    wo.cell(last + 2, 1, "서브 정기 라인 %d개 중 Xero 매칭 %d개, 미매칭 %d개%s%s"
            % (n_sub, n_sub - len(sub_only), n_unm, ex_part, extra_txt)).font = Font(name="Arial", size=11, bold=True, color="FF0000" if (n_unm or n_exun) else "000000")
    ctx["stats"]["name_fix"] = len(set(m[0] for m in name_mismatch))
    ctx["stats"]["bottom_row"] = last + 3
    return ctx["stats"]


def write_summary(wbo, results, R: Rules):
    """통합 파일 맨 앞 요약 시트."""
    sm = wbo.create_sheet(R.settings.get("summary_sheet", "요약"), 0)
    hdrs = ["담당자", "서브 라인", "미매칭", "주소 수정", "확인 필요", "SUB 합계", "XERO 합계", "Margin", "기준"]
    for i, h in enumerate(hdrs, 1):
        c = sm.cell(1, i, h); c.font = FONTB; c.fill = HFILL
    r_ = 1
    for st in results:
        r_ += 1
        svc = st.get("basis") == "service"
        vals = [st["sheet"], st["sub_lines"], st["unmatched"], st.get("name_fix", 0), st["flags"], None if svc else round(st["sw"], 2), None if svc else round(st["xw"], 2),
                None if svc else st["margin"], "회당 (합계 없음)" if svc else "주당"]
        for i, v in enumerate(vals, 1):
            c = sm.cell(r_, i, v); c.font = FONT
            if i in (6, 7):
                c.number_format = "#,##0.00"
            if i == 8:
                c.number_format = "0.0%"
        for p in st.get("by_provider") or []:      # 한 시트에 작업자가 여럿인 양식(MyRock): 작업자별 줄
            r_ += 1
            vals = ["   └ " + p["name"], p["n"], p["unmatched"], None, None, round(p["sw"], 2), round(p["xw"], 2), p["margin"], "주당"]
            for i, v in enumerate(vals, 1):
                c = sm.cell(r_, i, v); c.font = FONT
                if i in (6, 7):
                    c.number_format = "#,##0.00"
                if i == 8:
                    c.number_format = "0.0%"
    TS = sum(st["sw"] for st in results); TX = sum(st["xw"] for st in results)
    r_ += 1
    tot = ["합계", sum(st["sub_lines"] for st in results), sum(st["unmatched"] for st in results), sum(st.get("name_fix", 0) for st in results),
           sum(st["flags"] for st in results), round(TS, 2), round(TX, 2), (TX - TS) / TX if TX else None]
    for i, v in enumerate(tot, 1):
        c = sm.cell(r_, i, v); c.font = FONTB
        if i in (6, 7):
            c.number_format = "#,##0.00"
        if i == 8:
            c.number_format = "0.0%"
    for col, w in zip("ABCDEFGH", (18, 10, 10, 10, 10, 13, 13, 9)):
        sm.column_dimensions[col].width = w
    _margin_cf(sm, "H2:H%d" % r_, R)
    return sm
