# Lifecycle.ps1 — toolchain-wide actions over all profiles.
# Dot-sourced by app.ps1 after Migrate.ps1 and modules/profiles/*.ps1.
#
# Top-level actions (main menu / headless -Action):
#   Download  fetch every toolchain's portable archive to the cache
#   Install   pre-migrate existing dirs, place portable at target,
#             migrate configs officially, register + junctions
#   Migrate   relocate any existing install (any location) to the
#             portable method + official config migration/fixes
#   Update    TUI-registered installs only: fresh download + place over
#   Repair    TUI-registered installs only: cached archive placed over
#             + official config steps re-run + re-register
#   Uninstall ALL installs (TUI portable, leftover portable, MSI/Inno
#             via official uninstallers first), then dirs+registration
#   Cleanup   remove leftover portable installs NOT created by this
#             TUI; registered TUI installs are kept untouched
#
# Per-toolchain methods live in modules/profiles/<tool>.ps1:
#   Get-<Pascal>ArchiveInfo -> @{ FileName; Url }
#   Invoke-<Pascal>Place($ArchivePath, $TargetDir)
#   Invoke-<Pascal>MigrateConfig
#   Invoke-<Pascal>UninstallExtra

function Invoke-ToolJunctions($Spec) {
    foreach ($pair in (Get-JunctionPairs $Spec)) {
        $null = New-JunctionPair $pair.From $pair.To
    }
}

function Invoke-PostInstallActions($Spec) {
    Invoke-ToolJunctions $Spec
    $null = Register-PortableApp $Spec
}

function Test-PortableRegistered([string]$Id) {
    return (Test-Path (Get-PortableUninstallKeyPath $Id))
}

function Get-ProfilePascalName([string]$Id) {
    switch ($Id) {
        'git'         { return 'Git' }
        'gitlfs'      { return 'GitLfs' }
        'gh'          { return 'Gh' }
        'node'        { return 'Node' }
        'python'      { return 'Python' }
        'imagemagick' { return 'ImageMagick' }
        'rustup'      { return 'Rustup' }
        'ripgrep'     { return 'Ripgrep' }
        'vscode'      { return 'VsCode' }
        default       { return '' }
    }
}

function Invoke-ToolchainDownload($Spec) {
    $pascal = Get-ProfilePascalName $Spec.Id
    $infoFn = "Get-${pascal}ArchiveInfo"
    $info = & $infoFn
    $destination = Join-Path $script:InstallerDir $info.FileName
    Write-Status "[$($Spec.Label)] archive: $($info.FileName)"
    Save-Download $info.Url $destination
    return $destination
}

function Invoke-ToolchainPlace($Spec, [string]$ArchivePath, [bool]$MigrateDirsFirst) {
    $targetDir = Get-ToolTargetDir $Spec
    if ($MigrateDirsFirst) {
        $null = Invoke-PreInstallMigration $Spec
    }
    $pascal = Get-ProfilePascalName $Spec.Id
    $placeFn = "Invoke-${pascal}Place"
    $placed = & $placeFn $ArchivePath $targetDir
    return [bool]$placed
}

function Invoke-ToolchainConfig($Spec) {
    $pascal = Get-ProfilePascalName $Spec.Id
    $configFn = "Invoke-${pascal}MigrateConfig"
    $ok = & $configFn
    return [bool]$ok
}

function Invoke-ToolchainInstallOne($Spec, [bool]$ForceFreshDownload) {
    if ($ForceFreshDownload) {
        $previous = $script:ForceDownload
        try {
            $script:ForceDownload = $true
            $archivePath = Invoke-ToolchainDownload $Spec
        } finally { $script:ForceDownload = $previous }
    } else {
        $archivePath = Invoke-ToolchainDownload $Spec
    }
    if (-not $archivePath) { return $false }
    $placed = Invoke-ToolchainPlace $Spec $archivePath $true
    if (-not $placed) { return $false }
    $configOk = Invoke-ToolchainConfig $Spec
    Invoke-PostInstallActions $Spec
    return [bool]($placed -and $configOk)
}

function Remove-ToolDir([string]$Label, [string]$Dir) {
    if ($Dir.Length -lt 7) {
        Write-Status "[FAIL] refusing to remove suspicious path '$Dir'"
        return $false
    }
    if ($DryRun) {
        Write-Status "[dry-run] remove $Dir ($Label)"
        return $true
    }
    if (Test-Path -LiteralPath $Dir) {
        Remove-Item -LiteralPath $Dir -Recurse -Force
        Write-Status "[OK] removed $Dir"
    } else {
        Write-Status "[skip] not present: $Dir"
    }
    return $true
}

