Set-StrictMode -Version Latest

# Controls.psm1 — input/dialog controls on the shared three-pane frame
# (Frame.psm1). Interaction contracts and return shapes are preserved from
# the pre-three-pane version; rendering goes through Draw-ThreePane.

function ConvertTo-TuiKeyFromEscape {
    param([string]$Sequence)
    # Pure mapping for VT-input hosts (PS 5.1 under Windows
    # Terminal): arrows/Home/End arrive as ESC [ <final> read
    # char-by-char instead of decoded ConsoleKey values
    # (dotnet/runtime#60107, PowerShell#16443). $Sequence is the
    # final char ("A") or digit+tilde ("5~"). Returns a
    # ConsoleKeyInfo, or $null when unmapped.
    $map = @{
        'A' = [ConsoleKey]::UpArrow
        'B' = [ConsoleKey]::DownArrow
        'C' = [ConsoleKey]::RightArrow
        'D' = [ConsoleKey]::LeftArrow
        'H' = [ConsoleKey]::Home
        'F' = [ConsoleKey]::End
        '1~' = [ConsoleKey]::Home
        '7~' = [ConsoleKey]::Home
        '4~' = [ConsoleKey]::End
        '8~' = [ConsoleKey]::End
        '2~' = [ConsoleKey]::Insert
        '3~' = [ConsoleKey]::Delete
        '5~' = [ConsoleKey]::PageUp
        '6~' = [ConsoleKey]::PageDown
    }
    if (-not $map.ContainsKey($Sequence)) { return $null }
    return [System.ConsoleKeyInfo]::new([char]0, $map[$Sequence], $false, $false, $false)
}

function Read-TuiKey {
    [CmdletBinding()]
    param()
    $key = [Console]::ReadKey($true)
    # Coalesce VT escape sequences when more input is already
    # queued (see ConvertTo-TuiKeyFromEscape). A lone Escape with
    # nothing queued, or a non-'[' second char, passes through.
    if ($key.Key -eq [ConsoleKey]::Escape -and [Console]::KeyAvailable) {
        $second = [Console]::ReadKey($true)
        if ($second.KeyChar -eq '[' -and [Console]::KeyAvailable) {
            $third = [Console]::ReadKey($true)
            $sequence = [string]$third.KeyChar
            if ($third.KeyChar -ge '0' -and $third.KeyChar -le '9' -and [Console]::KeyAvailable) {
                $fourth = [Console]::ReadKey($true)
                $sequence += [string]$fourth.KeyChar
            }
            $mapped = ConvertTo-TuiKeyFromEscape $sequence
            if ($mapped) { return $mapped }
        }
    }
    return $key
}

function Get-TuiRightText {
    param(
        [bool]$IsAdministrator = $false,
        [string]$ReadyText = 'READY'
    )
    $psBadge = "PS $($PSVersionTable.PSVersion.Major).$($PSVersionTable.PSVersion.Minor)"
    $roleText = if ($IsAdministrator) { $ReadyText } elseif ((Get-Command Test-ElevatedBrokerActive -ErrorAction SilentlyContinue) -and (Test-ElevatedBrokerActive)) { 'WORKER' } else { 'READ-ONLY' }
    return "$psBadge | $roleText"
}

function Read-TuiConfirmation {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string]$Prompt,
        [string]$Detail = ''
    )

    $detailLines = @($Prompt)
    if ($Detail) { $detailLines += $Detail }
    $detailLines += @('', '[Y] Yes', '[N] No')
    $null = Draw-ThreePane -Key 'confirm' -Title 'Please Confirm' -LeftTitle 'CONFIRM' `
        -LeftLines @('Confirmation required') -DetailLines $detailLines `
        -BottomLeft '[Y] Yes  [N] No  [Esc] No' -BottomRight 'Confirm'
    while ($true) {
        $k = Read-TuiKey
        if ($k.Key -eq [ConsoleKey]::Y) { return $true }
        if ($k.Key -eq [ConsoleKey]::N -or $k.Key -eq [ConsoleKey]::Escape) { return $false }
        if ($k.Key -eq [ConsoleKey]::C -and $k.Modifiers.HasFlag([ConsoleModifiers]::Control)) { return $false }
    }
}

