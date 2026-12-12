#Requires AutoHotkey v2.0
#SingleInstance Ignore   ; a 2nd start (Startup shortcut / keep-alive task / OUTLOOK bar at the same time) does nothing - Force showed "Could not close the previous instance" when the running copy was busy (Brian, 2026-12-10). Updates still work: Reload() and the bar kill the old copy first.
; Timeless New Outlook Backspace Archive Guard
; ============================================================================
; 뉴아웃룩(olk.exe) 백스페이스 = 보관(Archive) 만 막는 스크립트
;   - 메일 목록에 포커스가 있을 때        -> 백스페이스 무시 (보관 안 됨, 아무 표시 없음)
;   - 본문/제목/받는사람/검색창에 있을 때 -> 백스페이스 정상 동작
;   - 클래식 아웃룩(OUTLOOK.EXE)에는 영향 없음
; 포커스 판별에 실패하면 무조건 통과시킨다 (타이핑을 막는 사고 방지)
; ============================================================================

A_IconTip := "Outlook Backspace Guard"
A_IconHidden := true            ; 트레이 아이콘 없이 조용히 (Brian, 2026-10-17). 업데이트는 자동 + Apps 페이지 버튼.

global UIA := 0
try {
    UIA := ComObject("{ff48dba4-60ef-4201-aa87-54103eef594e}", "{30cbe57d-d9d0-452a-ab13-7ac5ac4825ee}")
    IsTextFocus()          ; 접근성 트리 예열
}

PropIsTrue(el, pid) {
    v := Buffer(24, 0)
    ComCall(10, el, "int", pid, "ptr", v)          ; GetCurrentPropertyValue
    return (NumGet(v, 0, "ushort") = 11) && (NumGet(v, 8, "short") != 0)
}

IsTextFocus() {
    global UIA
    el := 0
    try {
        if !UIA
            return true
        ComCall(8, UIA, "ptr*", &el)               ; GetFocusedElement
        if !el
            return true
        ; IsTextPatternAvailable(30040) 또는 IsValuePatternAvailable(30043)
        r := PropIsTrue(el, 30040) || PropIsTrue(el, 30043)
        ObjRelease(el)
        return r
    } catch {
        if el
            try ObjRelease(el)
        return true
    }
}

; (the Shift+Enter / g / a reply greeting keys live in their own program since 2026-10-17: deploy-staff\greeting-keys)

#HotIf WinActive("ahk_exe olk.exe")
$BackSpace:: {
    static tick := 0, allow := true
    if (A_TickCount - tick > 400) {                ; 연타 시 캐시 사용 (반응 속도 유지)
        allow := IsTextFocus()
        tick := A_TickCount
    }
    if allow
        Send("{BackSpace}")
}
#HotIf

; ===== 자동 업데이트 / self-update (2026-10-17) =====
; 켤 때 4초 뒤 + 2시간마다 ix 사이트의 같은 파일을 받아 비교한다. 바뀌었으면 이 파일을 교체하고 다시 켠다
; (OUTLOOK 바와 같은 방식). 설치는 한 번, 그 뒤로는 사람이 할 일이 없다. 관리자의 GitHub 폴더에서는 끈다.
; 받은 내용이 비었거나 다른 파일이면 건너뛴다. 교체 전 사본을 .bak 로 남긴다.
global UPDATE_URL := "https://ix.timelesscommercial.com.au/apps/outlook-setup/OUTLOOK_backspace_guard.ahk"
global UPDATE_MARK := "Backspace Archive Guard"
if !InStr(A_ScriptDir, "GitHub") {
    SetTimer(CheckUpdate, -4000)
    SetTimer(CheckUpdate, 2 * 60 * 60 * 1000)
}
; 지금 바로: 트레이 아이콘 더블클릭, 또는 우클릭 -> Update now
A_TrayMenu.Insert("1&", "Update now", UpdateNow)
A_TrayMenu.Default := "Update now"
UpdateNow(*) {
    CheckUpdate(true)
}
CheckUpdate(manual := false) {
    global UPDATE_URL, UPDATE_MARK
    if (manual = true)
        TrayTip("Checking for an update...", "Timeless", 1)
    remote := HttpGet(UPDATE_URL "?v=" A_TickCount)
    if (remote = "" || StrLen(remote) < 500 || !InStr(remote, "#Requires AutoHotkey v2.0") || !InStr(remote, UPDATE_MARK)) {
        if (manual = true)
            TrayTip("Update check failed - check the internet connection", "Timeless", 2)
        return
    }
    cur := ""
    try cur := FileRead(A_ScriptFullPath, "UTF-8")
    if (NormTxt(remote) == NormTxt(cur)) {
        if (manual = true)
            TrayTip("Already up to date", "Timeless", 1)
        return
    }
    try FileCopy(A_ScriptFullPath, A_ScriptFullPath ".bak", true)
    try {
        f := FileOpen(A_ScriptFullPath, "w", "UTF-8-RAW")
        f.Write(remote)
        f.Close()
    } catch {
        return
    }
    TrayTip("Updated - restarting", "Timeless", 1)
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
    s := StrReplace(s, Chr(0xFEFF), "")
    s := StrReplace(s, "`r", "")
    return Trim(s, " `t`n")
}
