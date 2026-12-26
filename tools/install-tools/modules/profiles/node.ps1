# node.ps1 — Node.js LTS toolchain profile (see profiles/node.md).

function Get-NodeArchiveInfo {
    $index = Invoke-RestMethod -Uri 'https://nodejs.org/dist/index.json'
    $lts = $index | Where-Object { $_.lts } | Select-Object -First 1
    if (-not $lts) { throw 'No LTS release in nodejs.org dist index' }
    $fileName = "node-$($lts.version)-win-x64.zip"
    return @{ FileName = $fileName; Url = "https://nodejs.org/dist/$($lts.version)/$fileName"; Version = $lts.version }
}

function Invoke-NodePlace([string]$ArchivePath, [string]$TargetDir) {
    $topFolder = [IO.Path]::GetFileNameWithoutExtension((Split-Path -Leaf $ArchivePath))
    $expanded = Expand-PortableArchive $ArchivePath $TargetDir $topFolder
    if ($expanded) { Write-Status "[OK] Node portable placed -> $TargetDir" }
    return $expanded
}

function Invoke-NodeMigrateConfig {
    # Official user config is ~/.npmrc. On this box the auth-bearing
    # file lived at <Drive>:\Users\<user>\.npmrc while the ACTIVE
    # $HOME\.npmrc lacked auth. Migrate the auth-bearing file over
    # the active path (backup first); never print token values.
    $activeNpmrc = Join-Path $HOME '.npmrc'
    $candidates = @(
        (Join-Path "${script:DriveLetter}:\Users\$env:USERNAME" '.npmrc'),
        $activeNpmrc
    )
    $sourceNpmrc = $null
    foreach ($candidate in $candidates) {
        if ($candidate -eq $activeNpmrc) { continue }
        if ((Test-Path -LiteralPath $candidate) -and (Select-String -LiteralPath $candidate -Pattern '_authToken' -Quiet)) {
            $sourceNpmrc = $candidate
            break
        }
    }
    if (-not $sourceNpmrc) {
        Write-Status '[skip] no auth-bearing .npmrc found off the active path; ~/.npmrc untouched'
        return $true
    }
    $activeHasAuth = (Test-Path -LiteralPath $activeNpmrc) -and (Select-String -LiteralPath $activeNpmrc -Pattern '_authToken' -Quiet)
    if ($activeHasAuth) {
        Write-Status '[OK] active ~/.npmrc already carries auth — nothing to migrate'
        return $true
    }
    if (Test-Path -LiteralPath $activeNpmrc) {
        Copy-Item -LiteralPath $activeNpmrc -Destination "$activeNpmrc.backup" -Force
        Write-Status "[OK] backed up active .npmrc -> $activeNpmrc.backup"
    }
    if ($DryRun) {
        Write-Status "[dry-run] copy auth .npmrc $sourceNpmrc -> $activeNpmrc"
        return $true
    }
    Copy-Item -LiteralPath $sourceNpmrc -Destination $activeNpmrc -Force
    Write-Status "[OK] auth .npmrc migrated -> $activeNpmrc (source: $sourceNpmrc)"
    return $true
}

function Invoke-NodeUninstallExtra { return $true }
