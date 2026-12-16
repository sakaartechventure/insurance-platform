# Use the installed workspace runtime in the current PowerShell process.
$version = (Get-Content -LiteralPath (Join-Path $PSScriptRoot '../.node-version') -Raw).Trim()
$runtime = Join-Path $PSScriptRoot "../node_modules/.phase01-tools/node-v$version-win-x64"
if (!(Test-Path -LiteralPath (Join-Path $runtime 'node.exe')) -or
    !(Test-Path -LiteralPath (Join-Path $runtime 'pnpm.cmd'))) {
    throw "The project-local Node.js and pnpm runtime is unavailable at $runtime"
}
$runtime = (Resolve-Path -LiteralPath $runtime).Path
if (($env:Path -split ';')[0] -ne $runtime) {
    $env:Path = "$runtime;$env:Path"
}
