# Tools.ps1 — tool catalogue (specs, target dirs) and shared helpers.
# Dot-sourced by app.ps1 after Config.ps1 and Process.ps1. Per-toolchain
# install/download/place/config methods live in modules/profiles/<tool>.ps1;
# generic actions over all toolchains live in modules/Lifecycle.ps1.
# Versioned toolchains install to <toolchain>\<major> (user layout rule).

function Get-ToolSpecs {
    return @(
        [pscustomobject]@{ Id='git';         Label='Git';           Kind='portable';    RegistryMatch='*Git*';                       Detail='PortableGit (7z.exe SFX) extracted to mirrored Program Files\Git, then registered. Bundled bash; git-lfs is the separate gitlfs step.' }
        [pscustomobject]@{ Id='gitlfs';      Label='Git LFS';       Kind='gitlfs';      RegistryMatch='*Git LFS*';                   Detail='git-lfs.exe from the official zip copied into the Git dir (mingw64\bin + libexec\git-core), git lfs install, registered.' }
        [pscustomobject]@{ Id='gh';          Label='GitHub CLI';    Kind='portable';    RegistryMatch='GitHub CLI';                    Detail='Portable gh zip extracted to mirrored Program Files\GitHub CLI, then registered. AppData junctioned to the mirror drive.' }
        [pscustomobject]@{ Id='node';        Label='Node.js LTS';   Kind='portable';    RegistryMatch='Node.js';                       Detail='Latest LTS Node portable zip (nodejs.org dist) extracted to mirrored Program Files\nodejs, then registered. npm cache/appdata junctioned.' }
        [pscustomobject]@{ Id='python';      Label='Python';        Kind='portable';    RegistryMatch='Python *';                      Detail='Latest CPython EMBEDDABLE zip from python.org at Python\<major>, _pth enabled + pip bootstrapped, then registered. pip cache/appdata junctioned.' }
        [pscustomobject]@{ Id='imagemagick'; Label='ImageMagick';   Kind='portable';    RegistryMatch='ImageMagick*';                    Detail='ImageMagick portable 7z (GitHub release) extracted to ImageMagick\<major> on the mirror drive, then registered.' }
        [pscustomobject]@{ Id='rustup';      Label='Rustup';        Kind='rustup';     RegistryMatch='*Rustup*';                      Detail='rustup-init payload placed by flag with RUSTUP_HOME/CARGO_HOME on the mirror drive (no system installer), then registered; PATH gets cargo\bin.' }
        [pscustomobject]@{ Id='ripgrep';     Label='RipGrep';       Kind='portable';    RegistryMatch='*RipGrep*';                     Detail='Portable ripgrep zip extracted (flattened) into the mirrored target folder, then registered.' }
        [pscustomobject]@{ Id='vscode';      Label='VS Code';       Kind='portable';    RegistryMatch='Microsoft Visual Studio Code';  Detail='VS Code portable ZIP (update service win32-x64-archive) extracted to mirrored Program Files, data\ created (portable mode), then registered. Low-memory settings applied.' }
    )
}

function Get-ToolSpec([string]$Id) {
    return (Get-ToolSpecs | Where-Object { $_.Id -eq $Id } | Select-Object -First 1)
}

function Get-PythonExistingDirs {
    $dirs = @()
    foreach ($root in @((Join-Path $env:LOCALAPPDATA 'Programs\Python'), (Mirror-DefaultPath (Join-Path $env:LOCALAPPDATA 'Programs\Python')))) {
        if (Test-Path -LiteralPath $root) {
            $dirs += Get-ChildItem -LiteralPath $root -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^(\d+|Python\d+)' }
        }
    }
    return @($dirs | Sort-Object Name -Unique)
}

