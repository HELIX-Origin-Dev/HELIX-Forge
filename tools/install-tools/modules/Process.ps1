# Process.ps1 — status logging, checked process runs, and downloads.
# Dot-sourced by app.ps1. Write-Status mirrors every line to the console,
# the retained log file, and (in TUI mode) the HELIX TUI console pane.

$script:ToolLogFile = ''

function Write-Status([string]$Line) {
    $tuiVar = Get-Variable -Name TuiMode -Scope Script -ErrorAction SilentlyContinue
    $jobVar = Get-Variable -Name JobCapture -Scope Script -ErrorAction SilentlyContinue
    $isJobMode = [bool]($jobVar -and $jobVar.Value)
    if ($isJobMode) {
        # Job child: Write-Host is an Information-stream wrapper and
        # Information/Host streams from jobs LEAK to the parent
        # console instead of being captured (PowerShell issue #3354,
        # Resolution-By Design) — and Write-Output here would be
        # buffered by pipeline capture until the action returns.
        # So job mode logs ONLY to the shared log file (below); the
        # TUI parent tails that file live into the console pane.
        # No host/info/output writes from the job child at all.
    } elseif (-not ($tuiVar -and $tuiVar.Value)) { Write-Host $Line }
    if ($script:ToolLogFile) {
        try { Add-Content -LiteralPath $script:ToolLogFile -Value $Line -Encoding UTF8 } catch { }
    }
    # In TUI mode the frame owns the screen; route to its console pane.
    if (-not $isJobMode -and (Get-Command Add-TuiConsoleLine -ErrorAction SilentlyContinue)) {
        try { Add-TuiConsoleLine $Line } catch { }
    }
}

function Write-OfficialLog([string]$Line) {
    # Official toolchain output (curl meter, 7z listing, pip, robocopy…):
    # recorded verbatim (prefixed) in the log FILE only. The console
    # pane carries OUR verbose status lines; the TUI parent tails the
    # file and skips prefixed lines for the pane. Headless terminal
    # still shows them (prefixed) for a verbose console.
    $prefixed = "  | $Line"
    if ($script:ToolLogFile) {
        try { Add-Content -LiteralPath $script:ToolLogFile -Value $prefixed -Encoding UTF8 } catch { }
    }
    $jobVar = Get-Variable -Name JobCapture -Scope Script -ErrorAction SilentlyContinue
    if ($jobVar -and $jobVar.Value) { return }
    $tuiVar = Get-Variable -Name TuiMode -Scope Script -ErrorAction SilentlyContinue
    if ($tuiVar -and $tuiVar.Value) { return }
    Write-Host $prefixed
}

function Format-CommandLine([string[]]$Arguments) {
    # Quote NAME="value with spaces" for = arguments (MSI property syntax
    # and Inno /DIR= both want the quotes around the value only), and
    # quote whole arguments that contain spaces or quotes. Captured
    # name/value locals: a second -match would clobber $Matches.
    return ($Arguments | ForEach-Object {
        $arg = $_
        $eq = $arg.IndexOf('=')
        if ($eq -gt 0) {
            $namePart = $arg.Substring(0, $eq)
            $valuePart = $arg.Substring($eq + 1)
            if ($valuePart -match '\s') {
                $namePart + '="' + ($valuePart -replace '"', '\"') + '"'
            } else { $arg }
        } elseif ($arg -match '[\s"]') {
            '"' + ($arg -replace '"', '\"') + '"'
        } else { $arg }
    }) -join ' '
}

function Invoke-Checked([string]$FilePath, [string[]]$Arguments, [string]$Label) {
    Write-Status "[run] $Label"
    Write-Status "      $FilePath $($Arguments -join ' ')"
    if ($DryRun) {
        Write-Status '[dry-run] not executing'
        return $true
    }
    $quoted = Format-CommandLine $Arguments
    Write-Status "      (cmdline) $FilePath $quoted"
    # ProcessStartInfo takes the command line verbatim; Start-Process in
    # PowerShell 5.1 wraps the whole string in quotes and mangles paths
    # with spaces (msiexec 1639). Proven on this box with pwsh 7.
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $FilePath
    $psi.Arguments = $quoted
    $psi.UseShellExecute = $false
    $tuiVarNow = Get-Variable -Name TuiMode -Scope Script -ErrorAction SilentlyContinue
    $jobVarNow = Get-Variable -Name JobCapture -Scope Script -ErrorAction SilentlyContinue
    # Capture in TUI mode (pane) AND in action-job children (their
    # Write-Host goes to the job pipe the parent drains into the
    # pane). Uncaptured grandchildren inherit raw handles and leak
    # output straight onto the real console, outside the frame.
    $captureForPane = [bool](($tuiVarNow -and $tuiVarNow.Value) -or ($jobVarNow -and $jobVarNow.Value))
    if ($captureForPane) {
        # TUI mode: child stdout/stderr must NEVER touch the real
        # console (it corrupts the frame). Capture both streams and
        # pass every line through Write-Status into the console pane
        # buffer + log file; the next frame draw renders them.
        $psi.RedirectStandardOutput = $true
        $psi.RedirectStandardError = $true
        $psi.CreateNoWindow = $true
    }
    $proc = [System.Diagnostics.Process]::Start($psi)
    if ($captureForPane) {
        # Stream lines LIVE as the child emits them (ReadLineAsync
        # poll loop) into Write-Status -> log file / pane buffer, so
        # verbose child output appears while the step runs instead
        # of one dump at exit.
        $outTask = $proc.StandardOutput.ReadLineAsync()
        $errTask = $proc.StandardError.ReadLineAsync()
        $outDone = $false
        $errDone = $false
        while (-not ($outDone -and $errDone)) {
            $madeProgress = $false
            if ($outTask.IsCompleted) {
                $streamLine = $outTask.Result
                if ($null -eq $streamLine) { $outDone = $true }
                else {
                    if ($streamLine.Trim()) { Write-OfficialLog $streamLine }
                    $outTask = $proc.StandardOutput.ReadLineAsync()
                }
                $madeProgress = $true
            }
            if ($errTask.IsCompleted) {
                $streamLine = $errTask.Result
                if ($null -eq $streamLine) { $errDone = $true }
                else {
                    if ($streamLine.Trim()) { Write-OfficialLog $streamLine }
                    $errTask = $proc.StandardError.ReadLineAsync()
                }
                $madeProgress = $true
            }
            if (-not $madeProgress) { Start-Sleep -Milliseconds 30 }
        }
    }
    $proc.WaitForExit()
    if ($proc.ExitCode -ne 0) {
        Write-Status "[FAIL] $Label exited $($proc.ExitCode)"
        return $false
    }
    Write-Status "[OK] $Label"
    return $true
}

