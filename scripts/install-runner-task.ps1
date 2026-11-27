param(
  [string]$TaskName = "ToDoDone-Orca-Runner"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$NodeExe = (Get-Command node).Source
$Entry = Join-Path $RepoRoot "packages\runner\dist\index.js"

if (-not (Test-Path $Entry)) {
  throw "Runner build not found at $Entry. Run 'npm run build' first."
}

$action = New-ScheduledTaskAction -Execute $NodeExe -Argument "`"$Entry`"" -WorkingDirectory $RepoRoot
$trigger = New-ScheduledTaskTrigger -AtLogOn
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit (New-TimeSpan -Days 0)

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Write-Host "Registered Windows Scheduled Task '$TaskName' (runs at logon)."
Write-Host "Start now with: Start-ScheduledTask -TaskName '$TaskName'"
