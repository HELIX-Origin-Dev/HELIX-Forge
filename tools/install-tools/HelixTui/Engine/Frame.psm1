Set-StrictMode -Version Latest

# Frame.psm1 — three-pane TUI primitives (adapted from HELIX App Manager
# frame.ps1; glyphs come from Theme.psm1 Get-TuiGlyphs via
# ConvertTo-FrameGlyphs). PS 5.1-compatible syntax only (no &&/||/??/ternary).
# No auto-maximize: layout fits the current terminal/cmd size; manual
# resizes settle via Wait-TuiSizeStable in Draw-ThreePane.


function Get-TuiSize {
    $w = 100; $h = 30
    try {
        if ([Console]::WindowWidth -gt 0) { $w = [Console]::WindowWidth }
        if ([Console]::WindowHeight -gt 0) { $h = [Console]::WindowHeight }
    } catch { }
    return [pscustomobject]@{ Width = $w; Height = $h }
}

function Set-TuiCursorPosition {
    param([int]$Left, [int]$Top)
    # Windows Terminal's buffer IS the viewport: coordinates are
    # viewport-relative and out-of-range sets throw
    # ArgumentOutOfRangeException (the PowerShell host itself
    # catches the same class). Clamp to the current window so a
    # resize-shrink mid-draw can never throw.
    try {
        $size = Get-TuiSize
        $left = [Math]::Max(0, [Math]::Min($Left, [Math]::Max(0, $size.Width - 1)))
        $top = [Math]::Max(0, [Math]::Min($Top, [Math]::Max(0, $size.Height - 1)))
        [Console]::SetCursorPosition($left, $top)
    } catch { }
}

# Virtual-terminal processing (Microsoft Learn: Console Virtual
# Terminal Sequences): Windows Terminal enables ENABLE_VIRTUAL_
# TERMINAL_PROCESSING (0x0004) by default for launched processes;
# classic conhost does not, so ANSI color/alt-buffer sequences are
# ignored there until the app enables it (and restores the
# original mode on exit). Enable returns the previous mode on
# success or $null when VT is unavailable (caller degrades).
if (-not ('TuiNative.ConsoleMode' -as [type])) {
    Add-Type -Namespace TuiNative -Name ConsoleMode -MemberDefinition @'
[DllImport("kernel32.dll", SetLastError = true)]
public static extern bool GetConsoleMode(IntPtr handle, out uint mode);
[DllImport("kernel32.dll", SetLastError = true)]
public static extern bool SetConsoleMode(IntPtr handle, uint mode);
[DllImport("kernel32.dll", SetLastError = true)]
public static extern IntPtr GetStdHandle(int nStdHandle);
'@
}

function Enable-TuiVirtualTerminal {
    try {
        $handle = [TuiNative.ConsoleMode]::GetStdHandle(-11)
        if ($handle -eq [IntPtr]::Zero -or $handle -eq [IntPtr]::new(-1)) { return $null }
        $mode = 0
        if (-not [TuiNative.ConsoleMode]::GetConsoleMode($handle, [ref]$mode)) { return $null }
        if (($mode -band 0x0004) -eq 0) {
            if (-not [TuiNative.ConsoleMode]::SetConsoleMode($handle, $mode -bor 0x0004)) { return $null }
        }
        return $mode
    } catch { return $null }
}

function Restore-TuiVirtualTerminal {
    param($PreviousMode)
    if ($null -eq $PreviousMode) { return }
    try {
        $handle = [TuiNative.ConsoleMode]::GetStdHandle(-11)
        if ($handle -ne [IntPtr]::Zero -and $handle -ne [IntPtr]::new(-1)) {
            $null = [TuiNative.ConsoleMode]::SetConsoleMode($handle, [uint32]$PreviousMode)
        }
    } catch { }
}

function Truncate-Line {
    param([string]$Text, [int]$Max)
    if ($Max -lt 1) { return '' }
    if ($Text.Length -le $Max) { return $Text }
    if ($Max -le 3) { return $Text.Substring(0, $Max) }
    return $Text.Substring(0, $Max - 3) + '...'
}

function Write-FrameBox {
    param(
        [string]$Title,
        [string[]]$Lines,
        [int]$Width,
        [int]$Height,
        [int]$Left,
        [int]$TopRow = 3,
        [hashtable]$Glyphs,
        [ConsoleColor]$BorderColor,
        [int]$Inset = 0,
        [switch]$Colorize
    )
    $innerW = [Math]::Max(1, $Width - 2)
    $bottom = $Glyphs.BL + ($Glyphs.H * $innerW) + $Glyphs.BR
    $cursorLine = [Math]::Min($Lines.Count, [Math]::Max(0, $Height - 2))
    Write-FrameBoxTop -Title $Title -Width $Width -Left $Left -TopRow $TopRow -Glyphs $Glyphs -BorderColor $BorderColor
    for ($r = 0; $r -lt $cursorLine; $r++) {
        Set-TuiCursorPosition($Left, $TopRow + 1 + $r)
        Write-Host "$($Glyphs.V)" -ForegroundColor $BorderColor -NoNewline
        if ($Colorize) {
            Write-ColorizedRow -Text ([string]$Lines[$r]) -InnerW $innerW -Inset $Inset
        } else {
            $content = Format-BoxLine -Text ([string]$Lines[$r]) -InnerW $innerW -Inset $Inset
            Write-Host $content -NoNewline
        }
        Write-Host "$($Glyphs.V)" -ForegroundColor $BorderColor -NoNewline
    }
    for ($r = $cursorLine; $r -lt $Height - 2; $r++) {
        Set-TuiCursorPosition($Left, $TopRow + 1 + $r)
        Write-Host "$($Glyphs.V)" -ForegroundColor $BorderColor -NoNewline
        Write-Host (' ' * $innerW) -NoNewline
        Write-Host "$($Glyphs.V)" -ForegroundColor $BorderColor -NoNewline
    }
    Set-TuiCursorPosition($Left, $TopRow + $Height - 1)
    Write-Host $bottom -ForegroundColor $BorderColor -NoNewline
}