function Test-EffectiveForce {
    return [bool]($Force -or $script:ForceDownload)
}

function Save-Download([string]$Url, [string]$Destination) {
    if ((Test-Path -LiteralPath $Destination) -and -not (Test-EffectiveForce)) {
        $existing = Get-Item -LiteralPath $Destination
        if ($existing.Length -ge 1MB) {
            Write-Status "[skip] already downloaded $Destination ($($existing.Length) bytes)"
            return
        }
        Write-Status "[warn] partial download detected ($($existing.Length) bytes), re-downloading $Destination"
    }
    New-Item -ItemType Directory -Path (Split-Path -Parent $Destination) -Force | Out-Null
    if ($DryRun) {
        Write-Status "[dry-run] download $Url -> $Destination"
        return
    }
    Write-Status "[download] $Url"
    # curl follows redirects (GitHub release assets, the VS Code update
    # service) and fails loud; Invoke-WebRequest was the flaky path.
    # Routed through Invoke-Checked so output goes to the pane/log in
    # TUI mode instead of scribbling on the real console (-sS keeps
    # progress spam out; errors still surface).
    $downloadOk = Invoke-Checked 'curl.exe' @('-L', '--fail', '--show-error', '--progress-bar', '-o', $Destination, $Url) "download -> $Destination"
    if (-not $downloadOk) { throw "curl download failed for $Url" }
    Write-Status "[OK] downloaded $Destination ($((Get-Item -LiteralPath $Destination).Length) bytes)"
}

function Get-GhReleaseAsset([string]$Repo, [string]$Pattern) {
    $json = gh release view --repo $Repo --json tagName,assets | ConvertFrom-Json
    $asset = $json.assets | Where-Object { $_.name -like $Pattern } | Select-Object -First 1
    if (-not $asset) { throw "No asset matching $Pattern in $Repo" }
    $asset | Add-Member -NotePropertyName tagName -NotePropertyValue $json.tagName
    return $asset
}

function Get-GhReleaseDownloadUrl([string]$Repo, $Asset) {
    return "https://github.com/$Repo/releases/download/$($Asset.tagName)/$($Asset.name)"
}

function Save-GhReleaseAsset([string]$Repo, [string]$Pattern, [string]$DestinationDir) {
    $asset = Get-GhReleaseAsset $Repo $Pattern
    $destination = Join-Path $DestinationDir $asset.name
    if ((Test-Path -LiteralPath $destination) -and -not (Test-EffectiveForce)) {
        Write-Status "[skip] already downloaded $destination"
        return $destination
    }
    if ($DryRun) {
        Write-Status "[dry-run] download $(Get-GhReleaseDownloadUrl $Repo $asset) -> $destination"
        return $destination
    }
    Save-Download (Get-GhReleaseDownloadUrl $Repo $asset) $destination
    return $destination
}

function Invoke-VersionProbe([string]$ExePath, [string[]]$ProbeArgs) {
    # Bounded probe: output first line or $null. Never hangs the tool on
    # a GUI binary that ignores --version.
    if (-not (Test-Path -LiteralPath $ExePath)) { return $null }
    try {
        $psi = New-Object System.Diagnostics.ProcessStartInfo
        $psi.FileName = $ExePath
        $psi.Arguments = Format-CommandLine $ProbeArgs
        $psi.UseShellExecute = $false
        $psi.RedirectStandardOutput = $true
        $psi.RedirectStandardError = $true
        $psi.CreateNoWindow = $true
        $proc = [System.Diagnostics.Process]::Start($psi)
        if (-not $proc.WaitForExit(5000)) {
            try { $proc.Kill() } catch { }
            return $null
        }
        $text = $proc.StandardOutput.ReadToEnd()
        if (-not $text.Trim()) { $text = $proc.StandardError.ReadToEnd() }
        $first = ($text -split "`r?`n" | Where-Object { $_.Trim() } | Select-Object -First 1)
        if ($first) { return $first.Trim() }
        return $null
    } catch { return $null }
}
