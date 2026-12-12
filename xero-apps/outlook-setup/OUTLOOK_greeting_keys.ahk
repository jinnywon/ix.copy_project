#Requires AutoHotkey v2.0
#SingleInstance Ignore   ; a 2nd start (Startup shortcut / keep-alive task / OUTLOOK bar at the same time) does nothing - Force showed "Could not close the previous instance" when the running copy was busy (Brian, 2026-12-10). Updates still work: Reload() and the bar kill the old copy first.
; ============================================================================
; Timeless reply greeting keys  (new Outlook olk.exe, classic OUTLOOK.EXE, Outlook in a browser tab)
;   Shift+Enter : "Hi Nick,"  <->  "Dear Nick,"
;   g + Enter   : greeting line -> "Good morning Nick," before 12, "Good afternoon Nick," after (m / a force one)
;   xx + Enter  : removes the quoted old mail below (From: line to the end)
;   f + Enter   : reply to the customer a colleague forwarded (presses the add-in "To customer" button)
; Works when the caret is on the greeting line (first line of the reply) or on the empty line under it.
; Anywhere else the keys do what they always do (the letter + a normal Enter / soft line break).
; Installed by install-greeting-keys.ps1 into %LOCALAPPDATA%\TimelessGreetingKeys (Startup shortcut).
; Separate from the Backspace guard on purpose (Brian, 2026-10-17): one program = one job.
; ============================================================================
; why did it stop? (2026-11-24, Brian: the program was found not running every few days) - every exit and
; every uncaught error goes to keys.log; an error ends only that key press, not the program
OnExit(LogExit)
OnError(LogError)
LogExit(reason, code) {
    KLog("exit: " reason " (" code ")")
    return 0
}
LogError(e, mode) {
    try KLog("error: " e.Message " at line " e.Line " (" mode ")")
    return true
}
; start at every logon: the Startup shortcut was missing on Brian's PC (2026-11-24) - that is why the program
; was "off" after every restart. Make it here, every start, when it is not there (installed copies only).
if !InStr(A_ScriptDir, "GitHub") {
    try {
        lnk := A_Startup "\Timeless Reply Greeting Keys.lnk"
        if !FileExist(lnk)
            FileCreateShortcut(A_ScriptDir "\AutoHotkey64.exe", lnk, A_ScriptDir, '"' A_ScriptFullPath '"', "Timeless reply greeting keys")
    }
}
; keep-alive (2026-11-24, Brian: "these must never be off"): a Windows scheduled task, made here on every start,
; runs keepalive.ahk every 10 minutes - a tiny AutoHotkey script that starts this program again when it is not
; running. AutoHotkey, not PowerShell: a PowerShell task showed a black terminal window every 10 minutes on
; Windows 11 (Brian 2026-12-04). Independent of the OUTLOOK bar and of the Startup shortcut, no admin rights.
if !InStr(A_ScriptDir, "GitHub")
    SetTimer(EnsureKeepAlive, -3000)