function Write-FrameBoxTop {
    param(
        [string]$Title,
        [int]$Width,
        [int]$Left,
        [int]$TopRow = 3,
        [hashtable]$Glyphs,
        [ConsoleColor]$BorderColor
    )
    # Top border + title overlay only. Used by Write-FrameBox (full draw)
    # and by the run poll to repair rows overwritten by a child process
    # writing progress directly to the host console (Compress-Archive's
    # Write-Progress bypasses redirected logs — see installer.mjs
    # stdio:'inherit'); rewriting identical cells is invisible.
    $innerW = [Math]::Max(1, $Width - 2)
    $top = $Glyphs.TL + ($Glyphs.H * $innerW) + $Glyphs.TR
    Set-TuiCursorPosition($Left, $TopRow)
    Write-Host $top -ForegroundColor $BorderColor -NoNewline
    if ($Title) {
        Set-TuiCursorPosition($Left + 2, $TopRow)
        Write-Host " $Title " -ForegroundColor $BorderColor -NoNewline
    }
}

function Get-PaneLayout {
    param([int]$TermHeight)
    # Rows: 0-2 framed title bar, 3.. upper panes, 1 blank, console
    # pane, framed bottom bar at Height-4..Height-2, last row blank
    # (writing the final screen cell scrolls the viewport).
    $consoleH = [Math]::Min(12, [Math]::Max(5, [int]($TermHeight / 4)))
    $upperH = $TermHeight - 8 - $consoleH
    if ($upperH -lt 6) { $upperH = 6; $consoleH = [Math]::Max(4, $TermHeight - 14) }
    return [pscustomobject]@{ UpperH = $upperH; ConsoleH = $consoleH; ConsoleTop = 3 + $upperH + 1 }
}

function Write-ConsolePane {
    param(
        [string[]]$Lines,
        [int]$Width,
        [int]$Top,
        [int]$Height,
        [string]$Title,
        [hashtable]$Glyphs,
        [int]$Inset = 1,
        [int]$Left = 0,
        [switch]$Colorize
    )
    $inner = [Math]::Max(1, $Height - 2)
    $tail = @()
    if ($Lines -and $Lines.Count -gt 0) {
        $start = [Math]::Max(0, $Lines.Count - $inner)
        $tail = @($Lines[$start..($Lines.Count - 1)])
    }
    if ($tail.Count -eq 0) {
        $consolePlaceholder = '(no output yet — run an action)'
        if (Get-Command Get-HelixTuiConfig -ErrorAction SilentlyContinue) {
            $consolePlaceholder = [string](Get-HelixTuiConfig).ConsolePlaceholder
        }
        $tail = @($consolePlaceholder)
    }
    Write-FrameBox -Title $Title -Lines $tail -Width $Width -Height $Height -Left $Left -TopRow $Top -Glyphs $Glyphs -BorderColor ([ConsoleColor]::DarkGray) -Inset $Inset -Colorize:$Colorize
}

function Write-BottomBar {
    param(
        [string]$LeftText,
        [string]$RightText,
        [int]$Width,
        [int]$Height,
        [hashtable]$Glyphs,
        [int]$Left = 0
    )
    # Framed hint bar mirroring the title bar: top border at
    # Height-4, text at Height-3, bottom border at Height-2.
    # The last row stays blank — writing the final screen cell
    # scrolls the viewport and shifts the whole frame.
    $innerW = [Math]::Max(1, $Width - 2)
    $border = $Glyphs.H * $innerW
    Set-TuiCursorPosition($Left, $Height - 4)
    Write-Host "$($Glyphs.TL)$border$($Glyphs.TR)" -ForegroundColor Cyan -NoNewline
    $textW = [Math]::Max(1, $innerW - 2)
    $leftTextPart = Truncate-Line -Text $LeftText -Max ([Math]::Max(1, $textW - $RightText.Length - 1))
    $barText = ' ' + $leftTextPart + (' ' * [Math]::Max(0, $textW - $leftTextPart.Length - $RightText.Length)) + $RightText + ' '
    Set-TuiCursorPosition($Left, $Height - 3)
    Write-Host "$($Glyphs.V)" -ForegroundColor Cyan -NoNewline
    Write-Host $barText -ForegroundColor Gray -NoNewline
    Write-Host "$($Glyphs.V)" -ForegroundColor Cyan -NoNewline
    Set-TuiCursorPosition($Left, $Height - 2)
    Write-Host "$($Glyphs.BL)$border$($Glyphs.BR)" -ForegroundColor Cyan -NoNewline
}

