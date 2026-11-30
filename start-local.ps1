$ErrorActionPreference = 'Stop'
$project = $PSScriptRoot
$node = Get-Command node -ErrorAction SilentlyContinue
if (!$node) { throw 'Node.js is not available in this session. No download was attempted.' }
$nodeVersion = (& node -p "process.versions.node").Trim()
if ([int]$nodeVersion.Split('.')[0] -lt 22) { throw "Node.js 22+ is required. Found $nodeVersion." }
$functions = Join-Path $project 'functions'
if (!(Test-Path (Join-Path $functions 'index.js')) -or !(Test-Path (Join-Path $functions 'node_modules\firebase-functions'))) {
  throw 'The local Functions runtime is incomplete. Ask Codex to repair the project setup; this script will not install or download packages.'
}
$firebaseCli = 'C:\Users\manoj\Documents\Codex\2026-11-26\fr\outputs\.localtools\firebase-cli\node_modules\firebase-tools\lib\bin\firebase.js'
if (!(Test-Path -LiteralPath $firebaseCli)) { throw 'Firebase CLI is not available in the existing local tools folder. This script will not download it.' }
$env:XDG_CONFIG_HOME = Join-Path $project '.config'
Write-Host 'Starting local Hosting + Functions emulators. No packages will be downloaded.' -ForegroundColor Green
Write-Host 'Open http://127.0.0.1:5000/?localTest=1' -ForegroundColor Cyan
& node $firebaseCli emulators:start --only hosting,functions --project farma-friendly --non-interactive
exit $LASTEXITCODE
