# ripgrep.ps1 — RipGrep toolchain profile (see profiles/ripgrep.md).

function Get-RipgrepArchiveInfo {
    $asset = Get-GhReleaseAsset 'BurntSushi/ripgrep' 'ripgrep-*-x86_64-pc-windows-msvc.zip'
    return @{ FileName = $asset.name; Url = (Get-GhReleaseDownloadUrl 'BurntSushi/ripgrep' $asset) }
}

function Invoke-RipgrepPlace([string]$ArchivePath, [string]$TargetDir) {
    $topFolder = [IO.Path]::GetFileNameWithoutExtension((Split-Path -Leaf $ArchivePath))
    $expanded = Expand-PortableArchive $ArchivePath $TargetDir $topFolder
    if ($expanded) { Write-Status "[OK] RipGrep portable placed -> $TargetDir" }
    return $expanded
}

function Invoke-RipgrepMigrateConfig { return $true }

function Invoke-RipgrepUninstallExtra { return $true }