function Update-BottomBarText {
    param(
        [string]$LeftText,
        [string]$RightText,
        [int]$Width,
        [int]$Height,
        [int]$Left = 0
    )
    # Interior-only update of the bottom bar text row (borders untouched).
    $innerW = [Math]::Max(1, $Width - 2)
    $textW = [Math]::Max(1, $innerW - 2)
    $leftTextPart = Truncate-Line -Text $LeftText -Max ([Math]::Max(1, $textW - $RightText.Length - 1))
    $barText = ' ' + $leftTextPart + (' ' * [Math]::Max(0, $textW - $leftTextPart.Length - $RightText.Length)) + $RightText + ' '
    try {
        Set-TuiCursorPosition($Left + 1, $Height - 3)
        Write-Host $barText -NoNewline
    } catch { }
}

# ── Content-only refresh ───────────────────────────────────────────────────────
# Frames (title/pane/console/bottom bars) are drawn ONCE per view+size by the
# entry loop; navigation and streaming then rewrite only interior rows that
# changed (see Update-BoxContent). Borders/titles are never redrawn on nav.
# Padding: Format-BoxLine is the single place interior text is inset from the
# borders; Write-FrameBox (full draw) and Update-BoxContent (diff update)
# both go through it so the two paths can never disagree.

function Get-DisplayedRows {
    param([string[]]$Lines, [int]$InnerH, [string]$Mode, [string]$Placeholder)
    if ($Lines -is [string]) { $Lines = @($Lines) }
    if ($InnerH -lt 1) { return @() }
    if (-not $Lines -or $Lines.Count -eq 0) {
        if ($Placeholder) { return @($Placeholder) }
        return @()
    }
    if ($Mode -eq 'End') {
        $start = [Math]::Max(0, $Lines.Count - $InnerH)
        return @($Lines[$start..($Lines.Count - 1)] | Select-Object -First $InnerH)
    }
    return @($Lines | Select-Object -First $InnerH)
}

function Update-BoxContent {
    param(
        [string[]]$Lines,
        [int]$Width,
        [int]$TopRow,
        [int]$Height,
        [int]$Left,
        [string]$Mode = 'Start',
        [string]$Placeholder = '',
        [string[]]$PrevLines,
        [int]$Inset = 0,
        [switch]$Colorize
    )
    # Rewrite only changed interior rows; borders are NEVER touched
    # (writes start at Left+1 and span exactly the interior width).
    # Returns displayed rows for $PrevLines. Formatting goes through
    # Format-BoxLine — the same code the full-draw path uses — so a
    # diff update can never disagree with the frame it updates.
    $innerW = [Math]::Max(1, $Width - 2)
    $innerH = [Math]::Max(0, $Height - 2)
    $displayed = @(Get-DisplayedRows -Lines $Lines -InnerH $innerH -Mode $Mode -Placeholder $Placeholder)
    for ($r = 0; $r -lt $innerH; $r++) {
        $desired = ''
        if ($r -lt $displayed.Count) { $desired = [string]$displayed[$r] }
        $prev = ''
        if ($PrevLines -and $r -lt $PrevLines.Count) { $prev = [string]$PrevLines[$r] }
        if ($desired -ne $prev) {
            try {
                Set-TuiCursorPosition($Left + 1, $TopRow + 1 + $r)
                if ($Colorize) {
                    Write-ColorizedRow -Text $desired -InnerW $innerW -Inset $Inset
                } else {
                    $formatted = Format-BoxLine -Text $desired -InnerW $innerW -Inset $Inset
                    Write-Host $formatted -NoNewline
                }
            } catch { }
        }
    }
    return $displayed
}

function Format-BoxLine {
    param([string]$Text, [int]$InnerW, [int]$Inset = 0)
    # Pure formatting (unit-testable headless): text truncated to the
    # interior minus the inset on BOTH sides, left-padded with Inset
    # spaces and right-padded to the full interior width. Result length
    # is exactly $InnerW (when $InnerW >= 1).
    if ($InnerW -lt 1) { return '' }
    $inset = [Math]::Max(0, [Math]::Min($Inset, [Math]::Max(0, $InnerW - 1)))
    $avail = [Math]::Max(1, $InnerW - (2 * $inset))
    $content = Truncate-Line -Text $Text -Max $avail
    $leftPad = ' ' * $inset
    $rightPad = ' ' * [Math]::Max(0, $InnerW - $inset - $content.Length)
    return ($leftPad + $content + $rightPad)
}

