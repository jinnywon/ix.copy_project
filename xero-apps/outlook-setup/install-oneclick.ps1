# ============================================================================
# Timeless Outlook macro - one-click staff installer (GUI, no console needed)
# Launched by "- 1 클래식 한글 note 지우기.bat" (double-click). Installs:
#   1. VbaProject.OTM        -> %APPDATA%\Microsoft\Outlook   (the macro)
#   2. Outlook macro setting -> "Enable all macros" (see macro-common.ps1 for why)
# The v10 macro does ONE thing: on send to a customer, remove quoted Korean
# staff notes from the subject and the quoted Subject: line in the body.
# Everything else moved to Azure (flag/pin, reply arrows) or the "Outlook
# Korean Note Removal" add-in (subject cleanup in new Outlook / web). Leftovers
# of the old per-PC worker are removed if present. Existing OTM is backed up.
# ============================================================================

Add-Type -AssemblyName System.Windows.Forms | Out-Null
$MB = [System.Windows.Forms.MessageBox]

function Show-Info($text)  { $MB::Show($text, "Timeless Outlook 매크로 설치", "OK", "Information") | Out-Null }
function Show-Error($text) { $MB::Show($text, "Timeless Outlook 매크로 설치", "OK", "Error") | Out-Null }
function Ask-YesNo($text)  { return $MB::Show($text, "Timeless Outlook 매크로 설치", "YesNo", "Question") }

$here = Split-Path -Parent $MyInvocation.MyCommand.Path

