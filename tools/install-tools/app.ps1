<#
.SYNOPSIS
    install-tools — DevBox tool manager (install / update / repair /
    uninstall per tool; migration runs automatically on install), on
    the importable HELIX TUI engine.

.DESCRIPTION
    Modular replacement for the old linear scripts\install-tools.ps1.
    The entry stays thin: modules\Config.ps1 (ini + path mirroring),
    modules\Process.ps1 (logging, checked processes, curl downloads),
    modules\Tools.ps1 (catalogue + portable installs),
    modules\ToolState.ps1 (detection: target dir, portable locations,
    uninstall registry), modules\Migrate.ps1 (pre-install migration of
    existing/portable installs + cache/appdata junctions),
    modules\Register.ps1 (portable registration: Uninstall entry,
    App Paths, user PATH), modules\Lifecycle.ps1 (the actions),
    modules\Paging.ps1 (pure list-window paging math).

    Everything user-changeable — drive letter, installer/log dirs,
    default tool selection, per-tool target.<id> and portable.<id>
    paths, rustup/cargohome — lives in config\app.ini. Nothing
    machine-specific is hard-coded; when a path on the user's system
    changes, change the ini. Explicit parameters override ini values,
    ini values override mirrored env-derived defaults.

    Interactive mode (bare launch in a real console) runs the HELIX
    TUI (vendored in HelixTui\, from HELIX-Origin-Dev/helix-tui) as a
    two-level menu: TOOLS main list, Enter opens the tool's ACTIONS
    submenu. Content is only ever passed to the three viewports
    (left list / details / console log); the engine diff-refreshes
    changed rows. Actions run in a background job whose output
    streams live into the console LOG viewport while the UI stays
    responsive (KeyAvailable polling, no blocking reads, no
    confirmation prompts, no scan waits). Detection never blocks
    startup (background scan job + on-disk cache). [E] relaunches
    elevated. Left/Right page lists that overflow the viewport.

.PARAMETER List
    Print detected state for the selected tools and exit (headless).

.PARAMETER ScanCache
    Refresh the TUI detection cache (tool-states.json) and exit.

.PARAMETER Json
    With -List, emit JSON instead of text.

.PARAMETER Tool
    Tool id(s) for headless runs (git, gitlfs, gh, node, python,
    imagemagick, rustup, ripgrep, vscode). Defaults to the ini tools
    list, then to all tools. Per-tool selection in the TUI is the
    tools list itself.

.PARAMETER Action
    Headless toolchain action over ALL toolchains (optionally filtered
    by -Tool): Download, Install (default), Migrate, Update, Repair,
    Uninstall, Cleanup. Uninstall and Cleanup remove things: they
    require -Yes headlessly (-DryRun previews without it).

.PARAMETER DryRun
    Print the full plan (downloads, installs, registrations,
    junctions, moves, removals) without executing anything.

.PARAMETER Force
    Re-download archives even when a cached copy exists.

.PARAMETER Yes
    Confirm Uninstall in headless mode.

.PARAMETER DriveLetter
    Mirror drive for default (C:) paths. Overrides ini drive=.

.PARAMETER InstallerDir
    Archive download dir. Overrides ini installerdir=.

.PARAMETER LogDir
    Per-tool log dir. Overrides ini logdir=.

.PARAMETER ConfigPath
    Ini path. Defaults to config\app.ini beside this script.

.EXAMPLE
    pwsh -File tools\install-tools\app.ps1
    Launches the TUI (run elevated for Program Files installs).

.EXAMPLE
    pwsh -File tools\install-tools\app.ps1 -List
    Headless inventory: what is installed, where, which version.

.EXAMPLE
    pwsh -File tools\install-tools\app.ps1 -Tool node -Action Update
    Force-download the latest Node LTS portable zip and place it over.

.EXAMPLE
    pwsh -File tools\install-tools\app.ps1 -Tool git -Action Install -DryRun
    Preview install, including auto-migration of any portable Git copy to the target.