EnsureKeepAlive() {
    try {
        ka := A_ScriptDir "\keepalive.ahk"
        body := "#Requires AutoHotkey v2.0`r`n"
            . "#NoTrayIcon`r`n"
            . "; made by OUTLOOK_greeting_keys.ahk - starts it again when it is not running (scheduled task, every 10 min)`r`n"
            . "running := false`r`n"
            . "try {`r`n"
            . "    for p in ComObjGet(`"winmgmts:`").ExecQuery(`"SELECT CommandLine FROM Win32_Process WHERE Name = 'AutoHotkey64.exe'`")`r`n"
            . "        if InStr(p.CommandLine, `"OUTLOOK_greeting_keys.ahk`")`r`n"
            . "            running := true`r`n"
            . "} catch {`r`n"
            . "    running := true`r`n"
            . "}`r`n"
            . "if !running {`r`n"
            . "    Run('`"' A_ScriptDir '\AutoHotkey64.exe`" `"' A_ScriptDir '\OUTLOOK_greeting_keys.ahk`"', A_ScriptDir)`r`n"
            . "    try FileAppend(FormatTime(, `"HH:mm:ss`") `" started by the keep-alive task (was not running)``n`", A_ScriptDir `"\keys.log`", `"UTF-8`")`r`n"
            . "}`r`n"
            . "ExitApp`r`n"
        cur := ""
        try cur := FileRead(ka, "UTF-8")
        if (cur != body) {
            try FileDelete(ka)
            FileAppend(body, ka, "UTF-8")
        }
        ; the old PowerShell keep-alive files are not needed any more
        try FileDelete(A_ScriptDir "\keepalive.ps1")
        try FileDelete(A_ScriptDir "\keepalive.vbs")
        ; register the task only when its command changed (schtasks is a console program: run it as little as possible)
        tr := '"' A_ScriptDir '\AutoHotkey64.exe" "' ka '"'
        mark := A_ScriptDir "\keepalive.task"
        have := ""
        try have := FileRead(mark, "UTF-8")
        if (have != tr) {
            RunWait('schtasks /Create /F /SC MINUTE /MO 10 /TN "Timeless Greeting Keys" /TR "\"' A_ScriptDir '\AutoHotkey64.exe\" \"' ka '\""', , "Hide")
            try FileDelete(mark)
            FileAppend(tr, mark, "UTF-8")
        }
    } catch as e {
        KLog("keep-alive task: " e.Message)
    }
}
A_IconTip := "Timeless Reply Greeting Keys"
A_IconHidden := true            ; 트레이 아이콘 없이 조용히 (Brian, 2026-10-17). 업데이트는 자동 + Apps 페이지 버튼.
TrayTip("Reply greeting keys ON: Shift+Enter = Hi/Dear, g + Enter = Good morning / afternoon (by the clock), xx + Enter = remove old mail, f + Enter = to customer, Alt+Enter = my signature", "Timeless", 1)

global GREET_RE := "i)^(Hi|Dear|Hello|Hey|Good morning|Good afternoon|Good evening)[ \t]+(.+?)[ \t]*,?[ \t]*$"
; What was typed since the last space / punctuation / arrow key (letters and digits only). The keys fire
; only when that is exactly "g" / "m" / "a" / "f" / "xx": "12pm" + Enter is a plain Enter, no clipboard
; work at all (2026-10-28, Brian: every Enter after "3pm" / "8am" felt like loading). A visible InputHook
; just watches the keys - nothing is blocked or delayed.
global typed := ""
global lastKeyAt := 0                            ; when any text key was last pressed (Shift+Enter right after typing = plain)
global typedRun := 0                             ; text keys typed in a row (none more than 3 s apart): 4+ = writing a sentence
global lastEnterTyped := ""                      ; what `typed` held at the last Enter (Ctrl+Alt+Shift+T shows it)
TypedKey(hook, vk, sc) {
    global typed, lastKeyAt, lastEnterTyped, typedRun
    name := GetKeyName(Format("vk{:x}sc{:x}", vk, sc))
    if (name = "Enter" || name = "NumpadEnter") {
        lastEnterTyped := typed
        SetTimer(ClearTyped, -80)               ; the hotkey (if armed) reads `typed` first, then it clears
        return
    }
    if (name = "Shift" || name = "LShift" || name = "RShift" || name = "CapsLock" || name = "Control" || name = "LControl" || name = "RControl")
        return
    ; keys typed in another program (a chat, a browser) are not writing in Outlook: 298 keys typed in a chat
    ; window and then Shift+Enter in Outlook = "writing" = plain line break (Brian 2026-11-16)
    if !IsOutlookWin() {
        typed := ""
        typedRun := 0
        return
    }
    ; a shortcut (Ctrl+R reply, Ctrl+F forward, Alt+..., Win+...) is not typing: it neither arms a key
    ; (Ctrl+F used to leave typed="f" - the next Enter ran f+Enter) nor counts as "writing" for Shift+Enter
    if (GetKeyState("Ctrl", "P") || GetKeyState("Alt", "P") || GetKeyState("LWin", "P") || GetKeyState("RWin", "P")) {
        typed := ""
        return
    }
    if (StrLen(name) = 1 && RegExMatch(name, "i)^[a-z0-9]$")) {
        typed .= name
        TextKey()
    } else if (name = "Backspace") {
        typed := SubStr(typed, 1, -1)
        TextKey()
    } else {
        typed := ""                             ; space, punctuation, arrows, Tab, Esc ...
        ; only text keys count as writing: moving the caret (arrows / Home / End / Tab / Esc / Delete / PgUp...)
        ; right before Shift+Enter must not turn it into a plain line break (2026-11-04, Brian: Shift+Enter on
        ; the greeting did nothing now and then - he had pressed Down / Tab / Ctrl+R just before)
        if (StrLen(name) = 1 || name = "Space")
            TextKey()
    }
}
TextKey() {
    global lastKeyAt, typedRun
    typedRun := (A_TickCount - lastKeyAt < 3000) ? typedRun + 1 : 1
    lastKeyAt := A_TickCount
}
ClearTyped() {
    global typed := ""
}
; "I": keys this program sends itself (Shift+Ctrl+Home, Ctrl+C, the greeting it types) are not the user typing -
; without it every action counted as "writing" and the next Shift+Enter within 3 s was a plain line break
; (Brian 2026-11-16: Shift+Enter only worked right after g + Enter, which resets the timer)
global typedHook := InputHook("V I")
typedHook.KeyOpt("{All}", "N")
typedHook.OnKeyDown := TypedKey
typedHook.OnEnd := (*) => typedHook.Start()     ; the hook ends when its text buffer is full: start again
typedHook.Start()

; --- UIA: is the focused control a text box? (so Enter in the message list still opens the mail) ---
global UIA := 0
try UIA := ComObject("{ff48dba4-60ef-4201-aa87-54103eef594e}", "{30cbe57d-d9d0-452a-ab13-7ac5ac4825ee}")

PropIsTrue(el, pid) {
    v := Buffer(24, 0)
    ComCall(10, el, "int", pid, "ptr", v)
    return (NumGet(v, 0, "ushort") = 11) && (NumGet(v, 8, "short") != 0)
}
PropInt(el, pid) {
    v := Buffer(24, 0)
    ComCall(10, el, "int", pid, "ptr", v)
    return (NumGet(v, 0, "ushort") = 3) ? NumGet(v, 8, "int") : 0      ; VT_I4
}
; Is the keyboard focus inside a mail body (compose editor)? Only there do the keys do anything.
; 2026-11-04 (Brian): "xx" + Enter with the focus in the message list ran the remover there - Shift+Ctrl+Home
; selected 319 mails, Ctrl+C copied them all, Outlook closed. The list / folder tree / reading pane are
; never a body. Classic: the Word editor window (_WwG). New Outlook / web: a UIA Document or Edit control
; that offers text (the body is "Message body"), not a list item, button or pane.
IsBodyFocus() {
    global UIA
    try {
        cls := ControlGetClassNN(ControlGetFocus("A"))
        if (SubStr(cls, 1, 4) = "_WwG")
            return true                                   ; classic Outlook: Word editor (also the inline reply)
        if (SubStr(cls, 1, 8) = "RichEdit")
            return !IsFieldFocus()                        ; classic plain-text body (To / Subject are RichEdit too)
    }
    el := 0
    try {
        if !UIA
            return true                                   ; cannot tell: keep working as before
        ComCall(8, UIA, "ptr*", &el)
        if !el
            return true
        ct := PropInt(el, 30003)                          ; UIA_ControlTypePropertyId
        r := (ct = 50030 || ct = 50004) && (PropIsTrue(el, 30040) || PropIsTrue(el, 30043))   ; Document / Edit with text
        ObjRelease(el)
        if !r {
            n := FocusName()
            if (n != "" && RegExMatch(n, "i)^(message body|메시지 본문|본문)"))
                r := true                                 ; the body however the host types it
        }
        return r
    } catch {
        if el
            try ObjRelease(el)
        return true
    }
}

; the focused control's accessible name (UIA), "" when unknown
FocusName() {
    global UIA
    el := 0
    try {
        if !UIA
            return ""
        ComCall(8, UIA, "ptr*", &el)
        if !el
            return ""
        v := Buffer(24, 0)
        ComCall(10, el, "int", 30005, "ptr", v)          ; UIA_NamePropertyId
        r := ""
        if (NumGet(v, 0, "ushort") = 8) {                ; VT_BSTR
            b := NumGet(v, 8, "ptr")
            if b {
                r := StrGet(b, "UTF-16")
                DllCall("oleaut32\SysFreeString", "ptr", b)
            }
        }
        ObjRelease(el)
        return r
    } catch {
        if el
            try ObjRelease(el)
        return ""
    }
}
; Search / To / Cc / Bcc / Subject boxes: the letter + Enter keys must do nothing there (2026-10-27, Brian:
; typing "ida@luna" + Enter in Search ran the greeting check and slowed Outlook down)
IsFieldFocus() {
    n := FocusName()
    if (n = "")
        return false
    return RegExMatch(n, "i)^(search|to|cc|bcc|subject|add a subject|from|검색|받는 사람|참조|숨은 참조|제목)\b") || InStr(n, "Search") || InStr(n, "검색")
}

IsOutlookWin() {
    if WinActive("ahk_exe olk.exe") || WinActive("ahk_exe OUTLOOK.EXE")
        return true
    ; classic Outlook by window class too (2026-10-26: classic users got nothing at all; if the process
    ; name cannot be read - Store install, protected process - the class still matches)
    if WinActive("ahk_class rctrl_renwnd32")
        return true
    for exe in ["msedge.exe", "chrome.exe", "firefox.exe", "brave.exe"]
        if WinActive("ahk_exe " exe) && InStr(WinGetTitle("A"), "Outlook")
            return true
    return false
}

; Hangul IME: on a Korean keyboard g/m/a/f/x are ㅎ/ㅡ/ㅁ/ㄹ/ㅌ. If Hangul is on, or a syllable is
; still being composed, letter+Enter must be a normal Enter (2026-12-04, Brian: "그런거 같네요 ㅎ" + Enter
; became "그런거 같네요 g" and showed "Greeting: no greeting line here").
ImeHangulOpen() {
    try {
        hwnd := WinExist("A")
        if !hwnd
            return false
        ime := DllCall("imm32\ImmGetDefaultIMEWnd", "ptr", hwnd, "ptr")
        if !ime
            return false
        ; WM_IME_CONTROL 0x283, IMC_GETOPENSTATUS 0x5 - works across processes (new Outlook / WebView2)
        if !SendMessage(0x283, 0x5, 0, , "ahk_id " ime)
            return false
        ; IMC_GETCONVERSIONMODE 0x1; IME_CMODE_NATIVE 0x1 = Hangul
        mode := SendMessage(0x283, 0x1, 0, , "ahk_id " ime)
        return (mode & 0x1) != 0
    } catch {
        return false
    }
}
ImeComposing() {
    try {
        hwnd := WinExist("A")
        if !hwnd
            return false
        hIMC := DllCall("imm32\ImmGetContext", "ptr", hwnd, "ptr")
        if !hIMC {
            ime := DllCall("imm32\ImmGetDefaultIMEWnd", "ptr", hwnd, "ptr")
            if ime
                hIMC := DllCall("imm32\ImmGetContext", "ptr", ime, "ptr")
        }
        if !hIMC
            return false
        ; GCS_COMPSTR 0x8: length > 0 means a composition is in progress
        len := DllCall("imm32\ImmGetCompositionStringW", "ptr", hIMC, "uint", 0x8, "ptr", 0, "uint", 0, "int")
        DllCall("imm32\ImmReleaseContext", "ptr", hwnd, "ptr", hIMC)
        return len > 0
    } catch {
        return false
    }
}

; small note next to the caret for 1.5 s (only when a key actually changed the greeting / body)
Note(msg) {
    ToolTip(msg)
    SetTimer(() => ToolTip(), -3500)      ; long enough to read / screenshot (was 1.5 s)
    KLog(msg)
}

NormLine(t) {
    t := StrReplace(t, Chr(0xA0), " ")
    for z in [Chr(0x200B), Chr(0x200C), Chr(0x200D), Chr(0xFEFF), Chr(0x2060)]
        t := StrReplace(t, z, "")
    ; new Outlook ends a copied line with a LINE SEPARATOR (U+2028) / other control characters that Trim
    ; does not know (2026-11-01: "Cienaa Heo | Account Manager | 0459 047 021" never matched) - drop them all
    t := RegExReplace(t, "[\x00-\x1F\x7F\x{0085}\x{2028}\x{2029}]", " ")
    return Trim(t, " `t`r`n")
}

