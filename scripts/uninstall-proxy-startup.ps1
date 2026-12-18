param(
  [string]$TaskName = "TokenLedgerProxy"
)

$ErrorActionPreference = "Stop"
$Existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($Existing) {
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  Write-Output "Removed Windows Logon Task '$TaskName'."
} else {
  Write-Output "Scheduled Task '$TaskName' was not found."
}