#>
[CmdletBinding()]
param(
    [switch]$List,
    [switch]$ScanCache,
    [switch]$Json,
    [string[]]$Tool = @(),
    [ValidateSet('Download', 'Install', 'Migrate', 'Update', 'Repair', 'Uninstall', 'Cleanup')]
    [string]$Action = 'Install',
    [switch]$DryRun,
    [switch]$Force,
    [switch]$Yes,
    [string]$DriveLetter = '',
    [string]$InstallerDir = '',
    [string]$LogDir = '',
    [string]$ConfigPath = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

$script:ForceDownload = $false
$script:ToolRoot = $PSScriptRoot
$script:StateScanJob = $null
$script:TuiCrash = $null
$script:TuiMode = $false
$script:ToolLogFile = ''
$script:ActionJob = $null
$script:ActionJobLabel = ''
$script:ActionJobResult = $null
$script:ActionLogOffset = 0
$script:ActionJobStartedAt = $null
$script:ActionJobPercent = -1

$modulesDir = Join-Path $PSScriptRoot 'modules'
foreach ($moduleName in @('Config.ps1', 'Process.ps1', 'Tools.ps1', 'ToolState.ps1', 'Migrate.ps1', 'Lifecycle.ps1', 'Paging.ps1', 'Register.ps1')) {
    $modulePath = Join-Path $modulesDir $moduleName
    if (-not (Test-Path -LiteralPath $modulePath)) { throw "install-tools module missing: $modulePath" }
    . $modulePath
}

# Per-toolchain profile methods (modules/profiles/<tool>.ps1).
foreach ($profileFile in @(Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'modules\profiles') -Filter '*.ps1' | Sort-Object Name)) {
    . $profileFile.FullName
}

Resolve-InstallToolsConfig -DriveLetterParam $DriveLetter -InstallerDirParam $InstallerDir -LogDirParam $LogDir -ConfigPathParam $ConfigPath -ToolRoot $PSScriptRoot
if (-not $DryRun) { $script:ToolLogFile = Join-Path $script:LogDir 'install-tools.log' }

function Resolve-SelectedToolIds {
    $known = @(Get-ToolSpecs | ForEach-Object { $_.Id })
    if ($Tool.Count -gt 0) {
        # Split on commas too: from a cmd/pwsh command line, "a,b" can
        # arrive as one string instead of a PowerShell array literal.
        $ids = @($Tool | ForEach-Object { $_.Split(',') } | ForEach-Object { $_.Trim().ToLowerInvariant() } | Where-Object { $_ })
        foreach ($id in $ids) {
            if ($known -notcontains $id) {
                Write-Host "Unknown tool '$id'. Valid: $($known -join ', ')" -ForegroundColor Red
                exit 2
            }
        }
        return $ids
    }
    $iniTools = Ini-Value 'tools'
    if ($iniTools) {
        return @($iniTools.Split(',') | ForEach-Object { $_.Trim().ToLowerInvariant() } | Where-Object { $_ -and ($known -contains $_.Trim()) })
    }
    return $known
}

function Write-ToolList {
    param([string[]]$Ids, [switch]$AsJson)
    $states = @(foreach ($id in $Ids) { Get-ToolState (Get-ToolSpec $id) })
    if ($AsJson) {
        $rows = foreach ($state in $states) {
            [ordered]@{
                id          = $state.Spec.Id
                label       = $state.Spec.Label
                installed   = $state.Installed
                version     = $state.VersionLine
                targetDir   = $state.TargetDir
                found       = @($state.Found | ForEach-Object { @{ path = $_.Path; kind = $_.Kind; version = $_.Version } })
                registry    = if ($state.Registry) { $state.Registry.DisplayName } else { $null }
            }
        }
        $rows | ConvertTo-Json -Depth 4
        return
    }
    foreach ($state in $states) {
        $status = if ($state.Installed) { 'installed' } else { 'not detected' }
        $ver = if ($state.VersionLine) { " — $($state.VersionLine)" } else { '' }
        Write-Host "$($state.Spec.Id)  $($state.Spec.Label)  [$status]$ver"
        foreach ($line in (Format-ToolStateLines $state)) { Write-Host "    $line" }
    }
}

