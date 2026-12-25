# ToolState.ps1 — detect what is actually installed on this machine.
# Dot-sourced by app.ps1 after Tools.ps1. Sources, in order: the mirrored
# target dir's own probe, the pre-migration C: default / known portable
# locations, and the uninstall registry. Powers -List, TUI detail panes,
# and the migrate/uninstall decisions. Probes are bounded (5s); a GUI
# binary that ignores --version yields $null, never a hang.

function Get-UninstallEntries {
    $roots = @(
        'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
    )
    $entries = @()
    foreach ($root in $roots) {
        foreach ($raw in @(Get-ItemProperty -Path $root -ErrorAction SilentlyContinue)) {
            # Normalise to a fixed shape: registry entries vary in which
            # values exist, and StrictMode rejects missing properties.
            $get = {
                param($Name)
                if ($raw.PSObject.Properties.Name -contains $Name) { return $raw.$Name }
                return $null
            }
            $displayName = & $get 'DisplayName'
            if (-not $displayName) { continue }
            $entries += [pscustomobject]@{
                DisplayName          = $displayName
                DisplayVersion       = (& $get 'DisplayVersion')
                InstallLocation      = (& $get 'InstallLocation')
                UninstallString      = (& $get 'UninstallString')
                QuietUninstallString = (& $get 'QuietUninstallString')
                PSChildName          = (& $get 'PSChildName')
            }
        }
    }
    return @($entries)
}

function Find-UninstallEntry([string]$NameMatch) {
    if (-not $NameMatch) { return $null }
    $entries = Get-UninstallEntries | Where-Object { $_.DisplayName -like $NameMatch }
    if ($entries) { return $entries | Select-Object -First 1 }
    return $null
}

function Get-VsCodeProductVersion([string]$InstallDir) {
    $productJson = Join-Path $InstallDir 'resources\app\product.json'
    if (Test-Path -LiteralPath $productJson) {
        try {
            $product = Get-Content -LiteralPath $productJson -Raw | ConvertFrom-Json
            if ($product.version) { return [string]$product.version }
        } catch { }
    }
    return $null
}

function Get-ToolProbeInfo($Spec, [string]$InstallDir) {
    # Returns the version line for one candidate install dir, or $null.
    switch ($Spec.Id) {
        'git'         { return Invoke-VersionProbe (Join-Path $InstallDir 'bin\git.exe') @('--version') }
        'gitlfs'      { return Invoke-VersionProbe (Join-Path $InstallDir 'mingw64\bin\git-lfs.exe') @('version') }
        'gh'          { return Invoke-VersionProbe (Join-Path $InstallDir 'gh.exe') @('--version') }
        'node'        { return Invoke-VersionProbe (Join-Path $InstallDir 'node.exe') @('--version') }
        'python'      { return Invoke-VersionProbe (Join-Path $InstallDir 'python.exe') @('--version') }
        'imagemagick' { return Invoke-VersionProbe (Join-Path $InstallDir 'magick.exe') @('-version') }
        'rustup'      {
            # rustup.exe lives in CARGO_HOME\bin, whichever home the dir is.
            foreach ($maybe in @(
                (Join-Path $InstallDir 'bin\rustup.exe'),
                (Join-Path $InstallDir '.cargo\bin\rustup.exe'),
                (Join-Path (Split-Path -Parent $InstallDir) '.cargo\bin\rustup.exe')
            )) {
                $probe = Invoke-VersionProbe $maybe @('--version')
                if ($probe) { return $probe }
            }
            return $null
        }
        'ripgrep'     { return Invoke-VersionProbe (Join-Path $InstallDir 'rg.exe') @('--version') }
        'vscode'      { return Get-VsCodeProductVersion $InstallDir }
        default       { return $null }
    }
}