function Get-ColorSegments {
    param([string]$Text)
    # Pure syntax classification for pane lines. Returns segments
    # @{Text; Color} whose concatenation is EXACTLY $Text (invariant
    # the renderers rely on). Color $null = console default.
    # Classes (first match wins): dim placeholders, error, warn,
    # success, progress, stage header; segment highlights: menu
    # cursor, [scope] prefix/suffix, label:, READY/MISSING, -> path.
    if ($null -eq $Text) { $Text = '' }
    $none = $null
    $trimmed = $Text.Trim()
    if ($trimmed -eq '') { return ,@(@{ Text = $Text; Color = $none }) }
    $base = $none
    if ($trimmed.StartsWith('(') -and ($trimmed -like '*no output yet*' -or $trimmed -like '*output tail*')) { $base = [ConsoleColor]::DarkGray }
    elseif ($Text -match '(?i)\b(error|failed|failure|exception|aborting)\b' -or $trimmed.StartsWith('x ')) { $base = [ConsoleColor]::Red }
    elseif ($Text -match '(?i)\bwarn(ing)?\b') { $base = [ConsoleColor]::Yellow }
    elseif ($Text -match '✓' -or $Text -match '(?i)\b(pass|passed|success|succeeded)\b' -or $Text -match '\bOK\b') { $base = [ConsoleColor]::Green }
    elseif ($Text -match '(?i)creation is in progress' -or $Text -match '(?i)\bin progress\b' -or $Text -match '^\[[^\]]{10,}\]\s*$') { $base = [ConsoleColor]::DarkCyan }
    elseif (($trimmed.StartsWith('—') -or $trimmed.StartsWith('--')) -and $Text -match '\[[^\]]+:[^\]]+\]\s*$') { $base = [ConsoleColor]::Yellow }
    # '*log:' labels (Full log:/Error log:) are OUR detail lines, not
    # errors — the keyword rules above would paint 'Error log:' red.
    # Demote to label treatment (cyan label, default value).
    $mEarlyLabel = [regex]::Match($Text, '^([A-Za-z][^:]{0,24}:)(\s*)(.*)$')
    if ($mEarlyLabel.Success -and $mEarlyLabel.Groups[1].Value.TrimEnd(':') -match '(?i)log$') { $base = $none }

    # Menu cursor marker on the selected row.
    if ($Text.StartsWith('> ') -and $null -eq $base) {
        return ,@(@{ Text = $Text.Substring(0, 2); Color = [ConsoleColor]::Cyan }, @{ Text = $Text.Substring(2); Color = $none })
    }
    # [scope] suffix (stage headers): scope in Cyan over the base color.
    $mSuffix = [regex]::Match($Text, '\s(\[[^\]]+\])\s*$')
    if ($mSuffix.Success -and $null -ne $base) {
        $main = $Text.Substring(0, $mSuffix.Index)
        return ,@(@{ Text = $main; Color = $base }, @{ Text = $Text.Substring($mSuffix.Index); Color = [ConsoleColor]::Cyan })
    }
    # [scope] prefix: scope in Cyan, remainder in base color.
    $mPrefix = [regex]::Match($Text, '^(\[[^\]]+\]\s*)')
    if ($mPrefix.Success) {
        $rest = $Text.Substring($mPrefix.Length)
        $segs = @(@{ Text = $mPrefix.Value; Color = [ConsoleColor]::Cyan })
        if ($rest.Length -gt 0) { $segs += @{ Text = $rest; Color = $base } }
        return ,$segs
    }
    if ($null -eq $base) {
        # Label: "Version: 0.6.0" -> label Cyan; READY green / MISSING red in value.
        $mLabel = [regex]::Match($Text, '^([A-Za-z][^:]{0,24}:)(\s*)(.*)$')
        if ($mLabel.Success -and $mLabel.Groups[3].Value.Trim() -ne '') {
            $segs = @(@{ Text = $mLabel.Groups[1].Value + $mLabel.Groups[2].Value; Color = [ConsoleColor]::Cyan })
            $val = $mLabel.Groups[3].Value
            $mReady = [regex]::Match($val, '\b(READY|MISSING)\b')
            if ($mReady.Success) {
                if ($mReady.Index -gt 0) { $segs += @{ Text = $val.Substring(0, $mReady.Index); Color = $none } }
                $rc = if ($mReady.Value -eq 'READY') { [ConsoleColor]::Green } else { [ConsoleColor]::Red }
                $segs += @{ Text = $mReady.Value; Color = $rc }
                $tail = $val.Substring($mReady.Index + $mReady.Length)
                if ($tail.Length -gt 0) { $segs += @{ Text = $tail; Color = $none } }
            } else {
                $segs += @{ Text = $val; Color = $none }
            }
            return ,$segs
        }
        # Step arrow: path after ' -> ' in DarkCyan.
        $arrowIdx = $Text.IndexOf(' -> ')
        if ($arrowIdx -ge 0) {
            return ,@(@{ Text = $Text.Substring(0, $arrowIdx + 4); Color = $none }, @{ Text = $Text.Substring($arrowIdx + 4); Color = [ConsoleColor]::DarkCyan })
        }
    }
    return ,@(@{ Text = $Text; Color = $base })
}

function Limit-ColorSegments {
    param([object[]]$Segments, [int]$Max)
    # Truncate segments to $Max visible chars with the same '...'
    # convention as Truncate-Line. Pure/testable.
    if ($Max -lt 1) { return ,@() }
    $total = 0
    foreach ($s in $Segments) { $total += ([string]$s.Text).Length }
    if ($total -le $Max) { return ,@($Segments) }
    if ($Max -le 3) {
        $out = @(); $left = $Max
        foreach ($s in $Segments) {
            if ($left -le 0) { break }
            $t = [string]$s.Text
            if ($t.Length -gt $left) { $t = $t.Substring(0, $left) }
            if ($t.Length -gt 0) { $out += @{ Text = $t; Color = $s.Color }; $left -= $t.Length }
        }
        return ,$out
    }
    $budget = $Max - 3
    $out = @(); $lastColor = $null
    foreach ($s in $Segments) {
        if ($budget -le 0) { break }
        $t = [string]$s.Text
        if ($t.Length -gt $budget) { $t = $t.Substring(0, $budget) }
        if ($t.Length -gt 0) { $out += @{ Text = $t; Color = $s.Color }; $lastColor = $s.Color; $budget -= $t.Length }
    }
    $out += @{ Text = '...'; Color = $lastColor }
    return ,$out
}

