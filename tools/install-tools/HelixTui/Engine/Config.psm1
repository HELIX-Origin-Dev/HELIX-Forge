Set-StrictMode -Version Latest

# Config.psm1 — HELIX TUI configuration singleton.
#
# Import HelixTui once, then configure it for your own app:
#   Set-HelixTuiConfig -ListRatio 0.35 -DetailTitle 'INFO' -GlyphMode Ascii
#   Import-HelixTuiConfig -Path .\helix-tui.json
#   Reset-HelixTuiConfig
# The engine (Theme/Frame/Controls) reads this config on every call;
# unset keys keep their current values, everything has a sane default.

function Get-HelixTuiDefaults {
    return @{
        GlyphMode          = 'Auto'
        ListRatio          = 0.38
        MarginX            = 1
        MinWidth           = 60
        MinHeight          = 18
        DetailTitle        = 'DETAILS & STATUS'
        ConsoleTitle       = 'CONSOLE'
        LeftBorderColor    = 'Cyan'
        DetailBorderColor  = 'Gray'
        ConsoleHistoryMax  = 60
        ConsolePlaceholder = '(no output yet — run an action)'
        AppTitle           = 'HELIX TUI'
        LeftTitle          = 'ACTIONS'
        BottomLeft         = '[Up/Down] Select  [Enter] Run  [Q] Quit'
        BottomRight        = ''
        Items              = @()
        ElevateAction      = $null
    }
}

function Get-HelixTuiConfig {
    $existing = Get-Variable -Name 'HelixTuiConfig' -Scope Global -ErrorAction SilentlyContinue
    if ($null -eq $existing -or $null -eq $existing.Value) {
        $global:HelixTuiConfig = Get-HelixTuiDefaults
    }
    $snapshot = [pscustomobject]@{}
    foreach ($key in ($global:HelixTuiConfig.Keys | Sort-Object)) {
        $snapshot | Add-Member -NotePropertyName $key -NotePropertyValue $global:HelixTuiConfig[$key]
    }
    return $snapshot
}

