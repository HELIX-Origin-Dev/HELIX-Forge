<#
.SYNOPSIS
    Thin forwarder to the modular DevBox tool manager.

.DESCRIPTION
    The implementation now lives in tools\install-tools\ (app.ps1 entry,
    modules\ for config/process/tools/state/migrate/lifecycle, vendored
    HelixTui\, config\app.ini for every user-changeable path). This
    wrapper keeps the old documented path working: it forwards the same
    parameters and nothing else. Run tools\install-tools\app.ps1 (or
    app.cmd) directly for the TUI.
#>
[CmdletBinding()]
param(
    [switch]$List,
    [switch]$ScanCache,
    [switch]$Json,
    [string[]]$Tool = @(),
    [ValidateSet('Download', 'Install', 'Migrate', 'Update', 'Repair', 'Uninstall', 'Cleanup')]
    [string]$Action = 'Install',
    [switch]$DryRun,
    [switch]$Force,
    [switch]$Yes,
    [string]$DriveLetter = '',
    [string]$InstallerDir = '',
    [string]$LogDir = '',
    [string]$ConfigPath = ''
)

$appPath = Join-Path (Join-Path (Split-Path -Parent $PSScriptRoot) 'tools\install-tools') 'app.ps1'
if (-not (Test-Path -LiteralPath $appPath)) { throw "install-tools app missing: $appPath" }

& $appPath -List:$List -ScanCache:$ScanCache -Json:$Json -Tool $Tool -Action $Action -DryRun:$DryRun -Force:$Force -Yes:$Yes -DriveLetter $DriveLetter -InstallerDir $InstallerDir -LogDir $LogDir -ConfigPath $ConfigPath
exit $LASTEXITCODE