function Read-TuiTextInput {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string]$Label,
        [string]$DefaultValue = ''
    )

    $buffer = ''
    while ($true) {
        $detailLines = @($Label)
        if ($DefaultValue) { $detailLines += "[$DefaultValue]" }
        $detailLines += @('', "> $buffer")
        $null = Draw-ThreePane -Key 'textinput' -Title 'Enter Value' -LeftTitle 'INPUT' `
            -LeftLines @($Label) -DetailLines $detailLines `
            -BottomLeft '[Enter] Confirm  [Esc] Use default' -BottomRight 'Input'
        $k = Read-TuiKey
        if ($k.Key -eq [ConsoleKey]::Enter) {
            $line = $buffer.Trim().Trim('"')
            if ([string]::IsNullOrWhiteSpace($line)) { return $DefaultValue }
            return $line
        }
        if ($k.Key -eq [ConsoleKey]::Escape) { return $DefaultValue }
        if ($k.Key -eq [ConsoleKey]::C -and $k.Modifiers.HasFlag([ConsoleModifiers]::Control)) { return $DefaultValue }
        if ($k.Key -eq [ConsoleKey]::Backspace) {
            if ($buffer.Length -gt 0) { $buffer = $buffer.Substring(0, $buffer.Length - 1) }
        } elseif ($k.KeyChar -and -not [char]::IsControl($k.KeyChar)) {
            $buffer += $k.KeyChar
        }
    }
}

function Show-FolderPickerDialog {
    <#
    .SYNOPSIS
      Opens the native Windows FolderBrowserDialog when available (falls back cleanly to text input).
    #>
    [CmdletBinding()]
    param(
        [string]$Description = 'Select a folder to scan for executables'
    )

    try {
        Add-Type -AssemblyName System.Windows.Forms -ErrorAction Stop
        $dlg = New-Object System.Windows.Forms.FolderBrowserDialog
        $dlg.Description = $Description
        $dlg.ShowNewFolderButton = $false
        $res = $dlg.ShowDialog()
        $selected = if ($res -eq [System.Windows.Forms.DialogResult]::OK) { $dlg.SelectedPath } else { '' }
        $dlg.Dispose()
        Reset-TuiFrame
        return $selected
    } catch {
        Reset-TuiFrame
        return ''
    }
}

