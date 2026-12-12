#Requires AutoHotkey v2.0
#SingleInstance Force

; 작업표시줄에서 XERO 바 / OUTLOOK 바가 따로 보이게 (둘 다 AutoHotkey 라 한 아이콘으로 묶이면
; 클릭해도 숨겨지지 않고 미리보기만 떴다, 2026-10-17). 창을 만들기 전에 불러야 한다.
try DllCall("shell32\SetCurrentProcessExplicitAppUserModelID", "WStr", "Timeless.XEROBar")

; ================= XERO Desktop Bar =================
; 버튼 = 크롬으로 단축키(F13~F24, Shift+F21~F24) 전송 → Tampermonkey가 받아 현재 Xero 탭에서 실행.
; 버튼 우클릭 = 그 버튼이 뭘 하는지 설명 (한/영). Right-click any button for what it does.
; EDIT: 보여줄 버튼만 체크 → SAVE(저장) / X(취소). 순서는 일반 화면에서 버튼을 위/아래로 드래그해 변경. 선택·순서는 저장돼 다음에도 유지.
; 크기 조절: 창 오른쪽 아래 코너를 마우스로 끌어서 늘리거나 줄이세요. 크기는 저장됩니다.
; 숨기기: EDIT 옆 [–] = 작업표시줄로 내리기. 작업표시줄의 XERO 아이콘을 누르면 다시 보입니다.

VER := "26/07/2026"                     ; 기본 날짜(첫 실행 오프라인용). 켜지면 웹페이지와 같은 날짜를 읽어와 자동 표시.
APPVER := 78                            ; 앱 버전 — 수정할 때마다 +1 (제목에 v20 처럼 표시)
PAGE_URL := "https://ix.timelesscommercial.com.au/apps/Timeless_App.html"  ; 제목 날짜 출처(웹페이지와 동일)
ini := A_ScriptDir "\XERO_bar.ini"      ; 버튼 선택 / 크기 저장
VER := IniRead(ini, "cfg", "verdate", VER)  ; 마지막 확인한 날짜를 저장해 두고 켤 때부터 그 날짜로 표시 (옛 날짜 깜빡임 방지)
if (StrLen(VER) = 8)                     ; 옛 2자리 연도(dd/mm/yy) 저장값이면 4자리로 보정
    VER := SubStr(VER, 1, 6) . "20" . SubStr(VER, 7, 2)

; ---- 자동 업데이트 ----
UPDATE_URL := "https://ix.timelesscommercial.com.au/apps/XERO_bar.ahk"
; xero-apps(클론) 폴더에서 실행하면 '원본'이라 자동교체 끔 - 편집 중인 파일을 덮어쓰지 않도록.
AUTO_UPDATE := !InStr(A_ScriptFullPath, "xero-apps")

tools := [
    {label:"Xero Reset",     c:"8B0000", key:"F13", id:"xeroreset"},
    {label:"Increase Apply", c:"1F4E78", key:"F14", id:"increaseapply"},
    {label:"CARD OFF",       c:"6C63FF", key:"F15", id:"stripeoff"},
    {label:"App4Sending",    c:"2E7D32", key:"F16", id:"app4sending"},
    {label:"Xero 20",        c:"C8511B", key:"F18", id:"xero20"},
    {label:"Xero ALL 20",    c:"C8511B", key:"F19", id:"xeroall20"},
    {label:"XERO help",      c:"555555", key:"F20", id:"xerohelp"},
    {label:"Reset && Check",  c:"0097A7", key:"F22", id:"pricecheck"},  ; && = one & on screen
    {label:"All invoices 1 page",  c:"4A148C", key:"F23", id:"autocheck"},
    {label:"Approve only 1 page",  c:"7B1FA2", key:"F24", id:"autocheckappr"},
    {label:"Approve only all pages", c:"9C27B0", key:"+F24", id:"autocheckapprall"},
    {label:"All invoices all pages",    c:"311B92", key:"+F21", id:"autocheckallpages"},
    {label:"Apply Credit",    c:"0277BD", key:"+F23", id:"applycredit"},
    {label:"Rec Auto OK",     c:"EF6C00", key:"+F20", id:"recautook"},
    {label:"Payment Draft",   c:"2E7D32", key:"+F19", id:"paymentdraft"},
    {label:"CARD ALL OFF",    c:"4527A0", key:"+F18", id:"cardalloff"},
    {label:"Xero app /",      c:"455A64", key:"+F22", id:"slashsave"},
    {label:"Xero app+send /", c:"37474F", key:"+F17", id:"slashsend"},
    {label:"Brian XERO",     c:"5D4037", key:"+F16", id:"dupcheck"},     ; was XERO duplicate check (same place + key)
    {label:"Custom",         c:"0D47A1", key:"+F5", id:"custom"},
    {label:"Brian XERO ALL", c:"4E342E", key:"+F4", id:"brianxero43"},
    {label:"Final Xero Review", c:"1B5E20", key:"+F6", id:"finalreview"}
]