function Write-ColorizedRow {
    param([string]$Text, [int]$InnerW, [int]$Inset = 0)
    # Write one interior row: inset + colorized segments + right pad,
    # exactly $InnerW visible cells (same geometry as Format-BoxLine).
    if ($InnerW -lt 1) { return }
    $inset = [Math]::Max(0, [Math]::Min($Inset, [Math]::Max(0, $InnerW - 1)))
    $avail = [Math]::Max(1, $InnerW - (2 * $inset))
    if ($inset -gt 0) { Write-Host (' ' * $inset) -NoNewline }
    $allSegs = Get-ColorSegments -Text $Text
    $segs = Limit-ColorSegments -Segments $allSegs -Max $avail
    $written = 0
    foreach ($s in $segs) {
        $t = [string]$s.Text
        if ($t.Length -eq 0) { continue }
        if ($null -eq $s.Color) { Write-Host $t -NoNewline } else { Write-Host $t -ForegroundColor ([ConsoleColor]$s.Color) -NoNewline }
        $written += $t.Length
    }
    $pad = [Math]::Max(0, $InnerW - $inset - $written)
    if ($pad -gt 0) { Write-Host (' ' * $pad) -NoNewline }
}

function Select-DisplayLines {
    param([string[]]$Lines)
    # Console denoising (display layer only; full raw logs are retained
    # on disk — see entry LastLogPath). Strips ANSI escapes, drops
    # host-progress lines and rolldown PLUGIN_TIMINGS tables, collapses
    # blank runs, dedupes consecutive identical lines.
    if ($Lines -is [string]) { $Lines = @($Lines) }
    $out = @()
    $prevBlank = $true
    $prevLine = $null
    $inTimings = $false
    foreach ($raw in @($Lines)) {
        $line = [regex]::Replace([string]$raw, "$([char]27)\[[0-9;]*[A-Za-z]", '')
        $line = $line.TrimEnd("`r")
        $t = $line.Trim()
        if ($t -eq '') {
            # Blank lines occur INSIDE the plugin-timings block; they
            # must not exit it (only a stage/scope line or EOF does).
            if ($inTimings) { $prevBlank = $true; continue }
            if (-not $prevBlank -and $out.Count -gt 0) { $out += '' }
            $prevBlank = $true
            continue
        }
        $prevBlank = $false
        if ($t -match '^\[PLUGIN_TIMINGS\]') { $inTimings = $true; continue }
        if ($inTimings) {
            # Timings block is contiguous noise until a blank line
            # (handled above) or the next app stage/scope line.
            if ($t -match '^(—|\[build:|\[check:|\[dev:|\[clean:|\[sign:|Learn more at https://rolldown\.rs)') { $inTimings = $false }
            else { continue }
        }
        # Timings footer/table rows dropped unconditionally too: a
        # tail-truncated window can start mid-block without the header.
        if ($t -match '^A "-" means calls of that hook') { continue }
        if ($t -match '^To see how much CPU time that hook uses') { continue }
        if ($t -match '^Learn more at https://rolldown\.rs') { $inTimings = $false; continue }
        if ($t -match '^total\s+%build\b') { $inTimings = $true; continue }
        if ($t -match '(?i)creation is in progress') { continue }
        if ($t -match '^\[[#oO>\-\. ]{10,}\]\s*$') { continue }
        if ($null -ne $prevLine -and $line -ceq $prevLine) { continue }
        $out += $line
        $prevLine = $line
    }
    while ($out.Count -gt 0 -and $out[$out.Count - 1] -eq '') { $out = @($out[0..($out.Count - 2)]) }
    return $out
}

function Get-ProgressState {
    param([string[]]$RawLines, [string[]]$DisplayLines)
    # Extract a progress tracker from the RAW stream: explicit 'NN%'
    # (not decimal/plugin-timing percents) or a bracket bar line.
    # Activity falls back to 'creation is in progress...' text, else
    # the last displayed line. Percent -1 = unknown (indeterminate).
    $percent = -1
    $activity = ''
    if ($RawLines -is [string]) { $RawLines = @($RawLines) }
    for ($i = @($RawLines).Count - 1; $i -ge 0; $i--) {
        $t = ([string]$RawLines[$i]).Trim()
        if ($t -eq '') { continue }
        if ($percent -lt 0 -and $t -notmatch 'PLUGIN_TIMINGS') {
            $mPct = [regex]::Match($t, '(?<![\d.])(\d{1,3})\s*%')
            if ($mPct.Success) {
                $v = [int]$mPct.Groups[1].Value
                if ($v -le 100) { $percent = $v }
            }
            if ($percent -lt 0) {
                $mBar = [regex]::Match($t, '^\[([#oO>\-\. ]{10,})\]\s*$')
                if ($mBar.Success) {
                    $inner = $mBar.Groups[1].Value
                    $filled = ([regex]::Matches($inner, '[#oO>]')).Count
                    if ($inner.Length -gt 0) { $percent = [int][Math]::Round(100.0 * $filled / $inner.Length) }
                }
            }
            if ($percent -ge 0 -and $activity -eq '' -and $t -notmatch '^\[[^\]]+\]\s*$') { $activity = $t }
        }
        if ($activity -eq '' -and $t -match '(?i)creation is in progress') { $activity = $t }
        if ($percent -ge 0 -and $activity -ne '') { break }
    }
    if ($activity -eq '' -and $DisplayLines) {
        for ($i = @($DisplayLines).Count - 1; $i -ge 0; $i--) {
            $t = ([string]$DisplayLines[$i]).Trim()
            if ($t -ne '') { $activity = $t; break }
        }
    }
    return [pscustomobject]@{ Percent = $percent; Activity = $activity }
}

