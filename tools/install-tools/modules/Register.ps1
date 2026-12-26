# Register.ps1 — registration for portable installs.
# Dot-sourced by app.ps1. Portable ZIPs are simply placed at the
# target dir; "registered correctly" means the same surfaces an
# installer would touch, written per-user (no admin):
#   HKCU\...\Uninstall\HelixPortable-<id>   (Apps & features entry,
#                                            UninstallString -> this tool)
#   HKCU\...\App Paths\<exe>                (default value = exe path)
#   User PATH                                (target bin dirs appended)
# Uninstall removes exactly these registrations plus the target dir.

function Get-ToolExeLeafName($Spec) {
    switch ($Spec.Id) {
        'git'         { return 'git.exe' }
        'gitlfs'      { return 'git-lfs.exe' }
        'gh'          { return 'gh.exe' }
        'node'        { return 'node.exe' }
        'python'      { return 'python.exe' }
        'imagemagick' { return 'magick.exe' }
        'rustup'      { return 'rustup.exe' }
        'ripgrep'     { return 'rg.exe' }
        'vscode'      { return 'Code.exe' }
        default       { return '' }
    }
}

function Get-ToolExeCandidatePaths($Spec, [string]$TargetDir) {
    switch ($Spec.Id) {
        'git'         { return @((Join-Path $TargetDir 'bin\git.exe'), (Join-Path $TargetDir 'cmd\git.exe')) }
        'gitlfs'      { return @((Join-Path $TargetDir 'mingw64\bin\git-lfs.exe')) }
        'gh'          { return @((Join-Path $TargetDir 'gh.exe'), (Join-Path $TargetDir 'bin\gh.exe')) }
        'node'        { return @((Join-Path $TargetDir 'node.exe')) }
        'python'      { return @((Join-Path $TargetDir 'python.exe')) }
        'imagemagick' { return @((Join-Path $TargetDir 'magick.exe')) }
        'rustup'      {
            $cargoHome = Ini-Value 'cargohome'
            if (-not $cargoHome) { $cargoHome = Mirror-DefaultPath (Join-Path $HOME '.cargo') }
            return @((Join-Path $cargoHome 'bin\rustup.exe'))
        }
        'ripgrep'     { return @((Join-Path $TargetDir 'rg.exe')) }
        'vscode'      { return @((Join-Path $TargetDir 'Code.exe')) }
        default       { return @() }
    }
}

function Resolve-ToolExePath($Spec, [string]$TargetDir) {
    $candidates = @(Get-ToolExeCandidatePaths $Spec $TargetDir)
    foreach ($candidate in $candidates) {
        if (Test-Path -LiteralPath $candidate) { return $candidate }
    }
    if ($candidates.Count -gt 0) { return $candidates[0] }
    return ''
}

function Get-ToolPathDirs($Spec, [string]$TargetDir) {
    switch ($Spec.Id) {
        'git'         { return @((Join-Path $TargetDir 'cmd'), (Join-Path $TargetDir 'mingw64\bin'), (Join-Path $TargetDir 'usr\bin')) }
        'gitlfs'      { return @() }
        'gh' {
            $exe = Resolve-ToolExePath $Spec $TargetDir
            if ($exe) { return @((Split-Path -Parent $exe)) }
            return @($TargetDir)
        }
        'node'        { return @($TargetDir) }
        'python'      { return @($TargetDir, (Join-Path $TargetDir 'Scripts')) }
        'imagemagick' { return @($TargetDir) }
        'rustup' {
            $cargoHome = Ini-Value 'cargohome'
            if (-not $cargoHome) { $cargoHome = Mirror-DefaultPath (Join-Path $HOME '.cargo') }
            return @((Join-Path $cargoHome 'bin'))
        }
        'ripgrep'     { return @($TargetDir) }
        'vscode'      { return @((Join-Path $TargetDir 'bin')) }
        default       { return @() }
    }
}

function Split-UserPathEntries([string]$PathValue) {
    if (-not $PathValue) { return @() }
    return @($PathValue.Split(';') | ForEach-Object { $_.Trim() } | Where-Object { $_ })
}

