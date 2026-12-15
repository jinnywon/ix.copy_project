#Requires AutoHotkey v2.0
#SingleInstance Force

; 작업표시줄에서 XERO 바 / OUTLOOK 바가 따로 보이게 (둘 다 AutoHotkey 라 한 아이콘으로 묶이면
; 클릭해도 숨겨지지 않고 미리보기만 떴다, 2026-10-17). 창을 만들기 전에 불러야 한다.
try DllCall("shell32\SetCurrentProcessExplicitAppUserModelID", "WStr", "Timeless.OUTLOOKBar")

; ================= OUTLOOK Desktop Bar =================
; XERO 바와 같은 조작감의 데스크톱 바. 차이점: 버튼이 단축키를 보내는 대신
; 이 저장소의 Node 명령을 직접 실행한다 (Tampermonkey 불필요).
; - Flagged Summary: flag된 메일을 AI 요약과 함께 HTML 리포트로 정리해 브라우저로 연다.
;   메일은 Microsoft Graph(클라우드)로 읽는다 → 클래식/새 Outlook 어느 쪽이든, Outlook 이 꺼져 있어도 된다.
;   PC 마다 한 번 Microsoft 로그인(코드 입력)이 필요하다 — 로그인이 없으면 버튼을 눌렀을 때 자동으로 안내한다.
;   클래식 Outlook 이 켜져 있으면 지금 보고 있는 사서함을 메뉴 맨 위에 올려준다.
;   특정 사서함을 항상 보려면 tools 에 mbox 를 지정한 버튼을 두면 된다.
; EDIT: 보여줄 버튼만 체크 → SAVE / X(취소). 크기 조절: 창 오른쪽 아래 코너 드래그. 설정은 저장됨.
; 버튼 우클릭 = 그 버튼이 뭘 하는지 설명 (한/영). [–] = 작업표시줄로 내리기.

ini := A_ScriptDir "\OUTLOOK_bar.ini"
UPDATE_URL := "https://ix.timelesscommercial.com.au/apps/OUTLOOK_bar.ahk"
; 프로그램 파일(src)도 바와 똑같이 GitHub 에서 직접 받는다 (회사 폴더 복사에만 의존하지 않도록).
; config.json(API 키)·tone-guide.md·서명 파일은 일부러 올리지 않는다 → 그것들은 계속 회사 폴더에서 온다.
SRC_BASE := "https://ix.timelesscommercial.com.au/apps/outlook-src/"
SRC_FILES := ["ai.js", "auth.js", "flagged.js", "graph.js", "graph-read.js", "index.js", "outlook-detect.js"
            , "outlook-read.js", "review-daily.js", "srcver.js", "unflag-server.js", "package.json"]
; 소스 원본(ix\xero-apps)에서만 자동 업데이트를 끈다. Brian 이 실제로 쓰는 GitHub\Outlook 은 직원 PC 처럼 받는다
; (예전엔 경로에 "GitHub" 만 있어도 껐다 → GitHub\Outlook 바가 v35 에 멈춰 [–] 가 안 보였다, 2026-10-17)
IS_SOURCE := InStr(A_ScriptDir, "\ix\xero-apps")
AUTO_UPDATE := !IS_SOURCE

APPVER := 62                             ; 앱 버전 — 이 폴더의 무엇이든 고치면 +1 (바 파일뿐 아니라 src\*.js 포함)
DATEVER := "02/08/2026"                 ; 오프라인 기본값. 아래에서 파일 수정날짜로 자동 대체.
try DATEVER := FormatTime(FileGetTime(A_ScriptFullPath, "M"), "dd/MM/yyyy")  ; 이 파일 마지막 수정일 = 버전 날짜

; 공유 사서함 버튼을 늘리려면 {label, c, id:"영문id", mbox:"<메일주소>"} 한 줄을 추가하면 된다
tools := [
    {label:"Flagged Summary", c:"0F6CBD", id:"flaggedsummary", mbox:""},   ; 보고 있는 사서함 자동
    {label:"Review Daily",    c:"C8511B", id:"reviewdaily",    mbox:""}    ; 최근 24시간 미답장 메일
]

; ---- 버튼 설명 (우클릭하면 표시) — [한국어, English] ----
DESC := Map(
    "flaggedsummary", ["깃발(flag) 표시한 메일을 AI 요약과 함께 한 페이지로 정리해 브라우저로 엽니다. 사서함을 고르는 메뉴가 먼저 나옵니다.", "Collects your flagged emails with AI summaries into one page and opens it in the browser. Pick the mailbox first."],
    "reviewdaily",    ["최근 24시간 받은편지함에서 아직 답장하지 않은 메일을 정리해 보여줍니다.", "Lists emails from the last 24 hours in the Inbox that you have not replied to yet."],
    "edit",           ["보여줄 버튼을 고릅니다. 체크 → SAVE(저장) / X(취소).", "Choose which buttons to show. Tick, then SAVE (or X to cancel)."],
    "hide",           ["바를 작업표시줄로 내립니다. 작업표시줄 아이콘을 누르면 다시 보입니다.", "Minimizes the bar to the taskbar. Click its taskbar icon to show it again."],
    "update",         ["바와 답장 인사말 키(Shift+Enter Hi/Dear, m/a+Enter)를 지금 바로 최신으로 받습니다. 이상할 때 먼저 눌러 보세요.", "Gets the latest bar and reply greeting keys (Shift+Enter Hi/Dear, m/a + Enter) now. Press this first if something looks wrong."],
    "shortcuts",      ["메모장으로 내 단축키 파일을 엽니다. '단축키 = 내용' 을 적고 저장하면 바로 적용됩니다.", "Opens your shortcuts file in Notepad. Write 'shortcut = text' and save; it works at once."],
    "scope",          ["단축키가 작동할 곳을 바꿉니다: Outlook 에서만 / 모든 프로그램(단축키 뒤에 스페이스 또는 Tab). 단축키는 바를 닫아도 작동합니다.", "Switches where shortcuts work: Outlook only / all apps (press space or Tab after the shortcut). Shortcuts work even when the bar is closed."],
)
helpFor := Map()                        ; 버튼 hwnd → 설명 id (우클릭 설명용)
titleCtrl := ""                         ; 직접 만든 제목줄 글자
inBuild := false                        ; Build 중에는 GuiResize 무시 (테두리 제거로 크기가 잠깐 바뀜)

enabled := Map()
for t in tools
    enabled[t.id] := (IniRead(ini, "tools", t.id, "1") = "1")

editMode := false
busy := false
posX := 20
posY := 420
scale := IniRead(ini, "cfg", "scale", "1") + 0
if (scale < 0.6)
    scale := 0.6
if (scale > 3)
    scale := 3
opacity := IniRead(ini, "cfg", "opacity", "100") + 0
if (opacity < 20)
    opacity := 20
if (opacity > 100)
    opacity := 100
g := ""
fg := ""
checks := Map()
pickBox := ""
pickMap := Map()
items := []
srcVer := ""        ; 프로그램 파일(src) 버전 — APPVER 와 달라지면 경고
srcWarned := false
tipG := ""          ; 로딩 상태창 (바 밑에 붙어 같이 움직인다)
stickyMsg := ""     ; 작업이 끝날 때까지 유지할 메시지
tipSeq := 0

; 첫 실행 시 바탕화면에 "OUTLOOK Bar" 아이콘 자동 생성
try {
    _lnk := A_Desktop "\OUTLOOK Bar.lnk"
    if !FileExist(_lnk)
        FileCreateShortcut(A_ScriptFullPath, _lnk, A_ScriptDir)
}
; v60 put the bar in Windows Startup; not wanted (owner, 2026-11-29: the shortcuts run on their own now) - remove it
try {
    _st := A_Startup "\OUTLOOK Bar.lnk"
    if FileExist(_st) {
        _tgt := ""
        try FileGetShortcut(_st, &_tgt)
        if InStr(_tgt, "OUTLOOK_bar.ahk")
            FileDelete(_st)
    }
}

; 예전에 켜둔 바가 있으면 닫기 (중복 방지) — 옛 제목("OUTLOOK Bar")과 새 제목("Outlook (") 둘 다
; X 가 이제 숨기기만 하므로(v60) WinClose 로는 안 꺼진다 -> 숨은 창까지 찾아 그 프로그램을 끝낸다 (단축키 두 번 바뀜 방지)
SetTitleMatchMode(2)
DetectHiddenWindows(true)
try {
    for _pat in ["Outlook (", "OUTLOOK Bar"]
        for _hw in WinGetList(_pat " ahk_class AutoHotkeyGUI") {
            _pid := 0
            try _pid := WinGetPID("ahk_id " _hw)
            if (_pid && _pid != ProcessExist())
                try ProcessClose(_pid)
        }
}
DetectHiddenWindows(false)