function Format-ProgressLines {
    param([int]$Percent, [string]$Activity, [int]$ElapsedSec, [int]$Width)
    # Render the details-pane progress block (1-2 lines). Determinate
    # when a real percent was parsed; otherwise an indeterminate
    # moving marker with elapsed seconds (never a fake percent —
    # the long Compress-Archive/NSIS steps emit no machine-readable
    # percent into the redirected logs; evidence: installer.mjs
    # spawns powershell with stdio:'inherit' and its Write-Progress
    # host rendering bypasses the log files entirely).
    if ($Width -lt 10) { $Width = 10 }
    $barW = [Math]::Max(8, [Math]::Min(20, $Width - 15))
    if ($Percent -ge 0) {
        if ($Percent -gt 100) { $Percent = 100 }
        $filled = [int][Math]::Round($barW * $Percent / 100.0)
        $bar = '[' + ('█' * $filled) + ('░' * ($barW - $filled)) + ']'
        $line1 = "Progress: $bar $Percent%"
    } else {
        $pos = if ($ElapsedSec -ge 0) { $ElapsedSec % $barW } else { 0 }
        $chars = ''
        for ($i = 0; $i -lt $barW; $i++) { $chars += if ($i -eq $pos) { '█' } else { '░' } }
        $line1 = "Progress: [$chars] ${ElapsedSec}s"
    }
    $lines = @((Truncate-Line -Text $line1 -Max $Width))
    if ($Activity -and $Activity.Trim() -ne '') {
        $lines += (Truncate-Line -Text ('  ' + $Activity.Trim()) -Max $Width)
    }
    return $lines
}

function Wrap-TextLines {
    param(
        [string[]]$Lines,
        [int]$Width,
        [string]$Indent = '    '
    )
    # Word-wrap each line to $Width (greedy; over-long words hard-split).
    # Continuation lines carry $Indent (counted in the width). Blank
    # lines pass through. Pure/testable; used for the DETAILS pane so
    # long lines wrap instead of clipping with '...' (see Format-BoxLine).
    if ($Width -lt 5) { return @($Lines) }
    if ($Lines -is [string]) { $Lines = @($Lines) }
    $restAvail = [Math]::Max(1, $Width - $Indent.Length)
    $out = @()
    foreach ($raw in @($Lines)) {
        $line = [string]$raw
        if ($line.Trim() -eq '') { $out += ''; continue }
        if ($line.Length -le $Width -and -not $line.Contains("`t")) { $out += $line; continue }
        $words = @($line -split ' +' | Where-Object { $_ -ne '' })
        $cur = ''
        $first = $true
        foreach ($wordIn in $words) {
            $word = [string]$wordIn
            $limit = if ($first) { $Width } else { $restAvail }
            $prefix = if ($first) { '' } else { $Indent }
            if ($cur -eq '') {
                while ($word.Length -gt $limit) {
                    $out += ($prefix + $word.Substring(0, $limit))
                    $word = $word.Substring($limit)
                    $first = $false; $prefix = $Indent; $limit = $restAvail
                }
                $cur = $word
            } elseif (($cur.Length + 1 + $word.Length) -le $limit) {
                $cur = $cur + ' ' + $word
            } else {
                $out += ($prefix + $cur)
                $first = $false; $prefix = $Indent; $limit = $restAvail
                while ($word.Length -gt $limit) {
                    $out += ($prefix + $word.Substring(0, $limit))
                    $word = $word.Substring($limit)
                }
                $cur = $word
            }
        }
        if ($cur -ne '') {
            $finalPrefix = if ($first) { '' } else { $Indent }
            $out += ($finalPrefix + $cur)
        }
    }
    return $out
}

function Wait-TuiSizeStable {
    param([int]$TimeoutMs = 2500, [int]$QuietPolls = 3, [int]$PollMs = 80)
    # Poll the terminal size until it stops changing (post-maximize /
    # post-resize settle) or the timeout elapses. Returns the final size.
    # The FIRST frame must only be drawn at a settled size; a resize
    # afterwards invalidates the cached frame and forces one full redraw.
    $last = Get-TuiSize
    $quiet = 0
    $elapsed = 0
    while ($elapsed -lt $TimeoutMs -and $quiet -lt $QuietPolls) {
        Start-Sleep -Milliseconds $PollMs
        $elapsed += $PollMs
        $now = Get-TuiSize
        if ($now.Width -eq $last.Width -and $now.Height -eq $last.Height) { $quiet++ } else { $quiet = 0; $last = $now }
    }
    return $last
}

function Write-TitleBar {
    param(
        [string]$Text,
        [string]$RightText,
        [int]$Width,
        [hashtable]$Glyphs,
        [int]$Left = 0
    )
    # Framed three-row title bar (top border / text / bottom border).
    # All writes are -NoNewline at absolute rows: a full-width line
    # ending in a newline scrolls the console by one row.
    $innerW = [Math]::Max(1, $Width - 2)
    $border = $Glyphs.H * $innerW
    Set-TuiCursorPosition($Left, 0)
    Write-Host "$($Glyphs.TL)$border$($Glyphs.TR)" -ForegroundColor Cyan -NoNewline
    $textW = [Math]::Max(1, $innerW - 2)
    $leftTextPart = Truncate-Line -Text $Text -Max ([Math]::Max(1, $textW - $RightText.Length - 1))
    $barText = ' ' + $leftTextPart + (' ' * [Math]::Max(0, $textW - $leftTextPart.Length - $RightText.Length)) + $RightText + ' '
    Set-TuiCursorPosition($Left, 1)
    Write-Host "$($Glyphs.V)" -ForegroundColor Cyan -NoNewline
    Write-Host $barText -ForegroundColor Cyan -NoNewline
    Write-Host "$($Glyphs.V)" -ForegroundColor Cyan -NoNewline
    Set-TuiCursorPosition($Left, 2)
    Write-Host "$($Glyphs.BL)$border$($Glyphs.BR)" -ForegroundColor Cyan -NoNewline
}

