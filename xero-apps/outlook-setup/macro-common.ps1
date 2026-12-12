# Shared helpers for the Timeless Outlook macro package (dot-source this file).
# The v10 macro (Korean-note removal on send) is UNSIGNED: current Outlook
# builds silently reject the old signature and the VBE cannot re-sign a running
# Outlook project, so the installer sets Outlook's macro setting to "Enable all
# macros" (Level 1). That setting governs Outlook's own VbaProject.OTM only -
# not Word/Excel, not attachments. The macro acts on every mailbox in the
# profile, so there is no per-PC mailbox selection any more.

$script:OutlookSecurityKey = "HKCU:\Software\Microsoft\Office\16.0\Outlook\Security"
$script:OutlookPolicyKey   = "HKCU:\Software\Policies\Microsoft\Office\16.0\Outlook\Security"

function Get-OutlookMacroLevel {
    $pol = (Get-ItemProperty $script:OutlookPolicyKey -ErrorAction SilentlyContinue).Level
    if ($pol) { return @{ Level = [int]$pol; Policy = $true } }
    $lvl = (Get-ItemProperty $script:OutlookSecurityKey -ErrorAction SilentlyContinue).Level
    if ($null -eq $lvl) { $lvl = 3 }   # Outlook default: signed macros only
    return @{ Level = [int]$lvl; Policy = $false }
}

function Set-OutlookMacroLevelEnableAll {
    New-Item -Path $script:OutlookSecurityKey -Force | Out-Null
    Set-ItemProperty -Path $script:OutlookSecurityKey -Name Level -Value 1 -Type DWord
}

function Wait-OutlookReady([int]$Seconds = 60) {
    for ($i = 0; $i -lt $Seconds; $i += 2) {
        Start-Sleep 2
        try {
            $o = [Runtime.InteropServices.Marshal]::GetActiveObject("Outlook.Application")
            if ($o.Session.Stores.Count -gt 0) { return $true }
        } catch {}
    }
    return $false
}

# True when a VbaProject.OTM still carries the pre-v10 modules (Module1 with
# the QAT/ReFlag/pin helpers and the FlagWatcher class). The OTM's PROJECT
# stream lists module names in plain ASCII, so a byte scan is enough. Used to
# refuse a package whose OTM was never rebuilt after the v10 source change
# (2026-09-06: deploy-staff still shipped the v9 OTM, so every "v10 install"
# put the old macro back).
function Test-OtmIsLegacy([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { return $false }
    # Outlook keeps the installed VbaProject.OTM open while it runs, so a plain
    # ReadAllBytes throws "being used by another process" and used to crash the
    # check tool. Open with FileShare ReadWrite so we can read the bytes even
    # while Outlook has the file; if it is exclusively locked and truly cannot
    # be read, report not-legacy rather than erroring out.
    $bytes = $null
    try {
        $fs = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
        try { $bytes = New-Object byte[] ([int]$fs.Length); [void]$fs.Read($bytes, 0, $bytes.Length) }
        finally { $fs.Dispose() }
    } catch {
        try { $bytes = [System.IO.File]::ReadAllBytes($Path) } catch { return $false }
    }
    $text = [System.Text.Encoding]::ASCII.GetString($bytes)
    return ($text.Contains("Class=FlagWatcher") -or $text.Contains("Module=Module1"))
}

# SHA256 of a file, read with FileShare ReadWrite so it works even while
# Outlook holds VbaProject.OTM open. Returns $null when the file cannot be read
# at all (missing, or exclusively locked) - callers must treat $null as
# "could not verify", never as a mismatch. Get-FileHash used to throw here and
# make the installer report a false "reverted to old version" failure.
function Get-OtmSha256([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { return $null }
    try {
        $fs = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
        try {
            $sha = [System.Security.Cryptography.SHA256]::Create()
            return ([System.BitConverter]::ToString($sha.ComputeHash($fs))).Replace("-", "")
        } finally { $fs.Dispose() }
    } catch { return $null }
}

# True when the VBA runtime is loaded inside OUTLOOK.EXE - the only reliable
# sign that the macro project is actually enabled (a disabled project shows
# no dialog and no info bar).
function Test-OutlookVbaLoaded {
    $p = Get-Process OUTLOOK -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $p) { return $null }
    try { return (@($p.Modules | Where-Object { $_.ModuleName -match '^VBE\d*\.DLL$' }).Count -gt 0) } catch { return $null }
}
