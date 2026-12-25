@{
    RootModule        = 'HelixTui.psm1'
    ModuleVersion     = '0.1.0'
    GUID              = '7f3a9c2e-4b81-4d2a-9e55-3c8a1b6d5e07'
    Author            = 'HELIX Origin'
    CompanyName       = 'HELIX Origin'
    Copyright         = '(c) HELIX Origin. MIT license.'
    Description       = 'Reusable HELIX three-pane TUI engine for PowerShell 5.1 and 7+ scripts: Draw-ThreePane frame rendering, console pane, key/text/confirmation controls, and multi-select lists.'
    PowerShellVersion = '5.1'
    FunctionsToExport = @(
        'Get-HelixTuiConfig', 'Set-HelixTuiConfig', 'Reset-HelixTuiConfig', 'Import-HelixTuiConfig',
        'Get-TuiGlyphs', 'Get-ConsoleDimensions', 'Format-TruncatedText', 'Get-RiskColor',
        'Write-TuiPanelTop', 'Write-TuiPanelBottom', 'Write-TuiPanelEmptyRow', 'Write-TuiPanelTextRow',
        'Write-TuiHeader', 'Write-TuiFooter',
        'Get-TuiSize', 'Truncate-Line', 'Get-PaneLayout', 'Write-FrameBox', 'Write-FrameBoxTop',
        'Write-TitleBar', 'Write-BottomBar', 'Update-BottomBarText', 'Write-ConsolePane',
        'Get-DisplayedRows', 'Update-BoxContent', 'Format-BoxLine', 'Wrap-TextLines',
        'Get-ColorSegments', 'Limit-ColorSegments', 'Write-ColorizedRow', 'Format-ProgressLines',
        'Wait-TuiSizeStable', 'ConvertTo-FrameGlyphs', 'Get-TuiGeometry', 'Draw-ThreePane',
        'Add-TuiConsoleLine', 'Clear-TuiConsoleLine', 'Reset-TuiFrame', 'Set-TuiCursorVisible',
        'Read-TuiKey', 'ConvertTo-TuiKeyFromEscape', 'Read-TuiConfirmation', 'Read-TuiTextInput',
        'Show-FolderPickerDialog', 'Invoke-TuiMultiSelectList', 'Get-TuiRightText',
        'ConvertTo-HelixTuiItem', 'Invoke-HelixTui'
    )
    CmdletsToExport   = @()
    VariablesToExport = @()
    AliasesToExport   = @()
    PrivateData       = @{
        PSData = @{
            Tags       = @('HELIX', 'TUI', 'console', 'three-pane')
            LicenseUri = 'https://opensource.org/licenses/MIT'
        }
    }
}