;  Node: the installer puts a portable Node in %LOCALAPPDATA%\node-lts and adds it to the USER Path, but a bar
;  started from the Startup folder in the same session still has the old Path -> "Node 문제" popup although
;  Node is there (TF5 Jacob, 2026-10-19). Put the known Node folders on this process's Path ourselves.
EnsureNodeOnPath()
EnsureNodeOnPath() {
    for d in [EnvGet("LOCALAPPDATA") "\node-lts", EnvGet("ProgramFiles") "\nodejs", EnvGet("USERPROFILE") "\AppData\Local\Programs\nodejs"] {
        if (d != "" && FileExist(d "\node.exe") && !InStr(EnvGet("Path"), d))
            EnvSet("Path", d ";" EnvGet("Path"))
    }
}

; 단축키 범위는 Build() 가 버튼 글자에 쓰므로 먼저 읽는다 (v35 첫 배포 때 아래에 있어서 "not assigned" 로 죽었다)
shortcutScope := IniRead(ini, "cfg", "shortcutScope", "outlook")
if (shortcutScope != "all")
    shortcutScope := "outlook"

OnMessage(0x83, BarNcCalcSize)          ; Windows 제목줄 높이 0 (Build 전에)
OnMessage(0x84, BarNcHitTest)           ; 테두리 대신 크기 조절 자리
Build()
OnMessage(0x201, BarDragTitle)          ; 제목줄 끌어서 이동

; ===== 텍스트 단축키 (iPhone 텍스트 대치와 같음, v32 / v35) =====
; 이 폴더의 shortcuts.txt 에 "단축키 = 내용" 을 한 줄씩 적으면 단축키를 치는 순간 내용으로 바뀐다.
; 파일은 PC 마다 따로다 (회사 폴더 복사·GitHub 업데이트가 건드리지 않는다) → 직원이 각자 다르게 적는다.
; 저장하면 2초 안에 다시 읽는다. 재시작 없음. 바 [Shortcuts] 버튼이 메모장으로 이 파일을 연다.
; 범위 (바의 [Shortcuts in: ...] 버튼, ini 에 저장):
;   outlook = Outlook 창에서만. 단축키 뒤에 엔터를 쳐야만 바뀐다 (c1. 처럼 점·스페이스·쉼표로는 안 바뀜, Brian 2026-10-18).
;   all     = 다른 프로그램(카톡·워드·엑셀)에서도. 단축키 뒤에 스페이스를 쳐야만 바뀐다 (엔터·쉼표는 아님).
;             Outlook 안에서는 outlook 과 같다 (엔터).
; 끝문자(EndChars)는 전역 설정이라 창에 따라 300ms 타이머로 바꿔 준다.
SHORTCUT_FILE := A_ScriptDir "\shortcuts.txt"
SHORTCUT_MARK := "; --- Timeless common phrases / 자주 쓰는 문장 ---"
shortcutsOn := Map()        ; 지금 등록된 단축키 → 내용
shortcutStamp := "init"
hsEndMode := ""              ; 첫 타이머 틱에서 바로 설정된다 (enter / space)
EnsureShortcutFile()
; v61 (owner, 2026-11-29: "the shortcuts must keep working when the bar is closed"): the hotstrings run in their own
; program, %LOCALAPPDATA%\TimelessShortcuts\OUTLOOK_shortcuts.ahk (Startup + keep-alive task). The bar installs,
; updates and starts it, and tells it where shortcuts.txt / the scope ini are (bar.txt). The bar keeps the
; [Shortcuts] and [Shortcuts in: ...] buttons; the program re-reads both files every 2 seconds.
SHORTCUTS_DIR := EnvGet("LOCALAPPDATA") "\TimelessShortcuts"
SHORTCUTS_MARK := "Timeless text shortcuts"
if !IS_SOURCE {
    SetTimer(() => ShortcutsEnsure(false), -2500)
    SetTimer(() => ShortcutsEnsure(false), 5 * 60 * 1000)
}
; install (first time), update (update = true: compare with ix, replace when changed) and make sure it runs
ShortcutsEnsure(update) {
    global SHORTCUTS_DIR, SHORTCUTS_MARK, SETUP_BASE
    d := SHORTCUTS_DIR
    try {
        DirCreate(d)
        cur := ""
        try cur := Trim(FileRead(d "\bar.txt", "UTF-8"), " `t`r`n")
        if (cur != A_ScriptDir) {
            try FileDelete(d "\bar.txt")
            FileAppend(A_ScriptDir, d "\bar.txt", "UTF-8")
        }
        if !FileExist(d "\AutoHotkey64.exe") {
            try FileCopy(A_AhkPath, d "\AutoHotkey64.exe", true)
            if !FileExist(d "\AutoHotkey64.exe")
                Download(SETUP_BASE "AutoHotkey64.exe?v=" A_TickCount, d "\AutoHotkey64.exe")
        }
        if (update || !FileExist(d "\OUTLOOK_shortcuts.ahk")) {
            r := RefreshAhk(d, "OUTLOOK_shortcuts.ahk", SHORTCUTS_MARK)
            if (r != "download failed" && r != "write failed")
                return
        }
        if FileExist(d "\OUTLOOK_shortcuts.ahk") && !ProcessRunningFrom(d)
            Run('"' d '\AutoHotkey64.exe" "' d '\OUTLOOK_shortcuts.ahk"', d)
    }
}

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
        ps := A_ScriptDir "\..\ix\xero-apps\auto-publish.ps1"   ; 2026-10-16: not the retired GitHub\xero-apps copy (it logged into the old repo)
    if !FileExist(ps)
        return
    try Run('powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' ps '"', , "Hide")
}

; ---- 인사말 키 지킴이 (v59, 2026-11-24): 키 프로그램(TimelessGreetingKeys)이 꺼져 있으면 5분 안에 다시 켠다.
; (Brian: 며칠에 한 번씩 꺼져 있어서 Shift+Enter / xx 가 안 됐다.) 설치돼 있을 때만, 이미 돌고 있으면 아무것도 안 한다.
SetTimer(KeysWatchdog, -15000)
SetTimer(KeysWatchdog, 5 * 60 * 1000)
KeysWatchdog() {
    gkDir := EnvGet("LOCALAPPDATA") "\TimelessGreetingKeys"
    if !FileExist(gkDir "\OUTLOOK_greeting_keys.ahk") || !FileExist(gkDir "\AutoHotkey64.exe")
        return
    if ProcessRunningFrom(gkDir)
        return
    try Run('"' gkDir '\AutoHotkey64.exe" "' gkDir '\OUTLOOK_greeting_keys.ahk"', gkDir)
    try FileAppend(FormatTime(, "HH:mm:ss") " started by the OUTLOOK bar (was not running)`n", gkDir "\keys.log", "UTF-8")
}

if AUTO_UPDATE {
    SetTimer(() => CheckUpdate(true), -4000)              ; 켠 뒤 4초 후 1회
    SetTimer(() => CheckUpdate(true), 20 * 60 * 1000)     ; 이후 20분마다 (2026-10-26: 2시간은 길었다)
    ; 버전 대조는 CheckUpdate 안에서 RefreshProgram 이 끝난 직후에 한다 (경합 방지)
} else {
    SetTimer(() => CheckSrcVersion(true), -1500)
}

