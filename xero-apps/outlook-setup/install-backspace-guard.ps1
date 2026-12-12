# ============================================================================
# New Outlook - Backspace Archive Guard : one-click installer for staff PCs
# Launched by "2 - 백스페이스 끄기 (뉴아웃룩).bat" in the parent folder. It will:
#   1. Copy AutoHotkey64.exe + OUTLOOK_backspace_guard.ahk
#      to %LOCALAPPDATA%\TimelessBackspaceGuard  (no AutoHotkey install needed)
#   2. Register a Startup shortcut (runs automatically at every logon)
#   3. Start it and verify that it is actually running
# All messages are GUI popups so staff never see a console.
# ============================================================================

Add-Type -AssemblyName System.Windows.Forms | Out-Null
$MB = [System.Windows.Forms.MessageBox]
$TITLE = "Outlook Backspace Guard"

function Show-Info($text)  { $MB::Show($text, $TITLE, "OK", "Information") | Out-Null }
function Show-Error($text) { $MB::Show($text, $TITLE, "OK", "Error") | Out-Null }
function Ask-YesNo($text)  { return $MB::Show($text, $TITLE, "YesNo", "Question") }

$here = Split-Path -Parent $MyInvocation.MyCommand.Path

try {
    # --- files present? -----------------------------------------------------
    $exeSrc = Join-Path $here "AutoHotkey64.exe"
    $ahkSrc = Join-Path $here "OUTLOOK_backspace_guard.ahk"
    foreach ($f in @($exeSrc, $ahkSrc)) {
        if (-not (Test-Path $f)) {
            Show-Error "Setup file missing:`n$f`n`nPlease copy the whole 'backspace-guard' folder and try again."
            exit 1
        }
    }

    # --- confirm ------------------------------------------------------------
    $answer = Ask-YesNo ("This stops the Backspace key from moving your emails to the Archive folder in new Outlook.`n`n" +
        "- In the message list, Backspace does nothing`n" +
        "- While writing an email or searching, Backspace still deletes text as usual`n" +
        "- Classic Outlook is not affected`n`n" +
        "Install now?")
    if ($answer -ne "Yes") { exit 0 }

    # --- copy ---------------------------------------------------------------
    $dest = Join-Path $env:LOCALAPPDATA "TimelessBackspaceGuard"
    New-Item -ItemType Directory -Force -Path $dest | Out-Null

    # stop any running copy first (avoids a locked file)
    Get-CimInstance Win32_Process -Filter "Name='AutoHotkey64.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -like "*OUTLOOK_backspace_guard*" } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Milliseconds 800

    $exeDst = Join-Path $dest "AutoHotkey64.exe"
    $ahkDst = Join-Path $dest "OUTLOOK_backspace_guard.ahk"
    Copy-Item $exeSrc $exeDst -Force
    Copy-Item $ahkSrc $ahkDst -Force
    # clear the "downloaded from another computer" mark (USB / OneDrive) so no security warning
    Get-ChildItem $dest -File | Unblock-File -ErrorAction SilentlyContinue

    # --- register at startup ------------------------------------------------
    $startup = [Environment]::GetFolderPath('Startup')
    $lnkPath = Join-Path $startup "OutlookBackspaceGuard.lnk"
    $ws = New-Object -ComObject WScript.Shell
    $lnk = $ws.CreateShortcut($lnkPath)
    $lnk.TargetPath       = $exeDst
    $lnk.Arguments        = '"' + $ahkDst + '"'
    $lnk.WorkingDirectory = $dest
    $lnk.Description      = "Outlook Backspace Guard (new Outlook)"
    $lnk.Save()

    # --- run + verify -------------------------------------------------------
    Start-Process $exeDst -ArgumentList $ahkDst -WorkingDirectory $dest
    Start-Sleep -Seconds 3

    $running = Get-CimInstance Win32_Process -Filter "Name='AutoHotkey64.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -like "*TimelessBackspaceGuard*" }
    if (-not $running) {
        Show-Error ("Installed, but it did not start.`n`n" +
            "Please try running the shortcut in this folder:`n$dest`n`n" +
            "If it still does not work, let the office know.")
        exit 1
    }

    Show-Info ("Done!`n`n" +
        "Backspace will no longer archive your emails in new Outlook.`n" +
        "(You will not see any message on screen - that is normal.)`n`n" +
        "It starts automatically every time you turn on the PC.`n" +
        "To turn it off, run 'Uninstall-BackspaceGuard.bat' in this folder.")
}
catch {
    Show-Error ("Setup failed.`n`n" + $_.Exception.Message)
    exit 1
}
