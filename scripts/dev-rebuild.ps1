<#
.SYNOPSIS
  Rebuilds VoxBridge TTS in-place for persistent Windows development installs (US-18)
  and prints the stamped commit label so reloaded browsers match your checkout.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\dev-rebuild.ps1
  powershell -ExecutionPolicy Bypass -File scripts\dev-rebuild.ps1 -Test
  powershell -ExecutionPolicy Bypass -File scripts\dev-rebuild.ps1 -RunFirefox
#>
[CmdletBinding()]
param(
  [switch]$Test,
  [switch]$FetchKokoro,
  [switch]$RunFirefox,
  [string]$PythonVersion = ''
)

$ErrorActionPreference = 'Stop'
$env:PYTHONUTF8 = '1'
$env:PYTHONIOENCODING = 'utf-8'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$VenvPy = Join-Path $RepoRoot '.venv-gpu\Scripts\python.exe'
$KokoroReady = Join-Path $RepoRoot 'src\vendor\kokoro\ready.json'
$BuildInfoPath = Join-Path $RepoRoot 'dist\chrome\build-info.json'
$FirefoxDist = Join-Path $RepoRoot 'dist\firefox'
$FirefoxProfile = Join-Path $RepoRoot '.web-ext-profile'

function Write-Step([string]$Msg) {
  Write-Host "`n==> $Msg" -ForegroundColor Cyan
}

function Test-PyLauncherVersion([string]$Ver) {
  $prevEap = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    & py "-$Ver" -c "import sys" 2>$null | Out-Null
    return ($LASTEXITCODE -eq 0)
  } finally {
    $ErrorActionPreference = $prevEap
  }
}

function Find-RealPython([string]$PreferredVersion = '') {
  if (-not $PreferredVersion -and (Test-Path $VenvPy)) {
    return @($VenvPy)
  }

  $PyLauncher = Get-Command py -ErrorAction SilentlyContinue
  $HasPyLauncher = $PyLauncher -and ($PyLauncher.Source -notlike '*WindowsApps*')

  if ($PreferredVersion) {
    if ($HasPyLauncher -and (Test-PyLauncherVersion $PreferredVersion)) {
      return @('py', "-$PreferredVersion")
    }
    throw "Requested Python version $PreferredVersion was not found via the 'py' launcher."
  }

  if ($HasPyLauncher) {
    foreach ($ver in @('3.12', '3.13', '3.11', '3.10', '3.14')) {
      if (Test-PyLauncherVersion $ver) {
        return @('py', "-$ver")
      }
    }
  }

  foreach ($tag in @('312', '313', '311', '310', '314')) {
    $candidates = @()
    if ($env:LocalAppData) {
      $candidates += (Join-Path $env:LocalAppData "Programs\Python\Python$tag\python.exe")
    }
    $candidates += "C:\Python$tag\python.exe"
    foreach ($exe in $candidates) {
      if (Test-Path $exe) {
        return @($exe)
      }
    }
  }

  foreach ($candidate in @('py', 'python', 'python3')) {
    $cmd = Get-Command $candidate -ErrorAction SilentlyContinue
    if (-not $cmd -or $cmd.Source -like '*WindowsApps*') { continue }
    if ($candidate -eq 'py') { return @('py', '-3') }
    return @($cmd.Source)
  }
  return $null
}

function Invoke-Py([string[]]$PyCmd, [string[]]$ArgsList) {
  $exe = $PyCmd[0]
  $prefix = @()
  if ($PyCmd.Length -gt 1) {
    $prefix = $PyCmd[1..($PyCmd.Length - 1)]
  }
  & $exe @prefix @ArgsList
  if ($LASTEXITCODE -ne 0) {
    throw "Python command failed (exit $LASTEXITCODE): $exe $($prefix -join ' ') $($ArgsList -join ' ')"
  }
}

Write-Step 'Resolving Python runtime'
$PyCmd = Find-RealPython $PythonVersion
if (-not $PyCmd) {
  throw 'Python 3 not found (ignoring WindowsApps Microsoft Store stub). Install Python 3.12 or run scripts\setup-windows-gpu.ps1.'
}
Write-Host "Using: $($PyCmd -join ' ')" -ForegroundColor DarkGray

if ($FetchKokoro) {
  Write-Step 'Fetching bundled Kokoro-82M runtime'
  Invoke-Py $PyCmd @((Join-Path $RepoRoot 'scripts\fetch-kokoro-runtime.py'))
} elseif (-not (Test-Path $KokoroReady)) {
  Write-Warning 'src\vendor\kokoro\ready.json not found — Kokoro-82M will not be bundled. Re-run with -FetchKokoro to enable offline in-browser AI.'
}

Write-Step 'Building VoxBridge extensions in-place (preserves dist\ handles)'
Invoke-Py $PyCmd @((Join-Path $RepoRoot 'scripts\build.py'))

if ($Test) {
  Write-Step 'Running automated regression suite'
  Invoke-Py $PyCmd @((Join-Path $RepoRoot 'scripts\test.py'))
}

if (Test-Path $BuildInfoPath) {
  $info = Get-Content -Raw -Encoding UTF8 $BuildInfoPath | ConvertFrom-Json
  Write-Host "`nBuild ready: $($info.label)" -ForegroundColor Green
  if ($info.commitDate) {
    Write-Host "Commit date: $($info.commitDate)" -ForegroundColor DarkGray
  }
}

Write-Host "`nReload instructions:" -ForegroundColor Cyan
Write-Host "  - Edge / Chrome / open Firefox session: click the refresh icon (Reload) in the VoxBridge popup or Options header."
Write-Host "  - Saved presets/providers stay intact and open tabs re-initialize automatically without F5."

if ($RunFirefox) {
  Write-Step 'Launching Firefox with persistent isolated dev profile via web-ext'
  $NpxCmd = Get-Command npx -ErrorAction SilentlyContinue
  if (-not $NpxCmd) {
    throw 'npx not found on PATH. Install Node.js LTS to use -RunFirefox.'
  }
  if (-not (Test-Path $FirefoxProfile)) {
    New-Item -ItemType Directory -Path $FirefoxProfile | Out-Null
  }
  & npx --yes web-ext run --source-dir $FirefoxDist --firefox-profile $FirefoxProfile --keep-profile-changes
}
