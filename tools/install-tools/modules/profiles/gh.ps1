# gh.ps1 — GitHub CLI toolchain profile (see profiles/gh.md).

function Get-GhArchiveInfo {
    $asset = Get-GhReleaseAsset 'cli/cli' 'gh_*_windows_amd64.zip'
    return @{ FileName = $asset.name; Url = (Get-GhReleaseDownloadUrl 'cli/cli' $asset) }
}

function Invoke-GhPlace([string]$ArchivePath, [string]$TargetDir) {
    $expanded = Expand-PortableArchive $ArchivePath $TargetDir
    if (-not $expanded) { return $false }
    # Zip is flat (bin\gh.exe at root); registered exe is target-root gh.exe.
    $binExe = Join-Path $TargetDir 'bin\gh.exe'
    if (-not $DryRun -and (Test-Path -LiteralPath $binExe)) {
        Move-Item -LiteralPath $binExe -Destination (Join-Path $TargetDir 'gh.exe') -Force
        $binDir = Join-Path $TargetDir 'bin'
        if (-not (Get-ChildItem -LiteralPath $binDir -Force -ErrorAction SilentlyContinue)) { Remove-Item -LiteralPath $binDir -Force }
    } elseif ($DryRun) {
        Write-Status "[dry-run] move bin\gh.exe -> $TargetDir\gh.exe (flat zip layout)"
    }
    Write-Status "[OK] GitHub CLI portable placed -> $TargetDir"
    return $true
}

function Invoke-GhMigrateConfig {
    # Official: gh auth setup-git rewrites git credential helpers to
    # this gh exe. Auth itself lives in the Windows keyring + 
    # %APPDATA%\GitHub CLI config — preserved by placement, not copied.
    $ghExe = Resolve-ToolExePath (Get-ToolSpec 'gh') (Get-ToolTargetDir (Get-ToolSpec 'gh'))
    if (-not (Test-Path -LiteralPath $ghExe)) { Write-Status '[warn] gh.exe not found for auth setup-git'; return $false }
    $savedPin = $env:GIT_CONFIG_GLOBAL
    try {
        [Environment]::SetEnvironmentVariable('GIT_CONFIG_GLOBAL', $null, 'Process')
        $ok = Invoke-Checked $ghExe @('auth', 'setup-git') 'gh auth setup-git -> ~/.gitconfig'
        return [bool]$ok
    } finally {
        [Environment]::SetEnvironmentVariable('GIT_CONFIG_GLOBAL', $savedPin, 'Process')
    }
}

function Invoke-GhUninstallExtra { return $true }
