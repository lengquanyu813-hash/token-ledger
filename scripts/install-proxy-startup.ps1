param(
  [int]$Port = 4790,
  [string]$TaskName = "TokenLedgerProxy",
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$VbsLauncher = Join-Path $ProjectRoot "scripts\run-hidden.vbs"
$NodeExe = (Get-Command node -ErrorAction Stop).Source
$CliPath = Join-Path $ProjectRoot "bin\token-ledger.mjs"

$WScriptExe = "$env:SystemRoot\System32\wscript.exe"
$VbsArgs = "//B //Nologo `"$VbsLauncher`" `"$NodeExe`" `"$CliPath`" proxy --port $Port"

if ($DryRun) {
  Write-Output "[DryRun] TaskName: $TaskName"
  Write-Output "[DryRun] Port: 127.0.0.1:$Port"
  Write-Output "[DryRun] Execute: $WScriptExe"
  Write-Output "[DryRun] Arguments: $VbsArgs"
  exit 0
}

$CurrentUser = "$env:USERDOMAIN\$env:USERNAME"
$Action = New-ScheduledTaskAction -Execute $WScriptExe -Argument $VbsArgs -WorkingDirectory $ProjectRoot
$Trigger = New-ScheduledTaskTrigger -AtLogOn -User $CurrentUser
$Principal = New-ScheduledTaskPrincipal -UserId $CurrentUser -LogonType Interactive -RunLevel Limited
$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit (New-TimeSpan -Days 0) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Principal $Principal -Settings $Settings -Description "Silent local-only AI API proxy for Token Ledger (127.0.0.1:$Port)" -Force -ErrorAction Stop | Out-Null
Write-Output "Registered Windows Logon Task '$TaskName' for $CurrentUser on 127.0.0.1:$Port."