function Get-ToolCandidateDirs($Spec) {
    # Every location this tool may already live: its mirrored target,
    # the original C: default, and known portable roots. Returned
    # existing-dirs only, target first.
    $target = Get-ToolTargetDir $Spec
    $candidates = @($target)
    # Ini-declared portable/hand-moved locations come first-class: they
    # are part of detection, migration candidates, and path resolution.
    $candidates += Get-IniPortablePaths $Spec.Id
    switch ($Spec.Id) {
        'git' {
            $candidates += (Join-Path $env:ProgramFiles 'Git')
            $candidates += (Join-Path "${script:DriveLetter}:\Tools" 'Git')
        }
        'gitlfs' {
            $candidates += (Join-Path $env:ProgramFiles 'Git')
            $candidates += (Join-Path "${script:DriveLetter}:\Tools" 'Git')
        }
        'gh'         { $candidates += (Join-Path $env:ProgramFiles 'GitHub CLI') }
        'node'       { $candidates += (Join-Path $env:ProgramFiles 'nodejs') }
        'python' {
            $candidates += (Get-PythonExistingDirs | ForEach-Object { $_.FullName })
        }
        'imagemagick' {
            $candidates += (Join-Path $env:ProgramFiles 'ImageMagick-7.1.2-38-Q16-HDRI')
            $portableRoot = Join-Path "${script:DriveLetter}:\Tools" 'ImageMagick'
            if (Test-Path -LiteralPath $portableRoot) {
                $candidates += Get-ChildItem -LiteralPath $portableRoot -Directory -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName }
            }
            $pfRoot = Mirror-DefaultPath $env:ProgramFiles
            if (Test-Path -LiteralPath $pfRoot) {
                $candidates += Get-ChildItem -LiteralPath $pfRoot -Directory -ErrorAction SilentlyContinue |
                    Where-Object { $_.Name -like 'ImageMagick-*-Q16-HDRI' } | ForEach-Object { $_.FullName }
            }
        }
        'rustup' {
            $candidates += (Join-Path $HOME '.rustup')
            $candidates += (Join-Path $HOME '.cargo')
        }
        'ripgrep'    { $candidates += (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Packages\BurntSushi.ripgrep.MSVC') }
        'vscode' {
            $candidates += (Join-Path $env:ProgramFiles 'Microsoft VS Code')
            $candidates += (Join-Path $env:LOCALAPPDATA 'Programs\Microsoft VS Code')
        }
    }
    $seen = @{}
    $existing = @()
    foreach ($candidate in $candidates) {
        if (-not $candidate) { continue }
        $key = $candidate.ToLowerInvariant()
        if ($seen.ContainsKey($key)) { continue }
        $seen[$key] = $true
        if (Test-Path -LiteralPath $candidate) { $existing += $candidate }
    }
    return @($existing)
}

function Get-ToolState($Spec) {
    $target = Get-ToolTargetDir $Spec
    $candidateDirs = Get-ToolCandidateDirs $Spec
    $earlyRegistry = Find-UninstallEntry $Spec.RegistryMatch
    if ($earlyRegistry -and $earlyRegistry.InstallLocation) {
        $loc = $earlyRegistry.InstallLocation.Trim().TrimEnd('\')
        if ($loc -and ($candidateDirs.ToLowerInvariant() -notcontains $loc.ToLowerInvariant())) {
            $candidateDirs += $loc
        }
    }
    $found = @()
    foreach ($dir in $candidateDirs) {
        $isTarget = ($dir.ToLowerInvariant() -eq $target.ToLowerInvariant())
        $kind = if ($isTarget) { 'target' } else { 'other-location' }
        $found += [pscustomobject]@{
            Path    = $dir
            Kind    = $kind
            Version = Get-ToolProbeInfo $Spec $dir
        }
    }
    $registry = $earlyRegistry
    $installed = [bool]($found.Count -gt 0 -or $registry)
    $primaryVersion = $null
    if ($found) { $primaryVersion = $found[0].Version }
    if (-not $primaryVersion -and $registry -and $registry.DisplayVersion) { $primaryVersion = [string]$registry.DisplayVersion }
    return [pscustomobject]@{
        Spec        = $Spec
        TargetDir   = $target
        Found       = @($found)
        Registry    = $registry
        Installed   = $installed
        VersionLine = $primaryVersion
    }
}

# --- detection cache + background scan -------------------------------
# The TUI must never block on scans: it launches from this cache (or
# target-only details), a background job refreshes it, and an action
# waits for the fresh result only after the user presses Enter.

function Get-ToolStatesCachePath {
    return (Join-Path $script:LogDir 'tool-states.json')
}

function Save-ToolStatesCache($States) {
    $rows = @($States | ForEach-Object {
        [ordered]@{
            id           = $_.Spec.Id
            label        = $_.Spec.Label
            targetDir    = $_.TargetDir
            installed    = [bool]$_.Installed
            versionLine  = $_.VersionLine
            registryName = if ($_.Registry) { [string]$_.Registry.DisplayName } else { $null }
            found        = @($_.Found | ForEach-Object { @{ path = $_.Path; kind = $_.Kind; version = $_.Version } })
        }
    })
    $payload = [ordered]@{ scannedAt = (Get-Date).ToString('o'); tools = $rows }
    $cachePath = Get-ToolStatesCachePath
    New-Item -ItemType Directory -Path $script:LogDir -Force | Out-Null
    $payload | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $cachePath -Encoding UTF8
    return $cachePath
}

function Read-ToolStatesCache {
    $cachePath = Get-ToolStatesCachePath
    if (-not (Test-Path -LiteralPath $cachePath)) { return $null }
    try {
        $payload = Get-Content -LiteralPath $cachePath -Raw | ConvertFrom-Json
        return [pscustomobject]@{ ScannedAt = $payload.scannedAt; Tools = @($payload.tools) }
    } catch { return $null }
}

function Format-CachedStateLines($CachedTool) {
    $lines = @("Target: $($CachedTool.targetDir)")
    if ($CachedTool.installed -and $CachedTool.versionLine) { $lines += "Version (cached scan): $($CachedTool.versionLine)" }
    if (@($CachedTool.found).Count -eq 0 -and -not $CachedTool.registryName) {
        $lines += 'Status (cached scan): not detected.'
    } else {
        foreach ($item in @($CachedTool.found)) {
            $ver = if ($item.version) { " — $($item.version)" } else { '' }
            $lines += "Found ($($item.kind)): $($item.path)$ver"
        }
        if ($CachedTool.registryName) { $lines += "Registry: $($CachedTool.registryName)" }
    }
    return @($lines)
}

function Start-ToolStateScanJob([string]$ToolRoot, [string]$DriveLetterParam, [string]$InstallerDirParam, [string]$LogDirParam, [string]$ConfigPathParam) {
    if (-not (Get-Command Start-Job -ErrorAction SilentlyContinue)) { return $null }
    try {
        return Start-Job -ScriptBlock {
            param($Root, $DriveP, $InstallerP, $LogP, $ConfigP)
            $WarningPreference = 'SilentlyContinue'
            $VerbosePreference = 'SilentlyContinue'
            $DebugPreference = 'SilentlyContinue'
            $InformationPreference = 'SilentlyContinue'
            $ProgressPreference = 'SilentlyContinue'
            $DryRun = $false
            $Force = $false
            $script:ForceDownload = $false
            $modulesDir = Join-Path $Root 'modules'
            foreach ($m in @('Config.ps1', 'Process.ps1', 'Tools.ps1', 'ToolState.ps1')) {
                . (Join-Path $modulesDir $m)
            }
            Resolve-InstallToolsConfig -DriveLetterParam $DriveP -InstallerDirParam $InstallerP -LogDirParam $LogP -ConfigPathParam $ConfigP -ToolRoot $Root
            $script:ToolLogFile = ''
            $states = @(Get-ToolSpecs | ForEach-Object { Get-ToolState $_ })
            Save-ToolStatesCache $states | Out-Null
            'done'
        } -ArgumentList $ToolRoot, $DriveLetterParam, $InstallerDirParam, $LogDirParam, $ConfigPathParam
    } catch { return $null }
}

function Format-ToolStateLines($State) {
    $lines = @()
    $lines += "Target: $($State.TargetDir)"
    if ($State.Installed -and $State.VersionLine) { $lines += "Version: $($State.VersionLine)" }
    if ($State.Found.Count -eq 0 -and -not $State.Registry) {
        $lines += 'Status: not detected on this machine.'
    } else {
        foreach ($item in $State.Found) {
            $ver = if ($item.Version) { " — $($item.Version)" } else { '' }
            $lines += "Found ($($item.Kind)): $($item.Path)$ver"
        }
        if ($State.Registry) {
            $loc = $State.Registry.InstallLocation
            $lines += "Registry: $($State.Registry.DisplayName) $($State.Registry.DisplayVersion) $loc"
        }
    }
    return @($lines)
}