; copy the current selection; returns "" when nothing was selected (ClipWait times out)
CopySel() {
    ; new Outlook sometimes needs a second try (2026-10-27: f + Enter left a capital F behind now and then -
    ; the copy came back empty, so the f was not recognised)
    loop 3 {
        A_Clipboard := ""
        Send("^c")
        if ClipWait(0.3)
            return A_Clipboard
        Sleep(80)
    }
    return ""
}

; Is the caret on one of the first two lines of the body (the greeting line or the line under it)?
; Anywhere lower the keys are plain keys (Brian 2026-10-27: "only where the greeting really is, 2 lines").
; Selects back to the top, copies, and collapses the selection to where the caret was.
global AtTopInfo := ""
AtTop(maxLines := 2) {
    global AtTopInfo
    saved := ClipboardAll()
    try {
        Send("+^{Home}")
        Sleep(15)
        t := CopySelWait(0.25)
        AtTopInfo := "copied " StrLen(t) " chars"
        if (t = "")
            return true                     ; nothing before the caret: top of the body (no selection to collapse)
        Send("{Right}")                     ; collapse to the caret
        ; count the lines with text above/at the caret: the greeting + the line being typed on. Empty lines
        ; (the add-in leaves a blank non-breaking-space line under the greeting, so the caret sits on
        ; line 3) do not count (2026-10-28: "Xx" + Enter did nothing there).
        n := 0
        ; new Outlook separates lines with U+2028 in copied text; the add-in's caret line holds a zero-width
        ; space (U+200B) - neither is text (2026-11-16)
        t := StrReplace(StrReplace(t, Chr(0x2028), "`n"), Chr(0x2029), "`n")
        loop parse t, "`n", "`r" {
            if (NormLine(A_LoopField) != "")
                n++
        }
        AtTopInfo .= ", " n " text lines, starts '" SubStr(NormLine(t), 1, 40) "'"
        return n <= maxLines
    } finally {
        A_Clipboard := saved
    }
}

