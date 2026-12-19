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
    # Guard against auto-pushing when the worktree has other uncommitted edits or unpushed local commits
    $OtherDirty = & git -C $ProjectRoot status --porcelain 2>&1 | Where-Object { $_ -and ($_ -notmatch 'public-data/stats\.json$') }
    $Unpushed = (& git -C $ProjectRoot rev-list --count origin/main..HEAD 2>&1 | Out-String).Trim()
    if ($OtherDirty) {
      Add-Content -LiteralPath $LogFile -Encoding UTF8 -Value "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] Skipped remote git publish: worktree has other uncommitted changes."
    } elseif ($Unpushed -match '^\d+$' -and [int]$Unpushed -gt 0) {
      Add-Content -LiteralPath $LogFile -Encoding UTF8 -Value "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] Skipped remote git publish: $Unpushed unpushed local commit(s) on main."
    } else {
      $PublicStats = Join-Path $ProjectRoot "public-data\stats.json"
      New-Item -ItemType Directory -Force -Path (Split-Path -Parent $PublicStats) | Out-Null
      & $NodeCmd $CliPath export --out $PublicStats 2>&1 | ForEach-Object {
        Add-Content -LiteralPath $LogFile -Encoding UTF8 -Value "$_"
      }
      $Diff = & git -C $ProjectRoot status --porcelain -- public-data/stats.json 2>&1
      if ($Diff) {
        # Rebase onto remote main first so edits from Codex or GitHub web never cause push rejection
        & git -C $ProjectRoot pull --rebase --autostash origin main 2>&1 | ForEach-Object {
          Add-Content -LiteralPath $LogFile -Encoding UTF8 -Value "$_"
        }
        if ($LASTEXITCODE -eq 0) {
          & git -C $ProjectRoot add public-data/stats.json 2>&1 | Out-Null
          & git -C $ProjectRoot commit -m "chore(data): update sanitized token stats snapshot" -- public-data/stats.json 2>&1 | ForEach-Object {
            Add-Content -LiteralPath $LogFile -Encoding UTF8 -Value "$_"
          }
          & git -C $ProjectRoot push origin main 2>&1 | ForEach-Object {
            Add-Content -LiteralPath $LogFile -Encoding UTF8 -Value "$_"
          }
          if ($LASTEXITCODE -eq 0) {
            Set-Content -LiteralPath $LastPublishFile -Encoding UTF8 -Value (Get-Date).ToString("o")
          }
        } else {
          Add-Content -LiteralPath $LogFile -Encoding UTF8 -Value "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] Git rebase failed; skipped remote push this cycle."
        }
      }
    }
    $ErrorActionPreference = $PrevPref
  }
}

$EndStamp = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
Add-Content -LiteralPath $LogFile -Encoding UTF8 -Value "[$EndStamp] Finished with exit code $Code"
exit $Code
