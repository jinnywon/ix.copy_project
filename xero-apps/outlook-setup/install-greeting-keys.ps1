# ============================================================================
# Timeless reply greeting keys : one-click installer (staff PCs)
#   Shift+Enter = Hi <-> Dear, m / a + Enter = Good morning / Good afternoon (in an Outlook reply)
#   1. Copy AutoHotkey64.exe + OUTLOOK_greeting_keys.ahk to %LOCALAPPDATA%\TimelessGreetingKeys
#   2. Startup shortcut (runs at every logon)   3. start it now
# Downloaded from the Apps page (ix) via 0-reply-greeting-keys.bat. GUI popups only.
# ============================================================================
Add-Type -AssemblyName System.Windows.Forms | Out-Null
$MB = [System.Windows.Forms.MessageBox]
$TITLE = "Timeless Reply Greeting Keys"
function Show-Info($text)  { $MB::Show($text, $TITLE, "OK", "Information") | Out-Null }
function Show-Error($text) { $MB::Show($text, $TITLE, "OK", "Error") | Out-Null }
function Ask-YesNo($text)  { return $MB::Show($text, $TITLE, "YesNo", "Question") }

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
try {
    $exeSrc = Join-Path $here "AutoHotkey64.exe"
    $ahkSrc = Join-Path $here "OUTLOOK_greeting_keys.ahk"
    foreach ($f in @($exeSrc, $ahkSrc)) {
        if (-not (Test-Path $f)) { Show-Error "Setup file missing:`n$f"; exit 1 }
    }
    $answer = Ask-YesNo ("Reply greeting keys for Outlook:`n`n" +
        "- Shift+Enter : Hi <-> Dear`n" +
        "- m + Enter   : Good morning <name>,`n" +
        "- a + Enter   : Good afternoon <name>,`n`n" +
        "Works in new Outlook, classic Outlook and Outlook in the browser.`n`nInstall now?")
    if ($answer -ne "Yes") { exit 0 }

    $dest = Join-Path $env:LOCALAPPDATA "TimelessGreetingKeys"
    New-Item -ItemType Directory -Force -Path $dest | Out-Null
    # stop a running copy (locked file) - by path, Get-Process works on every PC
    Get-Process AutoHotkey64 -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "*TimelessGreetingKeys*" } | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 800
    $exeDst = Join-Path $dest "AutoHotkey64.exe"
    $ahkDst = Join-Path $dest "OUTLOOK_greeting_keys.ahk"
    Copy-Item $exeSrc $exeDst -Force
    Copy-Item $ahkSrc $ahkDst -Force
    Get-ChildItem $dest -File | Unblock-File -ErrorAction SilentlyContinue

    $startup = [Environment]::GetFolderPath('Startup')
    $ws = New-Object -ComObject WScript.Shell
    $lnk = $ws.CreateShortcut((Join-Path $startup "OutlookGreetingKeys.lnk"))
    $lnk.TargetPath       = $exeDst
    $lnk.Arguments        = '"' + $ahkDst + '"'
    $lnk.WorkingDirectory = $dest
    $lnk.Description      = "Timeless reply greeting keys (Outlook)"
    $lnk.Save()

    Start-Process $exeDst -ArgumentList ('"' + $ahkDst + '"') -WorkingDirectory $dest

    # Tidy-up (2026-10-17): until today the greeting keys lived inside the Backspace guard. If that guard is
    # installed on this PC and the setup folder carries the current guard script (greeting code removed),
    # swap it in and restart the guard so the two programs never overlap.
    $guardSrc = Join-Path $here "OUTLOOK_backspace_guard.ahk"
    $guardDir = Join-Path $env:LOCALAPPDATA "TimelessBackspaceGuard"
    $guardDst = Join-Path $guardDir "OUTLOOK_backspace_guard.ahk"
    if ((Test-Path $guardSrc) -and (Test-Path $guardDst)) {
        $old = Get-Content $guardDst -Raw -ErrorAction SilentlyContinue
        if ($old -and ($old -match "GreetWord|SwapGreeting")) {
            Get-Process AutoHotkey64 -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "*TimelessBackspaceGuard*" } | Stop-Process -Force -ErrorAction SilentlyContinue
            Start-Sleep -Milliseconds 800
            Copy-Item $guardSrc $guardDst -Force
            Unblock-File $guardDst -ErrorAction SilentlyContinue
            Start-Process (Join-Path $guardDir "AutoHotkey64.exe") -ArgumentList ('"' + $guardDst + '"') -WorkingDirectory $guardDir
        }
    }
    Start-Sleep -Seconds 3
    $running = Get-Process AutoHotkey64 -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "*TimelessGreetingKeys*" }
    if (-not $running) {
        Show-Error ("Installed, but it did not start.`n`nPlease double-click this file once:`n$ahkDst`n`nIf an error appears, send a photo of it to Brian.")
        exit 1
    }
    Show-Info ("Done!`n`nIn an Outlook reply: Shift+Enter = Hi <-> Dear, m + Enter = Good morning, a + Enter = Good afternoon.`n" +
        "It starts automatically every time you turn on the PC and updates itself (no need to install again).`n`nTo remove it: delete the folder`n$dest`nand the Startup shortcut OutlookGreetingKeys.lnk.")
}
catch {
    Show-Error ("Setup failed.`n`n" + $_.Exception.Message)
    exit 1
}
