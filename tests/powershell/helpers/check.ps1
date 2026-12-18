<#
.SYNOPSIS
    PowerShell static checks for the lab global suite (check 9).

.DESCRIPTION
    Modes:
      Ast    - ParseFile every .ps1/.psm1 under -Root (excluding .git,
               node_modules, docs); report parse errors and PS7-only
               operator tokens (&&, ||, ??, ??=), which break PS 5.1.
      Import - Import-Module every .psm1 under <Root>\src recursively;
               report failures. (Repo module lists stay in the repos'
               own suites; discovery here is deliberately generic.)

    Output: one JSON document on stdout:
      { Mode, Files: [{ File, ParseErrors[], Ps7OnlyTokens, Imported, ImportError }] }

    Invoked by global-suite.mjs via pwsh or Windows PowerShell; never
    interactive (-NonInteractive is passed by the caller).
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Root,
  [ValidateSet('Ast', 'Import')][string]$Mode = 'Ast'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Continue'

$rootPath = (Resolve-Path -LiteralPath $Root).Path
$excluded = '[\\/](\.git|node_modules|docs)[\\/]'

function Get-Rel([string]$Full) {
  return $Full.Substring($rootPath.Length).TrimStart('\', '/') -replace '\\', '/'
}

$results = New-Object System.Collections.Generic.List[object]

if ($Mode -eq 'Ast') {
  $files = @(Get-ChildItem -LiteralPath $rootPath -Recurse -Include '*.ps1', '*.psm1' -File |
    Where-Object { $_.FullName -notmatch $excluded })
  foreach ($f in $files) {
    $tokens = $null
    $errors = $null
    $null = [System.Management.Automation.Language.Parser]::ParseFile($f.FullName, [ref]$tokens, [ref]$errors)
    $parseMsgs = @()
    if ($errors) { $parseMsgs = @($errors | ForEach-Object { $_.Message }) }
    $ps7 = @($tokens | Where-Object { $_.Kind -in @('AndAnd', 'OrOr', 'QuestionQuestion', 'QuestionQuestionEquals') })
    $results.Add([pscustomobject]@{
      File           = Get-Rel $f.FullName
      ParseErrors    = $parseMsgs
      Ps7OnlyTokens  = $ps7.Count
      Imported       = $null
      ImportError    = ''
    })
  }
} else {
  $srcPath = Join-Path $rootPath 'src'
  $modules = @()
  if (Test-Path -LiteralPath $srcPath) {
    $modules = @(Get-ChildItem -LiteralPath $srcPath -Recurse -Include '*.psm1' -File |
      Where-Object { $_.FullName -notmatch $excluded })
  }
  foreach ($m in $modules) {
    $imported = $false
    $errMsg = ''
    try {
      Import-Module -Name $m.FullName -Force -DisableNameChecking -ErrorAction Stop
      $imported = $true
    } catch {
      $errMsg = $_.Exception.Message
    }
    $results.Add([pscustomobject]@{
      File           = Get-Rel $m.FullName
      ParseErrors    = @()
      Ps7OnlyTokens  = 0
      Imported       = $imported
      ImportError    = $errMsg
    })
  }
}

[pscustomobject]@{ Mode = $Mode; Files = @($results.ToArray()) } | ConvertTo-Json -Depth 4 -Compress
