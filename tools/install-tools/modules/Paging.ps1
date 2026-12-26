# Paging.ps1 — pure list-window paging math for the TUI menus.
# Dot-sourced by app.ps1. No console/IO dependencies: given a count,
# visible row count, selection, and current offset, decide the offset
# that keeps the selection visible or pages by one screenful.

function Get-ClampedListOffset([int]$Offset, [int]$Count, [int]$Visible) {
    if ($Visible -lt 1) { $Visible = 1 }
    if ($Count -le $Visible) { return 0 }
    return [Math]::Max(0, [Math]::Min($Offset, $Count - $Visible))
}

function Get-OffsetForSelection([int]$Offset, [int]$Selected, [int]$Count, [int]$Visible) {
    $Offset = Get-ClampedListOffset $Offset $Count $Visible
    if ($Selected -lt $Offset) { return $Selected }
    if ($Selected -ge $Offset + $Visible) { return ($Selected - $Visible + 1) }
    return $Offset
}

function Get-PageListOffset([int]$Offset, [int]$Count, [int]$Visible, [int]$Direction) {
    $Offset = Get-ClampedListOffset $Offset $Count $Visible
    return (Get-ClampedListOffset ($Offset + ($Direction * $Visible)) $Count $Visible)
}

function Get-ListWindowTitle([string]$BaseTitle, [int]$Offset, [int]$Count, [int]$Visible) {
    if ($Count -le $Visible) { return $BaseTitle }
    $lastVisible = [Math]::Min($Count, $Offset + $Visible)
    return "$BaseTitle $($Offset + 1)-$lastVisible/$Count"
}