Build() {
    global g, tools, enabled, editMode, posX, posY, checks, scale, items, opacity, APPVER, DATEVER, shortcutScope, helpFor, titleCtrl, inBuild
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
    helpFor := Map()
    ; 작업표시줄에 보이게 (ToolWindow 아님). 직접 만든 제목줄(제목 + X)을 쓴다.
    ; Windows 제목줄 스타일은 남기고 높이만 0 으로 만든다 (BarNcCalcSize) → _ □ 는 안 보이지만
    ; 작업표시줄 클릭으로 숨기기/보이기 + 일반 앱처럼 "들어가는" 애니메이션이 된다 (-Caption 이면 그냥 사라졌다, 2026-10-17)
    try TraySetIcon(A_ScriptDir "\outlook.ico")
    g := Gui("+AlwaysOnTop +Resize +MinimizeBox -MaximizeBox", "Outlook (" DATEVER ") v" APPVER)
    try SetTaskbarIdentity(g.Hwnd, "Timeless.OUTLOOKBar", "OUTLOOK Bar", A_ScriptDir "\outlook.ico")
    g.BackColor := "16324A"
    g.OnEvent("Close", (*) => ExitApp())
    g.OnEvent("Size", GuiResize)
    g.OnEvent("ContextMenu", CtxHelp)   ; 버튼 우클릭 = 설명

    M := 8
    gap := 6
    CW := 180
    ; 직접 만든 제목줄 — 제목(끌어서 이동) + X(닫기). 0x100 = SS_NOTIFY (없으면 클릭이 글자에 안 와서 끌기가 안 된다)
    TH := 24
    W := M + CW + M
    titleCtrl := g.Add("Text", "x0 y0 w" (W - TH) " h" TH " 0x200 0x100 cWhite Background0B2235", " " "Outlook (" DATEVER ") v" APPVER)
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
        helpFor[et.Hwnd] := "edit"
        hb := g.Add("Text", "x" (M + 144 + gap) " y" y " w" (CW - 144 - gap) " h24 Center 0x200 Background37474F cWhite", "–")
        hb.OnEvent("Click", (*) => g.Minimize())   ; 숨기기 = 작업표시줄로 내리기 (작업표시줄 아이콘 클릭 = 다시 보이기)
        AddItem(hb, M + 144 + gap, y, CW - 144 - gap, 24)
        helpFor[hb.Hwnd] := "hide"
        y += 24 + gap
        for t in tools {
            if !enabled[t.id]
                continue
            b := g.Add("Text", "x" M " y" y " w" CW " h32 Center 0x200 Background" t.c " cWhite", t.label)
            b.OnEvent("Click", RunTool.Bind(t.id))
            AddItem(b, M, y, CW, 32)
            helpFor[b.Hwnd] := t.id
            y += 32 + gap
        }
        ; UPDATE 버튼 — 항상 맨 아래 고정. 도구가 아니므로 EDIT 목록에 넣지 않는다
        ; (뭔가 이상할 때 직원이 바로 누를 것이 있어야 하므로 숨길 수 없게 한다)
        ub := g.Add("Text", "x" M " y" y " w" CW " h26 Center 0x200 Background546E7A cWhite", "UPDATE")
        ub.OnEvent("Click", UpdateNow)
        AddItem(ub, M, y, CW, 26)
        helpFor[ub.Hwnd] := "update"
        y += 26 + gap
        ; 텍스트 단축키 편집 — 항상 보이게 (PC 마다 자기 단축키를 적는 메모장을 연다)
        sb := g.Add("Text", "x" M " y" y " w" CW " h26 Center 0x200 Background6A1B9A cWhite", "Shortcuts")
        sb.OnEvent("Click", EditShortcuts)
        AddItem(sb, M, y, CW, 26)
        helpFor[sb.Hwnd] := "shortcuts"
        y += 26 + gap
        ; 단축키 범위 전환: Outlook 전용 <-> 모든 프로그램 (클릭마다 바뀜, 저장됨)
        allApps := (shortcutScope = "all")
        sc := g.Add("Text", "x" M " y" y " w" CW " h22 Center 0x200 Background" (allApps ? "2E7D32" : "4E342E") " cWhite"
                  , allApps ? "Shortcuts in: All apps" : "Shortcuts in: Outlook only")
        sc.OnEvent("Click", ToggleShortcutScope)
        AddItem(sc, M, y, CW, 22)
        helpFor[sc.Hwnd] := "scope"
        y += 22 + gap
        ; (Email Update 버튼은 UPDATE 에 합쳤다 - Brian 2026-10-18 "2개가 똑같은건가, 1개만")
        ; 안내 문구 (XERO 바와 같음)
        ht := g.Add("Text", "x" M " y" y " w" CW " h22 Center 0x200 cWhite Background16324A", "우클릭=설명 · R-click=info")
        AddItem(ht, M, y, CW, 22)
        y += 22 + gap
    }
    baseW := M + CW + M
    baseH := (y - gap) + M
    g.Show("x" posX " y" posY " w" Round(baseW * scale) " h" Round(baseH * scale))
    ; Windows 테두리를 뺀 만큼 창이 커지므로 원래 크기로 다시 맞춘다
    DllCall("SetWindowPos", "Ptr", g.Hwnd, "Ptr", 0, "Int", 0, "Int", 0, "Int", 0, "Int", 0, "UInt", 0x27)   ; FRAMECHANGED
    ; WinMove 는 실제 픽셀, 버튼 좌표는 화면 배율(DPI) 적용 단위 -> 배율이 125%/150% 인 PC 에서 창이 작아
    ; 오른쪽·아래가 잘렸다 (2026-10-18 timel PC). 창 크기도 같은 배율로 맞춘다.
    dpi := A_ScreenDPI / 96
    WinMove(, , Round(baseW * scale * dpi), Round(baseH * scale * dpi), "ahk_id " g.Hwnd)
    KeepOnScreen()      ; 버튼이 늘어 바가 길어지면 아래가 화면 밖으로 나가 잘려 보였다 (2026-10-18)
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

; 바 전체가 작업 영역 안에 보이도록 위치를 당긴다 (바가 걸친 모니터 기준)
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

