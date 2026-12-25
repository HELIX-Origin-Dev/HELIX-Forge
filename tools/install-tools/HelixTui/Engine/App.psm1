Set-StrictMode -Version Latest

# App.psm1 — item-driven HELIX TUI runner.
#
# The consumer supplies ENTRIES, the TUI owns the loop:
#   $items = @(
#       @{ Id = 'alpha'; Label = 'Alpha action'
#          Detail = @('Alpha detail line 1', 'Alpha detail line 2')
#          Action = { param($item) Add-TuiConsoleLine 'Alpha ran.' } }
#       @{ Label = 'Plain second item'; Detail = 'Single-line detail' }
#   )
#   Invoke-HelixTui -Items $items
# Entries may also be loaded into config (Set-HelixTuiConfig -Items
# $items, or Import-HelixTuiConfig from JSON) and Invoke-HelixTui
# called with no arguments. Selection, pane rendering, key handling,
# and action invocation all live here; your scriptblock only does
# the work and can log via Add-TuiConsoleLine.

function ConvertTo-HelixTuiItem {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        $Item
    )

    $id = $null; $label = $null; $detail = @(); $action = $null

    if ($Item -is [string]) {
        $label = $Item
    } elseif ($Item -is [hashtable]) {
        if ($Item.ContainsKey('Id')) { $id = [string]$Item['Id'] }
        if ($Item.ContainsKey('Label')) { $label = [string]$Item['Label'] }
        if ($Item.ContainsKey('Detail')) { $detail = @($Item['Detail']) }
        if ($Item.ContainsKey('Action')) { $action = $Item['Action'] }
    } else {
        if ($Item.PSObject.Properties['Id']) { $id = [string]$Item.Id }
        if ($Item.PSObject.Properties['Label']) { $label = [string]$Item.Label }
        if ($Item.PSObject.Properties['Detail']) { $detail = @($Item.Detail) }
        if ($Item.PSObject.Properties['Action']) { $action = $Item.Action }
    }

    if ([string]::IsNullOrWhiteSpace($label)) { throw 'HelixTui item requires a non-empty Label.' }
    if ([string]::IsNullOrWhiteSpace($id)) { $id = $label }

    $detailLines = @()
    foreach ($line in $detail) {
        if ($null -eq $line) { continue }
        $detailLines += (@([string]$line -split "`r`n|`n"))
    }

    return [pscustomobject]@{
        Id          = $id
        Label       = $label
        DetailLines = @($detailLines)
        Action      = $action
    }
}

