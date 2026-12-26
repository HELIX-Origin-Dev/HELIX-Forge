# Migrate.ps1 — relocation: existing/portable installs and cache/appdata.
# Dot-sourced by app.ps1 after ToolState.ps1.
#
# Two kinds of migration, both ending in a junction so every existing
# reference keeps resolving:
#   1. Install dirs: a tool found at a non-target location (the original
#      C: default, a portable root such as D:\Tools\Git, or an
#      ini-declared portable.<id> path) moves to the target dir, and the
#      old location becomes a junction to it. Registry InstallLocations
#      and PATH entries pointing at the old path keep working untouched.
#   2. Cache/appdata: the C: folder's contents move to its mirror and
#      the C: folder becomes a junction, so growth lands on the mirror
#      drive (the C: floor stays intact).
# If both old and target dirs are populated, migration refuses that pair
# (uninstall/remove one first) rather than merging installs blindly.

function New-JunctionPair([string]$From, [string]$To) {
    if ($DryRun) {
        Write-Status "[dry-run] junction $From -> $To (moving any existing contents)"
        return $true
    }
    $item = Get-Item -LiteralPath $From -ErrorAction SilentlyContinue
    if ($item -and ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint)) {
        Write-Status "[OK] junction already in place: $From"
        return $true
    }
    New-Item -ItemType Directory -Path $To -Force | Out-Null
    if ($item) {
        Get-ChildItem -LiteralPath $From -Force | Move-Item -Destination $To -Force
        Remove-Item -LiteralPath $From -Recurse -Force
        Write-Status "[OK] moved existing contents $From -> $To"
    }
    New-Item -ItemType Junction -Path $From -Target $To | Out-Null
    Write-Status "[OK] junction $From -> $To"
    return $true
}

function Test-DirHasChildren([string]$Dir) {
    if (-not (Test-Path -LiteralPath $Dir)) { return $false }
    return [bool](Get-ChildItem -LiteralPath $Dir -Force -ErrorAction SilentlyContinue | Select-Object -First 1)
}

function Move-InstallDirToTarget([string]$From, [string]$To) {
    # Move one existing install dir to its target and junction back.
    if ($DryRun) {
        Write-Status "[dry-run] migrate install dir $From -> $To, then junction $From -> $To"
        return $true
    }
    $fromItem = Get-Item -LiteralPath $From -ErrorAction SilentlyContinue
    if (-not $fromItem) {
        Write-Status "[skip] no existing install at $From"
        return $true
    }
    if ($fromItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
        Write-Status "[OK] $From is already a junction (migrated)"
        return $true
    }
    if (Test-DirHasChildren $To) {
        Write-Status "[warn] both $From and target $To exist and are populated — refusing to merge; uninstall/remove one first"
        return $false
    }
    New-Item -ItemType Directory -Path (Split-Path -Parent $To) -Force | Out-Null
    if (Test-Path -LiteralPath $To) { Remove-Item -LiteralPath $To -Force }
    Move-Item -LiteralPath $From -Destination $To
    Write-Status "[OK] moved install $From -> $To"
    New-Item -ItemType Junction -Path $From -Target $To | Out-Null
    Write-Status "[OK] junction $From -> $To (old paths keep resolving)"
    return $true
}

function Get-JunctionPairs($Spec) {
    $pairs = @()
    switch ($Spec.Id) {
        'gh' {
            $pairs += @{ From=(Join-Path $env:APPDATA 'GitHub CLI'); To=(Mirror-DefaultPath (Join-Path $env:APPDATA 'GitHub CLI')) }
        }
        'node' {
            $pairs += @{ From=(Join-Path $env:APPDATA 'npm'); To=(Mirror-DefaultPath (Join-Path $env:APPDATA 'npm')) }
            $pairs += @{ From=(Join-Path $env:LOCALAPPDATA 'npm-cache'); To=(Mirror-DefaultPath (Join-Path $env:LOCALAPPDATA 'npm-cache')) }
            $pairs += @{ From=(Join-Path $env:LOCALAPPDATA 'node-gyp'); To=(Mirror-DefaultPath (Join-Path $env:LOCALAPPDATA 'node-gyp')) }
        }
        'python' {
            $pairs += @{ From=(Join-Path $env:LOCALAPPDATA 'pip\cache'); To=(Mirror-DefaultPath (Join-Path $env:LOCALAPPDATA 'pip\cache')) }
            $pairs += @{ From=(Join-Path $env:APPDATA 'Python'); To=(Mirror-DefaultPath (Join-Path $env:APPDATA 'Python')) }
        }
        'rustup' {
            $rustupHome = Ini-Value 'rustuphome'
            if (-not $rustupHome) { $rustupHome = Mirror-DefaultPath (Join-Path $HOME '.rustup') }
            $cargoHome = Ini-Value 'cargohome'
            if (-not $cargoHome) { $cargoHome = Mirror-DefaultPath (Join-Path $HOME '.cargo') }
            if ($rustupHome -ne (Join-Path $HOME '.rustup')) {
                $pairs += @{ From=(Join-Path $HOME '.rustup'); To=$rustupHome }
            }
            if ($cargoHome -ne (Join-Path $HOME '.cargo')) {
                $pairs += @{ From=(Join-Path $HOME '.cargo'); To=$cargoHome }
            }
        }
        'vscode' {
            $pairs += @{ From=(Join-Path $env:APPDATA 'Code'); To=(Mirror-DefaultPath (Join-Path $env:APPDATA 'Code')) }
            $pairs += @{ From=(Join-Path $HOME '.vscode'); To=(Mirror-DefaultPath (Join-Path $HOME '.vscode')) }
        }
    }
    return @($pairs)
}

