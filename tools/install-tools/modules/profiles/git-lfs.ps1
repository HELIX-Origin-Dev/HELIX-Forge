# git-lfs.ps1 — Git LFS toolchain profile (see profiles/git-lfs.md).

function Get-GitLfsArchiveInfo {
    $asset = Get-GhReleaseAsset 'git-lfs/git-lfs' 'git-lfs-windows-amd64-*.zip'
    return @{ FileName = $asset.name; Url = (Get-GhReleaseDownloadUrl 'git-lfs/git-lfs' $asset) }
}

function Invoke-GitLfsPlace([string]$ArchivePath, [string]$TargetDir) {
    if ($DryRun) {
        Write-Status "[dry-run] copy git-lfs.exe -> $(Join-Path $TargetDir 'mingw64\bin\git-lfs.exe') and $(Join-Path $TargetDir 'mingw64\libexec\git-core\git-lfs.exe')"
        return $true
    }
    $targetBin = Join-Path $TargetDir 'mingw64\bin\git-lfs.exe'
    $targetExec = Join-Path $TargetDir 'mingw64\libexec\git-core\git-lfs.exe'
    $extractDir = Join-Path $script:InstallerDir 'git-lfs-extract'
    Expand-Archive -LiteralPath $ArchivePath -DestinationPath $extractDir -Force
    $exe = Get-ChildItem -LiteralPath $extractDir -Recurse -Filter 'git-lfs.exe' | Select-Object -First 1
    if (-not $exe) { throw 'git-lfs.exe not found in downloaded zip' }
    New-Item -ItemType Directory -Path (Split-Path -Parent $targetBin) -Force | Out-Null
    Copy-Item -LiteralPath $exe.FullName -Destination $targetBin -Force
    New-Item -ItemType Directory -Path (Split-Path -Parent $targetExec) -Force | Out-Null
    Copy-Item -LiteralPath $exe.FullName -Destination $targetExec -Force
    Write-Status "[OK] Git LFS placed -> $TargetDir"
    return $true
}

function Invoke-GitLfsMigrateConfig {
    $gitExe = Resolve-ToolExePath (Get-ToolSpec 'git') (Get-ToolTargetDir (Get-ToolSpec 'git'))
    if (-not (Test-Path -LiteralPath $gitExe)) { Write-Status '[warn] git.exe not found for git lfs install'; return $false }
    $savedPin = $env:GIT_CONFIG_GLOBAL
    try {
        [Environment]::SetEnvironmentVariable('GIT_CONFIG_GLOBAL', $null, 'Process')
        $ok = Invoke-Checked $gitExe @('lfs', 'install') 'git lfs install (global)'
        return [bool]$ok
    } finally {
        [Environment]::SetEnvironmentVariable('GIT_CONFIG_GLOBAL', $savedPin, 'Process')
    }
}

function Invoke-GitLfsUninstallExtra {
    $gitTarget = Get-ToolTargetDir (Get-ToolSpec 'gitlfs')
    $ok = $true
    foreach ($copyPath in @(
        (Join-Path $gitTarget 'mingw64\bin\git-lfs.exe'),
        (Join-Path $gitTarget 'mingw64\libexec\git-core\git-lfs.exe')
    )) {
        if ($DryRun) {
            Write-Status "[dry-run] remove $copyPath"
        } elseif (Test-Path -LiteralPath $copyPath) {
            Remove-Item -LiteralPath $copyPath -Force
            Write-Status "[OK] removed $copyPath"
        }
    }
    $gitExe = Join-Path $gitTarget 'bin\git.exe'
    if (Test-Path -LiteralPath $gitExe) {
        $savedPin = $env:GIT_CONFIG_GLOBAL
        try {
            [Environment]::SetEnvironmentVariable('GIT_CONFIG_GLOBAL', $null, 'Process')
            $lfsOffOk = Invoke-Checked $gitExe @('lfs', 'uninstall') 'git lfs uninstall (global)'
            if (-not $lfsOffOk) { Write-Status '[warn] git lfs uninstall reported errors (filters may remain)' }
        } finally {
            [Environment]::SetEnvironmentVariable('GIT_CONFIG_GLOBAL', $savedPin, 'Process')
        }
    }
    return $ok
}
