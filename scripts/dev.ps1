param([string]$Task = 'test')
$ErrorActionPreference = 'Stop'
$taskProject = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $taskProject
$taskLocalNode = Get-ChildItem -LiteralPath (Join-Path $taskProject '.tools') -Directory -Filter 'node-*-win-x64' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($taskLocalNode) { $env:PATH = $taskLocalNode.FullName + ';' + $env:PATH }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Install Node.js 22 or later.' }
& npm.cmd run $Task
exit $LASTEXITCODE
