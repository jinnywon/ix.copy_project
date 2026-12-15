#Requires AutoHotkey v2.0
#SingleInstance Ignore
; ============================================================================
; Timeless text shortcuts - runs on its own, with or without the OUTLOOK bar (owner, 2026-11-29:
; "the shortcuts must work even when the bar is closed").
;   Reads shortcuts.txt in the OUTLOOK bar folder ("shortcut = text", the bar's [Shortcuts] button opens it)
;   and the scope from OUTLOOK_bar.ini ([cfg] shortcutScope = outlook / all, the bar's [Shortcuts in: ...] button).
;   outlook = in Outlook only, the shortcut turns into the text when Enter is pressed after it.
;   all     = also in other apps (KakaoTalk, Word, Chrome...), there when space or Tab is pressed after it.
; The bar writes its folder into bar.txt next to this file and installs / updates / starts this program.
; Installed in %LOCALAPPDATA%\TimelessShortcuts. Starts at logon (Startup shortcut) and a keep-alive task
; starts it again every 10 minutes when it is not running (#SingleInstance Ignore: a second start does nothing).
; Before v61 these shortcuts lived inside the bar, so they stopped when the bar was closed.
; ============================================================================
A_IconHidden := true
A_IconTip := "Timeless text shortcuts"

OnExit((reason, code) => (SLog("exit: " reason), 0))
OnError((e, mode) => (SLog("error: " e.Message " at line " e.Line), true))
SLog(t) {
    try FileAppend(FormatTime(, "dd/MM HH:mm:ss") " " t "`n", A_ScriptDir "\shortcuts.log", "UTF-8")
}

; ---- start at every logon + keep-alive (installed copy only) ----
INSTALLED := !InStr(A_ScriptDir, "GitHub")
if INSTALLED {
    try {
        lnk := A_Startup "\Timeless Text Shortcuts.lnk"
        if !FileExist(lnk)
            FileCreateShortcut(A_AhkPath, lnk, A_ScriptDir, '"' A_ScriptFullPath '"', "Timeless text shortcuts")
    }
    SetTimer(EnsureKeepAlive, -5000)
}
EnsureKeepAlive() {
    try {
        vbs := A_ScriptDir "\keepalive.vbs"
        body := 'CreateObject("WScript.Shell").Run """' A_AhkPath '"" ""' A_ScriptFullPath '""", 0, False' "`r`n"
        cur := ""
        try cur := FileRead(vbs)
        if (cur != body) {
            try FileDelete(vbs)
            FileAppend(body, vbs)
        }
        RunWait('schtasks /Create /F /SC MINUTE /MO 10 /TN "Timeless Text Shortcuts" /TR "wscript.exe \"' vbs '\""', , "Hide")
    } catch as e {
        SLog("keep-alive task: " e.Message)
    }
}

; ---- where the bar keeps the files ----
ReadBarDir() {
    d := ""
    try d := Trim(FileRead(A_ScriptDir "\bar.txt", "UTF-8"), " `t`r`n")
    return d
}
barDir := ReadBarDir()
SHORTCUT_FILE := barDir "\shortcuts.txt"
BAR_INI := barDir "\OUTLOOK_bar.ini"
shortcutScope := "outlook"
shortcutsOn := Map()
shortcutStamp := "init"
hsEndMode := ""
SLog("start (bar folder: " barDir ")")

ReloadScope()
ReloadShortcuts()
SetTimer(ReloadScope, 2000)
SetTimer(ReloadShortcuts, 2000)
SetTimer(ShortcutEndCharsTick, 300)

ReloadScope(*) {
    global shortcutScope, BAR_INI, barDir, SHORTCUT_FILE, shortcutStamp
    ; the bar may move (reinstall): follow bar.txt
    d := ReadBarDir()
    if (d != "" && d != barDir) {
        barDir := d
        SHORTCUT_FILE := barDir "\shortcuts.txt"
        BAR_INI := barDir "\OUTLOOK_bar.ini"
        shortcutStamp := "moved"
    }
    s := "outlook"
    try s := IniRead(BAR_INI, "cfg", "shortcutScope", "outlook")
    shortcutScope := (s = "all") ? "all" : "outlook"
}

; the windows where shortcuts work: new Outlook (olk.exe), classic Outlook, Outlook in a browser tab
IsOutlookWin(*) {
    if WinActive("ahk_exe olk.exe") || WinActive("ahk_exe OUTLOOK.EXE")
        return true
    if WinActive("ahk_class rctrl_renwnd32")
        return true
    for exe in ["msedge.exe", "chrome.exe", "firefox.exe", "brave.exe"]
        if WinActive("ahk_exe " exe) && InStr(WinGetTitle("A"), "Outlook")
            return true
    return false
}
IsOtherAppOn(*) {
    global shortcutScope
    return (shortcutScope = "all") && !IsOutlookWin()
}

; the hotstrings fire only in English input mode: Korean ㅇㅇㅇ is typed on the d d d keys, so "ddd" fired
; while writing Korean (owner, 2026-11-29). Korean (Hangul) mode on = no shortcut.
HsOutlook(*) => !HangulOn() && IsOutlookWin()
HsOther(*) => !HangulOn() && IsOtherAppOn()
HangulOn() {
    hwnd := WinExist("A")
    if !hwnd
        return false
    gti := Buffer(A_PtrSize = 8 ? 72 : 48, 0)          ; GUITHREADINFO: the control that has the caret
    NumPut("UInt", gti.Size, gti, 0)
    if DllCall("GetGUIThreadInfo", "UInt", 0, "Ptr", gti) {
        f := NumGet(gti, A_PtrSize = 8 ? 16 : 12, "Ptr")
        if f
            hwnd := f
    }
    ime := DllCall("imm32\ImmGetDefaultIMEWnd", "Ptr", hwnd, "Ptr")
    if !ime
        return false
    prev := A_DetectHiddenWindows
    DetectHiddenWindows(true)
    ; the 한/영 state is the IME open status (WM_IME_CONTROL, IMC_GETOPENSTATUS): 1 = Korean, 0 = English.
    ; (Not the conversion mode: in Chrome it stayed "Korean" (9) in English mode, so bbb did nothing in Xero, 30 Nov.)
    open := 0
    try open := SendMessage(0x283, 0x005, 0, , "ahk_id " ime)
    DetectHiddenWindows(prev)
    return open != 0
}

; end characters are global: outside Outlook (All apps) space or Tab, in Outlook Enter only
; (no dot / comma - writing "c1." must not fire a shortcut). Tab (2026-12-14): in web forms (email box) people
; type bbb and Tab to the next box - bbb stayed "bbb" because only space worked.
ShortcutEndCharsTick(*) {
    global hsEndMode
    want := IsOtherAppOn() ? "space" : "enter"
    if (want = hsEndMode)
        return
    hsEndMode := want
    try Hotstring("EndChars", (want = "space") ? " `t" : "`n")
}

; shortcuts.txt -> hotstrings. Works only when the file's time changes (2 s timer).
;   bbb = text           one line (\n = new line)
;   kkk =                long text: leave it empty and write the text on the next lines,
;   Dear Dean,           up to the next "shortcut =" line. Empty lines are kept.
; C1 = typed in any case, sent as written; T = sent as plain text ({ } ^ as they are)
ReloadShortcuts(*) {
    global SHORTCUT_FILE, shortcutsOn, shortcutStamp
    stamp := ""
    try stamp := FileGetTime(SHORTCUT_FILE, "M")
    if (stamp = shortcutStamp)
        return
    first := (shortcutStamp = "init" || shortcutStamp = "moved")
    shortcutStamp := stamp
    txt := ""
    try txt := FileRead(SHORTCUT_FILE, "UTF-8")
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
            continue
        if RegExMatch(line, "^([^\s=;#]{1,40})[ \t]*=(.*)$", &m) {
            Save()
            key := m[1]
            v := Trim(m[2], " `t")
            if (v != "") {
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
            HotIf(HsOutlook)
            try Hotstring(":C1T:" abbr, , "Off")
            HotIf(HsOther)
            try Hotstring(":C1T:" abbr, , "Off")
            shortcutsOn.Delete(abbr)
        }
    }
    for abbr, body in want {
        if (shortcutsOn.Has(abbr) && shortcutsOn[abbr] == body)
            continue
        try {
            HotIf(HsOutlook)
            Hotstring(":C1T:" abbr, body, "On")
            HotIf(HsOther)
            Hotstring(":C1T:" abbr, body, "On")
            shortcutsOn[abbr] := body
        } catch {
            bad += 1
        }
    }
    HotIf()
    if !first {
        ToolTip("단축키 " shortcutsOn.Count "개 적용됨 / " shortcutsOn.Count " shortcuts applied" (bad ? " (" bad " failed)" : ""))
        SetTimer(() => ToolTip(), -3000)
    }
}
