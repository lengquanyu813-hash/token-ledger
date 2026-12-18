param(
  [string]$ExportPath = "",
  [switch]$GitPublish
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$LogDir = Join-Path $ProjectRoot "data"
$LogFile = Join-Path $LogDir "sync.log"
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
  $PublicStats = Join-Path $ProjectRoot "public-data\stats.json"
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $PublicStats) | Out-Null
  $ErrorActionPreference = "Continue"
  & $NodeCmd $CliPath export --out $PublicStats 2>&1 | ForEach-Object {
    Add-Content -LiteralPath $LogFile -Encoding UTF8 -Value "$_"
  }
  $Diff = & git -C $ProjectRoot status --porcelain -- public-data/stats.json 2>&1
  if ($Diff) {
    & git -C $ProjectRoot add public-data/stats.json 2>&1 | Out-Null
    & git -C $ProjectRoot commit -m "chore(data): update sanitized token stats snapshot" -- public-data/stats.json 2>&1 | ForEach-Object {
      Add-Content -LiteralPath $LogFile -Encoding UTF8 -Value "$_"
    }
    & git -C $ProjectRoot push origin main 2>&1 | ForEach-Object {
      Add-Content -LiteralPath $LogFile -Encoding UTF8 -Value "$_"
    }
  }
  $ErrorActionPreference = $PrevPref
}

$EndStamp = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
Add-Content -LiteralPath $LogFile -Encoding UTF8 -Value "[$EndStamp] Finished with exit code $Code"
exit $Code
