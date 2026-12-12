# Recalculate workbooks in a hidden Excel instance (openpyxl saves formulas without values) and count formula errors.
# Usage: pwsh scripts/revenue/recalc.ps1 "path1.xlsx" "path2.xlsx"
# Works on a copy in %TEMP% and copies it back: Excel opening a file inside the OneDrive folder can clash with sync.
# Refuses a file the owner has open in Excel (AutoSave does not lock it, so writing would replace their edits).
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Paths)
$open = (Get-CimInstance Win32_Process -Filter "Name='EXCEL.EXE'").CommandLine -join "`n"
$xl = New-Object -ComObject Excel.Application
$xl.Visible = $false
$xl.DisplayAlerts = $false
try {
  foreach ($p in $Paths) {
    $full = (Resolve-Path -LiteralPath $p).Path
    if ($open -like "*$([IO.Path]::GetFileName($full))*") { Write-Output "SKIPPED (open in Excel)  $full"; continue }
    $tmp = Join-Path $env:TEMP ("recalc-" + [guid]::NewGuid().ToString("N") + ".xlsx")
    Copy-Item -LiteralPath $full -Destination $tmp
    $wb = $xl.Workbooks.Open($tmp)
    $xl.CalculateFull()
    $errors = 0
    foreach ($ws in $wb.Worksheets) {
      foreach ($c in $ws.UsedRange.Cells) {
        if ($c.HasFormula -and $c.Text -match '^#(REF|NAME|VALUE|DIV/0|N/A|NUM|NULL)') { $errors++ ; Write-Output "  error $($ws.Name)!$($c.Address(0,0)) $($c.Text)" }
      }
    }
    $wb.Save()
    $wb.Close($false)
    Copy-Item -LiteralPath $tmp -Destination $full -Force
    Remove-Item -LiteralPath $tmp
    Write-Output "$errors errors  $full"
  }
} finally {
  $xl.Quit()
  [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($xl)
}