; 버튼 우클릭 = 설명 (한/영)
CtxHelp(gobj, ctrl, item, isRight, x, y) {
    global helpFor, DESC, g
    if !IsObject(ctrl) || !helpFor.Has(ctrl.Hwnd)
        return
    id := helpFor[ctrl.Hwnd]
    if !DESC.Has(id)
        return
    d := DESC[id]
    MsgBox(d[1] "`n`n" d[2], ctrl.Text, "Iconi Owner" g.Hwnd)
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

; ================= 버튼 동작 =================
RunTool(id, *) {
    global busy, tools
    for t in tools {
        if (t.id = id) {
            mb := t.HasOwnProp("mbox") ? t.mbox : ""
            if (t.id = "reviewdaily")
                RunReviewDaily(mb)
            else
                RunFlaggedSummary(mb)
            return
        }
    }
}

; 이 PC 에 Microsoft 로그인(tokens.json)이 없으면 로그인 창을 띄운다. 반환: 1=로그인됨, 0=취소/실패
EnsureLogin() {
    Tip("로그인 확인 중...", 0)
    out := CaptureNode(' /c node "src\index.js" --check-login')
    HideTip()
    if InStr(out, "LOGIN=ok")
        return 1
    if (MsgBox("이 PC 에서 아직 메일 로그인이 안 되어 있습니다 (처음 한 번만).`n`n"
             . "[확인]을 누르면 검은 창에 코드가 나옵니다.`n"
             . "브라우저가 열리면 회사 메일로 로그인한 뒤 그 코드를 입력해 주세요.`n"
             . "끝나면 검은 창이 저절로 닫힙니다.", "OUTLOOK Bar - 로그인", 0x1 | 0x40) != "OK")
        return 0
    try Run("https://microsoft.com/devicelogin")
    ; 로그인은 보이는 창에서 (코드를 읽어야 하므로 숨기지 않는다)
    try RunWait(A_ComSpec ' /c node "src\index.js" --login', A_ScriptDir)
    Tip("로그인 확인 중...", 0)
    out := CaptureNode(' /c node "src\index.js" --check-login')
    HideTip()
    if InStr(out, "LOGIN=ok")
        return 1
    MsgBox("로그인이 끝나지 않았습니다. 버튼을 다시 눌러 다시 시도해 주세요.", "OUTLOOK Bar", 0x30)
    return 0
}

; 사서함 선택 공통 흐름 (목록 메뉴). 반환: Map("ok",0|1, "box","")
; ok=0 → 취소/실패(중단). ok=1 & box="" → 로그인한 본인 계정(기본 사서함)으로 진행.
PickMailboxFlow() {
    global pickBox, pickMap
    r := Map("ok", 0, "box", "")
    if !EnsureLogin()
        return r
    Tip("사서함 목록 확인 중...", 0)
    out := CaptureNode(' /c node "src\index.js" --list-mailboxes')
    HideTip()
    if InStr(out, "STATE=login") {
        MsgBox("로그인이 만료되었습니다. 버튼을 다시 눌러 로그인해 주세요.", "OUTLOOK Bar", 0x30)
        return r
    }

    cur := ""
    if RegExMatch(out, "CUR=([^\r\n]*)", &mc)
        cur := Trim(mc[1], " `t")

    ; 주소를 못 구한 공유 사서함(예: "Timeless Work")은 smtp가 비어 있고 이름만 온다 — 이름으로 지정해 실행한다
    pickMap := Map()
    labels := []
    pos := 1
    while (hit := RegExMatch(out, "m)^MBOX=([^\t\r\n]*)\t?([^\r\n]*)$", &m, pos)) {
        pos := hit + StrLen(m[0]) + 1
        smtp := Trim(m[1], " `t")
        nm := Trim(m[2], " `t")
        if (smtp = "" && nm = "")
            continue
        lbl := (smtp = "") ? nm : ((nm != "" && nm != smtp) ? nm "  (" smtp ")" : smtp)
        if ((smtp != "" && smtp = cur) || (smtp = "" && nm = cur))
            lbl := lbl "   ← 지금 보는 폴더"
        if !pickMap.Has(lbl) {
            pickMap[lbl] := (smtp != "") ? smtp : nm
            labels.Push(lbl)
        }
    }

    if (labels.Length = 0) {
        ; Graph 는 Outlook 실행 여부와 무관하다 — 목록이 비면 인터넷/권한 문제. 원인을 보여주고 본인 계정으로 진행할지 묻는다
        err := ""
        if RegExMatch(out, "ERR=([^\r\n]*)", &me)
            err := Trim(me[1], " `t")
        if (MsgBox("사서함 목록을 읽지 못했습니다." (err != "" ? "`n(" err ")" : "") "`n`n로그인한 본인 계정으로 진행할까요?", "OUTLOOK Bar", 0x4 | 0x30) != "Yes")
            return r
        r["ok"] := 1
        return r
    }

    pickBox := ""
    mnu := Menu()
    mnu.Add("사서함을 고르세요", (*) => "")
    mnu.Disable("사서함을 고르세요")
    mnu.Add()
    for lbl in labels
        mnu.Add(lbl, PickMailbox)
    mnu.Add()
    mnu.Add("취소", (*) => "")
    try mnu.Show()
    if (pickBox = "")
        return r
    r["ok"] := 1
    r["box"] := pickBox
    return r
}

; Review Daily — 최근 24시간 Inbox에서 답장 안 한 메일 리포트
RunReviewDaily(mailbox := "") {
    global busy
    if busy {
        Tip("이미 실행 중입니다 - 잠시만요...")
        return
    }
    if !FileExist(A_ScriptDir "\src\index.js") {
        MsgBox("src\index.js 를 찾을 수 없습니다.`nOUTLOOK_bar.ahk 는 Outlook 저장소 폴더 안에서 실행해야 합니다.", "OUTLOOK Bar", 0x30)
        return
    }
    box := mailbox
    if (box = "") {
        r := PickMailboxFlow()
        if !r["ok"]
            return
        box := r["box"]
    }
    EnvSet("OBAR_MBOXPICK", box)
    RunNodeShow(' /c node "src\index.js" --review-daily',
        "Review Daily 생성 중" (box != "" ? " (" box ")" : "") "... (10~30초, 완료되면 브라우저가 열립니다)")
}

RunFlaggedSummary(mailbox := "") {
    global busy, pickBox, pickMap
    if busy {
        Tip("이미 실행 중입니다 - 잠시만요...")
        return
    }
    if !FileExist(A_ScriptDir "\src\index.js") {
        MsgBox("src\index.js 를 찾을 수 없습니다.`nOUTLOOK_bar.ahk 는 Outlook 저장소 폴더 안에서 실행해야 합니다.", "OUTLOOK Bar", 0x30)
        return
    }

    box := mailbox
    if (box = "") {
        r := PickMailboxFlow()
        if !r["ok"]
            return
        box := r["box"]
    }

    ; ---- 폴더 선택: Inbox 하위 폴더가 있으면 전체/일부를 골라 요약한다 ----
    ; 한글 사서함·폴더 이름이 명령줄에서 깨지지 않도록 사서함은 환경변수로 전달
    EnvSet("OBAR_MBOXPICK", box)
    Tip("폴더 목록 확인 중...", 0)
    fout := CaptureNode(' /c node "src\index.js" --list-folders')
    HideTip()
    fspecs := []
    fdisps := []
    pos := 1
    while (hit := RegExMatch(fout, "m)^FLD=([^\t\r\n]+)\t([^\r\n]*)$", &fm, pos)) {
        pos := hit + StrLen(fm[0]) + 1
        fspecs.Push(fm[1])
        fdisps.Push(Trim(fm[2], " `t"))
    }
    if (fspecs.Length = 0) {
        ; 정상이라면 최소한 Inbox 한 줄은 온다 — 아무것도 없으면 폴더 목록 실패.
        ; 조용히 Inbox만 요약하지 말고 원인을 알려준다 (하위 폴더를 건너뛰는 문제의 원인 표시)
        ferr := ""
        if RegExMatch(fout, "m)^ERR=([^\r\n]*)", &fe)
            ferr := Trim(fe[1], " `t")
        if (ferr != "")
            fmsg := "폴더 목록을 읽지 못했습니다.`n(" ferr ")`n`n하위 폴더 없이 Inbox만 요약할까요?"
        else
            fmsg := "폴더 목록을 확인하지 못했습니다.`n프로그램 파일이 옛 버전이거나 설치가 불완전할 수 있습니다.`n`n[Update OUTLOOK Bar.bat] 를 한 번 실행하면 최신으로 맞춰집니다.`n`n일단 Inbox만 요약할까요?"
        if (MsgBox(fmsg, "OUTLOOK Bar", 0x4 | 0x30) != "Yes")
            return
        StartSummary(box, [])
        return
    }
    if (fspecs.Length = 1) {
        StartSummary(box, [])   ; 하위 폴더 없음 - Inbox만 (정상)
        return
    }
    ShowFolderPick(box, fspecs, fdisps)
}

; 폴더 선택 창 - 체크한 폴더만 요약 (기본 = 전체 체크)
ShowFolderPick(box, fspecs, fdisps) {
    global fg
    try {
        if IsObject(fg)
            fg.Destroy()
    }
    fg := Gui("+AlwaysOnTop +ToolWindow", "요약할 폴더 선택" (box != "" ? " - " box : ""))
    fg.SetFont("s10", "Segoe UI")
    fg.Add("Text", "xm", "요약할 폴더를 체크하세요 (기본 = 전체):")
    cbs := []
    for i, d in fdisps {
        cb := fg.Add("CheckBox", "xm Checked", d)
        cbs.Push(cb)
    }
    bAll := fg.Add("Button", "xm w90", "전체 선택")
    bAll.OnEvent("Click", (*) => FpSetAll(cbs, 1))
    bNone := fg.Add("Button", "x+8 w90", "전체 해제")
    bNone.OnEvent("Click", (*) => FpSetAll(cbs, 0))
    bGo := fg.Add("Button", "xm w110 Default", "요약 시작")
    bGo.OnEvent("Click", FpGo.Bind(box, fspecs, cbs))
    bCx := fg.Add("Button", "x+8 w90", "취소")
    bCx.OnEvent("Click", (*) => fg.Destroy())
    fg.OnEvent("Close", (*) => fg.Destroy())
    fg.Show()
}

FpSetAll(cbs, v) {
    for cb in cbs
        cb.Value := v
}

FpGo(box, fspecs, cbs, *) {
    global fg
    sel := []
    for i, cb in cbs {
        if cb.Value
            sel.Push(fspecs[i])
    }
    if (sel.Length = 0) {
        Tip("폴더를 하나 이상 체크해 주세요")
        return
    }
    fg.Destroy()
    StartSummary(box, sel)
}

; 실제 리포트 생성 실행 (sel: 폴더 spec 배열, 비면 Inbox만)
StartSummary(box, sel) {
    EnvSet("OBAR_MBOXPICK", box)
    cmd := ' /c node "src\index.js" --flagged-summary'
    if (sel.Length > 0) {
        tmp := A_Temp "\outlookbar_folders.txt"
        try FileDelete(tmp)
        try {
            f := FileOpen(tmp, "w", "UTF-8")
            for s in sel
                f.WriteLine(s)
            f.Close()
            cmd .= ' --folders-file "' tmp '"'
        }
    }
    RunNodeShow(cmd, "Flagged Summary 생성 중" (box != "" ? " (" box ")" : "") (sel.Length > 1 ? " - 폴더 " sel.Length "개" : "") "... (10~60초, 완료되면 브라우저가 열립니다)")
}

; node 실행 공통 — 로딩 표시를 유지하고, 실패하면 출력 마지막 줄(실제 원인)을 그대로 보여준다
RunNodeShow(cmd, waitMsg) {
    global busy
    busy := true
    Tip(waitMsg, 0)
    otmp := A_Temp "\outlookbar_run.txt"
    try FileDelete(otmp)
    ec := RunWait(A_ComSpec cmd ' > "' otmp '" 2>&1', A_ScriptDir, "Hide")
    HideTip()
    busy := false
    if (ec = 0)
        return
    if (ec = 9009) {
        MsgBox("Node.js가 설치되어 있지 않습니다.`n`n[Update OUTLOOK Bar.bat] 를 한 번 실행하면 자동으로 설치됩니다.", "OUTLOOK Bar", 0x30)
        return
    }
    detail := ""
    try {
        raw := FileRead(otmp, "UTF-8")
        keep := []
        for l in StrSplit(raw, "`n", "`r") {
            t := Trim(l, " `t")
            if (t != "")
                keep.Push(t)
        }
        i := keep.Length - 5
        if (i < 1)
            i := 1
        while (i <= keep.Length) {
            detail .= keep[i] "`n"
            i += 1
        }
        if (StrLen(detail) > 700)
            detail := SubStr(detail, -700)
    }
    emsg := "리포트 생성에 실패했습니다 (코드 " ec ")."
    if (detail != "")
        emsg .= "`n`n[원인]`n" detail
    emsg .= "`n- 메일은 Microsoft 클라우드(Graph)에서 읽습니다 — 인터넷 연결을 확인해 주세요.`n- '로그인' 관련 문구가 보이면 버튼을 다시 눌러 로그인하면 됩니다."
    MsgBox(emsg, "OUTLOOK Bar", 0x30)
}

PickMailbox(name, pos, mnu) {
    global pickBox, pickMap
    pickBox := pickMap.Has(name) ? pickMap[name] : ""
}

; 노드 명령 출력을 임시파일로 받아 문자열로 돌려준다
CaptureNode(cmd) {
    tmp := A_Temp "\outlookbar_out.txt"
    try FileDelete(tmp)
    try RunWait(A_ComSpec cmd ' > "' tmp '"', A_ScriptDir, "Hide")
    out := ""
    try out := FileRead(tmp, "UTF-8")
    try FileDelete(tmp)
    return out
}


; ===== UPDATE 버튼 =====
; 자동 업데이트(켤 때 + 2시간마다)를 기다리지 않고 지금 바로 실행한다.
UpdateNow(*) {
    global AUTO_UPDATE, busy
    if busy {
        Tip("이미 실행 중입니다 - 잠시만요...")
        return
    }
    if !AUTO_UPDATE {
        ; 개발용 폴더에서도 인사말 키(LOCALAPPDATA 에 따로 설치됨)는 최신으로 받는다
        busy := true
        try {
            Tip("인사말 키 업데이트 중... / updating...", 0)
            gk := GreetingKeysRefresh()
        } finally {
            busy := false
        }
        HideTip()
        MsgBox("여기는 개발용 원본 폴더라 바는 업데이트를 받지 않습니다.`n(직원 PC에서는 정상 작동합니다)`n`n" gk, "OUTLOOK Bar", 0x40)
        return
    }
    Tip("업데이트 확인 중...", 0)
    CheckUpdate(false, true)   ; 새 버전이면 교체 후 재시작되므로 아래로 안 온다
    HideTip()
}

; ===== 프로그램 파일(src) GitHub 자동 업데이트 =====
; why: 예전에는 회사 폴더(SharePoint) 복사에만 의존해서, 그게 안 되면 조용히 옛 버전으로 남았다.
; 바가 스스로 최신이 되는 것과 똑같은 방식으로 프로그램 파일도 받아온다.
; 받은 내용이 비었거나 GitHub 오류 페이지면 건너뛰고 기존 파일을 그대로 둔다 (망가뜨리지 않음).
RefreshSrcFromGitHub() {
    global SRC_BASE, SRC_FILES
    global IS_SOURCE
    if IS_SOURCE                             ; 소스 원본(ix\xero-apps)은 절대 덮어쓰지 않는다
        return 0
    dir := A_ScriptDir "\src"
    if !DirExist(dir) {
        try DirCreate(dir)
    }
    n := 0
    Loop SRC_FILES.Length {
        fn := SRC_FILES[A_Index]
        body := HttpGet(SRC_BASE fn "?v=" A_TickCount)
        if (body = "" || StrLen(body) < 50)
            continue
        if (SubStr(body, 1, 4) = "404:" || InStr(body, "<!DOCTYPE html"))
            continue
        path := dir "\" fn
        cur := ""
        try cur := FileRead(path, "UTF-8")
        if (NormTxt(cur) == NormTxt(body))
            continue
        try {
            f := FileOpen(path, "w", "UTF-8-RAW")
            f.Write(body)
            f.Close()
            n += 1
        }
    }
    return n
}

; ===== 프로그램 파일(src) 버전 대조 =====
; 바는 GitHub 에서 자동으로 최신이 되지만 프로그램 파일은 회사 폴더에서 복사돼 온다.
; 둘이 어긋나면 예전에는 아무 표시 없이 기능만 조용히 빠졌다 — 이제 바 제목에 계속 표시한다.
CheckSrcVersion(popup := false) {
    global srcVer, srcWarned, APPVER, DATEVER, g, titleCtrl
    ; why: 원인이 둘이라 안내가 달라야 한다 — 파일이 옛 버전인가, node 가 안 도는가
    srcVer := ""
    cause := ""
    if !FileExist(A_ScriptDir "\src\index.js") {
        cause := "noprog"                       ; 프로그램 자체가 없음
    } else if !FileExist(A_ScriptDir "\src\srcver.js") {
        cause := "old"                          ; srcver.js 는 v23 부터 있음 → 그 이전 버전
    } else {
        out := CaptureNode(' /c node "src\srcver.js"')
        if RegExMatch(out, "SRCVER=(\d+)", &m)
            srcVer := m[1]
        if (srcVer = "")
            cause := "node"                     ; 파일은 있는데 실행이 안 됨 = node 문제
        else if (srcVer + 0 != APPVER)
            cause := "old"
    }

    title := "Outlook (" DATEVER ") v" APPVER
    if (cause = "old")
        title .= "  [프로그램 " (srcVer != "" ? "v" srcVer " " : "") "옛버전!]"
    else if (cause = "node")
        title .= "  [Node 문제!]"
    else if (cause = "noprog")
        title .= "  [프로그램 없음!]"
    try WinSetTitle(title, "ahk_id " g.Hwnd)
    if IsObject(titleCtrl)
        try titleCtrl.Text := " " title

    if (cause = "" || !popup || srcWarned)
        return
    srcWarned := true
    if (cause = "node") {
        MsgBox("프로그램은 있는데 실행이 되지 않습니다 (Node 문제).`n`n"
             . "[Update OUTLOOK Bar.bat] 를 한 번 실행해 주세요 — Node 를 자동으로 설치합니다.", "OUTLOOK Bar", 0x30)
    } else if (cause = "noprog") {
        MsgBox("프로그램 파일이 없습니다.`n`n"
             . "[Update OUTLOOK Bar.bat] 를 한 번 실행해 주세요.", "OUTLOOK Bar", 0x30)
    } else {
        MsgBox("프로그램 파일이 옛 버전입니다.`n`n"
             . "바 = v" APPVER " / 프로그램 = " (srcVer != "" ? "v" srcVer : "v22 이전") "`n`n"
             . "이 상태에서는 새 기능(폴더 선택 등)이 동작하지 않습니다.`n`n"
             . "[Update OUTLOOK Bar.bat] 를 한 번 실행해 주세요.`n"
             . "실행해도 그대로면 회사 폴더가 아직 갱신되지 않은 것이니 Brian 에게 알려주세요.", "OUTLOOK Bar", 0x30)
    }
}

; ===== 자동 업데이트 =====
; ① 회사 공유 폴더에서 프로그램 파일(src\*.js 등) 최신화  ② GitHub 에서 바 파일 최신화 → 바뀌었으면 재시작
CheckUpdate(silent := true, force := false) {
    global UPDATE_URL, ini, APPVER
    ; 프로그램 파일(src) 동기화는 쿨다운과 상관없이 항상 먼저 한다.
    ; (예전: 바가 새 버전으로 바뀌며 재시작하면 2분 쿨다운에 걸려 src 를 못 받고
    ;  2시간 뒤에나 받았다 → "새 바 + 옛 프로그램" 상태로 폴더 목록이 실패했다)
    RefreshProgram()               ; 회사 폴더: config.json·서명 등
    GitPullSelf()                  ; 이 폴더가 git 저장소(GitHub\Outlook)면 git pull (2026-11-02: GitHub Desktop 에 "2 commits behind" 가 늘 떠 있었다)
    srcN := RefreshSrcFromGitHub() ; GitHub: 프로그램 파일 (이쪽이 최신 기준)
    if !IS_SOURCE
        ShortcutsEnsure(true)      ; 단축키 프로그램도 최신으로 (v61)

    ; UPDATE 버튼으로 직접 누른 경우(force) 2분 쿨다운을 무시한다
    last := IniRead(ini, "update", "lastreload", "")
    if (!force && last != "" && DateDiff(A_Now, last, "Seconds") < 120) {
        CheckSrcVersion(true)
        return
    }

    ; 바 파일(60KB)은 WinHttp 가 느린 회선에서 시간 초과로 빈 값을 주기도 했다 (2026-10-18, UPDATE 가 v46 에 머묾).
    ; 그러면 설치 bat 과 같은 방식(Download)으로 한 번 더 받는다.
    remote := HttpGet(UPDATE_URL "?v=" A_TickCount)
    if (remote = "") {
        tmp := A_Temp "\OUTLOOK_bar.download.ahk"
        try {
            FileDelete(tmp)
        }
        try {
            Download(UPDATE_URL "?v=" A_TickCount, tmp)
            remote := FileRead(tmp, "UTF-8")
        } catch {
            remote := ""
        }
    }
    if (remote = "" || StrLen(remote) < 800 || !InStr(remote, "OUTLOOK Desktop Bar") || !InStr(remote, "#Requires AutoHotkey")) {
        CheckSrcVersion(true)
        if !silent {
            HideTip()
            MsgBox("업데이트 확인에 실패했습니다.`n인터넷 연결을 확인하고 다시 눌러주세요.", "OUTLOOK Bar", 0x30)
        }
        return
    }
    cur := ""
    try cur := FileRead(A_ScriptFullPath, "UTF-8")
    if (NormTxt(remote) == NormTxt(cur)) {
        CheckSrcVersion(true)      ; 바가 최신일 때만 프로그램 버전 대조 (바가 바뀔 참이면 어긋남 팝업이 헷갈린다)
        if !silent {
            ; UPDATE 버튼은 답장 인사말 키 프로그램도 같이 최신으로 받는다 (옛 Email Update 버튼)
            Tip("인사말 키 업데이트 중... / updating...", 0)
            gk := GreetingKeysRefresh()
            HideTip()
            tail := "`n`nOutlook을 껐다 켜서 애드인(인사말·To customer)도 최신으로 맞춥니다. / Outlook restarts now so the add-in is current too."
            if (srcN > 0)
                MsgBox("프로그램 파일 " srcN "개를 최신으로 받았습니다.`n`n이제 최신 상태입니다 (v" APPVER ").`n" gk tail, "OUTLOOK Bar", 0x40)
            else
                MsgBox("바는 이미 최신입니다 (v" APPVER ").`n" gk tail, "OUTLOOK Bar", 0x40)
            OutlookFixRun()
        }
        return
    }
    if !silent {
        ; 바를 바꾸고 재시작하기 전에 인사말 키도 같이 받아 둔다 (재시작 뒤에는 조용한 자동 점검만 돌기 때문)
        Tip("인사말 키 업데이트 중... / updating...", 0)
        GreetingKeysRefresh()
        OutlookFixRun()                ; Outlook 껐다 켜기 (애드인 캐시 삭제) - 바가 재시작되는 동안 따로 돈다
    }
    try FileCopy(A_ScriptFullPath, A_Temp "\OUTLOOK_bar.bak.ahk", true)
    try {
        f := FileOpen(A_ScriptFullPath, "w", "UTF-8-RAW")
        f.Write(remote)
        f.Close()
    } catch {
        if !silent {
            HideTip()
            MsgBox("업데이트 저장에 실패했습니다.`n바를 껐다가 다시 켠 뒤 눌러주세요.", "OUTLOOK Bar", 0x30)
        }
        return
    }
    IniWrite(A_Now, ini, "update", "lastreload")
    Tip("OUTLOOK 바 업데이트됨 - 잠시만요...")
    Sleep(800)
    Reload()
}

; Brian 의 GitHub\Outlook 폴더처럼 .git 이 있는 곳에서 돌면 git pull --ff-only (조용히, 실패해도 무시).
; 로컬 변경이 있으면 ff-only 라 건드리지 않는다. 소스 원본(ix)에서는 하지 않는다.
GitPullSelf() {
    global IS_SOURCE
    if (IS_SOURCE || !DirExist(A_ScriptDir "\.git"))
        return
    try RunWait('cmd /c git -C "' A_ScriptDir '" pull --ff-only --quiet origin master', , "Hide")
}

; 회사 공유 폴더(Admin\Automation\Outlook)에서 프로그램 파일을 조용히 최신화
RefreshProgram() {
    if InStr(A_ScriptDir, "GitHub")
        return
    ps := 'powershell -NoProfile -ExecutionPolicy Bypass -Command "'
        . "$mids=@('Timeless 042026 - Documents\Admin\Automation\Outlook','Admin\Automation\Outlook','Automation\Outlook');"
        . "$roots=@($env:OneDriveCommercial,$env:OneDrive);"
        . "Get-ChildItem $env:USERPROFILE -Directory -ErrorAction SilentlyContinue | ForEach-Object { $roots += $_.FullName };"
        . "$src='';"
        . "foreach($r in $roots){ if(-not $r){continue}; foreach($m in $mids){ $p=Join-Path $r $m; if(Test-Path (Join-Path $p 'src\index.js')){ $src=$p; break } }; if($src){break} };"
        . "if($src){ robocopy $src '" A_ScriptDir "' /E /XD node_modules reports .git .claude docs /XF tokens.json state.json log.txt 'flagged-cache*.json' OUTLOOK_bar.ini OUTLOOK_bar.ahk shortcuts.txt | Out-Null }"
        . '"'
    try RunWait(A_ComSpec ' /c ' ps, , "Hide")
}

HttpGet(url) {
    try {
        whr := ComObject("WinHttp.WinHttpRequest.5.1")
        whr.Open("GET", url, false)
        whr.SetTimeouts(5000, 5000, 10000, 30000)
        whr.SetRequestHeader("Cache-Control", "no-cache")
        whr.SetRequestHeader("Pragma", "no-cache")
        whr.Send()
        if (whr.Status = 200)
            return whr.ResponseText
    }
    return ""
}

NormTxt(s) {
    s := StrReplace(s, Chr(0xFEFF), "")
    s := StrReplace(s, "`r", "")
    return Trim(s, " `t`n")
}

; ===== 로딩/알림 표시 =====
; 마우스 위치에 고정되던 ToolTip 대신, 바 바로 밑에 붙는 노란 상태창을 쓴다.
; 바를 옮기면 같이 따라오고(150ms), dur=0 이면 HideTip() 할 때까지 계속 보인다.
Tip(msg, dur := 2500) {
    global stickyMsg, tipSeq
    tipSeq += 1
    if (dur <= 0) {
        stickyMsg := msg
        ShowTipWin(msg)
        return
    }
    ShowTipWin(msg)
    SetTimer(TipExpire.Bind(tipSeq), -dur)
}

TipExpire(seq) {
    global tipSeq, stickyMsg
    if (seq != tipSeq)
        return
    if (stickyMsg != "")
        ShowTipWin(stickyMsg)   ; 잠깐 알림이 끝나면 진행 중 메시지로 복귀
    else
        HideTip()
}

ShowTipWin(msg) {
    global tipG, scale, g
    try {
        if IsObject(tipG)
            tipG.Destroy()
    }
    fs := Round(11 * scale)
    if (fs < 10)
        fs := 10
    tipG := Gui("+AlwaysOnTop -Caption +ToolWindow +Border", "OutlookBarTip")
    tipG.BackColor := "FFD54A"
    tipG.MarginX := 12
    tipG.MarginY := 8
    tipG.SetFont("s" fs " Bold", "Segoe UI")
    tipG.Add("Text", "c202020", msg)
    bx := 0
    by := 0
    bw := 0
    bh := 0
    try WinGetPos(&bx, &by, &bw, &bh, "ahk_id " g.Hwnd)
    tipG.Show("x" bx " y" (by + bh + 4) " NoActivate")
    PlaceTip()
    SetTimer(PlaceTip, 150)
}

; 상태창을 바 바로 밑 가운데에 붙인다 (바가 움직이면 타이머가 계속 따라붙게)
PlaceTip() {
    global g, tipG
    if !IsObject(tipG) {
        SetTimer(PlaceTip, 0)
        return
    }
    try {
        WinGetPos(&bx, &by, &bw, &bh, "ahk_id " g.Hwnd)
        WinGetPos(, , &tw, &th, "ahk_id " tipG.Hwnd)
        nx := bx + (bw - tw) // 2
        if (nx < 0)
            nx := 0
        ny := by + bh + 4
        if (ny + th > A_ScreenHeight - 4)
            ny := by - th - 4
        WinMove(nx, ny, , , "ahk_id " tipG.Hwnd)
    } catch {
        SetTimer(PlaceTip, 0)
    }
}

HideTip() {
    global tipG, stickyMsg, tipSeq
    tipSeq += 1
    stickyMsg := ""
    SetTimer(PlaceTip, 0)
    try {
        if IsObject(tipG)
            tipG.Destroy()
    }
    tipG := ""
}

; ===== 텍스트 단축키 =====
ShortcutNotes() {
    return "; ===== 텍스트 단축키 / Text shortcuts (iPhone 텍스트 대치와 같습니다 / like iPhone text replacement) =====`n"
         . ";`n"
         . "; 한 줄에 하나:   단축키 = 내용`n"
         . "; One per line:   shortcut = text`n"
         . ";`n"
         . "; Outlook 에서는 단축키를 치고 엔터를 누르면 내용으로 바뀝니다. (점·스페이스·쉼표로는 바뀌지 않습니다: c1. 은 그대로 c1.)`n"
         . "; In Outlook, type the shortcut and press Enter only - it turns into the text. (A dot, space or comma does nothing: c1. stays c1.)`n"
         . "; 다른 프로그램(카톡, 워드...)에서도 쓰려면 바의 [Shortcuts in: ...] 버튼을 눌러 All apps 로 바꾸세요.`n"
         . "; 그때는 단축키 뒤에 스페이스를 쳐야 바뀝니다.`n"
         . "; To use them in other apps (KakaoTalk, Word...), click the bar button [Shortcuts in: ...] to switch to All apps.`n"
         . "; There, the shortcut turns into the text only when you press space or Tab after it.`n"
         . ";`n"
         . "; 긴 내용(메일 본문 등)은  단축키 =  뒤를 비우고 다음 줄부터 적습니다. 다음 단축키 줄 전까지가 내용입니다.`n"
         . "; For long text (an email body), leave  shortcut =  empty and write the text on the following lines.`n"
         . "; Everything up to the next  shortcut =  line is the text. Example:`n"
         . ";   kkk =`n"
         . ";   Dear Dean,`n"
         . ";`n"
         . ";   No problem, as discussed we will do next Thursday.`n"
         . "; (긴 내용 안에는  단어 =  로 시작하는 줄을 넣지 마세요. 새 단축키로 읽힙니다.)`n"
         . "; (Inside long text, do not start a line with  word =  since that would be read as a new shortcut.)`n"
         . ";`n"
         . "; 세미콜론(;)으로 시작하는 줄은 설명입니다. 저장하면 바로 적용됩니다 (바 재시작 필요 없음).`n"
         . "; Lines starting with a semicolon are notes. Save the file and it applies at once (no restart).`n"
         . "; 이 파일은 이 PC 에만 있습니다. 자기 것을 마음대로 적으세요.`n"
         . "; This file lives only on this PC. Add your own shortcuts freely.`n"
}

; 회사에서 가장 많이 쓰는 문장 (2026-10-16, 보낸 메일 집계). 파일에 한 번 넣어 주고, 그 뒤로는 직원이 고쳐도 된다.
ShortcutDefaults() {
    global SHORTCUT_MARK
    return SHORTCUT_MARK "`n"
         . "; ty... = Thank you ...   (고쳐도 되고 지워도 됩니다 / edit or delete freely)`n"
         . "addr = 439/311 Castlereagh St Sydney NSW 2000`n"
         . "pobox = PO Box 20305 World Square NSW 2002`n"
         . "tcc = Timeless Commercial Clean`n"
         . "hyw = I hope you are well.`n"
         . "tye = Thank you for your email.`n"
         . "tya = Thank you for your assistance.`n"
         . "tyl = Thank you for letting us know.`n"
         . "tyc = Thank you for confirming.`n"
         . "tyu = Thank you for the update.`n"
         . "tyus = Thank you for your understanding.`n"
         . "typ = Thank you for your patience.`n"
         . "tyr = Thank you for reaching out to us.`n"
         . "tyq = Thank you for your enquiry.`n"
         . "tysm = Thank you so much!`n"
         . "tia = Thank you in advance.`n"
         . "tywk = Thank you, and have a lovely weekend!`n"
         . "tygd = Thank you, and have a great day!`n"
         . "lfh = Thank you, and we look forward to hearing from you.`n"
         . "mfw = Please let us know if the owners/committee would like to move forward, or if any revisions or adjustments are required to assist with approval.`n"
         . "fup = Just following up on the quotation we recently sent through.`n"
         . "hap = We would be happy to assist with the works and would appreciate the opportunity to proceed.`n"
         . "fbk = If the owners have decided not to proceed with our quotation, we would also greatly appreciate any feedback.`n"
         . "haf = We would be happy to assist further if needed.`n"
         . "wcb = We will check with our team and get back to you shortly.`n"
         . "pfa = Please find the attached photos for your reference.`n"
         . "psb = Please see the photos below for your reference.`n"
         . "apo = Apologies for the inconvenience caused.`n"
         . "lmk = Please let us know if you need any further assistance.`n"
         . "pfi = Please let us know if you require any further information.`n"
         . "plk = Please let us know.`n"
         . "pay1 = Could you please arrange payment of the remaining $X at your earliest convenience?`n"
         . "pay2 = As payment has not yet been received, could you please provide us with an update on the payment status?`n"
         . "rem = If payment has already been processed, we would appreciate it if you could forward the remittance advice for our records.`n"
}
ShortcutTemplate() {
    return ShortcutNotes() "`n" ShortcutDefaults()
}

; 켤 때: 파일이 없으면 만들고, 있으면 옛 설명을 한영 설명으로 바꾸고 회사 공통 문장이 없으면 끝에 붙인다
EnsureShortcutFile() {
    global SHORTCUT_FILE, SHORTCUT_MARK
    if !FileExist(SHORTCUT_FILE) {
        try FileAppend(ShortcutTemplate(), SHORTCUT_FILE, "UTF-8")
        return
    }
    RefreshShortcutNotes()
    txt := ""
    try txt := FileRead(SHORTCUT_FILE, "UTF-8")
    if (txt != "" && !InStr(txt, SHORTCUT_MARK))
        try FileAppend("`n" ShortcutDefaults(), SHORTCUT_FILE, "UTF-8")
}

; 옛 설명(한글만)으로 만들어진 파일이면 맨 위 설명 줄만 새 한영 설명으로 바꾼다. 단축키 내용은 그대로.
RefreshShortcutNotes() {
    global SHORTCUT_FILE
    txt := ""
    try txt := FileRead(SHORTCUT_FILE, "UTF-8")
    if (txt = "" || InStr(txt, "press Enter only"))
        return
    lines := StrSplit(txt, "`n", "`r")
    i := 1
    while (i <= lines.Length && (Trim(lines[i], " `t") = "" || SubStr(Trim(lines[i], " `t"), 1, 1) = ";"))
        i += 1
    rest := ""
    while (i <= lines.Length) {
        rest .= lines[i] "`n"
        i += 1
    }
    try {
        f := FileOpen(SHORTCUT_FILE, "w", "UTF-8")
        f.Write(ShortcutNotes() "`n" rest)
        f.Close()
    }
}

; 단축키가 작동하는 창: 새 Outlook(olk.exe), 클래식 Outlook, 브라우저의 Outlook 탭(제목에 Outlook)
IsOutlookWin(*) {
    if WinActive("ahk_exe olk.exe") || WinActive("ahk_exe OUTLOOK.EXE")
        return true
    if WinActive("ahk_class rctrl_renwnd32")        ; classic Outlook by window class (2026-10-26: classic users got no shortcuts)
        return true
    for exe in ["msedge.exe", "chrome.exe", "firefox.exe", "brave.exe"]
        if WinActive("ahk_exe " exe) && InStr(WinGetTitle("A"), "Outlook")
            return true
    return false
}
; "All apps" 범위일 때 Outlook 이 아닌 창 (엔터로만 작동하는 변형이 여기서 켜진다)
IsOtherAppOn(*) {
    global shortcutScope
    return (shortcutScope = "all") && !IsOutlookWin()
}

; 끝문자는 전역이라 활성 창에 맞춰 바꾼다: Outlook 밖(All apps)에서는 스페이스만, Outlook 에서는 엔터만.
; (점·쉼표 등 기본 끝문자는 쓰지 않는다 - "c1." 같은 글을 쓸 때 단축키가 터지지 않게)
ShortcutEndCharsTick(*) {
    global hsEndMode
    want := IsOtherAppOn() ? "space" : "enter"
    if (want = hsEndMode)
        return
    hsEndMode := want
    try Hotstring("EndChars", (want = "space") ? " " : "`n")
}

ToggleShortcutScope(*) {
    global shortcutScope, ini
    shortcutScope := (shortcutScope = "all") ? "outlook" : "all"
    IniWrite(shortcutScope, ini, "cfg", "shortcutScope")   ; the shortcuts program reads it within 2 s
    Build()
    if (shortcutScope = "all")
        Tip("단축키: 모든 프로그램. Outlook 밖에서는 단축키 뒤에 스페이스 또는 Tab`nShortcuts: all apps. Outside Outlook press space or Tab after the shortcut", 5000)
    else
        Tip("단축키: Outlook 에서만`nShortcuts: Outlook only", 3000)
}

; [Shortcuts] 버튼: 메모장으로 파일을 연다 (없으면 만들고, 옛 설명이면 바꾼다)
EditShortcuts(*) {
    global SHORTCUT_FILE
    EnsureShortcutFile()
    try Run('notepad.exe "' SHORTCUT_FILE '"')
    Tip("메모장에서 단축키를 적고 저장하면 바로 적용됩니다`nType your shortcuts in Notepad and save - they apply at once", 5000)
}

; shortcuts.txt 를 읽어 핫스트링으로 등록한다. 파일 수정 시각이 바뀔 때만 일한다 (2초 타이머).
; 없어진 줄은 끄고, 바뀐 줄은 새 내용으로 다시 등록한다. 단축키마다 변형 둘:
;   Outlook 창용  :C1T:   (엔터로만 발동, 엔터는 그대로 입력됨 - 끝문자 타이머 참고)
;   다른 프로그램용 :C1T:   (All apps 일 때만, 스페이스로만 발동 - 끝문자 타이머 참고)
; 옵션 C1 = 대소문자 무시하고 받되 내용은 적은 그대로 (BBB 라고 쳐도 메일주소가 대문자로 되지 않게),
;      T  = 내용을 글자 그대로 보냄 ({ } ^ 같은 특수문자도 그대로, \n 만 줄바꿈)
ReloadShortcuts(*) {
    global SHORTCUT_FILE, shortcutsOn, shortcutStamp
    stamp := ""
    try stamp := FileGetTime(SHORTCUT_FILE, "M")
    if (stamp = shortcutStamp)
        return
    first := (shortcutStamp = "init")
    shortcutStamp := stamp
    txt := ""
    try txt := FileRead(SHORTCUT_FILE, "UTF-8")
    ; 두 가지 모양:
    ;   bbb = 내용                 한 줄짜리 (\n 으로 줄바꿈 가능)
    ;   kkk =                      긴 내용 (메일 본문 등): 뒤를 비우고 다음 줄부터 적는다.
    ;   Dear Dean,                 다음 "단축키 =" 줄 전까지가 전부 내용이다. 빈 줄도 그대로 들어간다.
    want := Map()
    key := ""
    buf := []
    Save() {
        if (key = "")
            return
        while (buf.Length && Trim(buf[buf.Length], " `t") = "")
            buf.Pop()
        body := ""
        for i, l in buf
            body .= (i > 1 ? "`n" : "") . l
        body := StrReplace(body, "\n", "`n")
        if (body != "" && !InStr(key, ":"))
            want[key] := body
        key := ""
        buf := []
    }
    for line in StrSplit(txt, "`n", "`r") {
        t := Trim(line, " `t")
        if (SubStr(t, 1, 1) = ";" || SubStr(t, 1, 1) = "#")
            continue                                   ; 설명 줄
        if RegExMatch(line, "^([^\s=;#]{1,40})[ \t]*=(.*)$", &m) {
            Save()
            key := m[1]
            v := Trim(m[2], " `t")
            if (v != "") {                             ; 한 줄짜리
                buf.Push(v)
                Save()
            }
            continue
        }
        if (key != "")
            buf.Push(RTrim(line, " `t"))
    }
    Save()
    bad := 0
    for abbr, old in shortcutsOn.Clone() {
        if !want.Has(abbr) {
            HotIf(IsOutlookWin)
            try Hotstring(":C1T:" abbr, , "Off")
            HotIf(IsOtherAppOn)
            try Hotstring(":C1T:" abbr, , "Off")
            shortcutsOn.Delete(abbr)
        }
    }
    for abbr, body in want {
        if (shortcutsOn.Has(abbr) && shortcutsOn[abbr] == body)
            continue
        try {
            HotIf(IsOutlookWin)
            Hotstring(":C1T:" abbr, body, "On")
            HotIf(IsOtherAppOn)
            Hotstring(":C1T:" abbr, body, "On")
            shortcutsOn[abbr] := body
        } catch {
            bad += 1
        }
    }
    HotIf()
    if !first
        Tip("단축키 " shortcutsOn.Count "개 적용됨 / " shortcutsOn.Count " shortcuts applied" (bad ? " (" bad " failed)" : ""), 3000)
}

; ===== Email Update 버튼 (v43, 2026-10-17) =====
; 답장 인사말 키(TimelessGreetingKeys)는 2시간마다 스스로 업데이트하지만,
; 바로 받고 싶을 때 UPDATE 버튼을 누른다 (CheckUpdate 가 바 점검 뒤에 이 함수를 부른다). 인사말 키가 안 깔려 있으면
; 설치 프로그램을 받아 실행한다 (Apps 페이지 ★ 와 같음).
; 교체 후에는 그 프로그램을 다시 실행한다 — #SingleInstance Force 라 옛 것이 스스로 닫힌다.
global SETUP_BASE := "https://ix.timelesscommercial.com.au/apps/outlook-setup/"

; 반환: 팝업에 붙일 한 줄 ("인사말 키 / greeting keys: updated" 등)
GreetingKeysRefresh() {
    gkDir := EnvGet("LOCALAPPDATA") "\TimelessGreetingKeys"
    r := ""
    try {
        if FileExist(gkDir "\OUTLOOK_greeting_keys.ahk")
            r := RefreshAhk(gkDir, "OUTLOOK_greeting_keys.ahk", "Timeless reply greeting keys")
        else {
            HideTip()
            r := InstallGreetingKeys()
        }
    } catch as e {
        r := "error: " e.Message
    }
    return "인사말 키 / greeting keys: " r
}

; 설치된 프로그램 파일 하나를 ix 의 최신본과 비교해 바뀌었으면 교체하고 다시 실행. 반환: updated / already latest / download failed
RefreshAhk(dir, name, mark) {
    global SETUP_BASE
    tmp := A_Temp "\" name ".new"
    try FileDelete(tmp)
    try Download(SETUP_BASE name "?v=" A_TickCount, tmp)
    catch
        return "download failed"
    txt := ""
    try txt := FileRead(tmp, "UTF-8")
    if (StrLen(txt) < 500 || !InStr(txt, "#Requires AutoHotkey v2.0") || !InStr(txt, mark))
        return "download failed"
    cur := ""
    try cur := FileRead(dir "\" name, "UTF-8")
    if (NormTxt(txt) == NormTxt(cur)) {
        if !ProcessRunningFrom(dir) {
            try Run('"' dir '\AutoHotkey64.exe" "' dir '\' name '"', dir)
            return "already latest (started)"
        }
        return "already latest"
    }
    try FileCopy(dir "\" name, dir "\" name ".bak", true)
    try FileCopy(tmp, dir "\" name, true)
    catch
        return "write failed"
    ; Stop the old copy ourselves, then start the new one, and say whether it is running.
    ; (2026-10-18: relying on #SingleInstance Force left Brian's PC on the old code after an update)
    KillProcessesFrom(dir)
    Sleep(300)
    try Run('"' dir '\AutoHotkey64.exe" "' dir '\' name '"', dir)
    Sleep(1200)
    return ProcessRunningFrom(dir) ? "updated and restarted" : "updated - NOT running, open the Apps page and install again"
}

; UPDATE 버튼의 마지막 단계: ix 의 outlook-fix.ps1 을 받아 실행한다 - Outlook(클래식/새)을 닫고, 클래식 애드인 캐시를
; 지우고, 다시 켠다. 그래야 애드인(인사말, To customer, 한글 note)이 그 자리에서 최신 코드로 돈다.
; (2026-10-26, Brian: "되는 사람, 안 되는 사람, 클래식은 안 되고 - 한 번에 해결하는 업데이트") 인사말 키는 바가 이미 받았다(-NoKeys).
OutlookFixRun() {
    global SETUP_BASE
    ps := A_Temp "\outlook-fix.ps1"
    try FileDelete(ps)
    try Download(SETUP_BASE "outlook-fix.ps1?v=" A_TickCount, ps)
    catch
        return false
    txt := ""
    try txt := FileRead(ps, "UTF-8")
    if (StrLen(txt) < 500 || !InStr(txt, "Timeless Outlook fix-all"))
        return false
    try Run('powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' ps '" -NoKeys -Quiet', , "Hide")
    catch
        return false
    return true
}

; end every AutoHotkey64.exe started from that folder (WMI; silent on failure)
KillProcessesFrom(dir) {
    try {
        for p in ComObjGet("winmgmts:").ExecQuery("SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name = 'AutoHotkey64.exe'")
            if InStr(p.CommandLine, dir)
                try ProcessClose(p.ProcessId)
    }
}

; 그 폴더의 AutoHotkey64.exe 가 돌고 있는가 (WMI, 실패하면 돈다고 본다)
ProcessRunningFrom(dir) {
    try {
        for p in ComObjGet("winmgmts:").ExecQuery("SELECT CommandLine FROM Win32_Process WHERE Name = 'AutoHotkey64.exe'")
            if InStr(p.CommandLine, dir)
                return true
        return false
    } catch {
        return true
    }
}

; 인사말 키가 없으면 설치 파일을 받아 설치 프로그램을 실행 (Yes/No 와 Done 팝업이 뜬다)
InstallGreetingKeys() {
    global SETUP_BASE
    d := EnvGet("LOCALAPPDATA") "\Timeless\greeting-keys-setup"
    try DirCreate(d)
    try {
        for f in ["AutoHotkey64.exe", "OUTLOOK_greeting_keys.ahk", "install-greeting-keys.ps1", "OUTLOOK_backspace_guard.ahk"]
            Download(SETUP_BASE f "?v=" A_TickCount, d "\" f)
    } catch {
        return "download failed"
    }
    try RunWait('powershell -NoProfile -ExecutionPolicy Bypass -File "' d '\install-greeting-keys.ps1"', d, "Hide")
    return FileExist(EnvGet("LOCALAPPDATA") "\TimelessGreetingKeys\OUTLOOK_greeting_keys.ahk") ? "installed" : "not installed"
}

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