function Invoke-TuiMultiSelectList {
    <#
    .SYNOPSIS
      Compact, flicker-free keyboard multi-select scrollable table for PowerShell 5.1 & 7+.
      Returns [pscustomobject]@{ Action = 'Confirm'|'Back'|'CustomKey'; Key = ...; Selected = @(...); Current = ... }.
      Three-pane rendering: items left, details/status right, console tail below.
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string]$ViewTitle,
        [bool]$IsAdministrator = $false,
        [string]$ReadyText = 'READY',
        [string]$AppTitle = '',
        [Parameter(Mandatory = $true)]
        [AllowEmptyCollection()]
        [psobject[]]$Items,
        [Parameter(Mandatory = $true)]
        [scriptblock]$FormatRow,
        [scriptblock]$FormatDetail,
        [string]$PrimaryActionLabel = 'Apply Selected',
        [string]$ExtraHints = '',
        [char[]]$CustomKeys = @(),
        [switch]$AllowBlockedSelect
    )

    $g = Get-TuiGlyphs
    $selectedMap = @{}
    for ($i = 0; $i -lt $Items.Count; $i++) {
        $item = $Items[$i]
        $defSel = $false
        if ($null -ne $item.PSObject.Properties['DefaultSelect'] -and $item.DefaultSelect) {
            $defSel = $true
        }
        $selectedMap[$i] = $defSel
    }

    $filter = ''
    $cursor = 0
    $scroll = 0
    $statusMsg = ''
    $statusCol = [ConsoleColor]::DarkGray

    while ($true) {
        $size = Get-TuiSize
        $geo0 = Get-TuiGeometry -TermWidth $size.Width -TermHeight $size.Height
        $pageSize = [Math]::Max(1, $geo0.PaneHeight - 2)

        $visibleIndices = New-Object System.Collections.Generic.List[int]
        for ($i = 0; $i -lt $Items.Count; $i++) {
            if (-not $filter) {
                $visibleIndices.Add($i)
            } else {
                $rowObj = & $FormatRow $Items[$i]
                $hay = ($rowObj.SearchText)
                if ($hay -and $hay.IndexOf($filter, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
                    $visibleIndices.Add($i)
                }
            }
        }

        if ($visibleIndices.Count -eq 0) {
            $cursor = 0
            $scroll = 0
        } else {
            if ($cursor -ge $visibleIndices.Count) { $cursor = $visibleIndices.Count - 1 }
            if ($cursor -lt 0) { $cursor = 0 }
        }
        if ($cursor -lt $scroll) { $scroll = $cursor }
        if ($cursor -ge ($scroll + $pageSize)) { $scroll = $cursor - $pageSize + 1 }

        $selectedCount = (@($selectedMap.Keys | Where-Object { $selectedMap[$_] })).Count
        $end = -1
        if ($visibleIndices.Count -gt 0) { $end = [Math]::Min($visibleIndices.Count - 1, $scroll + $pageSize - 1) }

        $detailLines = @()
        if ($visibleIndices.Count -gt 0 -and $FormatDetail) {
            $detailText = & $FormatDetail $Items[$visibleIndices[$cursor]]
            $detailLines = @($detailText -split '\|' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
        }
        if ($detailLines.Count -eq 0) { $detailLines = @('No item highlighted.') }
        $percent = 0
        if ($visibleIndices.Count -gt 0) { $percent = [int][Math]::Round(100 * $selectedCount / $visibleIndices.Count) }
        $filterVal = if ($filter) { $filter } else { '(none)' }

        $detailLines += ''
        $detailLines += "Selected: $selectedCount"
        $detailLines += "Visible: $($visibleIndices.Count)/$($Items.Count)"
        $detailLines += "Filter: $filterVal"
        if ($statusMsg) { $detailLines += $statusMsg }
        $detailLines += ''
        $detailLines += 'COMPACT PROGRESS:'
        $detailLines += 'Selected items'
        $detailLines += @(Format-ProgressLines -Percent $percent -Activity '' -ElapsedSec 0 -Width ([Math]::Max(10, $geo0.DetailWidth - 4)))

        $leftLines = @()
        for ($v = $scroll; $v -le $end; $v++) {
            $idx = $visibleIndices[$v]
            $item = $Items[$idx]
            $isCur = ($v -eq $cursor)
            $isSel = [bool]$selectedMap[$idx]
            $canSel = $true
            if (-not $AllowBlockedSelect -and $null -ne $item.PSObject.Properties['CanAllow'] -and (-not $item.CanAllow)) {
                $canSel = $false
            }
            $row = & $FormatRow $item
            $ptr = if ($isCur) { [string]$g.Ptr } else { ' ' }
            $box = if (-not $canSel) { '[!]' } elseif ($isSel) { "[$($g.Check)]" } else { '[ ]' }
            $badge = ([string]$row.Badge).PadRight(9)
            $prefix = " $ptr $box $badge "
            $avail = [Math]::Max(8, $geo0.ListWidth - 4 - $prefix.Length)
            $text = Format-TruncatedText -Text ([string]$row.Label) -MaxLength $avail -FromLeft:([bool]$row.TruncateLeft)
            $leftLines += ($prefix + $text)
        }
        if ($leftLines.Count -eq 0) { $leftLines += '  (no items)' }

        $hint = "[Up/Dn] Move  [Left/Right] Page  [Space] Toggle  [A] All Safe  [N] None  [/] Filter  [Enter] $PrimaryActionLabel  [Esc] Back"
        if ($ExtraHints) { $hint = "$hint  $ExtraHints" }
        $titleText = if ($AppTitle) { "$AppTitle - $ViewTitle" } else { $ViewTitle }
        $null = Draw-ThreePane -Key "list|$ViewTitle" -Title $titleText `
            -RightText (Get-TuiRightText -IsAdministrator $IsAdministrator -ReadyText $ReadyText) `
            -LeftTitle (Format-TruncatedText -Text $ViewTitle -MaxLength ([Math]::Max(4, $geo0.ListWidth - 6))) `
            -LeftLines $leftLines -DetailLines $detailLines -BottomLeft $hint -BottomRight $ViewTitle

        $k = Read-TuiKey
        $statusMsg = ''

        switch ($k.Key) {
            ([ConsoleKey]::UpArrow)   { if ($cursor -gt 0) { $cursor-- } }
            ([ConsoleKey]::DownArrow) { if ($cursor -lt ($visibleIndices.Count - 1)) { $cursor++ } }
            ([ConsoleKey]::PageUp)     { $cursor = [Math]::Max(0, $cursor - $pageSize) }
            ([ConsoleKey]::PageDown)   { $cursor = [Math]::Min([Math]::Max(0, $visibleIndices.Count - 1), $cursor + $pageSize) }
            ([ConsoleKey]::LeftArrow)  { $cursor = [Math]::Max(0, $cursor - $pageSize) }
            ([ConsoleKey]::RightArrow) { $cursor = [Math]::Min([Math]::Max(0, $visibleIndices.Count - 1), $cursor + $pageSize) }
            ([ConsoleKey]::Home)      { $cursor = 0 }
            ([ConsoleKey]::End)       { $cursor = [Math]::Max(0, $visibleIndices.Count - 1) }
            ([ConsoleKey]::Spacebar)  {
                if ($visibleIndices.Count -gt 0) {
                    $idx = $visibleIndices[$cursor]
                    $item = $Items[$idx]
                    $canSel = $true
                    if (-not $AllowBlockedSelect -and $null -ne $item.PSObject.Properties['CanAllow'] -and (-not $item.CanAllow)) {
                        $canSel = $false
                    }
                    if ($canSel) {
                        $selectedMap[$idx] = -not [bool]$selectedMap[$idx]
                    } else {
                        $statusMsg = "BLOCKED by Safety Policy: $($item.SummaryReason)"
                        $statusCol = [ConsoleColor]::Red
                    }
                }
            }
            ([ConsoleKey]::A) {
                foreach ($idx in $visibleIndices) {
                    $item = $Items[$idx]
                    $canSel = $true
                    if (-not $AllowBlockedSelect -and $null -ne $item.PSObject.Properties['CanAllow'] -and (-not $item.CanAllow)) {
                        $canSel = $false
                    }
                    if ($canSel) { $selectedMap[$idx] = $true }
                }
                $statusMsg = 'Selected all eligible items in current view.'
                $statusCol = [ConsoleColor]::Green
            }
            ([ConsoleKey]::N) {
                foreach ($idx in $visibleIndices) { $selectedMap[$idx] = $false }
                $statusMsg = 'Cleared selection.'
                $statusCol = [ConsoleColor]::DarkGray
            }
            ([ConsoleKey]::Enter) {
                $picked = @()
                for ($i = 0; $i -lt $Items.Count; $i++) {
                    if ($selectedMap[$i]) { $picked += $Items[$i] }
                }
                $curObj = if ($visibleIndices.Count -gt 0) { $Items[$visibleIndices[$cursor]] } else { $null }
                return [pscustomobject]@{
                    Action   = 'Confirm'
                    Key      = 'Enter'
                    Selected = $picked
                    Current  = $curObj
                }
            }
            ([ConsoleKey]::Escape) {
                if ($filter) {
                    $filter = ''
                    $cursor = 0
                    $scroll = 0
                } else {
                    return [pscustomobject]@{ Action = 'Back'; Key = 'Escape'; Selected = @(); Current = $null }
                }
            }
            default {
                if ($k.KeyChar -eq '/') {
                    $filter = Read-TuiTextInput -Label 'Filter text (blank to clear)' -DefaultValue ''
                    $cursor = 0
                    $scroll = 0
                } elseif ($CustomKeys.Count -gt 0) {
                    $chUpper = [char]::ToUpperInvariant($k.KeyChar)
                    if ($CustomKeys -contains $chUpper) {
                        $picked = @()
                        for ($i = 0; $i -lt $Items.Count; $i++) {
                            if ($selectedMap[$i]) { $picked += $Items[$i] }
                        }
                        $curObj = if ($visibleIndices.Count -gt 0) { $Items[$visibleIndices[$cursor]] } else { $null }
                        return [pscustomobject]@{
                            Action   = 'CustomKey'
                            Key      = [string]$chUpper
                            Selected = $picked
                            Current  = $curObj
                        }
                    }
                }
            }
        }
    }
}

Export-ModuleMember -Function @(
    'Read-TuiKey',
    'ConvertTo-TuiKeyFromEscape',
    'Read-TuiConfirmation',
    'Read-TuiTextInput',
    'Show-FolderPickerDialog',
    'Invoke-TuiMultiSelectList',
    'Get-TuiRightText'
)
