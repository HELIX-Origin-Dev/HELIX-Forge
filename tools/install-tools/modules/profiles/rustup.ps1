# rustup.ps1 — Rustup toolchain profile (see profiles/rustup.md).
# No portable zip exists upstream; the official rustup-init payload is
# placed/run with RUSTUP_HOME/CARGO_HOME pointed at the correct homes.

function Get-RustupHomes {
    $rustupHome = Ini-Value 'rustuphome'
    if (-not $rustupHome) { $rustupHome = Mirror-DefaultPath (Join-Path $HOME '.rustup') }
    $cargoHome = Ini-Value 'cargohome'
    if (-not $cargoHome) { $cargoHome = Mirror-DefaultPath (Join-Path $HOME '.cargo') }
    return @{ RustupHome = $rustupHome; CargoHome = $cargoHome }
}

function Get-RustupArchiveInfo {
    return @{ FileName = 'rustup-init.exe'; Url = 'https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-msvc/rustup-init.exe' }
}

function Invoke-WithRustupHomesEnv([string]$RustupHomeValue, [string]$CargoHomeValue, [scriptblock]$Body) {
    $savedRustupHome = $env:RUSTUP_HOME
    $savedCargoHome = $env:CARGO_HOME
    try {
        $env:RUSTUP_HOME = $RustupHomeValue
        $env:CARGO_HOME = $CargoHomeValue
        return (& $Body)
    } finally {
        $env:RUSTUP_HOME = $savedRustupHome
        $env:CARGO_HOME = $savedCargoHome
    }
}

function Invoke-RustupPlace([string]$ArchivePath, [string]$TargetDir) {
    $homes = Get-RustupHomes
    if ($DryRun) {
        Write-Status "[dry-run] rustup-init -y --no-modify-path (RUSTUP_HOME=$($homes.RustupHome) CARGO_HOME=$($homes.CargoHome))"
        return $true
    }
    $ok = Invoke-WithRustupHomesEnv $homes.RustupHome $homes.CargoHome {
        Invoke-Checked $ArchivePath @('-y', '--no-modify-path') "Rustup init (RUSTUP_HOME=$($homes.RustupHome))"
    }
    return [bool]$ok
}

function Invoke-RustupSelfUninstall([string]$RustupHomeValue, [string]$CargoHomeValue, [string]$RustupExe) {
    # Official self-uninstall needs a "y" on stdin; drive it via a
    # redirected process so no host stream leaks (job-safe).
    if ($DryRun) {
        Write-Status "[dry-run] rustup self uninstall (RUSTUP_HOME=$RustupHomeValue CARGO_HOME=$CargoHomeValue via $RustupExe)"
        return $true
    }
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $RustupExe
    $psi.Arguments = 'self uninstall'
    $psi.UseShellExecute = $false
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.CreateNoWindow = $true
    $psi.Environment['RUSTUP_HOME'] = $RustupHomeValue
    $psi.Environment['CARGO_HOME'] = $CargoHomeValue
    $proc = [System.Diagnostics.Process]::Start($psi)
    $outTask = $proc.StandardOutput.ReadToEndAsync()
    $errTask = $proc.StandardError.ReadToEndAsync()
    $proc.StandardInput.WriteLine('y')
    $proc.StandardInput.Close()
    $proc.WaitForExit()
    foreach ($streamText in @($outTask.Result, $errTask.Result)) {
        if ($streamText) {
            foreach ($streamLine in ($streamText -split "`r`n|`n|`r")) {
                if ($streamLine.Trim()) { Write-Status $streamLine }
            }
        }
    }
    return ($proc.ExitCode -eq 0)
}

function Get-LegacyRustRoot {
    $legacyRoot = Join-Path "${script:DriveLetter}:\Tools" 'Rust'
    $legacyCargoBin = Join-Path $legacyRoot 'cargo\bin\rustup.exe'
    $legacyRustupHome = Join-Path $legacyRoot 'rustup'
    if ((Test-Path -LiteralPath $legacyCargoBin) -and (Test-Path -LiteralPath $legacyRustupHome)) {
        return $legacyRoot
    }
    return $null
}

function Invoke-RustupMigrateConfig {
    # Remove the legacy wrong-home install (D:\Tools\Rust) officially,
    # then the correct homes (already placed) are the only Rust.
    $legacyRoot = Get-LegacyRustRoot
    if (-not $legacyRoot) {
        Write-Status '[OK] no legacy D:\Tools\Rust install found — correct homes only'
        return $true
    }
    if ($DryRun) {
        Write-Status "[dry-run] rustup self uninstall legacy home $legacyRoot, then remove leftovers"
        return $true
    }
    $legacyRustupExe = Join-Path $legacyRoot 'cargo\bin\rustup.exe'
    $legacyOk = Invoke-RustupSelfUninstall (Join-Path $legacyRoot 'rustup') (Join-Path $legacyRoot 'cargo') $legacyRustupExe
    if (-not $legacyOk) { Write-Status '[warn] legacy rustup self uninstall reported errors — removing leftovers manually' }
    foreach ($leftover in @('cargo', 'rustup')) {
        $leftoverPath = Join-Path $legacyRoot $leftover
        if (Test-Path -LiteralPath $leftoverPath) { Remove-Item -LiteralPath $leftoverPath -Recurse -Force -ErrorAction SilentlyContinue }
    }
    Get-ChildItem -LiteralPath $legacyRoot -Filter 'rustup-gc-*.exe' -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
    $legacyInit = Join-Path $legacyRoot 'rustup-init.exe'
    if (Test-Path -LiteralPath $legacyInit) { Remove-Item -LiteralPath $legacyInit -Force -ErrorAction SilentlyContinue }
    if (Test-Path -LiteralPath $legacyRoot) { Remove-Item -LiteralPath $legacyRoot -Force -ErrorAction SilentlyContinue }
    if (Test-Path -LiteralPath $legacyRoot) {
        Write-Status "[warn] legacy Rust root still present after cleanup: $legacyRoot"
        return $false
    }
    Write-Status "[OK] legacy Rust removed: $legacyRoot"
    return $true
}

function Invoke-RustupUninstallExtra {
    $homes = Get-RustupHomes
    $rustupExe = Join-Path $homes.CargoHome 'bin\rustup.exe'
    if (Test-Path -LiteralPath $rustupExe) {
        $ok = Invoke-RustupSelfUninstall $homes.RustupHome $homes.CargoHome $rustupExe
        return [bool]$ok
    }
    Write-Status '[skip] rustup.exe not found in correct cargo home — generic removal handles leftovers'
    return $true
}
