param(
  [string]$ShortcutName = "Token Ledger"
)

$ErrorActionPreference = "Stop"
$DesktopLink = Join-Path ([Environment]::GetFolderPath('Desktop')) "$ShortcutName.lnk"
$StartMenuLink = Join-Path ([Environment]::GetFolderPath('Programs')) "$ShortcutName.lnk"

foreach ($linkPath in @($DesktopLink, $StartMenuLink)) {
  if (Test-Path -LiteralPath $linkPath) {
    Remove-Item -LiteralPath $linkPath -Force
    Write-Output "Removed shortcut: $linkPath"
  }
}