function Invoke-HelixTui {
    [CmdletBinding()]
    param(
        [object[]]$Items,
        [string]$Title,
        [string]$LeftTitle,
        [string]$BottomLeft,
        [string]$BottomRight
    )

    $cfg = Get-HelixTuiConfig

    $rawItems = $null
    if ($PSBoundParameters.ContainsKey('Items') -and $Items -and $Items.Count -gt 0) {
        $rawItems = $Items
    } elseif ($cfg.Items -and @($cfg.Items).Count -gt 0) {
        $rawItems = @($cfg.Items)
    }
    if ($null -eq $rawItems -or @($rawItems).Count -eq 0) {
        throw 'Invoke-HelixTui: no items. Pass -Items or load entries with Set-HelixTuiConfig -Items / Import-HelixTuiConfig.'
    }
    $items = @($rawItems | ForEach-Object { ConvertTo-HelixTuiItem -Item $_ })

    if (-not $PSBoundParameters.ContainsKey('Title')) { $Title = [string]$cfg.AppTitle }
    if (-not $PSBoundParameters.ContainsKey('LeftTitle')) { $LeftTitle = [string]$cfg.LeftTitle }
    if (-not $PSBoundParameters.ContainsKey('BottomLeft')) { $BottomLeft = [string]$cfg.BottomLeft }
    if (-not $PSBoundParameters.ContainsKey('BottomRight')) { $BottomRight = [string]$cfg.BottomRight }

    if (-not [Environment]::UserInteractive -or [Console]::IsOutputRedirected) {
        Write-Warning 'Invoke-HelixTui: interactive console required.'
        return $null
    }

    $selected = 0
    $scrollOffset = 0
    # Virtual terminal processing + alternate screen buffer.
    # Microsoft Learn (Console Virtual Terminal Sequences): WT
    # enables ENABLE_VIRTUAL_TERMINAL_PROCESSING by default for
    # launched processes; classic conhost does not, so ANSI/alt-
    # buffer sequences are inert there until enabled explicitly
    # (supported since Windows 10 RS2). Enable best-effort here,
    # restore the original mode on exit; use the alt buffer
    # wherever VT is available (WT, or conhost after enabling).
    # Ctrl+C is captured as input (TreatControlCAsInput) so the
    # loop can quit cleanly instead of the host breaking the
    # pipeline. Depth-counted so nested menus share one alt buffer.
    $previousConsoleMode = Enable-TuiVirtualTerminal
    $previousTreatControlC = [Console]::TreatControlCAsInput
    [Console]::TreatControlCAsInput = $true
    $useAltBuffer = ($null -ne $previousConsoleMode) -or (-not [string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable('WT_SESSION')))
    if ($useAltBuffer) {
        $altDepthVar = Get-Variable -Name 'HelixTuiAltDepth' -Scope Script -ErrorAction SilentlyContinue
        if ($null -eq $altDepthVar -or $null -eq $altDepthVar.Value) { $script:HelixTuiAltDepth = 0 }
        if ($script:HelixTuiAltDepth -eq 0) {
            try { [Console]::Write("$([char]27)[?1049h") } catch { }
        }
        $script:HelixTuiAltDepth++
    }
    try {
    while ($true) {
        # Window the list to the visible pane rows (PaneHeight-2):
        # selection stays visible after Up/Down/Home/End, and
        # Left/Right page by a screenful. Only the window slice is
        # passed to the viewport; the engine diffs changed rows.
        $tuiSizeNow = Get-TuiSize
        $tuiGeoNow = Get-TuiGeometry -TermWidth $tuiSizeNow.Width -TermHeight $tuiSizeNow.Height
        $visibleRows = [Math]::Max(1, [int]$tuiGeoNow.PaneHeight - 2)
        if ($items.Count -le $visibleRows) { $scrollOffset = 0 }
        else {
            if ($scrollOffset -gt ($items.Count - $visibleRows)) { $scrollOffset = $items.Count - $visibleRows }
            if ($scrollOffset -lt 0) { $scrollOffset = 0 }
            if ($selected -lt $scrollOffset) { $scrollOffset = $selected }
            if ($selected -ge ($scrollOffset + $visibleRows)) { $scrollOffset = $selected - $visibleRows + 1 }
        }
        $windowEnd = [Math]::Min($items.Count, $scrollOffset + $visibleRows)
        $leftLines = @(for ($i = $scrollOffset; $i -lt $windowEnd; $i++) {
            if ($i -eq $selected) { "> $($items[$i].Label)" } else { "  $($items[$i].Label)" }
        })
        $effectiveLeftTitle = $LeftTitle
        if ($items.Count -gt $visibleRows) { $effectiveLeftTitle = "$LeftTitle $($scrollOffset + 1)-$windowEnd/$($items.Count)" }
        $detailLines = @($items[$selected].DetailLines)
        if ($detailLines.Count -eq 0) { $detailLines = @('(no detail configured for this item)') }

        # Stable draw key while navigating this view: changing it would
        # force a full Clear-Host redraw. Selection/detail/console
        # changes are handled by the engine's content-diff path.
        $null = Draw-ThreePane -Key "helix-tui|$Title|$LeftTitle" -Title $Title `
            -RightText (Get-TuiRightText) -LeftTitle $effectiveLeftTitle -LeftLines $leftLines `
            -DetailLines $detailLines -BottomLeft $BottomLeft -BottomRight $BottomRight

        $key = Read-TuiKey
        if ($key.Key -eq [ConsoleKey]::UpArrow -or $key.Key -eq [ConsoleKey]::Home) {
            if ($key.Key -eq [ConsoleKey]::Home) { $selected = 0 }
            elseif ($selected -gt 0) { $selected-- }
        } elseif ($key.Key -eq [ConsoleKey]::DownArrow -or $key.Key -eq [ConsoleKey]::End) {
            if ($key.Key -eq [ConsoleKey]::End) { $selected = $items.Count - 1 }
            elseif ($selected -lt ($items.Count - 1)) { $selected++ }
        } elseif ($key.Key -eq [ConsoleKey]::LeftArrow -or $key.Key -eq [ConsoleKey]::RightArrow) {
            $pageDirection = if ($key.Key -eq [ConsoleKey]::RightArrow) { 1 } else { -1 }
            $newOffset = [Math]::Max(0, $scrollOffset + ($pageDirection * $visibleRows))
            if ($items.Count -gt $visibleRows) { $newOffset = [Math]::Min($newOffset, $items.Count - $visibleRows) } else { $newOffset = 0 }
            $scrollOffset = $newOffset
            $selected = $scrollOffset
        } elseif ($key.Key -eq [ConsoleKey]::Enter) {
            $item = $items[$selected]
            if ($item.Action -is [scriptblock]) {
                $result = & $item.Action $item
                foreach ($line in @($result)) {
                    if ($line -is [string] -and -not [string]::IsNullOrWhiteSpace($line)) {
                        Add-TuiConsoleLine $line
                    }
                }
                # No frame reset: actions pass content to the viewports
                # (console buffer + next draw's detail/left lines); the
                # diff path refreshes only changed rows. If the action
                # drew a dialog (different key), the next draw full-
                # redraws on key mismatch by engine design.
            } else {
                Add-TuiConsoleLine "Selected $($item.Label) (no action configured)"
            }
        } elseif ($key.Key -eq [ConsoleKey]::E) {
            # On-demand elevation hook ([E]): the app supplies an
            # ElevateAction scriptblock via Set-HelixTuiConfig (e.g.
            # relaunch elevated). Absent a hook, say so in the console.
            if ($cfg.ElevateAction -is [scriptblock]) {
                $elevateResult = & $cfg.ElevateAction
                foreach ($line in @($elevateResult)) {
                    if ($line -is [string] -and -not [string]::IsNullOrWhiteSpace($line)) {
                        Add-TuiConsoleLine $line
                    }
                }
            } else {
                Add-TuiConsoleLine 'Elevation ([E]) is not configured for this tool.'
            }
        } elseif ($key.Key -eq [ConsoleKey]::C -and $key.Modifiers.HasFlag([ConsoleModifiers]::Control)) {
            break
        } elseif ($key.Key -eq [ConsoleKey]::Q -or $key.Key -eq [ConsoleKey]::Escape) {
            break
        }
    }
    } finally {
        if ($useAltBuffer) {
            $script:HelixTuiAltDepth--
            if ($script:HelixTuiAltDepth -le 0) {
                $script:HelixTuiAltDepth = 0
                try { [Console]::Write("$([char]27)[?1049l") } catch { }
            }
        }
        [Console]::TreatControlCAsInput = $previousTreatControlC
        Restore-TuiVirtualTerminal $previousConsoleMode
        Set-TuiCursorVisible $true
    }
    return $items[$selected]
}

Export-ModuleMember -Function @(
    'ConvertTo-HelixTuiItem', 'Invoke-HelixTui'
)
