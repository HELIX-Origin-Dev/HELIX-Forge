# HelixTui.psm1 — HELIX TUI root module (PowerShell 5.1 & 7+).
#
# Loads the shared three-pane engine (Engine\Theme.psm1,
# Engine\Frame.psm1, Engine\Controls.psm1) preserved from the HELIX
# PowerShell tools, and re-exports its functions so consumers can
# Import-Module HelixTui once and call Draw-ThreePane, Read-TuiKey,
# Read-TuiConfirmation, Invoke-TuiMultiSelectList, etc. directly
# from their own scripts.
Set-StrictMode -Version Latest

$engineFiles = @(
    (Join-Path $PSScriptRoot 'Engine\Config.psm1')
    (Join-Path $PSScriptRoot 'Engine\Theme.psm1')
    (Join-Path $PSScriptRoot 'Engine\Frame.psm1')
    (Join-Path $PSScriptRoot 'Engine\Controls.psm1')
    (Join-Path $PSScriptRoot 'Engine\App.psm1')
)
foreach ($engineFile in $engineFiles) {
    if (-not (Test-Path -LiteralPath $engineFile)) {
        throw "HelixTui engine module missing: $engineFile"
    }
    Import-Module -Name $engineFile -Force -DisableNameChecking
}

Export-ModuleMember -Function @(
    # Config.psm1
    'Get-HelixTuiConfig', 'Set-HelixTuiConfig', 'Reset-HelixTuiConfig', 'Import-HelixTuiConfig',
    # Theme.psm1
    'Get-TuiGlyphs', 'Get-ConsoleDimensions', 'Format-TruncatedText', 'Get-RiskColor',
    'Write-TuiPanelTop', 'Write-TuiPanelBottom', 'Write-TuiPanelEmptyRow', 'Write-TuiPanelTextRow',
    'Write-TuiHeader', 'Write-TuiFooter',
    # Frame.psm1
    'Get-TuiSize', 'Truncate-Line', 'Get-PaneLayout', 'Write-FrameBox', 'Write-FrameBoxTop',
    'Write-TitleBar', 'Write-BottomBar', 'Update-BottomBarText', 'Write-ConsolePane',
    'Get-DisplayedRows', 'Update-BoxContent', 'Format-BoxLine', 'Wrap-TextLines',
    'Get-ColorSegments', 'Limit-ColorSegments', 'Write-ColorizedRow', 'Format-ProgressLines',
    'Wait-TuiSizeStable', 'ConvertTo-FrameGlyphs', 'Get-TuiGeometry', 'Draw-ThreePane',
    'Add-TuiConsoleLine', 'Clear-TuiConsoleLine', 'Reset-TuiFrame', 'Set-TuiCursorVisible',
    # Controls.psm1
    'Read-TuiKey', 'ConvertTo-TuiKeyFromEscape', 'Read-TuiConfirmation', 'Read-TuiTextInput',
    'Show-FolderPickerDialog', 'Invoke-TuiMultiSelectList', 'Get-TuiRightText',
    # App.psm1
    'ConvertTo-HelixTuiItem', 'Invoke-HelixTui'
)