function Get-MigrateDirPairs($Spec) {
    # Existing install-dir -> target pairs for this tool. Target itself,
    # junctions, and missing dirs are filtered out by the mover.
    $target = Get-ToolTargetDir $Spec
    $pairs = @()
    if ($Spec.Id -eq 'gitlfs') { return @($pairs) }  # lives inside Git; migrate = ensure copy, handled in Lifecycle
    if ($Spec.Id -eq 'rustup') {
        # Homes migrate home-to-home, never into each other.
        $rustupHome = Ini-Value 'rustuphome'; if (-not $rustupHome) { $rustupHome = Mirror-DefaultPath (Join-Path $HOME '.rustup') }
        $cargoHome = Ini-Value 'cargohome'; if (-not $cargoHome) { $cargoHome = Mirror-DefaultPath (Join-Path $HOME '.cargo') }
        $rustupFrom = Join-Path $HOME '.rustup'
        if ($rustupFrom.ToLowerInvariant() -ne $rustupHome.ToLowerInvariant()) { $pairs += @{ From=$rustupFrom; To=$rustupHome } }
        $cargoFrom = Join-Path $HOME '.cargo'
        if ($cargoFrom.ToLowerInvariant() -ne $cargoHome.ToLowerInvariant()) { $pairs += @{ From=$cargoFrom; To=$cargoHome } }
        return @($pairs)
    }
    if ($Spec.Id -eq 'python') {
        foreach ($dir in (Get-PythonExistingDirs)) {
            $to = Mirror-DefaultPath $dir.FullName
            if ($dir.FullName.ToLowerInvariant() -ne $to.ToLowerInvariant()) {
                $pairs += @{ From=$dir.FullName; To=$to }
            }
        }
        return @($pairs)
    }
    if ($Spec.Id -eq 'imagemagick') {
        foreach ($candidate in (Get-ToolCandidateDirs $Spec)) {
            if ($candidate.ToLowerInvariant() -eq $target.ToLowerInvariant()) { continue }
            $pairs += @{ From=$candidate; To=$target }
        }
        return @($pairs)
    }
    foreach ($candidate in (Get-ToolCandidateDirs $Spec)) {
        if ($candidate.ToLowerInvariant() -eq $target.ToLowerInvariant()) { continue }
        $pairs += @{ From=$candidate; To=$target }
    }
    return @($pairs)
}

function Invoke-PreInstallMigration($Spec) {
    # Auto-migration on install/update/repair: relocate any existing
    # install (portable root, original C: default, ini portable.<id>)
    # to the target FIRST — move + junction back — so the installer
    # then installs over the migrated target in place instead of
    # creating a duplicate beside a stranded portable copy. When both
    # locations are already populated the mover refuses to merge and
    # warns; the install still proceeds over the target.
    $pairs = @(Get-MigrateDirPairs $Spec)
    if ($pairs.Count -eq 0) { return $true }
    Write-Status "[pre-install migrate] $($Spec.Label): relocating existing install(s) to $(Get-ToolTargetDir $Spec) before installing over"
    $ok = $true
    foreach ($pair in $pairs) {
        $moved = Move-InstallDirToTarget $pair.From $pair.To
        if (-not $moved) { $ok = $false }
    }
    if (-not $ok) {
        Write-Status "[warn] pre-install migration for $($Spec.Label) had conflicts (both locations populated) — installing over the target; remove the duplicate portable copy afterwards"
    }
    return $ok
}

# Migration is only ever invoked pre-install (above); there is no
# standalone migrate entry point by design.