function Get-ImageMagickExistingVersion {
    $candidates = @()
    $pfRoot = Mirror-DefaultPath $env:ProgramFiles
    if (Test-Path -LiteralPath $pfRoot) {
        $candidates += Get-ChildItem -LiteralPath $pfRoot -Directory -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -match '^ImageMagick-(.+)-Q16-HDRI$' } |
            ForEach-Object { $matches[1] }
        $majorDir = Join-Path $pfRoot 'ImageMagick'
        if (Test-Path -LiteralPath $majorDir) {
            $candidates += Get-ChildItem -LiteralPath $majorDir -Directory -ErrorAction SilentlyContinue | ForEach-Object { $_.Name }
        }
    }
    $portableRoot = Join-Path "${script:DriveLetter}:\Tools" 'ImageMagick'
    if (Test-Path -LiteralPath $portableRoot) {
        $candidates += Get-ChildItem -LiteralPath $portableRoot -Directory -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -match '^\d' } | ForEach-Object { $_.Name }
    }
    if ($candidates) { return ($candidates | Sort-Object -Descending | Select-Object -First 1) }
    return $null
}

function Get-ToolTargetDir($Spec) {
    # Ini override wins (user-changeable paths live in app.ini, never
    # hard-coded here); mirrored env-derived default is the fallback.
    # Versioned toolchains use <toolchain>\<major> (user layout rule).
    $override = Get-IniTargetOverride $Spec.Id
    if ($override) { return $override }
    switch ($Spec.Id) {
        'git'         { return Mirror-DefaultPath (Join-Path $env:ProgramFiles 'Git') }
        'gitlfs'      { return Mirror-DefaultPath (Join-Path $env:ProgramFiles 'Git') }
        'gh'          { return Mirror-DefaultPath (Join-Path $env:ProgramFiles 'GitHub CLI') }
        'node'        { return Mirror-DefaultPath (Join-Path $env:ProgramFiles 'nodejs') }
        'python'      { return Mirror-DefaultPath (Join-Path $env:LOCALAPPDATA 'Programs\Python\3') }
        'imagemagick' { return Mirror-DefaultPath (Join-Path $env:ProgramFiles 'ImageMagick\7') }
        'rustup'      { return Mirror-DefaultPath (Join-Path $HOME '.rustup') }
        'ripgrep'     { return Mirror-DefaultPath (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Packages\BurntSushi.ripgrep.MSVC') }
        'vscode'      { return Mirror-DefaultPath (Join-Path $env:ProgramFiles 'Microsoft VS Code') }
        default       { return '' }
    }
}

function Resolve-SevenZipExe {
    $candidates = @()
    $pathHit = Get-Command 7z.exe -ErrorAction SilentlyContinue
    if ($pathHit) { $candidates += $pathHit.Source }
    $candidates += (Mirror-DefaultPath (Join-Path $env:ProgramFiles '7-Zip\7z.exe'))
    $candidates += (Join-Path $env:ProgramFiles '7-Zip\7z.exe')
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path -LiteralPath $candidate)) { return $candidate }
    }
    throw "7-Zip (7z.exe) not found — needed to extract PortableGit/ImageMagick portable archives. Install 7-Zip first (this tool does not install 7-Zip itself)."
}

function Expand-PortableArchive([string]$Archive, [string]$TargetDir, [string]$TopFolderName = '') {
    # Place a portable archive at the target dir (flattening a single
    # top-level folder, as node/gh/rg zips nest one folder; a named
    # top folder also flattens when placing over an existing install).
    if ($DryRun) {
        Write-Status "[dry-run] expand $Archive -> $TargetDir (flatten single top folder)"
        return $true
    }
    New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null
    $ok = $true
    if ($Archive -match '\.7z(\.exe)?$') {
        $sevenZip = Resolve-SevenZipExe
        $ok = Invoke-Checked $sevenZip @('x', "-o$TargetDir", '-y', $Archive) "extract $Archive -> $TargetDir"
    } else {
        Expand-Archive -LiteralPath $Archive -DestinationPath $TargetDir -Force
    }
    if (-not $ok) { return $false }
    $topFolder = $null
    if ($TopFolderName) {
        $namedFolder = Join-Path $TargetDir $TopFolderName
        if (Test-Path -LiteralPath $namedFolder) { $topFolder = $namedFolder }
    }
    if (-not $topFolder) {
        $children = @(Get-ChildItem -LiteralPath $TargetDir -Force -ErrorAction SilentlyContinue)
        if ($children.Count -eq 1 -and $children[0].PSIsContainer) { $topFolder = $children[0].FullName }
    }
    if ($topFolder) {
        Get-ChildItem -LiteralPath $topFolder -Force | Move-Item -Destination $TargetDir -Force
        Remove-Item -LiteralPath $topFolder -Recurse -Force
        Write-Status "[OK] flattened $(Split-Path -Leaf $topFolder) into $TargetDir"
    }
    return $true
}