try {
    $otmSrc = Join-Path $here "VbaProject.OTM"
    $common = Join-Path $here "macro-common.ps1"
    foreach ($f in @($otmSrc, $common)) {
        if (-not (Test-Path $f)) { Show-Error "설치 파일이 없습니다:`n$f`n`ndeploy-staff 폴더 전체를 복사했는지 확인해 주세요."; exit 1 }
    }
    . $common

    if (Test-OtmIsLegacy $otmSrc) {
        Show-Error ("이 폴더의 VbaProject.OTM 은 아직 예전 버전(v9: FlagWatcher/Module1 포함)입니다.`n" +
            "설치하면 예전 매크로가 그대로 다시 들어가므로 중단합니다.`n`n" +
            "Brian PC에서 outlook-macro.txt(v10)로 OTM을 다시 만들어 deploy-staff 에 올린 뒤 실행해 주세요`n" +
            "(방법: 저장소 README '직원 PC 패키지' 항목).")
        exit 1
    }

    $macro = Get-OutlookMacroLevel
    if ($macro.Policy) {
        Show-Error "회사 정책이 Outlook 매크로 보안을 강제하고 있어(정책 Level=$($macro.Level)) 설치할 수 없습니다.`n이 화면을 캡처해서 Brian에게 보내 주세요."
        exit 1
    }

    $answer = Ask-YesNo ("Timeless Outlook 매크로를 설치합니다.`n`n" +
        "- 고객에게 보낼 때 제목·본문의 한글 메모(따옴표 안) 자동 제거`n" +
        "- 깃발<->고정(pin) 동기화는 Azure 클라우드가 24시간 처리(설치 불필요)`n`n" +
        "이 과정에서 Outlook의 매크로 설정을 '모든 매크로 사용'으로 바꿉니다.`n" +
        "(이 설정은 Outlook 자체 매크로 파일 하나에만 적용됩니다)`n`n" +
        "진행하면 Outlook이 잠시 종료됩니다. 계속할까요?")
    if ($answer -ne "Yes") { exit 0 }

    # --- close Outlook gracefully ------------------------------------------
    # Outlook must be fully closed: while OUTLOOK.EXE runs it holds the old
    # VbaProject.OTM and writes it back on exit, which silently undoes the copy
    # below. A profile with many shared mailboxes can take well over 30 s to
    # exit, and an open VBA editor / "save changes?" prompt blocks Quit().
    if (Get-Process OUTLOOK -ErrorAction SilentlyContinue) {
        try { $ol = [Runtime.InteropServices.Marshal]::GetActiveObject("Outlook.Application"); $ol.Quit() } catch { }
        $waited = 0
        while ((Get-Process OUTLOOK -ErrorAction SilentlyContinue) -and $waited -lt 90) { Start-Sleep 2; $waited += 2 }
        if (Get-Process OUTLOOK -ErrorAction SilentlyContinue) {
            $force = Ask-YesNo ("Outlook이 아직 종료되지 않았습니다.`n" +
                "(VBA 편집기 창이나 '변경 내용을 저장할까요?' 창이 떠 있으면 닫아 주세요)`n`n" +
                "지금 Outlook을 강제로 종료하고 설치를 계속할까요?`n" +
                "[아니오]를 누르면 설치를 중단합니다 - Outlook을 직접 완전히 종료한 뒤 다시 실행해 주세요.")
            if ($force -ne "Yes") { exit 1 }
            Stop-Process -Name OUTLOOK -Force -ErrorAction SilentlyContinue
            Start-Sleep 5
            if (Get-Process OUTLOOK -ErrorAction SilentlyContinue) {
                Show-Error "Outlook을 종료할 수 없습니다. PC를 재부팅한 뒤 다시 실행해 주세요."
                exit 1
            }
        }
    }

    $stamp = Get-Date -Format "yyyyMMdd-HHmmss"

    # --- 1. macro (VbaProject.OTM) ------------------------------------------
    $otmDest = Join-Path $env:APPDATA "Microsoft\Outlook\VbaProject.OTM"
    New-Item -ItemType Directory -Force (Split-Path $otmDest) | Out-Null
    if (Test-Path $otmDest) { Copy-Item $otmDest "$otmDest.backup-$stamp" }
    Copy-Item $otmSrc $otmDest -Force
    $pkgHash = (Get-FileHash $otmSrc).Hash
    $destHash = Get-OtmSha256 $otmDest   # Outlook is closed here, so this reads fine
    if ($null -eq $destHash -or $destHash -ne $pkgHash) {
        Show-Error "매크로 파일을 복사했지만 내용이 다릅니다:`n$otmDest`n`n파일이 잠겨 있거나 읽기 전용일 수 있습니다. Outlook을 완전히 종료한 뒤 다시 실행해 주세요."
        exit 1
    }

    # --- 2. Outlook macro setting -------------------------------------------
    Set-OutlookMacroLevelEnableAll

    # --- cleanup: retire per-PC patrols / mailbox selection from old installs
    foreach ($obsoleteTask in @("TimelessMailboxWorker", "TimelessFlagPinReconciler")) {
        Unregister-ScheduledTask -TaskName $obsoleteTask -Confirm:$false -ErrorAction SilentlyContinue
    }
    foreach ($leftover in @("pin-reconciler.ps1", "pin-reconciler-launcher.vbs",
                            ".timeless-pin-baseline.txt", "pin-reconciler.log", "TimelessOutlook")) {
        Remove-Item (Join-Path $env:USERPROFILE $leftover) -Recurse -Force -ErrorAction SilentlyContinue
    }
    Remove-Item (Join-Path $env:LOCALAPPDATA "TimelessOutlook") -Recurse -Force -ErrorAction SilentlyContinue
    # old ReFlag QAT button - remove so it does not error (no ReFlag macro in v10)
    $uiDest = Join-Path $env:LOCALAPPDATA "Microsoft\Office\olkexplorer.officeUI"
    if (Test-Path $uiDest) { Move-Item $uiDest "$uiDest.removed-$stamp" -Force -ErrorAction SilentlyContinue }

    # --- 3. restart Outlook and confirm the macro is actually running --------
    Start-Process "outlook.exe"
    if (-not (Wait-OutlookReady 60)) {
        Show-Info "설치는 끝났습니다. Outlook이 다 열리면 받은편지함에서 확인하세요.`n`n문제가 있으면 [1 - 한글 note 매크로 점검하기.bat]을 실행해 주세요."
        exit 0
    }
    Start-Sleep 8
    # Only a CONFIRMED mismatch means Outlook wrote the old project back. While
    # Outlook is running it holds the OTM open, so Get-OtmSha256 may return $null
    # (could not read) - that is normal, not a revert, so do not alarm on it;
    # fall through to the VBA-loaded check instead.
    # Outlook may already have rewritten the OTM in its own layout (compiled
    # cache), so a hash mismatch alone is normal; only a file that carries the
    # OLD modules again (FlagWatcher / Module1) means the install was undone.
    $destHash = Get-OtmSha256 $otmDest
    if ($destHash -and $destHash -ne $pkgHash -and (Test-OtmIsLegacy $otmDest)) {
        Show-Error ("매크로 파일이 Outlook에 의해 예전 버전으로 되돌아갔습니다.`n`n" +
            "Outlook을 완전히 종료(작업 관리자에서 OUTLOOK.EXE가 없는지 확인)한 뒤`n" +
            "설치 파일(- 1 클래식 한글 note 지우기)을 다시 실행해 주세요.")
        exit 1
    }
    $running = Test-OutlookVbaLoaded
    if ($running -eq $true) {
        $tail = "매크로 실행 확인됨 (v10 파일 일치). 고객에게 보내는 메일 제목의 한글 메모(따옴표 안)가 자동으로 지워집니다."
    } else {
        $tail = "매크로 파일은 교체됐지만 실행은 아직 확인되지 않았습니다. Outlook을 완전히 종료했다 다시 연 뒤 [1 - 한글 note 매크로 점검하기.bat]을 실행해 주세요."
    }
    Show-Info ("설치 완료!`n`n" + $tail)
}
catch {
    Show-Error ("설치 중 오류가 발생했습니다:`n`n" + $_.Exception.Message + "`n`nBrian에게 이 화면을 캡처해서 보내 주세요.")
    exit 1
}
