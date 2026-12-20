param(
  [string]$ExportPath = "",
  [switch]$GitPublish,
  [int]$PublishCooldownMinutes = 120
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$LogDir = Join-Path $ProjectRoot "data"
$LogFile = Join-Path $LogDir "sync.log"
$LastPublishFile = Join-Path $LogDir "last-git-publish.txt"
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

# Rotate log if larger than 2 MB
if ((Test-Path -LiteralPath $LogFile) -and ((Get-Item -LiteralPath $LogFile).Length -gt 2097152)) {
  $BackupLog = "$LogFile.old"
  if (Test-Path -LiteralPath $BackupLog) { Remove-Item -LiteralPath $BackupLog -Force }
  Rename-Item -LiteralPath $LogFile -NewName "sync.log.old"
}

$NodeCmd = (Get-Command node -ErrorAction Stop).Source
$CliPath = Join-Path $ProjectRoot "bin\token-ledger.mjs"
$ArgsList = @($CliPath, "sync")
if ($ExportPath -ne "") {
  $ArgsList += @("--out", $ExportPath)
}

$Stamp = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
Add-Content -LiteralPath $LogFile -Encoding UTF8 -Value "[$Stamp] Running Token Ledger sync..."
$PrevPref = $ErrorActionPreference
$ErrorActionPreference = "Continue"
& $NodeCmd @ArgsList 2>&1 | ForEach-Object {
  Add-Content -LiteralPath $LogFile -Encoding UTF8 -Value "$_"
}
$Code = $LASTEXITCODE
$ErrorActionPreference = $PrevPref

if ($Code -eq 0 -and $GitPublish) {
  $ShouldPublish = $true
  if ($PublishCooldownMinutes -gt 0 -and (Test-Path -LiteralPath $LastPublishFile)) {
    try {
      $lastStr = (Get-Content -LiteralPath $LastPublishFile -Raw).Trim()
      $lastDt = [DateTime]::Parse($lastStr)
      $elapsedMin = ((Get-Date) - $lastDt).TotalMinutes
      if ($elapsedMin -lt $PublishCooldownMinutes) {
        $ShouldPublish = $false
      }
    } catch {}
  }

  if ($ShouldPublish) {
    $ErrorActionPreference = "Continue"
    & $NodeCmd (Join-Path $PSScriptRoot "publish-snapshot.mjs") 2>&1 | ForEach-Object {
      Add-Content -LiteralPath $LogFile -Encoding UTF8 -Value "$_"
    }
    $Code = $LASTEXITCODE
    $ErrorActionPreference = $PrevPref
    # 10 is a deliberate skip. Only a successful push starts the cooldown.
    if ($Code -eq 10) {
      $Code = 0
    } elseif ($Code -eq 0) {
      Set-Content -LiteralPath $LastPublishFile -Encoding UTF8 -Value (Get-Date).ToString("o")
    }
  }
}
$EndStamp = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
Add-Content -LiteralPath $LogFile -Encoding UTF8 -Value "[$EndStamp] Finished with exit code $Code"
exit $Code