; Shift+Enter: swap the greeting word on the first line
SwapGreeting() {
    global GREET_RE
    saved := ClipboardAll()
    try {
        KeyWait("Shift", "T0.5")
        Send("^{Home}")
        Sleep(15)
        Send("+{End}")
        Sleep(15)
        line := NormLine(CopySel())
        if (line = "") {
            ; a blank line above the greeting (an Enter pressed at the top): the greeting is on line 2
            Send("{Down}{Home}")
            Sleep(15)
            Send("+{End}")
            Sleep(15)
            line := NormLine(CopySel())
            if (line = "") {
                Send("{Right}")
                KLog("Greeting: nothing on the first lines")
                return false
            }
        }
        if !RegExMatch(line, GREET_RE, &m) {
            Send("{Right}")
            KLog("Greeting: first line is not a greeting: " SubStr(line, 1, 40))
            return false
        }
        ; Hi -> Dear, Dear -> Hi, and any other opener (Good morning / afternoon, Hello...) -> Hi (admin4, 2026-10-25)
        w := StrLower(m[1])
        word := (w = "hi") ? "Dear" : "Hi"
        SendText(word " " m[2] ",")
        Send("{End}{Down}")
        Note("Greeting: " word " " m[2] ",")
        return true
    } finally {
        A_Clipboard := saved
    }
}

; m / a + Enter: the letter just typed is removed and the greeting line becomes "<word> Name,".
; Returns false (and leaves everything as it was) when the caret is not on / under a greeting line.
GreetWord(word, letter) {
    global GREET_RE
    saved := ClipboardAll()
    try {
        Send("{BackSpace}")                        ; the typed letter (the key watcher saw it; no clipboard check)
        Sleep(15)
        Send("+{Home}")
        Sleep(15)
        raw := CopySel()
        line := NormLine(raw)
        if RegExMatch(line, GREET_RE, &m) {        ; same line: "Hi Nick, "
            SendText(word " " m[2] ",")
            Note("Greeting: " word " " m[2] ",")
            return true
        }
        if (raw != "")
            Send("{Right}")                        ; collapse the selection back to the caret
        if (line = "") {                           ; empty line: is the greeting one or two lines above?
            ; (the add-in leaves "Hi X," / a blank line / the caret line - two lines up, 2026-11-16)
            ups := 0
            loop 2 {
                Send("{Up}{End}+{Home}")
                ups++
                Sleep(15)
                raw := CopySel()
                line := NormLine(raw)
                if RegExMatch(line, GREET_RE, &m) {
                    SendText(word " " m[2] ",")
                    Send("{Down " ups "}{Home}")
                    Note("Greeting: " word " " m[2] ",")
                    return true
                }
                if (raw != "")
                    Send("{Right}")
                if (line != "")
                    break                          ; text that is not a greeting: stop looking
            }
            Send("{Down " ups "}{Home}")
        }
        SendText(letter)                           ; not a greeting: put the letter back
        KLog("Greeting: no greeting line here: '" SubStr(line, 1, 30) "'")
        return false
    } finally {
        A_Clipboard := saved
    }
}

; Ctrl+Alt+Shift+T anywhere: what this program sees for the active window (for "nothing happens" reports)
^!+t:: {
    global typed, lastEnterTyped
    try {
        info := "win: " WinGetProcessName("A") " / class " WinGetClass("A") " / outlook=" (IsOutlookWin() ? "yes" : "no") " / typed='" typed "' / last Enter typed='" lastEnterTyped "' / focus='" FocusName() "'"
        info .= " / keys v" FileGetTime(A_ScriptFullPath, "M")
    } catch as e {
        info := "diag error: " e.Message
    }
    ToolTip(info)
    SetTimer(() => ToolTip(), -6000)
    KLog(info)
}

