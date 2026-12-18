<#
.SYNOPSIS
    PowerShell framework entrypoint for helix-test-lab modular test suites.
#>
[CmdletBinding()]
param(
  [string]$Root = (Get-Location).Path,
  [ValidateSet('powershell', 'pwsh')][string]$Shell = 'pwsh',
  [string]$Only = '',
  [switch]$List
)

$entry = Join-Path $PSScriptRoot 'test.mjs'
$argsList = @($entry, '--root', $Root, '--shell', $Shell)
if ($Only) { $argsList += @('--only', $Only) }
if ($List) { $argsList += '--list' }

& node @argsList
exit $LASTEXITCODE