function Find-OfficialUninstallEntry($Spec) {
    $entries = @(Get-UninstallEntries | Where-Object {
        $_.DisplayName -like $Spec.RegistryMatch -and $_.PSChildName -notlike 'HelixPortable-*'
    })
    if ($entries.Count -gt 0) { return $entries[0] }
    return $null
}

function Invoke-OfficialUninstallIfPresent($Spec) {
    # Run the old installer's own uninstaller (MSI product code or
    # Inno unins000.exe) when a non-TUI installer entry is detected.
    $entry = Find-OfficialUninstallEntry $Spec
    if (-not $entry) { return $true }
    if ($entry.PSChildName -match '^\{[0-9A-Fa-f-]+\}$') {
        $logFile = Join-Path $script:LogDir "$($Spec.Id)-uninstall.log"
        return [bool](Invoke-Checked 'msiexec.exe' @('/x', $entry.PSChildName, '/qn', '/L*v', $logFile) "Official uninstall $($Spec.Label) $($entry.PSChildName)")
    }
    $state = Get-ToolState $Spec
    $dirs = @($state.TargetDir) + @($state.Found | ForEach-Object { $_.Path })
    foreach ($dir in $dirs) {
        $uninstaller = Join-Path $dir 'unins000.exe'
        if (Test-Path -LiteralPath $uninstaller) {
            return [bool](Invoke-Checked $uninstaller @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART') "Official uninstall $($Spec.Label) via $uninstaller")
        }
    }
    Write-Status "[warn] $($Spec.Label) has an installer registry entry but no runnable uninstaller found — removing files only (entry may orphan in Apps list)"
    return $true
}

function Invoke-ToolchainUninstall($Spec) {
    Write-Status "[uninstall] $($Spec.Label) ($($Spec.Id))"
    $ok = $true
    $officialOk = Invoke-OfficialUninstallIfPresent $Spec
    if (-not $officialOk) { $ok = $false }
    $pascal = Get-ProfilePascalName $Spec.Id
    $extraFn = "Invoke-${pascal}UninstallExtra"
    $extraOk = & $extraFn
    if (-not $extraOk) { $ok = $false }
    if ($Spec.Id -ne 'gitlfs') {
        $targetDir = Get-ToolTargetDir $Spec
        if (-not (Remove-ToolDir "$($Spec.Label) target" $targetDir)) { $ok = $false }
        foreach ($candidate in (Get-ToolCandidateDirs $Spec)) {
            if ($candidate.ToLowerInvariant() -eq $targetDir.ToLowerInvariant()) { continue }
            $candidateItem = Get-Item -LiteralPath $candidate -ErrorAction SilentlyContinue
            if ($candidateItem -and ($candidateItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint)) {
                Write-Status "[skip] $candidate is a junction (kept)"
                continue
            }
            if (-not (Remove-ToolDir "$($Spec.Label) leftover" $candidate)) { $ok = $false }
        }
    }
    if ($ok) { $null = Unregister-PortableApp $Spec }
    if ($ok) { Write-Status "[OK] uninstall $($Spec.Label) complete" }
    return $ok
}

function Invoke-ToolchainCleanup([string[]]$OnlyIds) {
    # Post-Install/Update/Migrate sweep: remove leftover installs and
    # artifacts NOT created by this TUI (old portable copies, stale
    # version folders, installer leftovers at registered targets).
    # Registered portable installs are kept untouched.
    Write-Status '[cleanup] removing leftover non-TUI installs/artifacts (registered installs kept)'
    $specs = @(Get-ToolSpecs)
    if ($OnlyIds -and $OnlyIds.Count -gt 0) { $specs = @($specs | Where-Object { $OnlyIds -contains $_.Id }) }
    foreach ($spec in $specs) {
        $targetDir = Get-ToolTargetDir $spec
        $targetExe = Resolve-ToolExePath $spec $targetDir
        $isRegistered = (Test-PortableRegistered $spec.Id) -and (Test-Path -LiteralPath $targetExe)
        if ($isRegistered) {
            Write-Status "[keep] $($spec.Label) is a registered TUI install at $targetDir — untouched"
            # Stale installer artifacts inside the registered target
            # (e.g. unins000.* from a superseded MSI/Inno install).
            $staleUninstallers = @(Get-ChildItem -LiteralPath $targetDir -Filter 'unins000.*' -ErrorAction SilentlyContinue)
            foreach ($staleFile in $staleUninstallers) {
                if ($DryRun) {
                    Write-Status "[dry-run] remove stale installer leftover $($staleFile.FullName)"
                } else {
                    Remove-Item -LiteralPath $staleFile.FullName -Force
                    Write-Status "[OK] removed stale installer leftover $($staleFile.FullName)"
                }
            }
        }
        if ($spec.Id -eq 'rustup') {
            $null = Invoke-RustupMigrateConfig
            continue
        }
        foreach ($candidate in (Get-ToolCandidateDirs $spec)) {
            if ($candidate.ToLowerInvariant() -eq $targetDir.ToLowerInvariant()) { continue }
            $candidateItem = Get-Item -LiteralPath $candidate -ErrorAction SilentlyContinue
            if (-not $candidateItem) { continue }
            if ($candidateItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
                Write-Status "[skip] $candidate is a junction (kept)"
                continue
            }
            $probe = Get-ToolProbeInfo $spec $candidate
            if (-not $probe) {
                Write-Status "[skip] $candidate has no working $($spec.Label) exe — not a portable leftover"
                continue
            }
            Write-Status "[cleanup] leftover $($spec.Label) install at $candidate ($probe) — removing"
            if (-not $isRegistered) {
                $null = Invoke-OfficialUninstallIfPresent $spec
            } else {
                Write-Status "[warn] $($spec.Label) also has a non-TUI installer entry; removing leftover files only (its entry may orphan — portable registration at target is authoritative)"
            }
            $null = Remove-ToolDir "$($spec.Label) leftover" $candidate
        }
        if (-not $isRegistered) {
            Write-Status "[skip] $($spec.Label): no registered TUI install to keep; leftovers above removed"
        }
    }
    Write-Status '[OK] cleanup complete'
    return $true
}

function Invoke-ToolchainAction([string]$ActionName, [string[]]$OnlyIds = @()) {
    if ($ActionName -eq 'Cleanup') {
        return [bool](Invoke-ToolchainCleanup $OnlyIds)
    }
    $specs = @(Get-ToolSpecs)
    if ($OnlyIds -and $OnlyIds.Count -gt 0) { $specs = @($specs | Where-Object { $OnlyIds -contains $_.Id }) }
    $failures = @()
    foreach ($spec in $specs) {
        Write-Status "[$($ActionName.ToLower())] $($spec.Label) ($($spec.Id))"
        try {
            $ok = $true
            switch ($ActionName) {
                'Download' {
                    $downloaded = Invoke-ToolchainDownload $spec
                    $ok = [bool]$downloaded
                }
                'Install' {
                    $ok = Invoke-ToolchainInstallOne $spec $false
                }
                'Migrate' {
                    $dirOk = $true
                    if ($spec.Id -ne 'gitlfs') {
                        foreach ($pair in @(Get-MigrateDirPairs $spec)) {
                            $moved = Move-InstallDirToTarget $pair.From $pair.To
                            if (-not $moved) { $dirOk = $false }
                        }
                    }
                    $archivePath = Invoke-ToolchainDownload $spec
                    if (-not $archivePath) { $ok = $false }
                    else {
                        $placed = Invoke-ToolchainPlace $spec $archivePath $false
                        $configOk = Invoke-ToolchainConfig $spec
                        Invoke-PostInstallActions $spec
                        $ok = [bool]($dirOk -and $placed -and $configOk)
                    }
                }
                'Update' {
                    if (-not (Test-PortableRegistered $spec.Id)) {
                        Write-Status "[skip] $($spec.Label): no TUI-registered install — Update only refreshes installs made by this TUI (use Install/Migrate)"
                        continue
                    }
                    $ok = Invoke-ToolchainInstallOne $spec $true
                }
                'Repair' {
                    if (-not (Test-PortableRegistered $spec.Id)) {
                        Write-Status "[skip] $($spec.Label): no TUI-registered install — Repair only fixes installs made by this TUI (use Install/Migrate)"
                        continue
                    }
                    $ok = Invoke-ToolchainInstallOne $spec $false
                }
                'Uninstall' {
                    $ok = Invoke-ToolchainUninstall $spec
                }
                default { throw "Unknown action '$ActionName' (valid: Download, Install, Migrate, Update, Repair, Uninstall, Cleanup)" }
            }
            if (-not $ok) { $failures += $spec.Id }
        } catch {
            Write-Status "[FAIL] $($spec.Label) $ActionName : $($_.Exception.Message)"
            $failures += $spec.Id
        }
    }
    if ($failures.Count -gt 0) {
        Write-Status "FAILED toolchains: $($failures -join ', ')"
        return $false
    }
    Write-Status "All toolchains: $ActionName complete."
    return $true
}