; The Enter hotkeys exist only while they can do something (HotIf): any other Enter is the native key -
; nothing intercepted, nothing re-sent, no checks (2026-10-31, Brian: plain Enter while writing stuttered).
ArmedEnter() {
    global typed, typedRun, lastKeyAt
    t := StrLower(typed)
    if !(t = "g" || t = "m" || t = "a" || t = "f" || t = "xx") || !IsOutlookWin()
        return false
    ; Hangul on, or a syllable still being composed: do not intercept Enter (2026-12-04)
    if (ImeHangulOpen() || ImeComposing())
        return false
    ; mid-sentence (4+ keys in the last 3 s): a space then "g" is still writing, not a greeting command
    if (t != "xx" && typedRun >= 4 && (A_TickCount - lastKeyAt) < 3000)
        return false
    return true
}
ArmedShiftEnter() {
    global lastKeyAt, typedRun
    if !IsOutlookWin()
        return false
    ; "writing" = a run of 4+ text keys ending in the last 3 s. A short word ("Lee", a fixed name) or a key
    ; command (g + Enter, then Shift+Enter at once) is not writing (2026-11-04, Brian: Shift+Enter on the
    ; greeting still did nothing now and then)
    ago := A_TickCount - lastKeyAt
    if (ago < 3000 && typedRun >= 4) {
        KLog("Shift+Enter plain: writing (" typedRun " keys, last " ago " ms ago)")
        return false
    }
    return true
}
#HotIf ArmedEnter()
; g + Enter = "Good morning" before 12, "Good afternoon" from 12 (PC clock); m / a force one.
; xx + Enter = remove the quoted old mail. f + Enter = reply to the customer a colleague forwarded.
; Capital letters count too (Outlook capitalises the first letter of a line). The letter must be the only
; thing typed on the line (see `typed`), the caret on the first two lines of the body, and not in a field.
$Enter:: {
    global typed, lastKeyAt, AtTopInfo
    t := StrLower(typed)
    typed := ""
    KLog("Enter armed '" t "' focus='" FocusName() "'")
    if (!IsBodyFocus() || IsFieldFocus()) {
        KLog("Enter plain: not in a mail body")
        Send("{Enter}")
        return
    }
    ; xx / f are deliberate two-key commands: they work wherever the caret is in the body (2026-11-16, Brian:
    ; "xx" typed after the greeting on the same line did nothing - the line count said "not at the top")
    if (t = "xx" || t = "f") {
        lastKeyAt := 0
        if (t = "xx" ? XxRemove() : ToCustomer())
            return
        Send("{Enter}")
        return
    }
    top := AtTop()
    if !top
        KLog("Enter plain: caret below line 2 (" AtTopInfo ")")
    if top {
        lastKeyAt := 0                              ; a key command is not writing: Shift+Enter right after it works
        ; GreetWord leaves the typed letter in place when it finds no greeting line, so a retry is safe
        word := (t = "m") ? "Good morning" : (t = "a") ? "Good afternoon" : (A_Hour < 12 ? "Good morning" : "Good afternoon")
        loop 2 {
            if GreetWord(word, t)
                return
            Sleep(200)
        }
    }
    Send("{Enter}")
}
; Alt+Enter = my signature (Brian 2026-11-01: "not ss - Alt+Enter"). Anywhere in the body.
#HotIf IsOutlookWin()
$!Enter:: {
    if (IsFieldFocus() || !IsBodyFocus()) {
        Send("!{Enter}")
        return
    }
    MySignature()
}
#HotIf ArmedShiftEnter()
$+Enter:: {
    global typed
    typed := ""
    ; Shift+Enter while writing (a key typed in the last 3 s) never gets here (HotIf): it is a plain line break
    if (IsFieldFocus() || !IsBodyFocus()) {
        KLog("Shift+Enter plain: not in a mail body ('" FocusName() "')")
        Send("+{Enter}")
        return
    }
    if !AtTop() {
        KLog("Shift+Enter plain: caret below line 2")
        Send("+{Enter}")
        return
    }
    ; the add-in may still be putting the greeting in: try again briefly before giving up
    loop 2 {
        if SwapGreeting()
            return
        Sleep(200)
    }
    Send("+{Enter}")
}
#HotIf

;  f + Enter: remove the typed f, then press the add-in's "To customer" ribbon button (UI Automation,
;  by its name). Returns false (f left in place) when the f is not the character before the caret.
ToCustomer() {
    saved := ClipboardAll()
    try {
        Send("{BackSpace}")                         ; the typed f (the key watcher saw it; no clipboard check)
        Sleep(20)
        KLog("f+Enter")
        ; the add-in's buttons sit inside the ribbon's "Timeless" drop-down (2026-10-25 screenshot): open it first
        ok := ClickRibbonButton("To customer")
        if !ok {
            if ClickRibbonButton("Timeless") {
                Sleep(400)
                ok := ClickRibbonButton("To customer")
                if !ok
                    Send("{Esc}")
            }
        }
        ; a per-mailbox install (TeamForce, 2026-10-27) has no ribbon group: the buttons sit under
        ; Apps > Outlook Korean Note Removal > To customer
        if !ok {
            if ClickRibbonButton("Apps") {
                Sleep(500)
                if ClickRibbonButton("Outlook Korean Note Removal") {
                    Sleep(400)
                    ok := ClickRibbonButton("To customer")
                }
                if !ok
                    Send("{Esc}")
            }
        }
        if ok
            Note("To customer: forward block removed, To = customer")
        else {
            ; no button (shared mailbox opened from another account, or the client has not picked it up yet):
            ; type the marker the add-in watches for in a reply to a colleague - it then does the same job
            SendText("##tocustomer##")
            Note("To customer: asking the add-in... (no ribbon button here)")
        }
        return true
    } finally {
        A_Clipboard := saved
    }
}