# --- headless: -ScanCache (refresh the TUI detection cache) ----------
if ($ScanCache) {
    $states = @(Get-ToolSpecs | ForEach-Object { Get-ToolState $_ })
    $cachePath = Save-ToolStatesCache $states
    Write-Host "Detection cache written: $cachePath ($($states.Count) tools)"
    exit 0
}

# --- headless: -List -------------------------------------------------
if ($List) {
    Write-ToolList -Ids (Resolve-SelectedToolIds) -AsJson:$Json
    exit 0
}

# --- headless: toolchain action (explicit -Tool and/or -Action) -------
if ($Tool.Count -gt 0 -or $PSBoundParameters.ContainsKey('Action')) {
    $ids = Resolve-SelectedToolIds
    if (($Action -eq 'Uninstall' -or $Action -eq 'Cleanup') -and -not $Yes -and -not $DryRun) {
        Write-Host "-Action $Action moves/removes files: re-run with -Yes to confirm (TUI mode runs it directly on Enter; -DryRun previews safely)."
        exit 2
    }
    Write-Host "InstallerDir: $script:InstallerDir"
    Write-Host "LogDir: $script:LogDir"
    Write-Host "Selected: $($ids -join ', ')  Action: $Action"
    if ($DryRun) { Write-Host '[dry-run] plan only, nothing will be executed' }
    if (-not (Test-ToolElevated)) {
        Write-Host '[warn] not elevated: Program Files installs/uninstalls will fail or prompt — re-run from an elevated pwsh.'
    }
    try {
        $ok = Invoke-ToolchainAction $Action $ids
    } catch {
        Write-Status "[FAIL] $Action : $($_.Exception.Message)"
        $ok = $false
    }
    if (-not $ok) { exit 1 }
    Write-Host "All selected toolchains: $Action complete."
    exit 0
}

# --- interactive: HELIX TUI (polling loop, async action jobs) --------
if ([Console]::IsInputRedirected -or [Console]::IsOutputRedirected) {
    Write-Host 'Interactive TUI requires a real console. Use -List for headless output, or -Tool <id> -Action <name> [-Yes] for a headless lifecycle run.'
    exit 2
}

$helixTuiManifest = Join-Path (Join-Path $PSScriptRoot 'HelixTui') 'HelixTui.psd1'
if (-not (Test-Path -LiteralPath $helixTuiManifest)) {
    throw "Vendored HELIX TUI module missing at $helixTuiManifest (source: HELIX-Origin-Dev/helix-tui powershell/HelixTui — copy it next to app.ps1)."
}
Import-Module $helixTuiManifest -Force -DisableNameChecking

$elevated = Test-ToolElevated
$psBadgeText = "PS $($PSVersionTable.PSVersion.Major).$($PSVersionTable.PSVersion.Minor)$(if (-not $elevated) { ' STANDARD' } else { ' ADMIN' })"

