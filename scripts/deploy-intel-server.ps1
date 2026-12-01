param(
  [string]$RemoteHost = "intel-server-LZ",
  [string]$RemoteDir = "~/ToDoDone"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $RepoRoot

Write-Host "[Deploy] Building local workspace to verify before upload..."
npm run build

$archiveName = "tododone-deploy.tar.gz"
$archive = Join-Path $RepoRoot $archiveName
if (Test-Path $archive) { Remove-Item $archive -Force }

$tarBin = if (Test-Path "$env:SystemRoot\System32\tar.exe") { "$env:SystemRoot\System32\tar.exe" } else { "tar" }

Write-Host "[Deploy] Packing source files..."
& $tarBin -czf $archiveName `
  --exclude=node_modules `
  --exclude=.git `
  --exclude=data `
  --exclude=.env `
  --exclude=.tododone-runner.json `
  --exclude=packages/*/dist `
  --exclude=services/mem0-sidecar/.venv `
  --exclude=__pycache__ `
  package.json package-lock.json tsconfig.base.json README.md deploy packages scripts services
if ($LASTEXITCODE -ne 0) { throw "tar failed with exit code $LASTEXITCODE" }

Write-Host "[Deploy] Uploading to ${RemoteHost}:${RemoteDir}..."
ssh $RemoteHost "mkdir -p $RemoteDir"
scp $archive "${RemoteHost}:/tmp/tododone-deploy.tar.gz"
Remove-Item $archive -Force

$remoteScript = @"
set -e
cd $RemoteDir
tar -xzf /tmp/tododone-deploy.tar.gz
rm -f /tmp/tododone-deploy.tar.gz
npm install
npm run build
mkdir -p ~/.config/systemd/user
cp deploy/tododone-server.service ~/.config/systemd/user/tododone-server.service
if [ -f deploy/tododone-mem0.service ] && [ -x services/mem0-sidecar/.venv/bin/python ]; then
  cp deploy/tododone-mem0.service ~/.config/systemd/user/tododone-mem0.service
  systemctl --user daemon-reload
  systemctl --user enable tododone-mem0.service
  systemctl --user restart tododone-mem0.service
else
  systemctl --user daemon-reload
fi
systemctl --user enable tododone-server.service
systemctl --user restart tododone-server.service
sleep 1
systemctl --user --no-pager status tododone-server.service | head -n 15
"@

$remoteScriptLF = $remoteScript -replace "`r`n", "`n"
ssh $RemoteHost $remoteScriptLF
Write-Host "[Deploy] Done!"