function Add-UserPathEntries([string[]]$Dirs) {
    $newDirs = @($Dirs | Where-Object { $_ } | ForEach-Object { $_.TrimEnd('\') })
    if ($newDirs.Count -eq 0) { return }
    if ($DryRun) {
        foreach ($dir in $newDirs) { Write-Status "[dry-run] user PATH += $dir" }
        return
    }
    $entries = Split-UserPathEntries ([Environment]::GetEnvironmentVariable('Path', 'User'))
    foreach ($dir in $newDirs) {
        if ($entries -notcontains $dir) {
            $entries += $dir
            Write-Status "[OK] user PATH += $dir"
        }
        $sessionEntries = Split-UserPathEntries $env:Path
        if ($sessionEntries -notcontains $dir) { $env:Path = (@($sessionEntries) + $dir) -join ';' }
    }
    [Environment]::SetEnvironmentVariable('Path', ($entries -join ';'), 'User')
}

function Remove-UserPathEntries([string[]]$Dirs) {
    $removeDirs = @($Dirs | Where-Object { $_ } | ForEach-Object { $_.TrimEnd('\').ToLowerInvariant() })
    if ($removeDirs.Count -eq 0) { return }
    if ($DryRun) {
        foreach ($dir in $Dirs) { Write-Status "[dry-run] user PATH -= $dir" }
        return
    }
    $entries = @(Split-UserPathEntries ([Environment]::GetEnvironmentVariable('Path', 'User')) |
        Where-Object { $removeDirs -notcontains $_.TrimEnd('\').ToLowerInvariant() })
    [Environment]::SetEnvironmentVariable('Path', ($entries -join ';'), 'User')
    $sessionEntries = @(Split-UserPathEntries $env:Path |
        Where-Object { $removeDirs -notcontains $_.TrimEnd('\').ToLowerInvariant() })
    $env:Path = $sessionEntries -join ';'
    Write-Status '[OK] user PATH entries removed for this tool'
}

function Get-PortableUninstallKeyPath([string]$Id) {
    return "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\HelixPortable-$Id"
}

function Get-AppPathsKeyPath([string]$ExeLeaf) {
    $appName = [IO.Path]::GetFileNameWithoutExtension($ExeLeaf)
    return "HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths\$appName"
}

function Register-PortableApp($Spec) {
    $targetDir = Get-ToolTargetDir $Spec
    $exePath = Resolve-ToolExePath $Spec $targetDir
    $exeDir = if ($exePath) { Split-Path -Parent $exePath } else { $targetDir }
    $versionProbe = Get-ToolProbeInfo $Spec $targetDir
    $displayVersion = 'portable'
    if ($versionProbe -and $versionProbe -match '(\d+\.\d+\.\d+)') { $displayVersion = $matches[1] }
    $uninstallKey = Get-PortableUninstallKeyPath $Spec.Id
    $appPathsKey = Get-AppPathsKeyPath (Get-ToolExeLeafName $Spec)
    $pwshExe = (Get-Process -Id $PID).Path
    if (-not $pwshExe) { $pwshExe = 'pwsh.exe' }
    $toolRoot = $script:ToolRoot
    if (-not $toolRoot) { $toolRoot = Split-Path -Parent $PSScriptRoot }
    $appPath = Join-Path $toolRoot 'app.ps1'
    $uninstallString = "`"$pwshExe`" -NoProfile -ExecutionPolicy Bypass -File `"$appPath`" -Tool $($Spec.Id) -Action Uninstall -Yes"

    if ($DryRun) {
        Write-Status "[dry-run] register $uninstallKey (DisplayName=$($Spec.Label) (Portable), DisplayVersion=$displayVersion, InstallLocation=$targetDir, DisplayIcon=$exePath, UninstallString=$uninstallString)"
        Write-Status "[dry-run] register $appPathsKey ((Default)=$exePath, Path=$exeDir)"
        Add-UserPathEntries (Get-ToolPathDirs $Spec $targetDir)
        return $true
    }
    New-Item -Path $uninstallKey -Force | Out-Null
    Set-ItemProperty -Path $uninstallKey -Name DisplayName -Value "$($Spec.Label) (Portable)" -Type String
    Set-ItemProperty -Path $uninstallKey -Name DisplayVersion -Value $displayVersion -Type String
    Set-ItemProperty -Path $uninstallKey -Name Publisher -Value 'HELIX Origin' -Type String
    Set-ItemProperty -Path $uninstallKey -Name InstallLocation -Value $targetDir -Type String
    Set-ItemProperty -Path $uninstallKey -Name DisplayIcon -Value $exePath -Type String
    Set-ItemProperty -Path $uninstallKey -Name UninstallString -Value $uninstallString -Type String
    Set-ItemProperty -Path $uninstallKey -Name NoModify -Value 1 -Type DWord
    Set-ItemProperty -Path $uninstallKey -Name NoRepair -Value 1 -Type DWord
    New-Item -Path $appPathsKey -Force | Out-Null
    Set-ItemProperty -Path $appPathsKey -Name '(Default)' -Value $exePath -Type String
    Set-ItemProperty -Path $appPathsKey -Name Path -Value $exeDir -Type String
    Write-Status "[OK] registered $($Spec.Label) (portable) v$displayVersion -> $exePath"
    Add-UserPathEntries (Get-ToolPathDirs $Spec $targetDir)
    return $true
}

function Unregister-PortableApp($Spec) {
    $targetDir = Get-ToolTargetDir $Spec
    $uninstallKey = Get-PortableUninstallKeyPath $Spec.Id
    $appPathsKey = Get-AppPathsKeyPath (Get-ToolExeLeafName $Spec)
    if ($DryRun) {
        Write-Status "[dry-run] unregister $uninstallKey and $appPathsKey"
        Remove-UserPathEntries (Get-ToolPathDirs $Spec $targetDir)
        return $true
    }
    if (Test-Path $uninstallKey) { Remove-Item -Path $uninstallKey -Recurse -Force }
    if (Test-Path $appPathsKey) { Remove-Item -Path $appPathsKey -Recurse -Force }
    Write-Status "[OK] unregistered $($Spec.Label) (portable)"
    Remove-UserPathEntries (Get-ToolPathDirs $Spec $targetDir)
    return $true
}