;  Find a button by its accessible name in the active window and press it (IUIAutomation, no library).
ClickRibbonButton(name) {
    global UIA
    if !UIA
        return false
    root := 0, cond := 0, el := 0, pat := 0, bstr := 0
    try {
        ComCall(6, UIA, "ptr", WinExist("A"), "ptr*", &root)        ; ElementFromHandle
        if !root
            return false
        v := Buffer(24, 0)
        NumPut("ushort", 8, v, 0)                                    ; VT_BSTR
        bstr := DllCall("oleaut32\SysAllocString", "wstr", name, "ptr")
        NumPut("ptr", bstr, v, 8)
        ComCall(23, UIA, "int", 30005, "ptr", v, "ptr*", &cond)     ; CreatePropertyCondition(UIA_NamePropertyId)
        if !cond
            return false
        ComCall(5, root, "int", 4, "ptr", cond, "ptr*", &el)        ; FindFirst(TreeScope_Descendants)
        if !el
            return false
        ComCall(16, el, "int", 10000, "ptr*", &pat)                  ; GetCurrentPattern(UIA_InvokePatternId)
        if pat {
            ComCall(3, pat)                                          ; IUIAutomationInvokePattern::Invoke
            return true
        }
        ComCall(16, el, "int", 10005, "ptr*", &pat)                  ; a drop-down: ExpandCollapsePattern
        if pat {
            ComCall(3, pat)                                          ; Expand
            return true
        }
        return false
    } catch {
        return false
    } finally {
        if bstr
            DllCall("oleaut32\SysFreeString", "ptr", bstr)
        for p in [pat, el, cond, root]
            if p
                try ObjRelease(p)
    }
}

