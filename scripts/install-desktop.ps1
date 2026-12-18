param(
  [string]$ShortcutName = "Token Ledger",
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$LauncherScript = Join-Path $ProjectRoot "scripts\launch-desktop.ps1"
$VbsLauncher = Join-Path $ProjectRoot "scripts\run-hidden.vbs"
$IconPath = Join-Path $ProjectRoot "assets\token-ledger.ico"

if (-not (Test-Path -LiteralPath $IconPath)) {
  & (Join-Path $ProjectRoot "scripts\generate-icon.ps1")
}

$PsExe = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$WScriptExe = "$env:SystemRoot\System32\wscript.exe"
$VbsArgs = "//B //Nologo `"$VbsLauncher`" `"$PsExe`" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$LauncherScript`""

$DesktopLink = Join-Path ([Environment]::GetFolderPath('Desktop')) "$ShortcutName.lnk"
$StartMenuLink = Join-Path ([Environment]::GetFolderPath('Programs')) "$ShortcutName.lnk"

if ($DryRun) {
  Write-Output "[DryRun] Desktop shortcut: $DesktopLink"
  Write-Output "[DryRun] Start Menu shortcut: $StartMenuLink"
  Write-Output "[DryRun] Target: $WScriptExe $VbsArgs"
  Write-Output "[DryRun] Icon: $IconPath"
  exit 0
}

$wsh = New-Object -ComObject WScript.Shell
foreach ($linkPath in @($DesktopLink, $StartMenuLink)) {
  $sc = $wsh.CreateShortcut($linkPath)
  $sc.TargetPath = $WScriptExe
  $sc.Arguments = $VbsArgs
  $sc.WorkingDirectory = $ProjectRoot
  $sc.IconLocation = "$IconPath,0"
  $sc.Description = "Token Ledger - AI Agent 长期 Token 消耗统计桌面端"
  $sc.Save()
  Write-Output "Installed shortcut: $linkPath"
}
