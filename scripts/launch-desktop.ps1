param(
  [int]$Port = 4789,
  [switch]$NoWait
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$DataDir = Join-Path $ProjectRoot "data"
$ProfileDir = Join-Path $DataDir "desktop-profile"
$LogFile = Join-Path $DataDir "desktop.log"
$PidFile = Join-Path $DataDir "desktop-server.pid"
New-Item -ItemType Directory -Force -Path $DataDir, $ProfileDir | Out-Null

$Url = "http://127.0.0.1:$Port"
$AppUrl = "$Url/?autosync=1"
$HealthUrl = "$Url/api/health"

function Test-ServerReady {
  try {
    $res = Invoke-WebRequest -Uri $HealthUrl -UseBasicParsing -TimeoutSec 1 -ErrorAction Stop
    return ($res.StatusCode -eq 200)
  } catch {
    return $false
  }
}

function Find-AppBrowser {
  $candidates = @(
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
  )
  foreach ($c in $candidates) {
    if (Test-Path -LiteralPath $c) { return $c }
  }
  return $null
}

$ServerProc = $null
$WeStartedServer = $false

if (-not (Test-ServerReady)) {
  $NodeExe = (Get-Command node -ErrorAction Stop).Source
  $CliPath = Join-Path $ProjectRoot "bin\token-ledger.mjs"
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $NodeExe
  $psi.Arguments = "`"$CliPath`" serve --port $Port"
  $psi.WorkingDirectory = $ProjectRoot
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden

  $ServerProc = [System.Diagnostics.Process]::Start($psi)
  $WeStartedServer = $true
  Set-Content -LiteralPath $PidFile -Encoding UTF8 -Value $ServerProc.Id

  $ready = $false
  for ($i = 0; $i -lt 50; $i++) {
    Start-Sleep -Milliseconds 150
    if (Test-ServerReady) {
      $ready = $true
      break
    }
    if ($ServerProc.HasExited) { break }
  }

  if (-not $ready) {
    Add-Content -LiteralPath $LogFile -Encoding UTF8 -Value "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] Failed to start Token Ledger local server on port $Port"
    exit 1
  }
}

$BrowserExe = Find-AppBrowser
if (-not $BrowserExe) {
  # Fallback to default OS browser if neither Edge nor Chrome is present
  Start-Process $Url
  exit 0
}

$BrowserArgs = @(
  "--app=$AppUrl",
  "--user-data-dir=`"$ProfileDir`"",
  "--window-size=1320,860",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-features=msEdgeSidebarV2"
)

$appProc = Start-Process -FilePath $BrowserExe -ArgumentList $BrowserArgs -PassThru

if ($NoWait) {
  exit 0
}

# Wait until the standalone desktop window (and any handed-off browser process using our isolated profile) closes, then cleanly shut down the server we spawned
try {
  $startTime = Get-Date
  $appProc.WaitForExit()
  $profilePattern = [regex]::Escape($ProfileDir)
  # If Edge/Chrome handed off to a sibling/child process using the same isolated --user-data-dir, wait for those processes too
  while ($true) {
    $remaining = @(Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match $profilePattern })
    if ($remaining.Count -eq 0) { break }
    Start-Sleep -Seconds 2
  }
  $elapsedSec = ((Get-Date) - $startTime).TotalSeconds
  if ($WeStartedServer -and $ServerProc -and (-not $ServerProc.HasExited) -and $elapsedSec -ge 2) {
    Stop-Process -Id $ServerProc.Id -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
  }
} catch {
  if ($WeStartedServer -and $ServerProc -and (-not $ServerProc.HasExited)) {
    Stop-Process -Id $ServerProc.Id -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
  }
}