# ── Theme glyph adaptation ─────────────────────────────────────────────────
function ConvertTo-FrameGlyphs {
    param($G)
    return @{ TL = $G.TLq; TR = $G.TRq; BL = $G.BLq; BR = $G.BRq; H = $G.BTop; V = $G.BLeft }
}

# ── Three-pane draw (module-owned frame state) ─────────────────────────────
$script:LastOutput = @()
$script:FrameDrawn = $false
$script:DrawnKey = ''
$script:DrawnW = 0
$script:DrawnH = 0
$script:PrevLeft = @()
$script:PrevRight = @()
$script:PrevConsole = @()
$script:PrevBottom = ''

function Add-TuiConsoleLine {
    param([string]$Line)
    if ([string]::IsNullOrWhiteSpace($Line)) { return }
    $maxHistory = 60
    if (Get-Command Get-HelixTuiConfig -ErrorAction SilentlyContinue) {
        $maxHistory = [int](Get-HelixTuiConfig).ConsoleHistoryMax
    }
    $script:LastOutput += $Line
    if ($script:LastOutput.Count -gt $maxHistory) {
        $script:LastOutput = @($script:LastOutput[($script:LastOutput.Count - $maxHistory)..($script:LastOutput.Count - 1)])
    }
}

function Reset-TuiFrame {
    $script:FrameDrawn = $false
}

function Clear-TuiConsoleLine {
    # Empty the console log buffer (next draw shows the placeholder
    # again until new lines are passed in). Used when a new task
    # starts so each task's log begins fresh in the viewport.
    $script:LastOutput = @()
}

function Set-TuiCursorVisible {
    param([bool]$Visible)
    try { [Console]::CursorVisible = $Visible } catch { }
}

function Get-TuiGeometry {
    param([int]$TermWidth, [int]$TermHeight)
    $marginX = 1
    $listRatio = 0.38
    if (Get-Command Get-HelixTuiConfig -ErrorAction SilentlyContinue) {
        $tuiCfg = Get-HelixTuiConfig
        $marginX = [int]$tuiCfg.MarginX
        $listRatio = [double]$tuiCfg.ListRatio
    }
    $contentX = $marginX
    $contentW = [Math]::Max(10, $TermWidth - (2 * $marginX))
    $listWidth = [Math]::Max(28, [int]($contentW * $listRatio))
    $detailWidth = $contentW - $listWidth - 1
    $layout = Get-PaneLayout $TermHeight
    return [pscustomobject]@{
        MarginX = $marginX; ContentX = $contentX; ContentW = $contentW
        ListWidth = $listWidth; DetailWidth = $detailWidth
        PaneHeight = $layout.UpperH; ConsoleTop = $layout.ConsoleTop; ConsoleH = $layout.ConsoleH
    }
}