; keys.log next to this script: one line per Enter-type key, for finding out why a key did nothing
; (2026-10-18: Alt+Enter "acts like Enter" on Brian's PC). Small and cheap; trimmed at 200 KB.
KLog(msg) {
    try {
        f := A_ScriptDir "\keys.log"
        if (FileExist(f) && FileGetSize(f) > 200000)
            FileDelete(f)
        FileAppend(FormatTime(, "HH:mm:ss") " " msg " win=" WinGetProcessName("A") "`n", f, "UTF-8")
    }
}

; "xx" + Enter: the two x's before the caret are removed, then the quoted old mail below.
; Returns false (and leaves the x's) when the two characters before the caret are not "xx".
XxRemove() {
    saved := ClipboardAll()
    try {
        ; the key watcher already knows the last two keys were x x: just take them out (a clipboard check of
        ; the selected "xx" came back empty in classic and the whole thing stopped, 2026-11-02)
        Send("{BackSpace 2}")
        Sleep(20)
        KLog("xx+Enter")
        ; classic Outlook: the body is a Word document - cut it through Word itself (exact, no clipboard,
        ; no line-by-line copying that times out in Word; 2026-10-30, classic users: "xx does not work well")
        if IsClassicOutlook() {
            r := RemoveQuotedMailWord()
            if (r = 1) {
                Note("Old mail removed (Ctrl+Z to undo)")
                return true
            }
            if (r = 0) {
                KLog("No old mail found below (no From: line)")
                return true
            }
            ; -1: Word not reachable - fall through to the key-by-key way
        }
        Note("Removing the old mail below...")
        RemoveQuotedMail()
        return true
    } finally {
        A_Clipboard := saved
    }
}


; ss + Enter: a draft another colleague wrote carries THEIR "Name | Title | Phone" line - swap it for mine
; (Brian 2026-10-31: three people share a mailbox and its drafts). "Mine" is kept per PC in signature.txt
; (first use asks, prefilled with the line found; to change it later delete the file and press ss + Enter again).
; The signature template is the same for everyone, so only that one line changes.
SigFile() {
    return A_ScriptDir "\signature.txt"
}
SigLineRe() {
    return "^[A-Za-z][^|]{1,40}\|[^|]{1,60}\|\s*[\d ]{8,}\s*$"      ; "Gia Lee | Assistant Account Manager | 0487 909 388"
}
MySignature() {
    KLog("sig: Alt+Enter, looking for the name line")
    ; my line: saved on this PC; the first time, a window prefilled with the best guess (the signature
    ; Outlook keeps on this PC, else the line found in the mail) - confirm or edit once
    mine := ""
    try mine := Trim(FileRead(SigFile(), "UTF-8"), " `t`r`n")
    guess := (mine = "") ? SignatureFromOutlook() : ""
    if IsClassicOutlook() {
        r := MySignatureWord(mine, guess)
        if (r != -1)
            return true
    }
    ; new Outlook / web: walk down from the top and find the name line (within the first 25 lines)
    saved := ClipboardAll()
    try {
        Send("^{Home}")
        Sleep(30)
        loop 25 {
            Send("{Home}+{End}")
            Sleep(15)
            t := NormLine(CopySelWait(0.35))
            KLog("sig scan " A_Index ": '" SubStr(t, 1, 70) "'")
            if RegExMatch(t, SigLineRe()) {
                if (mine = "") {
                    mine := AskSignature(guess != "" ? guess : t)
                    if (mine = "") {
                        Send("{Home}")
                        return true
                    }
                }
                ; replace the selected line: delete it, then paste the new one (typing into a selection did
                ; nothing in new Outlook, 2026-11-01), and read the line back to be sure
                ; select the line from its END backwards: Shift+End can take the line-break character with it
                ; and the paste then glued the next line on (classic, 2026-11-02: "0448 703 006Cleaning | ...")
                if IsClassicOutlook() {
                    ; Word: select exactly the characters of the line (Home, then Shift+Right per character) -
                    ; End/Shift+End take the manual line break with them and the next line gets glued on
                    Send("{Home}")
                    Sleep(20)
                    Send("+{Right " StrLen(t) "}")
                    Sleep(30)
                    SendText(mine)
                } else {
                    Send("{End}+{Home}")
                    Sleep(30)
                    A_Clipboard := mine
                    ClipWait(0.5)
                    Send("^v")
                }
                Sleep(150)
                Send("{Home}+{End}")
                Sleep(15)
                chk := NormLine(CopySelWait(0.35))
                Send("{Home}")
                KLog("sig: after replace the line reads '" SubStr(chk, 1, 70) "'")
                ; the next line got glued on (its line break went with the selection): put the break back
                if (chk != mine && SubStr(chk, 1, StrLen(mine)) = mine && StrLen(chk) > StrLen(mine)) {
                    Send("{Home}{Right " StrLen(mine) "}")
                    Sleep(20)
                    Send("+{Enter}")
                    Sleep(30)
                    chk := mine
                    KLog("sig: line break restored")
                }
                Send("^{Home}{Down}")
                if (chk = mine)
                    Note("Signature: " mine)
                else
                    Note("Signature: tried to put '" mine "' - the line now reads '" SubStr(chk, 1, 40) "'")
                return true
            }
            Send("{Home}{Down}")
            Sleep(15)
        }
        Send("^{Home}{Down}")
        KLog("Signature line (Name | Title | Phone) not found in the first 25 lines")
        return true
    } finally {
        A_Clipboard := saved
    }
}
; The "Name | Title | Phone" line of the signature Outlook keeps on this PC (%APPDATA%\Microsoft\Signatures,
; the .txt copy next to each .htm; newest file first). "" when this PC has none (new-Outlook-only PCs keep
; signatures in the cloud). Saved to signature.txt once found, so it is read only once.
SignatureFromOutlook() {
    dir := EnvGet("APPDATA") "\Microsoft\Signatures"
    if !DirExist(dir)
        return ""
    best := "", bestT := 0
    loop files dir "\*.txt" {
        if (A_LoopFileTimeModified + 0 > bestT) {
            try txt := FileRead(A_LoopFileFullPath, "UTF-8")
            catch
                continue
            loop parse txt, "`n", "`r" {
                l := NormLine(A_LoopField)
                if RegExMatch(l, SigLineRe()) {
                    best := l, bestT := A_LoopFileTimeModified + 0
                    break
                }
            }
        }
    }
    if (best != "")
        KLog("sig: guess from the Outlook signature file: '" best "'")
    return best
}
; Always-on-top window (an InputBox could end up behind Outlook, 2026-11-01: "nothing asked me")
AskSignature(current) {
    KLog("sig: asking for my line (found '" SubStr(current, 1, 60) "')")
    result := "", done := false
    g := Gui("+AlwaysOnTop +OwnDialogs", "Timeless - my signature")
    g.SetFont("s10")
    g.Add("Text", "w540", "Your signature line - Name | Title | Phone  (saved on this PC)")
    e := g.Add("Edit", "w540", current)
    okb := g.Add("Button", "Default w110", "OK")
    cb := g.Add("Button", "w110 x+10", "Cancel")
    okb.OnEvent("Click", (*) => (result := e.Value, done := true))
    cb.OnEvent("Click", (*) => (done := true))
    g.OnEvent("Close", (*) => (done := true))
    g.OnEvent("Escape", (*) => (done := true))
    g.Show("AutoSize Center")
    WinActivate("ahk_id " g.Hwnd)
    while !done
        Sleep(50)
    try g.Destroy()
    v := Trim(result, " `t`r`n")
    if (v = "") {
        KLog("sig: cancelled")
        return ""
    }
    try FileDelete(SigFile())
    try FileAppend(v, SigFile(), "UTF-8")
    KLog("sig: saved '" v "'")
    return v
}
; classic: through Word. Returns 1 done, 0 line not found (handled: note shown), -1 Word not reachable.
MySignatureWord(mine, guess := "") {
    try {
        ol := ComObjActive("Outlook.Application")
        doc := WordDocOf(ol)
        if !doc
            return -1
        n := Min(doc.Paragraphs.Count, 40)
        loop n {
            para := doc.Paragraphs(A_Index)
            full := para.Range.Text
            ; a signature is often ONE paragraph with manual line breaks (Chr(11)) between its lines
            pos := 0
            loop parse full, Chr(11) Chr(13) {
                seg := A_LoopField
                t := Trim(StrReplace(seg, Chr(0xA0), " "), " `t" Chr(7))
                if RegExMatch(t, SigLineRe()) {
                    if (mine = "") {
                        mine := AskSignature(guess != "" ? guess : t)
                        if (mine = "")
                            return 1
                    }
                    ; replace exactly that segment (leading/trailing spaces of the segment stay)
                    lead := StrLen(seg) - StrLen(LTrim(seg, " `t"))
                    segStart := para.Range.Start + pos + lead
                    rng := doc.Range(segStart, segStart + StrLen(Trim(seg, " `t")))
                    rng.Text := mine
                    Note("Signature: " mine)
                    return 1
                }
                pos += StrLen(seg) + 1
            }
        }
        KLog("Signature line (Name | Title | Phone) not found in the first 40 lines")
        return 0
    } catch as e {
        KLog("sig: Word path failed: " e.Message)
        return -1
    }
}

; the Word document being edited: a reply window (Inspector) or an inline reply in the reading pane
WordDocOf(ol) {
    try {
        insp := ol.ActiveInspector
        if insp {
            d := insp.WordEditor
            if d
                return d
        }
    }
    try {
        ex := ol.ActiveExplorer
        if ex {
            d := ex.ActiveInlineResponseWordEditor
            if d
                return d
        }
    }
    return 0
}

IsClassicOutlook() {
    return WinActive("ahk_class rctrl_renwnd32") || WinActive("ahk_exe OUTLOOK.EXE")
}
; Classic Outlook (Word editor): delete from the first "From:" paragraph to the end through Word's object
; model, then drop the empty paragraphs left above it and put the caret on the line under the greeting.
; Returns 1 = removed, 0 = no From: paragraph, -1 = Word not reachable (caller falls back to the keys).
RemoveQuotedMailWord() {
    try {
        ol := ComObjActive("Outlook.Application")
        doc := WordDocOf(ol)
        if !doc
            return -1
        n := doc.Paragraphs.Count
        found := 0
        loop n {
            t := doc.Paragraphs(A_Index).Range.Text
            t := Trim(StrReplace(t, Chr(0xA0), " "), " `t`r`n" Chr(7))
            if RegExMatch(t, "i)^(From|보낸 사람|Sent by)[ \t]*:") {
                found := A_Index
                break
            }
        }
        if !found
            return 0
        startPos := doc.Paragraphs(found).Range.Start
        doc.Range(startPos, doc.Content.End).Delete()
        ; the empty paragraphs between the signature and here (a paragraph holding a picture is not empty)
        loop 8 {
            k := doc.Paragraphs.Count
            if (k < 3)
                break
            last := doc.Paragraphs(k)
            lt := Trim(StrReplace(last.Range.Text, Chr(0xA0), " "), " `t`r`n" Chr(7))
            if (lt != "" || last.Range.InlineShapes.Count > 0)
                break
            last.Range.Delete()
        }
        ; caret: the line under the greeting
        k := doc.Paragraphs.Count
        pos := doc.Paragraphs(k >= 2 ? 2 : 1).Range.Start
        doc.Range(pos, pos).Select()
        return 1
    } catch {
        return -1
    }
}

; the "From:" header line that starts the quoted old mail (English / Korean Outlook)
IsQuoteHeader(l) {
    return RegExMatch(NormLine(l), "i)^(From|보낸 사람|Sent by)[ \t]*:") ? true : false
}
CopySelQuick() {
    A_Clipboard := ""
    Send("^c")
    return ClipWait(0.2) ? A_Clipboard : ""
}
; Find the "From:" line of the quoted mail and delete from there to the end (Ctrl+Z undoes it).
; v3 (2026-10-18): walk DOWN from the top of the body one visual line at a time and read each line
; (Home, Shift+End, copy) until the line starts with "From:". No counting, no whole-body copy: the
; signature logo / rule lines just read as empty. Our text + signature is ~15 lines, so ~1-2 s.
CopySelWait(t) {
    A_Clipboard := ""
    Send("^c")
    return ClipWait(t) ? A_Clipboard : ""
}
RemoveQuotedMail() {
    Send("^{Home}")
    Sleep(30)
    last := ""
    same := 0
    loop 120 {
        Send("{Home}+{End}")
        Sleep(15)
        t := NormLine(CopySelWait(0.2))
        Send("{Home}")
        if IsQuoteHeader(t) {
            ; select from here to the end and CHECK the selection before deleting: a Delete with nothing
            ; selected eats the "F" of "From:" (2026-10-28, Brian: "rom: Strata4" left behind)
            sel := ""
            loop 3 {
                Send("^+{End}")
                Sleep(60 * A_Index)
                sel := CopySelWait(0.3)
                if (StrLen(sel) > 10 && IsQuoteHeader(SubStr(sel, 1, 80)))
                    break
                Send("{Home}")
                Sleep(40)
                sel := ""
            }
            if (sel = "") {
                ; Ctrl+Shift+End did not select (new Outlook, 2026-10-28): grow the selection a page at a time
                ; until it stops growing, then check it the same way
                Send("{Home}")
                Sleep(40)
                prevLen := -1
                loop 60 {
                    Send("+{PgDn}")
                    Sleep(40)
                    cur := CopySelWait(0.3)
                    if (StrLen(cur) <= prevLen)
                        break
                    prevLen := StrLen(cur)
                    sel := cur
                }
                if !(StrLen(sel) > 10 && IsQuoteHeader(SubStr(sel, 1, 80))) {
                    Send("{Home}")
                    Send("^{Home}{Down}")
                    KLog("Old mail NOT removed - could not select it (try xx + Enter again)")
                    return true
                }
            }
            Send("{Delete}")
            Sleep(60)
            ; tidy up (Brian 2026-10-18 "less clean at the end"): remove what is left between the end of the
            ; signature and here - empty lines, the rule, the grey quote box. A line that copies as anything
            ; (text or an image, e.g. a logo at the end of a signature) stops the clean-up.
            loop 6 {
                Send("{Home}+{End}")
                Sleep(15)
                A_Clipboard := ""
                Send("^c")
                any := ClipWait(0.35, 1)
                Send("{Home}")
                if any
                    break
                Send("{BackSpace}")
                Sleep(30)
            }
            Send("^{Home}{Down}")          ; back up to the empty line under the greeting
            Note("Old mail removed (Ctrl+Z to undo)")
            return true
        }
        ; the same non-empty line three times in a row = the end of the body (Down no longer moves)
        if (t != "" && t = last) {
            if (++same >= 2)
                break
        } else
            same := 0
        last := t
        Send("{Down}")
        Sleep(15)
    }
    Send("^{Home}")
    KLog("No old mail found below (no From: line)")
    return false
}


; ===== 자동 업데이트 / self-update (2026-10-17) =====
; 켤 때 4초 뒤 + 20분마다 ix 사이트의 같은 파일을 받아 비교한다. 바뀌었으면 이 파일을 교체하고 다시 켠다
; (OUTLOOK 바와 같은 방식). 설치는 한 번, 그 뒤로는 사람이 할 일이 없다. 관리자의 GitHub 폴더에서는 끈다.
; 받은 내용이 비었거나 다른 파일이면 건너뛴다. 교체 전 사본을 .bak 로 남긴다.
global UPDATE_URL := "https://ix.timelesscommercial.com.au/apps/outlook-setup/OUTLOOK_greeting_keys.ahk"
global UPDATE_MARK := "Timeless reply greeting keys"
if !InStr(A_ScriptDir, "GitHub") {
    SetTimer(CheckUpdate, -4000)
    SetTimer(CheckUpdate, 20 * 60 * 1000)      ; 20분마다 (2026-10-26: 2시간은 너무 길었다 - "되는 사람, 안 되는 사람")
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
