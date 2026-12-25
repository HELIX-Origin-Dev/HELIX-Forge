# git.ps1 — Git toolchain profile (see profiles/git.md for the proven manual method).

function Get-GitArchiveInfo {
    $asset = Get-GhReleaseAsset 'git-for-windows/git' 'PortableGit-*-64-bit.7z.exe'
    return @{ FileName = $asset.name; Url = (Get-GhReleaseDownloadUrl 'git-for-windows/git' $asset) }
}

function Invoke-GitPlace([string]$ArchivePath, [string]$TargetDir) {
    $expanded = Expand-PortableArchive $ArchivePath $TargetDir
    if ($expanded) { Write-Status "[OK] PortableGit placed -> $TargetDir" }
    return $expanded
}

function Invoke-GitMigrateConfig {
    # Migrate every value from the legacy pinned global config (if any)
    # into ~/.gitconfig via official `git config --global`, with
    # GIT_CONFIG_GLOBAL cleared so writes land in the correct file.
    $gitExe = Resolve-ToolExePath (Get-ToolSpec 'git') (Get-ToolTargetDir (Get-ToolSpec 'git'))
    if (-not (Test-Path -LiteralPath $gitExe)) { Write-Status '[warn] git.exe not found for config migration'; return $false }
    $sourceConfig = $null
    if ($env:GIT_CONFIG_GLOBAL -and (Test-Path -LiteralPath $env:GIT_CONFIG_GLOBAL)) { $sourceConfig = $env:GIT_CONFIG_GLOBAL }
    else {
        $legacy = Join-Path "${script:DriveLetter}:\Tools\Git\data" 'gitconfig'
        if (Test-Path -LiteralPath $legacy) { $sourceConfig = $legacy }
    }
    if (-not $sourceConfig) {
        Write-Status '[skip] no legacy git global config found to migrate'
        return $true
    }
    $savedPin = $env:GIT_CONFIG_GLOBAL
    try {
        [Environment]::SetEnvironmentVariable('GIT_CONFIG_GLOBAL', $null, 'Process')
        $entries = @(& $gitExe config --file $sourceConfig --list 2>$null)
        foreach ($entry in $entries) {
            $eqIndex = $entry.IndexOf('=')
            if ($eqIndex -lt 1) { continue }
            $key = $entry.Substring(0, $eqIndex).Trim()
            $value = $entry.Substring($eqIndex + 1).Trim()
            if ($key -like 'credential.*' -or $key -like 'filter.lfs.*') { continue }
            if ($key -eq 'core.excludesfile') {
                $srcIgnore = $value -replace '/', '\'
                if (Test-Path -LiteralPath $srcIgnore) {
                    $destIgnore = Join-Path $HOME '.gitignore_global'
                    Copy-Item -LiteralPath $srcIgnore -Destination $destIgnore -Force
                    $value = $destIgnore -replace '\\', '/'
                }
            }
            if ($key -eq 'safe.directory') {
                $existing = @(& $gitExe config --global --get-all safe.directory 2>$null)
                if ($existing -notcontains $value) {
                    $null = Invoke-Checked $gitExe @('config', '--global', '--add', $key, $value) "git config --global --add $key"
                }
                continue
            }
            $null = Invoke-Checked $gitExe @('config', '--global', $key, $value) "git config --global $key"
        }
        Write-Status "[OK] git global config migrated -> ~/.gitconfig (source: $sourceConfig)"
        return $true
    } finally {
        [Environment]::SetEnvironmentVariable('GIT_CONFIG_GLOBAL', $savedPin, 'Process')
    }
}

function Invoke-GitUninstallExtra { return $true }
