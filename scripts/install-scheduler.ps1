param(
  [int]$IntervalMinutes = 30,
  [string]$ExportPath = "",
  [switch]$GitPublish,
  [int]$PublishCooldownMinutes = 120,
  [string]$TaskName = "TokenLedgerSync",
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$RunnerScript = Join-Path $ProjectRoot "scripts\run-sync.ps1"
$VbsLauncher = Join-Path $ProjectRoot "scripts\run-hidden.vbs"

if (-not (Test-Path -LiteralPath $RunnerScript)) {
  throw "Runner script not found: $RunnerScript"
}
if ($IntervalMinutes -lt 5) {
  throw "IntervalMinutes must be at least 5"
}

$PsExe = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$PsArgs = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$RunnerScript`""
if ($ExportPath -ne "") {
  $PsArgs += " -ExportPath `"$ExportPath`""
}
if ($GitPublish) {
  $PsArgs += " -GitPublish -PublishCooldownMinutes $PublishCooldownMinutes"
}

$WScriptExe = "$env:SystemRoot\System32\wscript.exe"
$VbsArgs = "//B //Nologo `"$VbsLauncher`" `"$PsExe`" $PsArgs"

if ($DryRun) {
  Write-Output "[DryRun] TaskName: $TaskName"
  Write-Output "[DryRun] IntervalMinutes: $IntervalMinutes"
  Write-Output "[DryRun] Execute: $WScriptExe"
  Write-Output "[DryRun] Arguments: $VbsArgs"
  exit 0
}

$CurrentUser = "$env:USERDOMAIN\$env:USERNAME"
$Action = New-ScheduledTaskAction -Execute $WScriptExe -Argument $VbsArgs -WorkingDirectory $ProjectRoot
$TriggerRepeat = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes $IntervalMinutes) -RepetitionDuration (New-TimeSpan -Days 3650)
$Principal = New-ScheduledTaskPrincipal -UserId $CurrentUser -LogonType Interactive -RunLevel Limited
$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $TriggerRepeat -Principal $Principal -Settings $Settings -Description "Silent background AI Agent token sync for Token Ledger" -Force -ErrorAction Stop | Out-Null
Write-Output "Registered Windows Scheduled Task '$TaskName' for $CurrentUser (every $IntervalMinutes min, silent background)."