# [E] on-demand elevation: relaunch this very tool elevated with the
# current-process exe (portable-toolchain choices survive) and the
# original parameters. Windows cannot elevate a live process, so the
# elevated replacement takes over and this instance exits at once.
# A declined UAC is reported in the log, never fatal. Blocked while
# an action job is running (handled at the key site, not here).
$appScriptPath = Join-Path $PSScriptRoot 'app.ps1'
$elevateRelaunchAction = {
    if (Test-ToolElevated) { return 'Already elevated (ADMIN).' }
    try {
        $currentExe = (Get-Process -Id $PID).Path
        if (-not $currentExe) { $currentExe = 'pwsh.exe' }
        $relaunchArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $appScriptPath)
        if ($DryRun) { $relaunchArgs += '-DryRun' }
        if ($Force) { $relaunchArgs += '-Force' }
        if ($DriveLetter) { $relaunchArgs += @('-DriveLetter', $DriveLetter) }
        if ($InstallerDir) { $relaunchArgs += @('-InstallerDir', $InstallerDir) }
        if ($LogDir) { $relaunchArgs += @('-LogDir', $LogDir) }
        if ($ConfigPath) { $relaunchArgs += @('-ConfigPath', $ConfigPath) }
        # Elevate in whatever host the user launched the TUI from
        # (research/2026-12-24-elevation-via-cmd.md): cmd-launched
        # sessions (app.cmd, CMDEXE inherited, or cmd parent process)
        # reopen as an elevated cmd window with pwsh as its child;
        # pwsh-launched sessions reopen as elevated pwsh directly.
        $launchedUnderCmd = [bool]$env:CMDEXE
        if (-not $launchedUnderCmd) {
            try {
                $parentId = (Get-CimInstance Win32_Process -Filter "ProcessId=$PID").ParentProcessId
                if ($parentId) {
                    $launchedUnderCmd = ((Get-Process -Id $parentId -ErrorAction SilentlyContinue).ProcessName -eq 'cmd')
                }
            } catch { }
        }
        if ($launchedUnderCmd) {
            $cmdExe = Join-Path $env:SystemRoot 'System32\cmd.exe'
            if (-not (Test-Path -LiteralPath $cmdExe)) { $cmdExe = 'cmd.exe' }
            # cmd /c quote rule (researched): with only the exe path
            # quoted, cmd strips those quotes and splits on the first
            # space -> instant death for spaced paths. Wrap the WHOLE
            # inner command in an outer quote pair so cmd strips only
            # the outer pair and the inner quoting survives intact.
            $innerLine = Format-CommandLine (@($currentExe) + $relaunchArgs)
            $cmdArgumentLine = '/c "' + $innerLine + '"'
            $relaunched = Start-Process -FilePath $cmdExe -ArgumentList $cmdArgumentLine -Verb RunAs -PassThru
        } else {
            $relaunched = Start-Process -FilePath $currentExe -ArgumentList $relaunchArgs -Verb RunAs -PassThru
        }
        # Grace check: if the replacement died instantly (bad quoting,
        # missing pwsh), stay alive in this instance and say so —
        # never blink out of existence on a failed relaunch.
        Start-Sleep -Milliseconds 900
        if ($relaunched.HasExited) {
            return "Elevated relaunch died immediately (exit $($relaunched.ExitCode)) — staying in this instance. Launch app.cmd from an elevated prompt instead."
        }
        [Environment]::Exit(0)
    } catch {
        return "Elevation failed or was declined: $($_.Exception.Message)"
    }
}

# Set-HelixTuiConfig returns the config snapshot — suppress it or the
# whole dump prints over the screen before the first frame draws.
$null = Set-HelixTuiConfig -AppTitle 'Install Tools'

$script:TuiMode = $true

