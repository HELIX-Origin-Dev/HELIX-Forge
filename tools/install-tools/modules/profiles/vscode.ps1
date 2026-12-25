# vscode.ps1 — VS Code toolchain profile (see profiles/vscode.md).

function Get-VsCodeArchiveInfo {
    return @{ FileName = 'VSCode-win32-x64.zip'; Url = 'https://update.code.visualstudio.com/latest/win32-x64-archive/stable' }
}

function Invoke-VsCodePlace([string]$ArchivePath, [string]$TargetDir) {
    # Archive layout is the commit-folder layout at root — extract in
    # place over the target, no flattening.
    $expanded = Expand-PortableArchive $ArchivePath $TargetDir
    if (-not $expanded) { return $false }
    if ($DryRun) {
        Write-Status "[dry-run] create portable-mode marker $TargetDir\data"
        return $true
    }
    New-Item -ItemType Directory -Path (Join-Path $TargetDir 'data') -Force | Out-Null
    Write-Status "[OK] VS Code portable placed -> $TargetDir (portable mode: data\ inside app dir)"
    return $true
}

function Invoke-VsCodeMigrateConfig {
    # Migrate existing profile data into portable locations (copy —
    # originals kept as backup), then apply low-memory settings.
    $targetDir = Get-ToolTargetDir (Get-ToolSpec 'vscode')
    $userDataDir = Join-Path $targetDir 'data\user-data'
    $extensionsDir = Join-Path $targetDir 'data\extensions'
    $roamingCode = Join-Path $env:APPDATA 'Code'
    $sourceExtensions = Join-Path $HOME '.vscode\extensions'

    if ($DryRun) {
        if (Test-Path -LiteralPath $roamingCode) { Write-Status "[dry-run] robocopy $roamingCode -> $userDataDir" }
        if (Test-Path -LiteralPath $sourceExtensions) { Write-Status "[dry-run] robocopy $sourceExtensions -> $extensionsDir" }
        $null = Apply-VsCodeLowMemorySettings
        return $true
    }
    $ok = $true
    if (Test-Path -LiteralPath $roamingCode) {
        New-Item -ItemType Directory -Path $userDataDir -Force | Out-Null
        $copyOut = & robocopy.exe $roamingCode $userDataDir /E 2>&1
        foreach ($copyLine in @($copyOut)) { Write-OfficialLog ([string]$copyLine) }
        if ($LASTEXITCODE -ge 8) { Write-Status '[warn] VS Code user-data copy reported robocopy errors'; $ok = $false }
        else { Write-Status "[OK] VS Code user-data migrated -> $userDataDir (originals kept)" }
    }
    if (Test-Path -LiteralPath $sourceExtensions) {
        New-Item -ItemType Directory -Path $extensionsDir -Force | Out-Null
        $copyOut = & robocopy.exe $sourceExtensions $extensionsDir /E 2>&1
        foreach ($copyLine in @($copyOut)) { Write-OfficialLog ([string]$copyLine) }
        if ($LASTEXITCODE -ge 8) { Write-Status '[warn] VS Code extensions copy reported robocopy errors'; $ok = $false }
        else { Write-Status "[OK] VS Code extensions migrated -> $extensionsDir (originals kept)" }
    }
    $settingsOk = Apply-VsCodeLowMemorySettings
    return [bool]($ok -and $settingsOk)
}

function Invoke-VsCodeUninstallExtra {
    $targetDir = Get-ToolTargetDir (Get-ToolSpec 'vscode')
    $dataDir = Join-Path $targetDir 'data'
    if (Test-Path -LiteralPath $dataDir) {
        Write-Status "[warn] VS Code portable data lives in $dataDir and is removed with the app dir — copy it aside first if you need it"
    }
    return $true
}
