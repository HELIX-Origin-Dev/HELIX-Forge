# Config.ps1 — ini configuration and path mirroring for install-tools.
# Dot-sourced by app.ps1. Globals set here: $DriveLetter, $InstallerDir,
# $LogDir, $ConfigIni (hashtable), $DryRun, $Force, $ForceDownload, $Yes.

function Read-InstallToolsIni([string]$Path) {
    $values = @{}
    if ($Path -and (Test-Path -LiteralPath $Path)) {
        foreach ($line in Get-Content -LiteralPath $Path) {
            $trimmed = $line.Trim()
            if (-not $trimmed -or $trimmed.StartsWith('#') -or $trimmed.StartsWith(';') -or $trimmed.StartsWith('[')) { continue }
            $eq = $trimmed.IndexOf('=')
            if ($eq -gt 0) {
                # Key case preserved: vscode.* keys carry camelCase
                # setting names (telemetry.telemetryLevel) verbatim.
                $values[$trimmed.Substring(0, $eq).Trim()] = $trimmed.Substring($eq + 1).Trim()
            }
        }
    }
    return $values
}

function Ini-Value([string]$Key) {
    # Case-insensitive lookup over case-preserved keys.
    foreach ($existing in $script:ConfigIni.Keys) {
        if ($existing.Equals($Key, [StringComparison]::OrdinalIgnoreCase)) { return $script:ConfigIni[$existing] }
    }
    return ''
}

function Get-IniKeysWithPrefix([string]$Prefix) {
    return @($script:ConfigIni.Keys | Where-Object { $_.StartsWith($Prefix, [StringComparison]::OrdinalIgnoreCase) })
}

# Per-tool path overrides from the ini — the user-changeable surface.
# target.<id>    absolute install target (wins over the mirrored default)
# portable.<id>  comma-separated extra locations the tool may already
#                live in (portable installs, hand-moved installs)
# rustuphome / cargohome  explicit rustup/cargo homes (install section)
function Get-IniTargetOverride([string]$Id) {
    return Ini-Value "target.$Id"
}

function Get-IniPortablePaths([string]$Id) {
    $raw = Ini-Value "portable.$Id"
    if (-not $raw) { return @() }
    return @($raw.Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ })
}

function Mirror-DefaultPath([string]$DefaultPath) {
    if ($DefaultPath.Length -lt 2 -or $DefaultPath[1] -ne ':') { return $DefaultPath }
    return "${script:DriveLetter}:" + $DefaultPath.Substring(2)
}

function Resolve-InstallToolsConfig {
    param(
        [string]$DriveLetterParam,
        [string]$InstallerDirParam,
        [string]$LogDirParam,
        [string]$ConfigPathParam,
        [string]$ToolRoot
    )
    if (-not $ConfigPathParam) { $ConfigPathParam = Join-Path $ToolRoot 'config\app.ini' }
    $script:ConfigIni = Read-InstallToolsIni $ConfigPathParam

    # Precedence: explicit param > ini > default. The default drive is
    # the drive this tool lives on (mirrors the C: defaults onto it).
    $script:DriveLetter = $DriveLetterParam
    if (-not $script:DriveLetter) { $script:DriveLetter = Ini-Value 'drive' }
    if (-not $script:DriveLetter) { $script:DriveLetter = $ToolRoot.Substring(0, 1) }

    $script:InstallerDir = $InstallerDirParam
    if (-not $script:InstallerDir) { $script:InstallerDir = Ini-Value 'installerdir' }
    if (-not $script:InstallerDir) { $script:InstallerDir = Join-Path "${script:DriveLetter}:\Tools" 'installers' }

    $script:LogDir = $LogDirParam
    if (-not $script:LogDir) { $script:LogDir = Ini-Value 'logdir' }
    if ($script:LogDir) { $script:LogDir = $script:LogDir.Replace('{InstallerDir}', $script:InstallerDir) }
    if (-not $script:LogDir) { $script:LogDir = Join-Path $script:InstallerDir 'logs' }

    if (-not $DryRun) {
        New-Item -ItemType Directory -Path $script:LogDir -Force | Out-Null
        New-Item -ItemType Directory -Path $script:InstallerDir -Force | Out-Null
    }
}

function Test-ToolElevated {
    try {
        $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
        $principal = New-Object Security.Principal.WindowsPrincipal $identity
        return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    } catch { return $false }
}