function Resolve-LatestPythonVersion {
    $listing = Invoke-WebRequest -Uri 'https://www.python.org/ftp/python/' -UseBasicParsing
    $versions = [regex]::Matches($listing.Content, 'href="(\d+\.\d+\.\d+)/"') |
        ForEach-Object { $_.Groups[1].Value } |
        Sort-Object { [version]$_ } -Descending
    if (-not $versions) { throw 'Could not resolve latest Python version from python.org FTP listing' }
    return $versions[0]
}

function ConvertFrom-IniSettingValue([string]$Raw) {
    $value = $Raw.Trim()
    if ($value -eq 'true') { return $true }
    if ($value -eq 'false') { return $false }
    if ($value -match '^-?\d+$') { return [int]$value }
    if ($value.StartsWith('{') -or $value.StartsWith('[')) {
        try { return ($value | ConvertFrom-Json) } catch { return $value }
    }
    return $value
}

function Apply-VsCodeLowMemorySettings {
    # Merge the ini vscode.* settings into VS Code's User\settings.json
    # (existing keys preserved). Portable mode (data\ inside the app
    # dir) wins; otherwise the appdata junction target is used.
    $keys = Get-IniKeysWithPrefix 'vscode.'
    if ($keys.Count -eq 0) {
        Write-Status '[skip] no vscode.* settings in app.ini — VS Code settings untouched'
        return $true
    }
    $vscodeTarget = Get-ToolTargetDir (Get-ToolSpec 'vscode')
    if (Test-Path -LiteralPath (Join-Path $vscodeTarget 'data')) {
        $userDir = Join-Path $vscodeTarget 'data\user-data\User'
    } else {
        $pairs = Get-JunctionPairs (Get-ToolSpec 'vscode')
        $codeDir = $null
        foreach ($pair in $pairs) {
            if ($pair.From -like '*\Code') { $codeDir = $pair.To; break }
        }
        if (-not $codeDir) { $codeDir = Mirror-DefaultPath (Join-Path $env:APPDATA 'Code') }
        $userDir = Join-Path $codeDir 'User'
    }
    $settingsFile = Join-Path $userDir 'settings.json'
    if ($DryRun) {
        Write-Status "[dry-run] merge $($keys.Count) vscode.* ini settings into $settingsFile (existing keys preserved)"
        foreach ($key in $keys) {
            Write-Status "[dry-run]   $($key.Substring(7)) = $(Ini-Value $key)"
        }
        return $true
    }
    New-Item -ItemType Directory -Path $userDir -Force | Out-Null
    $settings = [ordered]@{}
    if (Test-Path -LiteralPath $settingsFile) {
        try {
            $existing = Get-Content -LiteralPath $settingsFile -Raw | ConvertFrom-Json
            foreach ($prop in $existing.PSObject.Properties) { $settings[$prop.Name] = $prop.Value }
        } catch {
            Write-Status "[warn] existing settings.json unparsable — backing up to settings.json.bak, starting fresh"
            Copy-Item -LiteralPath $settingsFile -Destination "$settingsFile.bak" -Force
        }
    }
    foreach ($key in $keys) {
        $settingName = $key.Substring(7)
        $settings[$settingName] = ConvertFrom-IniSettingValue (Ini-Value $key)
    }
    $settings | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $settingsFile -Encoding UTF8
    Write-Status "[OK] VS Code low-memory settings applied ($($keys.Count) keys) -> $settingsFile"
    return $true
}