# Single draw entry for every view: full frame on view/size change,
# content-only row updates otherwise. Caller supplies plain-text lines;
# details are wrapped, console shows the retained output tail.
function Draw-ThreePane {
    param(
        [Parameter(Mandatory = $true)][string]$Key,
        [Parameter(Mandatory = $true)][string]$Title,
        [string]$RightText = '',
        [string]$LeftTitle = 'ACTIONS',
        [string[]]$LeftLines = @(),
        [string[]]$DetailLines = @(),
        [string]$BottomLeft = '',
        [string]$BottomRight = ''
    )
    $cfg = $null
    if (Get-Command Get-HelixTuiConfig -ErrorAction SilentlyContinue) { $cfg = Get-HelixTuiConfig }
    $consolePlaceholder = $(if ($cfg) { [string]$cfg.ConsolePlaceholder } else { '(no output yet — run an action)' })
    # Hide the cursor for the whole draw: a visible cursor teleporting
    # between rewritten rows is the main source of nav glitch/flicker.
    # Callers restore it on exit (Invoke-HelixTui finally block).
    Set-TuiCursorVisible $false
    $glyphs = ConvertTo-FrameGlyphs (Get-TuiGlyphs)
    $size = Get-TuiSize
    if ($script:FrameDrawn -and ($size.Width -ne $script:DrawnW -or $size.Height -ne $script:DrawnH)) {
        $size = Wait-TuiSizeStable
        $script:FrameDrawn = $false
    }
    $minWidth = $(if ($cfg) { [int]$cfg.MinWidth } else { 60 })
    $minHeight = $(if ($cfg) { [int]$cfg.MinHeight } else { 18 })
    if ($size.Width -lt $minWidth -or $size.Height -lt $minHeight) {
        Clear-Host
        Write-Host "Terminal too small (minimum ${minWidth}x${minHeight}). Resize and press any key."
        $null = [Console]::ReadKey($true)
        $script:FrameDrawn = $false
        return (Get-TuiGeometry -TermWidth $size.Width -TermHeight $size.Height)
    }
    $geo = Get-TuiGeometry -TermWidth $size.Width -TermHeight $size.Height
    $detailWrp = @(Wrap-TextLines -Lines $DetailLines -Width ([Math]::Max(10, $geo.DetailWidth - 4)))
    $bottomKey = "$BottomLeft|$BottomRight"
    $needsFull = (-not $script:FrameDrawn) -or ($script:DrawnKey -ne $Key) -or ($size.Width -ne $script:DrawnW) -or ($size.Height -ne $script:DrawnH)
    if ($needsFull) {
        Clear-Host
        Write-TitleBar -Text $Title -RightText $RightText -Width $geo.ContentW -Glyphs $glyphs -Left $geo.ContentX
        $leftBorderColor = $(if ($cfg) { [ConsoleColor][string]$cfg.LeftBorderColor } else { [ConsoleColor]::Cyan })
        $detailBorderColor = $(if ($cfg) { [ConsoleColor][string]$cfg.DetailBorderColor } else { [ConsoleColor]::Gray })
        $detailTitle = $(if ($cfg) { [string]$cfg.DetailTitle } else { 'DETAILS & STATUS' })
        $consoleTitle = $(if ($cfg) { [string]$cfg.ConsoleTitle } else { 'CONSOLE' })
        Write-FrameBox -Title $LeftTitle -Lines $LeftLines -Width $geo.ListWidth -Height $geo.PaneHeight -Left $geo.ContentX -Glyphs $glyphs -BorderColor $leftBorderColor -Inset 1 -Colorize
        Write-FrameBox -Title $detailTitle -Lines $detailWrp -Width $geo.DetailWidth -Height $geo.PaneHeight -Left ($geo.ContentX + $geo.ListWidth + 1) -Glyphs $glyphs -BorderColor $detailBorderColor -Inset 1 -Colorize
        Write-ConsolePane -Lines $script:LastOutput -Width $geo.ContentW -Top $geo.ConsoleTop -Height $geo.ConsoleH -Title $consoleTitle -Glyphs $glyphs -Inset 1 -Left $geo.ContentX -Colorize
        Write-BottomBar -LeftText $BottomLeft -RightText $BottomRight -Width $geo.ContentW -Height $size.Height -Glyphs $glyphs -Left $geo.ContentX
        $script:PrevLeft = @(Get-DisplayedRows -Lines $LeftLines -InnerH ([Math]::Max(0, $geo.PaneHeight - 2)) -Mode 'Start')
        $script:PrevRight = @(Get-DisplayedRows -Lines $detailWrp -InnerH ([Math]::Max(0, $geo.PaneHeight - 2)) -Mode 'Start')
        $script:PrevConsole = @(Get-DisplayedRows -Lines $script:LastOutput -InnerH ([Math]::Max(0, $geo.ConsoleH - 2)) -Mode 'End' -Placeholder $consolePlaceholder)
        $script:PrevBottom = $bottomKey
        $script:FrameDrawn = $true; $script:DrawnKey = $Key; $script:DrawnW = $size.Width; $script:DrawnH = $size.Height
    } else {
        $script:PrevLeft = @(Update-BoxContent -Lines $LeftLines -Width $geo.ListWidth -TopRow 3 -Height $geo.PaneHeight -Left $geo.ContentX -Mode 'Start' -PrevLines $script:PrevLeft -Inset 1 -Colorize)
        $script:PrevRight = @(Update-BoxContent -Lines $detailWrp -Width $geo.DetailWidth -TopRow 3 -Height $geo.PaneHeight -Left ($geo.ContentX + $geo.ListWidth + 1) -Mode 'Start' -PrevLines $script:PrevRight -Inset 1 -Colorize)
        $script:PrevConsole = @(Update-BoxContent -Lines $script:LastOutput -Width $geo.ContentW -TopRow $geo.ConsoleTop -Height $geo.ConsoleH -Left $geo.ContentX -Mode 'End' -Placeholder $consolePlaceholder -PrevLines $script:PrevConsole -Inset 1 -Colorize)
        if ($bottomKey -ne $script:PrevBottom) {
            Update-BottomBarText -LeftText $BottomLeft -RightText $BottomRight -Width $geo.ContentW -Height $size.Height -Left $geo.ContentX
            $script:PrevBottom = $bottomKey
        }
    }
    # Park the (hidden) cursor on the always-blank last row so no
    # caret is ever left blinking mid-frame between keypresses.
    try { Set-TuiCursorPosition(0, [Math]::Max(0, $size.Height - 1)) } catch { }
    return $geo
}

Export-ModuleMember -Function @(
    'Get-TuiSize', 'Truncate-Line', 'Get-PaneLayout', 'Write-FrameBox', 'Write-FrameBoxTop',
    'Write-TitleBar', 'Write-BottomBar', 'Update-BottomBarText', 'Write-ConsolePane',
    'Get-DisplayedRows', 'Update-BoxContent', 'Format-BoxLine', 'Wrap-TextLines',
    'Get-ColorSegments', 'Limit-ColorSegments', 'Write-ColorizedRow', 'Format-ProgressLines',
    'Wait-TuiSizeStable', 'ConvertTo-FrameGlyphs', 'Get-TuiGeometry', 'Draw-ThreePane',
    'Add-TuiConsoleLine', 'Clear-TuiConsoleLine', 'Reset-TuiFrame', 'Set-TuiCursorVisible'
)
