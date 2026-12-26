# python.ps1 — Python toolchain profile (see profiles/python.md).

function Get-PythonArchiveInfo {
    $version = Resolve-LatestPythonVersion
    $fileName = "python-$version-embed-amd64.zip"
    return @{ FileName = $fileName; Url = "https://www.python.org/ftp/python/$version/$fileName"; Version = $version }
}

function Invoke-PythonPlace([string]$ArchivePath, [string]$TargetDir) {
    $expanded = Expand-PortableArchive $ArchivePath $TargetDir
    if (-not $expanded) { return $false }
    if ($DryRun) {
        Write-Status '[dry-run] enable site in embed _pth (uncomment import site, add Lib\site-packages), create Lib\site-packages, bootstrap pip via get-pip.py'
        return $true
    }
    $pthFile = Get-ChildItem -LiteralPath $TargetDir -Filter '*._pth' | Select-Object -First 1
    if ($pthFile) {
        $pthContent = Get-Content -LiteralPath $pthFile.FullName -Raw
        $pthContent = $pthContent -replace '#\s*import site', 'import site'
        if ($pthContent -notmatch 'Lib\\site-packages') { $pthContent = $pthContent.TrimEnd() + "`nLib\site-packages`n" }
        $pthContent | Set-Content -LiteralPath $pthFile.FullName -Encoding UTF8
        Write-Status "[OK] embed _pth enabled (site + Lib\site-packages): $($pthFile.Name)"
    }
    New-Item -ItemType Directory -Path (Join-Path $TargetDir 'Lib\site-packages') -Force | Out-Null
    $getPip = Join-Path $script:InstallerDir 'get-pip.py'
    Save-Download 'https://bootstrap.pypa.io/get-pip.py' $getPip
    $pythonExe = Join-Path $TargetDir 'python.exe'
    $pipOk = Invoke-Checked $pythonExe @($getPip, '--no-warn-script-location') 'Python pip bootstrap (get-pip.py)'
    if ($pipOk) { Write-Status "[OK] Python embed placed + pip bootstrapped -> $TargetDir" }
    return [bool]$pipOk
}

function Invoke-PythonMigrateConfig {
    # pip user config lives at %APPDATA%\pip\pip.ini (junctioned to
    # the mirror drive by the generic junction step); nothing to
    # rewrite here — pip reads it as-is from the new install.
    Write-Status '[OK] Python config: pip.ini untouched (read from %APPDATA%\pip as documented)'
    return $true
}

function Invoke-PythonUninstallExtra { return $true }
