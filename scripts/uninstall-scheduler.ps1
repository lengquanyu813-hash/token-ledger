param(
  [string]$TaskName = "TokenLedgerSync"
)

$ErrorActionPreference = "Stop"
$Existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($Existing) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  Write-Output "Removed Windows Scheduled Task '$TaskName'."
} else {
  Write-Output "Scheduled Task '$TaskName' was not found."
}
