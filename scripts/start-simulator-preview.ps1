param(
  [string]$SimulatorRoot = 'D:/insurance-research',
  [string]$DatasetDirectory = (Join-Path $PSScriptRoot '../.docker-data/simulator-003-e')
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'use-local-runtime.ps1')
$platform = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$node = (Get-Command node).Source
$logs = Join-Path $platform 'test-results/marketplace-003-e'
New-Item -ItemType Directory -Path $logs -Force | Out-Null
function Start-PreviewProcess($Port, $Name, $Directory, $Arguments) {
  $listener = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue
  if ($listener) {
    Write-Host "$Name port $Port is already listening. Existing process preserved."
    return
  }
  Start-Process -FilePath $node -ArgumentList $Arguments -WorkingDirectory $Directory -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $logs "$Name.log") -RedirectStandardError (Join-Path $logs "$Name-error.log")
}

if (!(Test-Path (Join-Path $platform 'apps/website/.next/marketplace-003-e/BUILD_ID'))) {
  throw 'Build the isolated website preview with COVERLANE_PREVIEW_BUILD=003-e first.'
}
$env:NODE_ENV = 'development'
Start-PreviewProcess 4010 'simulator' (Resolve-Path $SimulatorRoot).Path @('src/server.ts', '--host', '127.0.0.1', '--port', '4010')
$env:PROVIDER_ENVIRONMENT = 'MOCK'
$env:API_PORT = '4104'
$env:API_HOST = '127.0.0.1'
$env:MARKETPLACE_ORGANIZATION_CODE = 'h3-003a003a'
$env:MARKETPLACE_INSURER_IDENTIFIERS = 'marketplace-003a003a-brindle,marketplace-003a003a-lantern'
$env:CUSTOMER_DRAFT_FORM_KEY = 'motor_plan'
$env:CUSTOMER_BROWSER_ORIGIN = 'http://127.0.0.1:3104'
$env:INSURANCE_SIMULATOR_ORIGIN = 'http://127.0.0.1:4010'
$env:INSURANCE_SIMULATOR_DATA = (Resolve-Path $DatasetDirectory).Path
Start-PreviewProcess 4104 'api' (Join-Path $platform 'apps/api') @('--env-file=../../.env', 'dist/main.js')
$env:NODE_ENV = 'production'
$env:COVERLANE_PREVIEW_BUILD = '003-e'
$env:MARKETPLACE_API_URL = 'http://127.0.0.1:4104'
Start-PreviewProcess 3104 'website' (Join-Path $platform 'apps/website') @('node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', '3104')