; ---- 버튼 설명 (우클릭하면 표시) — [한국어, English] ----
DESC := Map(
    "xeroreset",        ["서비스 날짜 태그를 다음 인보이스 달로 갱신하고, 점선 아래 지난 엑스트라를 정리합니다. 저장은 수동(Save).", "Rolls service date tags to the next invoice month and clears old extras below the divider. Save manually."],
    "increaseapply",    ["인보이스의 NOTICE 줄을 읽어 가격 인상을 자동 적용합니다 (%, 새 가격, /w /b 범위 지원).", "Reads the NOTICE line and auto-applies the price increase (%, new prices, /w /b scopes)."],
    "stripeoff",        ["Repeating 편집 화면: Branding 을 Standard 로, Online payments 의 Card·PayTo·Pinch 를 모두 끄고 저장 → 이미 고른 저장 방식(Approve 또는 Approve for Sending)으로 인보이스 저장.", "Repeating edit page: Branding Standard, switches Card, PayTo and Pinch off in Online payments and saves them, then saves the invoice with the option already chosen (Approve or Approve for Sending)."],
    "app4sending",      ["Approve for Sending 선택 + 저장 (PDF 첨부 · Mark as sent · Done 자동).", "Selects Approve for Sending + saves (auto PDF attach, Mark as sent, Done)."],
    "xero20",           ["Approved·Draft 인보이스를 20개씩 새 탭으로 엽니다 (팝업 허용 필요).", "Opens Approved & Draft invoices 20 at a time in new tabs (allow pop-ups)."],
    "xeroall20",        ["모든 인보이스를 20개씩 엽니다 (연간 전체 가격 적용 시).", "Opens ALL invoices 20 at a time (for annual all-price updates)."],
    "xerohelp",         ["Xero 화면에 각 버튼의 상세 설명 전체를 띄웁니다.", "Shows the full detailed notes for every button on the Xero page."],
    "cardalloff",       ["Repeating 목록 화면: 모든 리피팅 인보이스를 하나씩 열어, Branding 이 Standard 인 것만 Online payments 를 None 으로 바꾸고 저장 (CARD 브랜딩·이미 None 은 건너뜀). 한 번만 실행 (SOR 3,148개, 몇 시간). 위의 STOP 으로 중지.", "Repeating list page: opens every repeating invoice in turn, sets Online payments to None and saves it, for Branding Standard only (CARD branding and ones already None are skipped). Run once (SOR 3,148, several hours). STOP at the top."],
    "paymentdraft",     ["Xero 고객(연락처) 화면: 새 인보이스는 결제됐는데 이전 인보이스가 남은 경우의 안내 메일 초안(.eml)을 다운로드 폴더에 저장 - PDF·statement 그림 첨부, To 매니저 / CC 청구메일·담당팀. 열면 Outlook 초안 (보내지 않음).", "Xero contact page: saves a draft email (.eml) to Downloads for an older unpaid invoice while a newer one is paid - invoice PDFs and a statement picture attached, To the manager, CC billing + team. Opens in Outlook as a draft; nothing is sent."],
    "recautook",        ["은행 Reconcile 화면: 금액이 같고 내용(SP·인보이스 번호·이름)도 일치하는 인보이스 매칭만 OK. OK 직전에 줄마다 스크린샷을 다운로드 폴더에 저장. 누르면 바로 시작해서 모든 페이지 진행. 오른쪽 위 Pause(일시정지)/Resume, Stop.", "Bank Reconcile page: OK only where the amount is the same AND the content matches (SP / invoice number / name). Starts at once and goes through all pages; Pause / Resume and Stop at the top right."],
    "pricecheck",       ["가격·주기·합계·Tax Exclusive·Due Date 검사 + Xero Reset 이 바꿀 내용을 한 창에 보여줍니다. [Apply Reset] = Reset 적용 후 다시 검사 (창은 한 번만 — 결과는 오른쪽 위 알림, 남은 문제가 있으면 알림 클릭), [Close] = 아무것도 안 바꿈. 저장은 수동(Save).", "Checks prices, frequency, totals, Tax Exclusive and Due Date, and shows what Xero Reset would change, in one window. [Apply Reset] = apply the Reset and check again (one window only — the result shows top right; click it if anything is left); [Close] = change nothing. Save manually."],
    "autocheck",        ["목록 페이지 전체를 자동 검사 (Reset + Price Check). 문제만 PNG + 리포트로 저장.", "Auto-checks every invoice on the list page (Reset + Price Check). Problems saved as PNG + report."],
    "autocheckappr",    ["Approve·Draft 인보이스만 검사 (Approve for Sending 은 건너뜀).", "Checks Approve & Draft invoices only (skips Approve for Sending)."],
    "autocheckapprall", ["Approve 검사를 모든 페이지에 실행 (현재→마지막 자동 이동).", "Runs the Approve check across ALL pages (auto-moves current → last)."],
    "autocheckallpages", ["모든 인보이스를 모든 페이지에서 검사 (현재→마지막 자동 이동). Price Check + Tax Exclusive 확인.", "Checks ALL invoices across ALL pages (auto-moves current → last). Price Check + Tax Exclusive."],
    "slashsave",        ["Repeating 편집 화면: `"/`" 줄(PRICE INCREASE NOTICE)을 맨 위에 넣고, Branding 이 Standard 면 Online payments 를 None 으로 바꾼 뒤 Approve 로 저장.", "Repeating edit page: puts the `"/`" line (PRICE INCREASE NOTICE) on top, sets Online payments to None when Branding is Standard, then saves as Approve."],
    "slashsend",        ["Xero app / 와 같고, Approve for Sending 으로 저장 (PDF 첨부 · Mark as sent · Done 자동).", "Same as Xero app /, then saves as Approve for Sending (PDF, Mark as sent, Done)."],
    "dupcheck",         ["Brian XERO — Repeating 목록에서 지금 열린 페이지부터 마지막 페이지까지 (열지 않고) 읽어 정리합니다. PRICE INCREASE NOTICE / RQ / LR / 월 코드(0526~1226) 줄이 있으면 pass, 총액 $0·금액 줄 없음은 리뷰 목록, 나머지는 /4 (|| 가 있거나 Subtotal $2,000 이상이면 /3). 아무것도 저장하지 않음.", "Brian XERO — reads the Repeating list from the page open now to the last page (without opening). NOTICE / RQ / LR / month code (0526-1226) line = pass; $0 or no amount line = review; the rest gets /4 (/3 with || or subtotal $2,000+). Nothing is saved."],
    "custom",           ["연락처 이름을 한 줄에 하나씩 붙여 넣으면, 고른 Xero 조직의 repeating invoice 편집 화면을 새 탭으로 엽니다. 열기 전에 찾은 것·없는 것·여러 개인 것을 보여 주고, 같은 줄은 한 번만 엽니다.", "Paste contact names, one per line. Opens each matching repeating-invoice edit page in the chosen Xero organisation. Shows matched, not found and ambiguous first, and opens each duplicate once."],
    "applycredit",      ["인보이스 목록에서 크레딧(Credit Note·Overpayment)만 찾아 창으로 띄웁니다. 클릭하면 새 탭으로 열립니다.", "Finds only the credits (credit notes / overpayments) in the invoice list and opens them in new tabs."],
    "brianxero43",      ["Brian XERO ALL — Brian XERO 목록 전부를 이 탭에서 하나씩 열어 다시 확인한 뒤 맨 위에 /4 또는 /3 을 넣고 원래 저장 방식으로 SAVE (카드는 끔). 끝나면 결과·리뷰 목록. STOP 후 다시 누르면 이어서.", "Brian XERO ALL — opens every invoice on Brian XERO's list in this tab, checks again, puts /4 or /3 on top and SAVES it the way it is set (card off). Results + review list at the end. STOP, press again to continue."],
    "finalreview",      ["Final Xero Review — Repeating 목록에서 누르면 page 1부터 끝까지 읽기만 해요. NOTICE·RQ·LR·월코드(R0526 등)가 없는 것, NOTICE 가 맨 위가 아닌 것, NOTICE 가 2개 이상인 것을 목록으로 보여 줘요. 아무것도 바꾸지 않아요.", "Final Xero Review — read only, from list page 1 to the end: repeating invoices with no NOTICE / RQ / LR / month code, NOTICE not on top, and 2 or more NOTICE lines. Changes nothing."],
)

; Brian S2/S3/S35/S5/S22 removed (29 Nov 2026): forget their EDIT ticks
for _old in ["brianonly1", "brianonly2", "brians2", "brians3", "brians35", "brians5", "brians22"]
    try IniDelete(ini, "tools", _old)

enabled := Map()
for t in tools {
    def := "1"
    if (t.id = "brianxero43" || t.id = "finalreview")
        def := "0"                       ; 직원 화면에는 안 보이게. Brian 이 EDIT 에서 켜기 전까지.
    if (t.id = "finalreview")
        def := IniRead(ini, "tools", "brianxero43", "0")   ; shown where Brian XERO ALL is shown
    enabled[t.id] := (IniRead(ini, "tools", t.id, def) = "1")
}

LoadOrder()                             ; 저장된 순서(있으면)대로 tools 재정렬

editMode := false
posX := 20
posY := 150
scale := IniRead(ini, "cfg", "scale", "1") + 0    ; 크기 배율 (1 = 100%)
if (scale < 0.6)
    scale := 0.6
if (scale > 3)
    scale := 3
opacity := IniRead(ini, "cfg", "opacity", "100") + 0   ; 투명도 (100 = 불투명, 낮을수록 투명)
if (opacity < 20)
    opacity := 20
if (opacity > 100)
    opacity := 100
g := ""
checks := Map()
items := []                             ; 컨트롤 + 기본(100%) 좌표 저장
dragRows := []                          ; 일반 모드 버튼 목록(드래그로 순서 변경)
helpFor := Map()                        ; 버튼 hwnd → 도구 id (우클릭 설명용)
titleCtrl := ""                         ; 직접 만든 제목줄 글자
inBuild := false                        ; Build 중에는 GuiResize 무시 (테두리 제거로 크기가 잠깐 바뀜)

; 첫 실행 시 바탕화면에 "XERO Bar" 아이콘 자동 생성 (다음부턴 그걸로 켜기)
try {
    _lnk := A_Desktop "\XERO Bar.lnk"
    if !FileExist(_lnk)
        FileCreateShortcut(A_ScriptFullPath, _lnk, A_ScriptDir)
}

; 다른 위치에서 돌던 예전 XERO 바가 있으면 닫기 (바 중복 방지) — OUTLOOK 바는 별개라 안 닫음
SetTitleMatchMode(2)
try {
    for _hw in WinGetList("XERO (")
        try WinClose("ahk_id " _hw)
}

OnMessage(0x83, BarNcCalcSize)          ; Windows 제목줄 높이 0 (Build 전에)
OnMessage(0x84, BarNcHitTest)           ; 테두리 대신 크기 조절 자리
Build()
OnMessage(0x201, BarDragTitle)          ; 제목줄 끌어서 이동

; ===== 자동 업로드 (Brian PC 전용) =====
; 이 바가 관리자 원본 폴더에서 돌 때만, 바뀐 파일을 10분마다 조용히 GitHub 에 올린다.
; 직원 PC 사본은 GitHub 폴더가 아니므로 절대 실행되지 않는다. 사람이 누를 것은 없다.
AUTO_PUBLISH := InStr(A_ScriptDir, "GitHub")
if AUTO_PUBLISH {
    SetTimer(AutoPublish, -90000)              ; 켠 뒤 1분 30초에 한 번
    SetTimer(AutoPublish, 10 * 60 * 1000)      ; 이후 10분마다
}

AutoPublish() {
    ps := A_ScriptDir "\auto-publish.ps1"
    if !FileExist(ps)
        ps := A_ScriptDir "\..\xero-apps\auto-publish.ps1"
    if !FileExist(ps)
        return
    try Run('powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' ps '"', , "Hide")
}

if AUTO_UPDATE {
    SetTimer(() => CheckUpdate(true), -3000)              ; 켠 뒤 3초 후 1회 확인
    SetTimer(() => CheckUpdate(true), 2 * 60 * 60 * 1000) ; 이후 2시간마다 확인
}

; 제목 날짜를 웹페이지와 똑같이 유지 (켠 직후 1회 + 2시간마다)
SetTimer(() => RefreshVer(), -1500)
SetTimer(() => RefreshVer(), 2 * 60 * 60 * 1000)

Build() {
    global g, tools, VER, APPVER, enabled, editMode, posX, posY, checks, scale, items, opacity, dragRows, helpFor, titleCtrl, inBuild
    inBuild := true
    if IsObject(g) {
        try {
            WinGetPos(&px, &py, , , "ahk_id " g.Hwnd)
            if (px != "" && px > -30000) {   ; 내려진(최소화) 상태면 -32000 이라 위치 저장 안 함
                posX := px
                posY := py
            }
        }
        g.Destroy()
        g := ""      ; 새 창을 만드는 동안 메시지 처리기가 지운 창(g.Hwnd)을 건드리지 않게
        titleCtrl := ""
    }
    checks := Map()
    items := []
    dragRows := []
    helpFor := Map()
    ; 작업표시줄에 보이게 (ToolWindow 아님). 직접 만든 제목줄(제목 + X)을 쓴다.
    ; Windows 제목줄 스타일은 남기고 높이만 0 으로 만든다 (BarNcCalcSize) → _ □ 는 안 보이지만
    ; 작업표시줄 클릭으로 숨기기/보이기 + 일반 앱처럼 "들어가는" 애니메이션이 된다 (-Caption 이면 그냥 사라졌다, 2026-10-17)
    try TraySetIcon(A_ScriptDir "\xero.ico")
    g := Gui("+AlwaysOnTop +Resize +MinimizeBox -MaximizeBox", "XERO (" VER ") v" APPVER)
    try SetTaskbarIdentity(g.Hwnd, "Timeless.XEROBar", "XERO Bar", A_ScriptDir "\xero.ico")
    g.BackColor := "1F2A38"
    g.OnEvent("Close", (*) => ExitApp())
    g.OnEvent("Size", GuiResize)
    g.OnEvent("ContextMenu", CtxHelp)   ; 버튼 우클릭 = 설명

    M := 8
    gap := 6
    CW := 180
    ; 직접 만든 제목줄 — 제목(끌어서 이동) + X(닫기). 0x100 = SS_NOTIFY (없으면 클릭이 글자에 안 와서 끌기가 안 된다)
    TH := 24
    W := M + CW + M
    titleCtrl := g.Add("Text", "x0 y0 w" (W - TH) " h" TH " 0x200 0x100 cWhite Background0F1720", " " "XERO (" VER ") v" APPVER)
    AddItem(titleCtrl, 0, 0, W - TH, TH, 9)
    xb := g.Add("Text", "x" (W - TH) " y0 w" TH " h" TH " Center 0x200 cWhite BackgroundC62828", "X")
    xb.OnEvent("Click", (*) => ExitApp())
    AddItem(xb, W - TH, 0, TH, TH)
    y := TH + M
    sld := g.Add("Slider", "x" M " y" y " w" CW " h20 Range20-100 Line1 Page10 ToolTip")
    sld.Value := opacity
    sld.OnEvent("Change", (ctrl, *) => SetOpacity(ctrl.Value))
    AddItem(sld, M, y, CW, 20)
    y += 20 + gap
    if editMode {
        sv := g.Add("Text", "x" M " y" y " w144 h24 Center 0x200 Background1E88E5 cWhite", "SAVE")
        sv.OnEvent("Click", (*) => SaveEdit())
        AddItem(sv, M, y, 144, 24)
        cx := g.Add("Text", "x" (M + 144 + gap) " y" y " w" (CW - 144 - gap) " h24 Center 0x200 BackgroundB71C1C cWhite", "X")
        cx.OnEvent("Click", (*) => CancelEdit())
        AddItem(cx, M + 144 + gap, y, CW - 144 - gap, 24)
        y += 24 + gap
        for t in tools {
            cb := g.Add("CheckBox", "x" M " y" y " w" CW " h22 cWhite " (enabled[t.id] ? "Checked" : ""), t.label)
            checks[t.id] := cb
            AddItem(cb, M, y, CW, 22)
            y += 22 + gap
        }
    } else {
        et := g.Add("Text", "x" M " y" y " w144 h24 Center 0x200 Background455A64 cWhite", "EDIT")
        et.OnEvent("Click", (*) => EnterEdit())
        AddItem(et, M, y, 144, 24)
        hb := g.Add("Text", "x" (M + 144 + gap) " y" y " w" (CW - 144 - gap) " h24 Center 0x200 Background37474F cWhite", "–")
        hb.OnEvent("Click", (*) => g.Minimize())   ; 숨기기 = 작업표시줄로 내리기 (작업표시줄 아이콘 클릭 = 다시 보이기)
        AddItem(hb, M + 144 + gap, y, CW - 144 - gap, 24)
        y += 24 + gap
        for t in tools {
            if !enabled[t.id]
                continue
            b := g.Add("Text", "x" M " y" y " w" CW " h32 Center 0x200 Background" t.c " cWhite", t.label)
            b.OnEvent("Click", SendKey.Bind(t.key))   ; 드래그 훅 미작동 시 대비(클릭=실행)
            AddItem(b, M, y, CW, 32)
            dragRows.Push({hwnd: b.Hwnd, ctrl: b, id: t.id, key: t.key, label: t.label, baseY: y})
            helpFor[b.Hwnd] := t.id
            y += 32 + gap
        }
        ; UPDATE 버튼 — 항상 맨 아래에 고정 (도구가 아니므로 EDIT 목록에 넣지 않는다.
        ; 뭔가 이상할 때 직원이 바로 누를 것이 있어야 하므로 숨길 수 없게 한다)
        ub := g.Add("Text", "x" M " y" y " w" CW " h26 Center 0x200 Background546E7A cWhite", "UPDATE")
        ub.OnEvent("Click", UpdateNow)
        AddItem(ub, M, y, CW, 26)
        y += 26 + gap
        ; 안내 문구 — 한글이 안 잘리게 높이 22, 잘 보이게 흰색 (owner, 13 Oct 2026)
        ht := g.Add("Text", "x" M " y" y " w" CW " h22 Center 0x200 cWhite Background1F2A38", "우클릭=설명 · R-click=info")
        AddItem(ht, M, y, CW, 22)
        y += 22 + gap
    }
    baseW := M + CW + M
    baseH := (y - gap) + M
    g.Show("x" posX " y" posY " w" Round(baseW * scale) " h" Round(baseH * scale))
    ; Windows 테두리를 뺀 만큼 창이 커지므로 원래 크기로 다시 맞춘다
    DllCall("SetWindowPos", "Ptr", g.Hwnd, "Ptr", 0, "Int", 0, "Int", 0, "Int", 0, "Int", 0, "UInt", 0x27)   ; FRAMECHANGED
    ; WinMove 는 실제 픽셀, 버튼 좌표는 화면 배율(DPI) 적용 단위 -> 배율이 125%/150% 인 PC 에서 창이 작아
    ; 오른쪽·아래가 잘렸다 (2026-10-21, OUTLOOK 바 v47 과 같은 수정). 창 크기도 같은 배율로 맞춘다.
    dpi := A_ScreenDPI / 96
    WinMove(, , Round(baseW * scale * dpi), Round(baseH * scale * dpi), "ahk_id " g.Hwnd)
    KeepOnScreen()      ; 바가 길어져 아래가 화면 밖으로 나가지 않게
    inBuild := false
    Relayout()
    WinSetTransparent(Round(opacity * 2.55), "ahk_id " g.Hwnd)
}

AddItem(c, x, y, w, h, fs := 10) {
    global items
    items.Push({c: c, x: x, y: y, w: w, h: h, fs: fs})
}

; Windows 제목줄·테두리 높이를 0 으로 (스타일은 남아 있어 최소화 애니메이션이 된다)
BarNcCalcSize(wParam, lParam, msg, hwnd) {
    global g
    if wParam && IsObject(g) && (hwnd = g.Hwnd)
        return 0
}

; 테두리가 없으니 오른쪽 / 아래 / 오른쪽 아래 코너 8px 를 직접 "크기 조절" 자리로 알려준다
BarNcHitTest(wParam, lParam, msg, hwnd) {
    global g
    if !IsObject(g) || (hwnd != g.Hwnd)
        return
    mx := lParam << 48 >> 48
    my := lParam << 32 >> 48
    WinGetPos(&wx, &wy, &ww, &wh, "ahk_id " hwnd)
    r := (mx >= wx + ww - 8)
    b := (my >= wy + wh - 8)
    if (r && b)
        return 17   ; HTBOTTOMRIGHT
    if r
        return 11   ; HTRIGHT
    if b
        return 15   ; HTBOTTOM
}

; 직접 만든 제목줄을 끌면 창이 움직인다 (WM_LBUTTONDOWN → 제목줄 잡기)
BarDragTitle(wParam, lParam, msg, hwnd) {
    global g, titleCtrl
    if IsObject(titleCtrl) && (hwnd = titleCtrl.Hwnd) {
        PostMessage(0xA1, 2, , , "ahk_id " g.Hwnd)
        return 0
    }
}

Relayout() {
    global items, scale
    for it in items {
        FS := Round(it.fs * scale)
        if FS < 6
            FS := 6
        if (it.c.Type != "Slider")
            it.c.SetFont("s" FS " Bold", "Segoe UI")
        it.c.Move(Round(it.x * scale), Round(it.y * scale), Round(it.w * scale), Round(it.h * scale))
    }
}

; 바 전체가 작업 영역 안에 보이도록 위치를 당긴다 (바가 걸친 모니터 기준) — OUTLOOK 바와 같음
KeepOnScreen() {
    global g, posX, posY
    try {
        WinGetPos(&wx, &wy, &ww, &wh, "ahk_id " g.Hwnd)
        L := 0, T := 0, R := A_ScreenWidth, B := A_ScreenHeight
        loop MonitorGetCount() {
            MonitorGetWorkArea(A_Index, &mL, &mT, &mR, &mB)
            if (wx + ww // 2 >= mL && wx + ww // 2 < mR && wy >= mT - 50 && wy < mB) {
                L := mL, T := mT, R := mR, B := mB
                break
            }
        }
        nx := wx, ny := wy
        if (ny + wh > B)
            ny := B - wh
        if (nx + ww > R)
            nx := R - ww
        if (ny < T)
            ny := T
        if (nx < L)
            nx := L
        if (nx != wx || ny != wy) {
            WinMove(nx, ny, , , "ahk_id " g.Hwnd)
            posX := nx, posY := ny
        }
    }
}

; 코너를 끌면 폭에 맞춰 바 전체를 확대/축소
GuiResize(thisGui, minMax, w, h) {
    global scale, inBuild
    if (minMax = -1 || inBuild)
        return
    ns := w / 196.0
    if (ns < 0.6)
        ns := 0.6
    if (ns > 3)
        ns := 3
    scale := ns
    Relayout()
    SetTimer(SaveScale, -500)
}

SaveScale() {
    global scale, ini
    IniWrite(Round(scale, 3), ini, "cfg", "scale")
}

SetOpacity(v) {
    global g, opacity
    opacity := v
    WinSetTransparent(Round(v * 2.55), "ahk_id " g.Hwnd)
    SetTimer(SaveOpacity, -500)
}

SaveOpacity() {
    global opacity, ini
    IniWrite(opacity, ini, "cfg", "opacity")
}

EnterEdit() {
    global editMode
    editMode := true
    Build()
}

SaveEdit() {
    global editMode, enabled, checks, ini
    for id, cb in checks
        enabled[id] := cb.Value ? true : false
    for id, v in enabled
        IniWrite(v ? "1" : "0", ini, "tools", id)
    editMode := false
    Build()
}

CancelEdit() {
    global editMode
    editMode := false
    Build()
}

; ================= 드래그로 순서 변경 =================
; 일반 화면에서 버튼을 위/아래로 끌어 순서 변경. 살짝(반 칸 미만) 누르면 그대로 실행.
; 마우스가 버튼 위에 있을 때만 LButton 훅이 켜져 → 슬라이더·SAVE·EDIT 등은 정상 동작.
IsOverToolButton() {
    global g, dragRows
    if !IsObject(g)
        return false
    if !dragRows.Length
        return false
    MouseGetPos(, , &win, &ch, 2)
    if (win != g.Hwnd)
        return false
    for r in dragRows
        if (r.hwnd = ch)
            return true
    return false
}

DragReorder() {
    global g, tools, dragRows, scale
    MouseGetPos(&sx, &sy, &win, &ch, 2)
    if (win != g.Hwnd)
        return
    di := 0
    for i, r in dragRows
        if (r.hwnd = ch) {
            di := i
            break
        }
    if (di = 0)
        return
    n := dragRows.Length
    pitch := (n >= 2) ? Abs(dragRows[2].baseY - dragRows[1].baseY) * scale : 38 * scale
    if (pitch < 1)
        pitch := 38 * scale
    ; 드래그: 슬롯 단위로 자리 바꾸기 (겹침/잔상 없이 깔끔하게)
    order := []                            ; 현재 표시 순서 (dragRows 엔트리 복사)
    for r in dragRows
        order.Push(r)
    dragRows[di].ctrl.GetPos(&bx, &by0, &bw0, &bh0)   ; 버튼 x(열) - 세로만 바꿈
    dragKey := dragRows[di].key
    curIdx := di
    moved := false
    while GetKeyState("LButton", "P") {
        MouseGetPos(, &my)
        target := di + Round((my - sy) / pitch)
        if (target < 1)
            target := 1
        if (target > n)
            target := n
        if (target != curIdx) {            ; 슬롯이 바뀔 때만 전체 재배치 (깔끔)
            moved := true
            entry := order.RemoveAt(curIdx)
            order.InsertAt(target, entry)
            Loop n
                order[A_Index].ctrl.Move(bx, Round(dragRows[A_Index].baseY * scale))
            curIdx := target
        }
        Sleep(10)
    }
    if (!moved) {                          ; 안 움직였으면 클릭(실행)
        SendKey(dragKey)
        return
    }
    visIds := []                           ; 최종 표시 순서
    for e in order
        visIds.Push(e.id)
    visSet := Map()                        ; 전체 tools 에 반영(숨긴 버튼 자리는 유지)
    byId := Map()
    for r in dragRows
        visSet[r.id] := true
    for t in tools
        byId[t.id] := t
    vi := 1
    ordered := []
    for t in tools {
        if visSet.Has(t.id) {
            ordered.Push(byId[visIds[vi]])
            vi += 1
        } else {
            ordered.Push(t)
        }
    }
    tools := ordered
    SaveOrder()
    Build()
}

; 저장된 순서(있으면)대로 tools 재정렬. 저장 순서에 없는(새로 추가된) 버튼은 뒤에 붙임.
LoadOrder() {
    global tools, ini
    ord := IniRead(ini, "cfg", "order", "")
    if (ord = "")
        return
    byId := Map()
    for t in tools
        byId[t.id] := t
    ordered := []
    seen := Map()
    for id in StrSplit(ord, ",") {
        id := Trim(id)
        if (id != "" && byId.Has(id) && !seen.Has(id)) {
            ordered.Push(byId[id])
            seen[id] := true
        }
    }
    ; 새로 추가된 버튼은 기본 목록에서 바로 앞 버튼 다음 자리에 끼워 넣는다 (없으면 맨 뒤)
    for i, t in tools
        if !seen.Has(t.id) {
            pos := ordered.Length + 1
            if (i > 1) {
                prevId := tools[i-1].id
                for k, o in ordered
                    if (o.id = prevId) {
                        pos := k + 1
                        break
                    }
            }
            ordered.InsertAt(pos, t)
            seen[t.id] := true
        }
    tools := ordered
}

; 현재 tools 순서를 .ini 에 저장 (id 를 콤마로 연결)
SaveOrder() {
    global tools, ini
    ids := ""
    for t in tools
        ids .= (ids = "" ? "" : ",") t.id
    IniWrite(ids, ini, "cfg", "order")
}

; ================= 우클릭 = 버튼 설명 (한/영) =================
CtxHelp(gobj, ctrl, item, isRight, x, y) {
    global helpFor, DESC, tools, g
    if !IsObject(ctrl)
        return
    if !helpFor.Has(ctrl.Hwnd)
        return
    id := helpFor[ctrl.Hwnd]
    if !DESC.Has(id)
        return
    label := id
    for t in tools
        if (t.id = id)
            label := StrReplace(t.label, "&&", "&")
    d := DESC[id]
    MsgBox(d[1] "`n`n" d[2], label, "Iconi Owner" g.Hwnd)
}

SendKey(key, *) {
    hwnd := WinExist("ahk_exe chrome.exe")
    if hwnd {
        WinActivate(hwnd)
        if WinWaitActive(hwnd, , 1) {
            if (SubStr(key, 1, 1) = "+")
                Send("+{" SubStr(key, 2) "}")   ; 예: "+F24" = Shift+F24
            else
                Send("{" key "}")
        }
    } else {
        MsgBox("Open a Xero page in Chrome first.", "XERO", 0x40)
    }
}

; ================= UPDATE 버튼 =================
; XERO 바는 도구를 직접 갖고 있지 않다 — 도구 코드는 크롬(Tampermonkey) 안에 있다.
; 그래서 ①바 파일을 GitHub 최신으로 맞추고 ②Xero 탭을 새로고침해서 최신 도구 코드를 불러오게 한다.
UpdateNow(*) {
    global AUTO_UPDATE
    if AUTO_UPDATE {
        Tip("바 업데이트 확인 중...")
        CheckUpdate(false, true)      ; 새 버전이면 여기서 교체 후 재시작된다
    }
    ReloadChromeForTools()
}

; 새로고침을 두 번 하는 이유: 예전 로더는 새 코드를 받아 저장만 하고 다음 로드에 적용했다.
; 최신 로더는 한 번이면 되지만, 두 번 해도 문제 없으므로 어느 쪽이든 확실히 최신이 되게 한다.
ReloadChromeForTools() {
    if !DoChromeReload()
        return
    Sleep(3500)
    DoChromeReload()
    Tip("최신 도구를 불러왔어요 - 이제 버튼을 눌러보세요")
}

DoChromeReload() {
    hwnd := WinExist("ahk_exe chrome.exe")
    if !hwnd {
        Tip("크롬에서 Xero 페이지를 먼저 열어주세요")
        return 0
    }
    WinActivate(hwnd)
    if !WinWaitActive(hwnd, , 1)
        return 0
    Send("{F5}")
    return 1
}

; ================= 자동 업데이트 =================
; 켤 때 + 2시간마다 GitHub에서 최신 바를 확인.
; 새 버전이면 이 파일을 스스로 교체하고 리로드. .ini(설정)는 건드리지 않음.
CheckUpdate(silent := true, force := false) {
    global UPDATE_URL, ini
    ; 리로드 직후 반복되는 것 방지: 직전 리로드 후 2분 이내면 건너뜀
    ; (UPDATE 버튼으로 직접 누른 경우 force=true 로 이 제한을 무시한다)
    last := IniRead(ini, "update", "lastreload", "")
    if (!force && last != "" && DateDiff(A_Now, last, "Seconds") < 120)
        return
    remote := HttpGet(UPDATE_URL "?v=" A_TickCount)
    ; 다운로드 검증 (네트워크 오류/404/반쪽짜리면 교체 안 함)
    if (remote = "" || StrLen(remote) < 800 || !InStr(remote, "XERO Desktop Bar") || !InStr(remote, "#Requires AutoHotkey")) {
        if !silent
            Tip("업데이트 확인 실패 - 인터넷/GitHub 확인")
        return
    }
    cur := ""
    try cur := FileRead(A_ScriptFullPath, "UTF-8")
    if (NormTxt(remote) == NormTxt(cur)) {
        if !silent
            Tip("이미 최신이에요")
        return
    }
    ; 새 버전 → 백업 후 교체 → 리로드 (백업은 임시 폴더로 - 바탕화면에 파일 안 생기게)
    try FileCopy(A_ScriptFullPath, A_Temp "\XERO_bar.bak.ahk", true)
    try {
        f := FileOpen(A_ScriptFullPath, "w", "UTF-8-RAW")
        f.Write(remote)
        f.Close()
    } catch {
        if !silent
            Tip("업데이트 저장 실패")
        return
    }
    IniWrite(A_Now, ini, "update", "lastreload")
    Tip("XERO 바 업데이트됨 - 잠시만요...")
    Sleep(800)
    Reload()
}

HttpGet(url) {
    try {
        whr := ComObject("WinHttp.WinHttpRequest.5.1")
        whr.Open("GET", url, false)
        whr.SetTimeouts(3000, 3000, 3000, 5000)
        whr.SetRequestHeader("Cache-Control", "no-cache")
        whr.SetRequestHeader("Pragma", "no-cache")
        whr.Send()
        if (whr.Status = 200)
            return whr.ResponseText
    }
    return ""
}

NormTxt(s) {
    s := StrReplace(s, Chr(0xFEFF), "")   ; BOM 제거
    s := StrReplace(s, "`r", "")          ; CRLF → LF 통일
    return Trim(s, " `t`n")
}

Tip(msg) {
    ToolTip(msg)
    SetTimer(() => ToolTip(), -2500)
}

; ================= 제목 날짜 = 웹페이지와 동일 =================
; 웹페이지 상단 날짜 = GitHub Pages 배포시각(document.lastModified).
; 바도 그 값(HTTP Last-Modified)을 읽어 로컬시간으로 바꿔 제목에 표시 → 항상 같은 날짜.
RefreshVer() {
    global VER, APPVER, g, PAGE_URL, ini, titleCtrl
    d := GetPageDate(PAGE_URL)
    if (d != "" && d != VER) {
        VER := d
        try IniWrite(VER, ini, "cfg", "verdate")   ; 다음에 켤 때 이 날짜로 바로 표시
        if IsObject(g)
            try g.Title := "XERO (" VER ") v" APPVER
        if IsObject(titleCtrl)
            try titleCtrl.Text := " XERO (" VER ") v" APPVER
    }
}

GetPageDate(url) {
    lm := ""
    try {
        whr := ComObject("WinHttp.WinHttpRequest.5.1")
        whr.Open("GET", url "?v=" A_TickCount, false)
        whr.SetTimeouts(3000, 3000, 3000, 5000)
        whr.SetRequestHeader("Cache-Control", "no-cache")
        whr.SetRequestHeader("Pragma", "no-cache")
        whr.Send()
        if (whr.Status = 200)
            lm := whr.GetResponseHeader("Last-Modified")
    }
    if (lm = "")
        return ""
    ; 예: "Wed, 15 Jul 2026 08:28:33 GMT"
    if !RegExMatch(lm, "i)(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})\s+(\d{2}):(\d{2}):(\d{2})", &mm)
        return ""
    mon := Map("Jan","01","Feb","02","Mar","03","Apr","04","May","05","Jun","06","Jul","07","Aug","08","Sep","09","Oct","10","Nov","11","Dec","12")
    if !mon.Has(mm[2])
        return ""
    gmt := mm[3] . mon[mm[2]] . Format("{:02}", mm[1]+0) . mm[4] . mm[5] . mm[6]   ; YYYYMMDDHHMISS (GMT)
    off := DateDiff(A_Now, A_NowUTC, "Seconds")                                    ; 로컬-UTC 오프셋(초)
    loc := DateAdd(gmt, off, "Seconds")                                            ; 로컬 시간으로 변환
    return SubStr(loc, 7, 2) . "/" . SubStr(loc, 5, 2) . "/" . SubStr(loc, 1, 4)   ; DD/MM/YYYY
}

; ---- 일반 화면에서 버튼을 위/아래로 드래그해 순서 변경 ----
; (마우스가 버튼 위에 있을 때만 켜짐 → 그 외 클릭은 평소대로 동작)
#HotIf IsOverToolButton()
LButton:: {
    DragReorder()
}
#HotIf

; ---- 작업표시줄 고정 (2026-11-22): 바를 "작업 표시줄에 고정" 하면 AutoHotkey 로고(H)로, 그리고 스크립트 없이
; AutoHotkey 만 켜지게 고정됐다. 창에 아이콘과 "다시 켤 때 명령 / 이름 / 아이콘" 을 넣어 두면 Windows 가 그걸로 고정한다.
; (이미 H 로 고정한 것은 고정 해제 후 바를 켠 상태에서 다시 고정해야 바뀐다.)
SetTaskbarIdentity(hwnd, appId, name, ico) {
    if FileExist(ico) {
        try {
            DllCall("SendMessageW", "Ptr", hwnd, "UInt", 0x80, "Ptr", 1, "Ptr", LoadPicture(ico, "w32 h32", &t1))   ; WM_SETICON big
            DllCall("SendMessageW", "Ptr", hwnd, "UInt", 0x80, "Ptr", 0, "Ptr", LoadPicture(ico, "w16 h16", &t2))   ; WM_SETICON small
        }
    }
    iid := Buffer(16)
    DllCall("ole32\CLSIDFromString", "WStr", "{886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99}", "Ptr", iid)
    ps := 0
    if DllCall("shell32\SHGetPropertyStoreForWindow", "Ptr", hwnd, "Ptr", iid, "Ptr*", &ps) != 0 || !ps
        return
    cmd := '"' A_AhkPath '" "' A_ScriptFullPath '"'
    icon := FileExist(ico) ? ico ",0" : A_AhkPath ",0"
    ; System.AppUserModel.* : 2 RelaunchCommand, 3 RelaunchIconResource, 4 RelaunchDisplayNameResource, 5 ID (ID 마지막)
    for pair in [[2, cmd], [3, icon], [4, name], [5, appId]] {
        key := Buffer(20, 0)
        DllCall("ole32\CLSIDFromString", "WStr", "{9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3}", "Ptr", key)
        NumPut("UInt", pair[1], key, 16)
        val := pair[2]
        pv := Buffer(24, 0)
        NumPut("UShort", 31, pv, 0)          ; VT_LPWSTR
        NumPut("Ptr", StrPtr(val), pv, 8)
        ComCall(6, ps, "Ptr", key, "Ptr", pv)  ; IPropertyStore::SetValue (값을 복사해 감)
    }
    try ComCall(7, ps)                       ; Commit
    ObjRelease(ps)
}