function Set-HelixTuiConfig {
    [CmdletBinding()]
    param(
        [ValidateSet('Auto', 'Utf8', 'Oem', 'Ascii')]
        [string]$GlyphMode,

        [double]$ListRatio,
        [int]$MarginX,
        [int]$MinWidth,
        [int]$MinHeight,

        [string]$DetailTitle,
        [string]$ConsoleTitle,

        [ValidateSet('Black', 'DarkBlue', 'DarkGreen', 'DarkCyan', 'DarkRed', 'DarkMagenta', 'DarkYellow', 'Gray',
            'DarkGray', 'Blue', 'Green', 'Cyan', 'Red', 'Magenta', 'Yellow', 'White')]
        [string]$LeftBorderColor,

        [ValidateSet('Black', 'DarkBlue', 'DarkGreen', 'DarkCyan', 'DarkRed', 'DarkMagenta', 'DarkYellow', 'Gray',
            'DarkGray', 'Blue', 'Green', 'Cyan', 'Red', 'Magenta', 'Yellow', 'White')]
        [string]$DetailBorderColor,

        [int]$ConsoleHistoryMax,
        [AllowEmptyString()]
        [string]$ConsolePlaceholder,

        [string]$AppTitle,
        [string]$LeftTitle,
        [AllowEmptyString()]
        [string]$BottomLeft,
        [AllowEmptyString()]
        [string]$BottomRight,

        # Entries for Invoke-HelixTui: hashtables/objects with
        # Label (required), Id, Detail (string or string[]), and an
        # optional Action scriptblock invoked on Enter.
        [object[]]$Items,

        # Optional scriptblock invoked when the user presses [E]
        # (on-demand elevation/relaunch hook, e.g. relaunch elevated).
        # Invoked with no arguments; string results go to the console pane.
        [scriptblock]$ElevateAction
    )

    $null = Get-HelixTuiConfig

    if ($PSBoundParameters.ContainsKey('ListRatio')) {
        if ($ListRatio -lt 0.1 -or $ListRatio -gt 0.9) { throw "ListRatio must be between 0.1 and 0.9 (got $ListRatio)." }
        $global:HelixTuiConfig['ListRatio'] = $ListRatio
    }
    if ($PSBoundParameters.ContainsKey('MarginX')) {
        if ($MarginX -lt 0 -or $MarginX -gt 10) { throw "MarginX must be between 0 and 10 (got $MarginX)." }
        $global:HelixTuiConfig['MarginX'] = $MarginX
    }
    if ($PSBoundParameters.ContainsKey('MinWidth')) {
        if ($MinWidth -lt 20) { throw "MinWidth must be at least 20 (got $MinWidth)." }
        $global:HelixTuiConfig['MinWidth'] = $MinWidth
    }
    if ($PSBoundParameters.ContainsKey('MinHeight')) {
        if ($MinHeight -lt 10) { throw "MinHeight must be at least 10 (got $MinHeight)." }
        $global:HelixTuiConfig['MinHeight'] = $MinHeight
    }
    if ($PSBoundParameters.ContainsKey('GlyphMode')) { $global:HelixTuiConfig['GlyphMode'] = $GlyphMode }
    if ($PSBoundParameters.ContainsKey('DetailTitle')) { $global:HelixTuiConfig['DetailTitle'] = $DetailTitle }
    if ($PSBoundParameters.ContainsKey('ConsoleTitle')) { $global:HelixTuiConfig['ConsoleTitle'] = $ConsoleTitle }
    if ($PSBoundParameters.ContainsKey('LeftBorderColor')) { $global:HelixTuiConfig['LeftBorderColor'] = $LeftBorderColor }
    if ($PSBoundParameters.ContainsKey('DetailBorderColor')) { $global:HelixTuiConfig['DetailBorderColor'] = $DetailBorderColor }
    if ($PSBoundParameters.ContainsKey('ConsoleHistoryMax')) {
        if ($ConsoleHistoryMax -lt 1) { throw "ConsoleHistoryMax must be at least 1 (got $ConsoleHistoryMax)." }
        $global:HelixTuiConfig['ConsoleHistoryMax'] = $ConsoleHistoryMax
    }
    if ($PSBoundParameters.ContainsKey('ConsolePlaceholder')) { $global:HelixTuiConfig['ConsolePlaceholder'] = $ConsolePlaceholder }
    if ($PSBoundParameters.ContainsKey('AppTitle')) { $global:HelixTuiConfig['AppTitle'] = $AppTitle }
    if ($PSBoundParameters.ContainsKey('LeftTitle')) { $global:HelixTuiConfig['LeftTitle'] = $LeftTitle }
    if ($PSBoundParameters.ContainsKey('BottomLeft')) { $global:HelixTuiConfig['BottomLeft'] = $BottomLeft }
    if ($PSBoundParameters.ContainsKey('BottomRight')) { $global:HelixTuiConfig['BottomRight'] = $BottomRight }
    if ($PSBoundParameters.ContainsKey('Items')) { $global:HelixTuiConfig['Items'] = @($Items) }
    if ($PSBoundParameters.ContainsKey('ElevateAction')) { $global:HelixTuiConfig['ElevateAction'] = $ElevateAction }
    return Get-HelixTuiConfig
}

function Reset-HelixTuiConfig {
    $global:HelixTuiConfig = Get-HelixTuiDefaults
    return Get-HelixTuiConfig
}

function Import-HelixTuiConfig {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string]$Path
    )

    if (-not (Test-Path -LiteralPath $Path)) { throw "HelixTui config file not found: $Path" }
    $json = Get-Content -LiteralPath $Path -Raw -Encoding UTF8 | ConvertFrom-Json
    $known = @('GlyphMode', 'ListRatio', 'MarginX', 'MinWidth', 'MinHeight', 'DetailTitle', 'ConsoleTitle',
        'LeftBorderColor', 'DetailBorderColor', 'ConsoleHistoryMax', 'ConsolePlaceholder',
        'AppTitle', 'LeftTitle', 'BottomLeft', 'BottomRight', 'Items')
    $params = @{}
    foreach ($prop in $json.PSObject.Properties) {
        if ($known -contains $prop.Name) {
            if ($prop.Name -eq 'Items') {
                # JSON entries carry Id/Label/Detail only (no scriptblocks).
                $params['Items'] = @(@($prop.Value) | ForEach-Object {
                    [pscustomobject]@{ Id = $_.Id; Label = $_.Label; Detail = $_.Detail; Action = $null }
                })
            } else {
                $params[$prop.Name] = $prop.Value
            }
        } else {
            Write-Warning "HelixTui config: unknown key '$($prop.Name)' ignored."
        }
    }
    if ($params.Count -eq 0) { throw "HelixTui config file contains no known keys: $Path" }
    return Set-HelixTuiConfig @params
}

# Initialize defaults on import so the engine can read config immediately.
$null = Get-HelixTuiConfig

Export-ModuleMember -Function @(
    'Get-HelixTuiConfig', 'Set-HelixTuiConfig', 'Reset-HelixTuiConfig', 'Import-HelixTuiConfig'
)
