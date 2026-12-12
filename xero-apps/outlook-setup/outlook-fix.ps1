# ============================================================================
# Timeless Outlook fix-all (staff PCs)  -  one run brings everything to the latest version:
#   1. reply greeting keys program  : downloaded fresh from ix and restarted (installed if missing)
#   2. Outlook (classic and/or new) : closed, add-in cache cleared, started again
#      -> the add-in (greeting, Korean note remover, To customer) runs its newest code at once
# Run by: the OUTLOOK bar's UPDATE button (-NoKeys: the bar refreshed the keys itself),
#         9-outlook-fix-all.bat from the Apps page, or by hand:
#         powershell -ExecutionPolicy Bypass -File outlook-fix.ps1
# 2026-10-26 (Brian): "some staff work, some don't, classic doesn't, new does - one update that fixes it all"
# ============================================================================
param([switch]$NoKeys, [switch]$Quiet)
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }
Add-Type -AssemblyName System.Windows.Forms | Out-Null
$TITLE = "Timeless Outlook update"
$base = 'https://ix.timelesscommercial.com.au/apps/outlook-setup/'
$lines = @()
function Fetch($name, $out) {
    try {
        Invoke-WebRequest -UseBasicParsing -Uri ($base + $name + '?v=' + (Get-Random)) -OutFile $out -TimeoutSec 20
        return (Test-Path $out) -and ((Get-Item $out).Length -gt 500)
    } catch { return $false }
}

# ---------- 1. greeting keys ----------
if (-not $NoKeys) {
    $d = Join-Path $env:LOCALAPPDATA "TimelessGreetingKeys"
    New-Item -ItemType Directory -Force -Path $d | Out-Null
    $exe = Join-Path $d "AutoHotkey64.exe"
    $ahk = Join-Path $d "OUTLOOK_greeting_keys.ahk"
    $fresh = $false
    if (-not (Test-Path $exe)) {
        if (Fetch 'AutoHotkey64.exe' $exe) { $fresh = $true }
    }
    if (Fetch 'OUTLOOK_greeting_keys.ahk' ($ahk + '.new')) {
        Move-Item -Force ($ahk + '.new') $ahk
        Get-ChildItem $d -File | Unblock-File -ErrorAction SilentlyContinue
        if (Test-Path $exe) {
            Get-Process AutoHotkey64 -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$d*" } | Stop-Process -Force -ErrorAction SilentlyContinue
            Start-Sleep -Milliseconds 600
            Start-Process $exe "`"$ahk`"" -WorkingDirectory $d
            # start at every logon (same shortcut the installer makes)
            $lnk = Join-Path ([Environment]::GetFolderPath('Startup')) "Timeless Reply Greeting Keys.lnk"
            if (-not (Test-Path $lnk)) {
                try { $ws = New-Object -ComObject WScript.Shell; $sc = $ws.CreateShortcut($lnk); $sc.TargetPath = $exe; $sc.Arguments = "`"$ahk`""; $sc.WorkingDirectory = $d; $sc.Save() } catch { }
            }
            $lines += "Greeting keys (g / xx / f + Enter, Shift+Enter): latest version, restarted" + $(if ($fresh) { " (newly installed)" } else { "" })
        } else {
            $lines += "Greeting keys: AutoHotkey64.exe could not be downloaded - run the installer from the Apps page"
        }
    } else {
        $lines += "Greeting keys: download failed (internet?) - the program keeps checking by itself every 20 minutes"
    }
}

# ---------- 2. Outlook: close, clear the add-in cache, start again ----------
$classic = @(Get-Process OUTLOOK -ErrorAction SilentlyContinue)
$new = @(Get-Process olk -ErrorAction SilentlyContinue)
$classicPath = if ($classic.Count) { $classic[0].Path } else { $null }
$which = @()
if ($classic.Count) {
    $which += "classic"
    # ask Outlook to close properly first (drafts are saved), then force it after 15 s
    try { $ol = [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application'); $ol.Quit() } catch { }
    $t = 0
    while ((Get-Process OUTLOOK -ErrorAction SilentlyContinue) -and $t -lt 30) { Start-Sleep -Milliseconds 500; $t++ }
    Get-Process OUTLOOK -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
}
if ($new.Count) {
    $which += "new"
    # new Outlook keeps every draft on the server as you type: closing it loses nothing
    Get-Process olk -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
}
if ($which.Count) { Start-Sleep -Seconds 2 }
# classic Outlook's add-in cache (old copies of the add-in code / manifest live here)
$wef = Join-Path $env:LOCALAPPDATA "Microsoft\Office\16.0\Wef"
if (Test-Path $wef) { Get-ChildItem $wef -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue }
# start again what was running
if ($classic.Count) {
    if (-not $classicPath) { $classicPath = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\OUTLOOK.EXE' -ErrorAction SilentlyContinue).'(default)' }
    if ($classicPath -and (Test-Path $classicPath)) { Start-Process $classicPath } else { Start-Process "outlook.exe" }
}
if ($new.Count) {
    $alias = Join-Path $env:LOCALAPPDATA "Microsoft\WindowsApps\olk.exe"
    if (Test-Path $alias) { Start-Process $alias }
    else { Start-Process "explorer.exe" "shell:AppsFolder\Microsoft.OutlookForWindows_8wekyb3d8bbwe!Microsoft.OutlookforWindows" }
}
if ($which.Count) {
    $lines += "Outlook (" + ($which -join " + ") + "): restarted with the add-in cache cleared - the add-in now runs its latest code"
} else {
    $lines += "Outlook was not running - the add-in loads its latest code when you open it"
}
if (-not $NoKeys) { $lines += "Shortcut bar (c1 etc.): updates itself within 20 minutes, or press its UPDATE button" }

$msg = ($lines | ForEach-Object { "- " + $_ }) -join "`n"
try { Add-Content -Path (Join-Path $env:LOCALAPPDATA "TimelessGreetingKeys\fix.log") -Value ((Get-Date -Format "yyyy-MM-dd HH:mm:ss") + "`n" + $msg) -ErrorAction SilentlyContinue } catch { }
if (-not $Quiet) { [System.Windows.Forms.MessageBox]::Show("Done.`n`n" + $msg, $TITLE, "OK", "Information") | Out-Null }
exit 0
