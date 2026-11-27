param(
  [string]$HubUrl = "",
  [string]$Token = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $RepoRoot

if ($HubUrl) { $env:TODODONE_HUB_URL = $HubUrl }
if ($Token) { $env:TODODONE_RUNNER_TOKEN = $Token }

if (-not (Test-Path (Join-Path $RepoRoot "packages/runner/dist/index.js"))) {
  Write-Host "[ToDoDone Runner] Building workspace..."
  npm run build
}

Write-Host "[ToDoDone Runner] Starting TUF01 Orca Runner..."
node packages/runner/dist/index.js
