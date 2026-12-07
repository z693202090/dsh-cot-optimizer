# Build the C++ host core with MinGW-w64 g++.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File native/build.ps1
#   powershell -ExecutionPolicy Bypass -File native/build.ps1 -Cxx "C:\path\to\g++.exe"
param(
  [string]$Cxx = $env:COT_CXX
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$bin = Join-Path $PSScriptRoot 'bin'
$tmp = Join-Path $PSScriptRoot 'tmp'
New-Item -ItemType Directory -Force -Path $bin, $tmp | Out-Null

if ([string]::IsNullOrWhiteSpace($Cxx)) {
  $command = Get-Command g++ -ErrorAction SilentlyContinue
  if ($command) { $Cxx = $command.Source }
}
if ([string]::IsNullOrWhiteSpace($Cxx) -or -not (Test-Path -LiteralPath $Cxx)) {
  throw 'g++ not found. Install MinGW-w64 or pass -Cxx <g++.exe>.'
}

# The sandboxed Windows token cannot use the default temp directory for g++.
$env:TEMP = $tmp
$env:TMP = $tmp

$output = Join-Path $bin 'cot-core.exe'
& $Cxx -std=c++17 -O2 -static -I (Join-Path $PSScriptRoot 'third_party') -o $output (Join-Path $PSScriptRoot 'src/core.cpp')
if ($LASTEXITCODE -ne 0) { throw "compiler exited with $LASTEXITCODE" }
Write-Host "built $output ($((Get-Item $output).Length) bytes)"