try {
    # Startup and every interaction never block on scans or actions:
    # items are built from the on-disk detection cache (or target-only
    # details), a background job refreshes the cache while the user
    # navigates, and lifecycle actions run in their own background
    # job whose output streams into the console LOG viewport live.
    $script:StateScanJob = Start-ToolStateScanJob -ToolRoot $PSScriptRoot -DriveLetterParam $DriveLetter -InstallerDirParam $InstallerDir -LogDirParam $LogDir -ConfigPathParam $ConfigPath
    $stateCache = Read-ToolStatesCache
    $cachedById = @{}
    if ($stateCache) {
        foreach ($cachedTool in $stateCache.Tools) { $cachedById[[string]$cachedTool.id] = $cachedTool }
    }

    function Start-ToolActionJob([string]$JobActionName) {
        $script:ActionJobLabel = $JobActionName
        $script:ActionJobResult = $null
        # Fresh console log per task + tail offset at current EOF so
        # only this job's lines stream into the pane.
        Clear-TuiConsoleLine
        $script:ActionJobPercent = -1
        $script:ActionJobStartedAt = Get-Date
        $jobLogFile = Join-Path $script:LogDir 'install-tools.log'
        $script:ActionLogOffset = if (Test-Path -LiteralPath $jobLogFile) { (Get-Item -LiteralPath $jobLogFile).Length } else { 0 }
        $script:ActionJob = Start-Job -ScriptBlock {
            param($Root, $JobAction2, $DriveP, $InstallerP, $LogP, $ConfigP, $JobDryRun, $JobForce)
            $DryRun = $JobDryRun
            $Force = $JobForce
            $Yes = $true
            $script:ForceDownload = $false
            $script:TuiMode = $false
            $script:JobCapture = $true
            $script:ToolRoot = $Root
            $script:ToolLogFile = ''
            foreach ($m in @('Config.ps1', 'Process.ps1', 'Tools.ps1', 'ToolState.ps1', 'Migrate.ps1', 'Lifecycle.ps1', 'Paging.ps1', 'Register.ps1')) {
                . (Join-Path (Join-Path $Root 'modules') $m)
            }
            foreach ($profileFile in @(Get-ChildItem -LiteralPath (Join-Path $Root 'modules\profiles') -Filter '*.ps1' | Sort-Object Name)) {
                . $profileFile.FullName
            }
            Resolve-InstallToolsConfig -DriveLetterParam $DriveP -InstallerDirParam $InstallerP -LogDirParam $LogP -ConfigPathParam $ConfigP -ToolRoot $Root
            if (-not $DryRun) { $script:ToolLogFile = Join-Path $script:LogDir 'install-tools.log' }
            $WarningPreference = 'SilentlyContinue'
            $VerbosePreference = 'SilentlyContinue'
            $DebugPreference = 'SilentlyContinue'
            $InformationPreference = 'SilentlyContinue'
            # Progress too: Expand-Archive renders Write-Progress bars
            # via the host stream, which leaks out of jobs onto the
            # parent console (issue #3354) as stuck bars under the TUI.
            $ProgressPreference = 'SilentlyContinue'
            try {
                # Job-mode Write-Status logs to the shared log file only
                # (no pipeline output to buffer, no host-stream leaks);
                # the parent tails that file live into the pane. The
                # RESULT marker below is top-level job output.
                if ($JobAction2 -eq 'Cleanup') {
                    $jobOk = Invoke-ToolchainCleanup @()
                } else {
                    $jobOk = Invoke-ToolchainAction $JobAction2 @()
                }
                if ($jobOk) { 'RESULT:OK' } else { 'RESULT:FAIL' }
            } catch {
                Write-Status "[FAIL] $JobAction2 raised: $($_.Exception.Message)"
                'RESULT:FAIL'
            }
        } -ArgumentList $PSScriptRoot, $JobActionName, $DriveLetter, $InstallerDir, $LogDir, $ConfigPath, ([bool]$DryRun), ([bool]$Force)
        Add-TuiConsoleLine "[run] $script:ActionJobLabel started — output streaming to this log..."
        return $script:ActionJob
    }

    function Receive-ActionJobOutput {
        # Stream the job's log-file tail into the console log viewport
        # (the job child appends every line there live; nothing touches
        # the real console). Progress-meter lines update the DETAILS
        # progress percent instead of flooding the log. Returns $true
        # when new info arrived or the job finished.
        if (-not $script:ActionJob) { return $false }
        $hadInfo = $false
        $drainLogFile = {
            $foundNew = $false
            $logFilePath = Join-Path $script:LogDir 'install-tools.log'
            if (Test-Path -LiteralPath $logFilePath) {
                $stream = $null
                try {
                    $stream = [System.IO.FileStream]::new($logFilePath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
                    if ($stream.Length -gt $script:ActionLogOffset) {
                        $stream.Seek($script:ActionLogOffset, [System.IO.SeekOrigin]::Begin) | Out-Null
                        $reader = [System.IO.StreamReader]::new($stream, [System.Text.Encoding]::UTF8, $true, 1024, $true)
                        $newText = $reader.ReadToEnd()
                        $script:ActionLogOffset = $stream.Position
                        $reader.Dispose()
                        foreach ($logLine in ($newText -split "`r`n|`n|`r")) {
                            if (-not $logLine.Trim()) { continue }
                            # Official toolchain lines are prefixed in the
                            # file (Write-OfficialLog): progress meters
                            # feed the DETAILS percent; the rest stays
                            # file-only. Our own verbose lines go to pane.
                            $isOfficial = $logLine.StartsWith('  | ')
                            $contentLine = if ($isOfficial) { $logLine.Substring(4) } else { $logLine }
                            if ($contentLine -match '(\d+(?:\.\d+)?)\s*%') {
                                $pctValue = [int][Math]::Round([double]$matches[1])
                                if ($pctValue -le 100) { $script:ActionJobPercent = $pctValue }
                                if ($contentLine -match '^[#\s\d\.\%\-]+$' -or $contentLine -match '^\s*\d+(\.\d+)?\s*%') {
                                    $foundNew = $true
                                    continue
                                }
                            }
                            if ($isOfficial) { continue }
                            Add-TuiConsoleLine $contentLine
                            $foundNew = $true
                        }
                    }
                } catch { } finally {
                    if ($stream) { $stream.Dispose() }
                }
            }
            return $foundNew
        }
        if (& $drainLogFile) { $hadInfo = $true }
        $received = @(Receive-Job -Job $script:ActionJob -ErrorAction SilentlyContinue)
        foreach ($lineObj in $received) {
            if ($lineObj -isnot [string]) { continue }
            if ($lineObj -like 'RESULT:*') {
                $script:ActionJobResult = $lineObj.Substring(7)
                $hadInfo = $true
            }
        }
        if ($script:ActionJob.State -in @('Completed', 'Failed', 'Stopped')) {
            if (& $drainLogFile) { $hadInfo = $true }
            $finalState = [string]$script:ActionJob.State
            if ($script:ActionJobResult -eq 'OK') {
                Add-TuiConsoleLine "[OK] $script:ActionJobLabel complete."
            } else {
                Add-TuiConsoleLine "[FAIL] $script:ActionJobLabel failed (job $finalState) — see $script:LogDir\install-tools.log."
            }
            Remove-Job -Job $script:ActionJob -Force -ErrorAction SilentlyContinue
            $script:ActionJob = $null
            $script:ActionJobLabel = ''
            $script:ActionJobResult = $null
            $script:ActionJobPercent = -1
            $script:ActionJobStartedAt = $null
            $hadInfo = $true
        }
        return $hadInfo
    }

    # Single-level polling loop: MAIN MENU actions over ALL
    # toolchains. Rendering passes content arrays to the viewports
    # only; Draw-ThreePane diffs changed rows. KeyAvailable polling
    # keeps the UI responsive while an action job streams its log.
    $menuActions = @('Download', 'Install', 'Migrate', 'Update', 'Repair', 'Uninstall', 'Cleanup')
    $selectedMenuIndex = 0
    $menuScrollOffset = 0
    $lastSelectedLabel = $null
    $needsDraw = $true
    $lastSizeKey = ''
    $lastProgressTick = -1

    Clear-Host
    while ($true) {
        $hadOutput = Receive-ActionJobOutput
        $progressTick = -1
        if ($script:ActionJob -and $script:ActionJobStartedAt) { $progressTick = [int]((Get-Date) - $script:ActionJobStartedAt).TotalSeconds }
        $sizeNow = Get-TuiSize
        $sizeKey = "$($sizeNow.Width)x$($sizeNow.Height)"
        if ($needsDraw -or $hadOutput -or $sizeKey -ne $lastSizeKey -or $progressTick -ne $lastProgressTick) {
            $lastSizeKey = $sizeKey
            $lastProgressTick = $progressTick
            $needsDraw = $false
            $geoNow = Get-TuiGeometry -TermWidth $sizeNow.Width -TermHeight $sizeNow.Height
            $visibleRows = [Math]::Max(1, [int]$geoNow.PaneHeight - 2)
            $menuScrollOffset = Get-OffsetForSelection $menuScrollOffset $selectedMenuIndex $menuActions.Count $visibleRows
            $windowEnd = [Math]::Min($menuActions.Count, $menuScrollOffset + $visibleRows)
            $leftLines = @(for ($i = $menuScrollOffset; $i -lt $windowEnd; $i++) {
                if ($i -eq $selectedMenuIndex) { "> $($menuActions[$i])" } else { "  $($menuActions[$i])" }
            })
            $leftTitle = Get-ListWindowTitle 'MENU' $menuScrollOffset $menuActions.Count $visibleRows
            $currentMenuAction = $menuActions[$selectedMenuIndex]
            $actionDescriptions = @{
                Download  = 'Download the portable archives for ALL supported toolchains to the installer cache (curl). Changes no installs.'
                Install   = 'Install every toolchain portable-style at its default path on the chosen drive (ini drive=), migrating existing installs first, then register (PATH/App Paths/Uninstall) + junctions.'
                Migrate   = 'Migrate existing installs (any location/origin) to the portable method: relocate dirs to targets, place portable archives, migrate configs to official documented files via official commands, fix stale helpers/registrations.'
                Update    = 'Update only installations already made by this TUI (registered portable): fresh downloads placed over + re-register.'
                Repair    = 'Repair only TUI-registered installations: cached/fresh archives placed over, official config steps re-run, re-register + junctions/settings reapplied.'
                Uninstall = 'Uninstall ALL installs per toolchain — TUI portable, leftover portables, and MSI/Inno installs (official uninstallers first) — then dirs + registrations. Official-location configs are kept (VS Code portable data\ inside its dir is removed with it).'
                Cleanup   = 'Post-Install/Update/Migrate sweep: remove leftover installs/artifacts NOT created by this TUI (old portable copies, stale version folders, installer leftovers at targets). Registered TUI installs are kept untouched.'
            }
            $detectedCount = @($cachedById.Values | Where-Object { $_.installed }).Count
            $detailLines = @(
                $actionDescriptions[$currentMenuAction]
                ''
                "Action: $currentMenuAction (all toolchains)"
                "Detected in last scan: $detectedCount/9 toolchains"
                'Runs in the background — watch the CONSOLE log stream below.'
            )
            if ($script:ActionJob) {
                $elapsedSec = if ($script:ActionJobStartedAt) { [int]((Get-Date) - $script:ActionJobStartedAt).TotalSeconds } else { 0 }
                $detailLines += Format-ProgressLines -Percent $script:ActionJobPercent -Activity $script:ActionJobLabel -ElapsedSec $elapsedSec -Width ([Math]::Max(10, $geoNow.DetailWidth - 4))
            }
            if (-not $elevated) { $detailLines += 'NOTE: not elevated — press [E] to relaunch elevated, or installs may fail/prompt.' }
            if ($DryRun) { $detailLines += 'NOTE: -DryRun is on: actions print their plan only.' }
            $hintLeft = '[Up/Dn] Navigate  [Enter] Run action — all toolchains'
            if ($menuActions.Count -gt $visibleRows) { $hintLeft += '  [Left/Right] Page' }
            if (-not $elevated) { $hintLeft += '  [E] Elevate' }
            $hintLeft += '  [Q] Quit'
            $null = Draw-ThreePane -Key 'install-tools-main' -Title 'Install Tools' `
                -RightText (Get-TuiRightText) -LeftTitle $leftTitle -LeftLines $leftLines `
                -DetailLines $detailLines -BottomLeft $hintLeft -BottomRight $psBadgeText
        }

        if (-not [Console]::KeyAvailable) {
            Start-Sleep -Milliseconds 120
            continue
        }
        $pressedKey = Read-TuiKey
        $needsDraw = $true
        if ($pressedKey.Key -eq [ConsoleKey]::UpArrow -or $pressedKey.Key -eq [ConsoleKey]::Home) {
            if ($pressedKey.Key -eq [ConsoleKey]::Home) { $selectedMenuIndex = 0 }
            elseif ($selectedMenuIndex -gt 0) { $selectedMenuIndex-- }
        } elseif ($pressedKey.Key -eq [ConsoleKey]::DownArrow -or $pressedKey.Key -eq [ConsoleKey]::End) {
            if ($pressedKey.Key -eq [ConsoleKey]::End) { $selectedMenuIndex = $menuActions.Count - 1 }
            elseif ($selectedMenuIndex -lt ($menuActions.Count - 1)) { $selectedMenuIndex++ }
        } elseif ($pressedKey.Key -eq [ConsoleKey]::LeftArrow -or $pressedKey.Key -eq [ConsoleKey]::RightArrow) {
            $pageDirection = if ($pressedKey.Key -eq [ConsoleKey]::RightArrow) { 1 } else { -1 }
            $geoNow = Get-TuiGeometry -TermWidth $sizeNow.Width -TermHeight $sizeNow.Height
            $visibleRows = [Math]::Max(1, [int]$geoNow.PaneHeight - 2)
            $menuScrollOffset = Get-PageListOffset $menuScrollOffset $menuActions.Count $visibleRows $pageDirection
            $selectedMenuIndex = $menuScrollOffset
        } elseif ($pressedKey.Key -eq [ConsoleKey]::E) {
            if ($script:ActionJob) {
                Add-TuiConsoleLine 'Elevation unavailable while an action is running — wait for it to finish.'
            } else {
                $elevateLines = & $elevateRelaunchAction
                foreach ($line in @($elevateLines)) {
                    if ($line -is [string] -and -not [string]::IsNullOrWhiteSpace($line)) { Add-TuiConsoleLine $line }
                }
            }
        } elseif ($pressedKey.Key -eq [ConsoleKey]::Enter) {
            if ($script:ActionJob) {
                Add-TuiConsoleLine "Busy: $script:ActionJobLabel is running — wait for it in this log before starting another action."
            } else {
                $runAction = $menuActions[$selectedMenuIndex]
                try {
                    $null = Start-ToolActionJob $runAction
                } catch {
                    Add-TuiConsoleLine "[FAIL] could not start $runAction : $($_.Exception.Message)"
                }
            }
        } elseif ($pressedKey.Key -eq [ConsoleKey]::Escape -or $pressedKey.Key -eq [ConsoleKey]::Q) {
            if ($script:ActionJob) {
                Add-TuiConsoleLine "Quit blocked: $script:ActionJobLabel is running — wait for it in this log, then [Q] again."
            } else {
                $lastSelectedLabel = $menuActions[$selectedMenuIndex]
                break
            }
        }
    }
} catch {
    $script:TuiCrash = $_
} finally {
    Set-TuiCursorVisible $true
}
if ($script:ActionJob) {
    Remove-Job -Job $script:ActionJob -Force -ErrorAction SilentlyContinue
    $script:ActionJob = $null
}
if ($script:StateScanJob) {
    Remove-Job -Job $script:StateScanJob -Force -ErrorAction SilentlyContinue
    $script:StateScanJob = $null
}
$script:TuiMode = $false
Clear-Host
if ($script:TuiCrash) {
    $crashLog = Join-Path $script:LogDir 'tui-error.log'
    $crashText = @(
        "Install Tools TUI crash at $(Get-Date -Format o)"
        "Message: $($script:TuiCrash.Exception.Message)"
        "Position: $($script:TuiCrash.InvocationInfo.PositionMessage)"
        'Stack:'
        [string]$script:TuiCrash.ScriptStackTrace
    ) -join "`n"
    try {
        New-Item -ItemType Directory -Path $script:LogDir -Force | Out-Null
        $crashText | Out-File -LiteralPath $crashLog -Encoding UTF8
    } catch { }
    Write-Host "[CRASH] Install Tools TUI hit an error. Details written to $crashLog" -ForegroundColor Red
    Write-Host $script:TuiCrash.Exception.Message -ForegroundColor Red
    Write-Host 'Press Enter to exit...'
    try { $null = [Console]::ReadKey($true) } catch { }
}
if ($lastSelectedLabel) {
    Write-Host "Install Tools TUI exited. Last selected action: $lastSelectedLabel"
} else {
    Write-Host 'Install Tools TUI exited with no selection.'
}
