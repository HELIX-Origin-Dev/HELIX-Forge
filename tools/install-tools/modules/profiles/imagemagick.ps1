# imagemagick.ps1 — ImageMagick toolchain profile (see profiles/imagemagick.md).

function Get-ImageMagickArchiveInfo {
    $asset = Get-GhReleaseAsset 'ImageMagick/ImageMagick' 'ImageMagick-*-portable-Q16-HDRI-x64.7z'
    return @{ FileName = $asset.name; Url = (Get-GhReleaseDownloadUrl 'ImageMagick/ImageMagick' $asset) }
}

function Invoke-ImageMagickPlace([string]$ArchivePath, [string]$TargetDir) {
    $expanded = Expand-PortableArchive $ArchivePath $TargetDir
    if ($expanded) { Write-Status "[OK] ImageMagick portable placed -> $TargetDir" }
    return $expanded
}

function Invoke-ImageMagickMigrateConfig { return $true }

function Invoke-ImageMagickUninstallExtra { return $true }
