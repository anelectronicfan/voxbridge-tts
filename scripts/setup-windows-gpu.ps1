<#
.SYNOPSIS
  Sets up VoxBridge TTS development and RTX 5080 (Blackwell sm_120) debug-artefact
  preprocessing on Windows 11.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\setup-windows-gpu.ps1 -CreateArtefactsDir
#>
[CmdletBinding()]
param(
  [switch]$SkipFfmpeg,
  [switch]$SkipGpuVenv,
  [switch]$SkipTests,
  [switch]$CreateArtefactsDir,
  [string]$PythonVersion = ''
)

$ErrorActionPreference = 'Stop'
$env:PYTHONUTF8 = '1'
$env:PYTHONIOENCODING = 'utf-8'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$VenvDir = Join-Path $RepoRoot '.venv-gpu'
$ArtefactsDir = Join-Path (Split-Path $RepoRoot -Parent) 'voxbridge user debug artefacts'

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

function Get-PyMinorVersion([string[]]$PyCmd) {
  $exe = $PyCmd[0]
  $prefix = @()
  if ($PyCmd.Length -gt 1) {
    $prefix = $PyCmd[1..($PyCmd.Length - 1)]
  }
  $prevEap = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $out = & $exe @prefix -c "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')" 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $out) {
      return ''
    }
    return ([string]($out | Select-Object -Last 1)).Trim()
  } finally {
    $ErrorActionPreference = $prevEap
  }
}

function Find-RealPython([string]$PreferredVersion = '') {
  $PyLauncher = Get-Command py -ErrorAction SilentlyContinue
  $HasPyLauncher = $PyLauncher -and ($PyLauncher.Source -notlike '*WindowsApps*')

  if ($PreferredVersion) {
    if ($HasPyLauncher -and (Test-PyLauncherVersion $PreferredVersion)) {
      return @('py', "-$PreferredVersion")
    }
    throw "Requested Python version $PreferredVersion was not found via the 'py' launcher. Install it with: winget install -e --id Python.Python.$PreferredVersion"
  }

  $CompatibleVersions = @('3.12', '3.13', '3.11', '3.10', '3.14')
  if ($HasPyLauncher) {
    foreach ($ver in $CompatibleVersions) {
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
    if (-not $cmd) { continue }
    if ($cmd.Source -like '*WindowsApps*') { continue }
    if ($candidate -eq 'py') {
      return @('py', '-3')
    }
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

function Refresh-SessionPath {
  $machinePath = [System.Environment]::GetEnvironmentVariable('Path', 'Machine')
  $userPath = [System.Environment]::GetEnvironmentVariable('Path', 'User')
  $env:Path = "$machinePath;$userPath"
  if ($env:LocalAppData) {
    $winGetLinks = Join-Path $env:LocalAppData 'Microsoft\WinGet\Links'
    if (Test-Path $winGetLinks) {
      $normalized = $env:Path -split ';' | ForEach-Object { $_.TrimEnd('\') }
      if ($normalized -notcontains $winGetLinks.TrimEnd('\')) {
        $env:Path = "$winGetLinks;$env:Path"
      }
    }
  }
}

Write-Step 'Checking base toolchain (Python, Node.js, Git)'
$PyCmd = Find-RealPython $PythonVersion
if (-not $PyCmd) {
  throw 'Python 3.10+ not found (ignoring WindowsApps Microsoft Store stub). Install Python 3.12 from https://www.python.org/ or winget install -e --id Python.Python.3.12'
}
Invoke-Py $PyCmd @('--version')
Write-Host "Selected Python command: $($PyCmd -join ' ')" -ForegroundColor DarkGray

$NodeCmd = Get-Command node -ErrorAction SilentlyContinue
if ($NodeCmd) {
  Write-Host "Node.js: $(& node --version) ($($NodeCmd.Source))"
} else {
  Write-Warning 'Node.js not found on PATH. Install Node.js LTS (winget install -e --id OpenJS.NodeJS.LTS) to run scripts\test.py natively on Windows.'
}

$GitCmd = Get-Command git -ErrorAction SilentlyContinue
if (-not $GitCmd) {
  throw 'Git not found on PATH. Install Git for Windows (winget install -e --id Git.Git).'
}
Write-Host "Git: $(& git --version)"

Write-Step 'Checking NVIDIA GPU driver (RTX 5080 Blackwell sm_120 requires driver >= 570 / CUDA 12.8+)'
$NvidiaSmi = Get-Command nvidia-smi -ErrorAction SilentlyContinue
if ($NvidiaSmi) {
  & nvidia-smi --query-gpu=name,driver_version,memory.total --format=csv,noheader
  Write-Host 'Verify CUDA Version in nvidia-smi is >= 12.8 for optimal RTX 5080 support.' -ForegroundColor DarkGray
} else {
  Write-Warning 'nvidia-smi not found. GPU acceleration will fall back to CPU until NVIDIA drivers are installed.'
}

if (-not $SkipFfmpeg) {
  Write-Step 'Checking FFmpeg & FFprobe'
  Refresh-SessionPath
  $Ffmpeg = Get-Command ffmpeg -ErrorAction SilentlyContinue
  $Ffprobe = Get-Command ffprobe -ErrorAction SilentlyContinue
  if (-not $Ffmpeg -or -not $Ffprobe) {
    $Winget = Get-Command winget -ErrorAction SilentlyContinue
    if (-not $Winget) {
      throw 'ffmpeg/ffprobe not found and winget is unavailable. Install FFmpeg manually and add it to PATH.'
    }
    Write-Host 'Installing Gyan.FFmpeg via winget...'
    & winget install -e --id Gyan.FFmpeg --accept-source-agreements --accept-package-agreements
    $wingetCode = $LASTEXITCODE
    # Tolerate "already installed / no applicable upgrade found" exit codes from winget
    $alreadyInstalledCodes = @(0, -1978335189, -1978335135)
    if ($alreadyInstalledCodes -notcontains $wingetCode) {
      throw "winget failed to install Gyan.FFmpeg (exit $wingetCode)."
    }
    Refresh-SessionPath
    $Ffmpeg = Get-Command ffmpeg -ErrorAction SilentlyContinue
    $Ffprobe = Get-Command ffprobe -ErrorAction SilentlyContinue
    if (-not $Ffmpeg -or -not $Ffprobe) {
      throw 'Gyan.FFmpeg appears installed, but ffmpeg/ffprobe are not yet on PATH in this terminal. Close and reopen PowerShell and re-run this script (or pass -SkipFfmpeg).'
    }
  }
  & ffmpeg -version | Select-Object -First 1
  & ffprobe -version | Select-Object -First 1
}

if (-not $SkipGpuVenv) {
  Write-Step 'Setting up isolated GPU transcription environment (.venv-gpu) with faster-whisper (no PyTorch required)'
  $TargetPyVer = Get-PyMinorVersion $PyCmd
  if (-not $TargetPyVer -or [version]$TargetPyVer -lt [version]'3.10' -or [version]$TargetPyVer -ge [version]'3.15') {
    throw "faster-whisper depends on onnxruntime, which requires Python 3.10-3.14 (found: '$TargetPyVer'). Install Python 3.12 with 'winget install -e --id Python.Python.3.12' and re-run this script, or pass -SkipGpuVenv to skip Whisper setup."
  }

  $VenvPy = Join-Path $VenvDir 'Scripts\python.exe'
  if (Test-Path $VenvPy) {
    $ExistingVenvVer = Get-PyMinorVersion @($VenvPy)
    if ($ExistingVenvVer -ne $TargetPyVer) {
      Write-Host "Recreating .venv-gpu (existing Python '$ExistingVenvVer' != target Python '$TargetPyVer')..." -ForegroundColor Yellow
      Remove-Item -Recurse -Force $VenvDir
    }
  }
  if (-not (Test-Path $VenvPy)) {
    Invoke-Py $PyCmd @('-m', 'venv', $VenvDir)
  }
  & $VenvPy -m pip install --upgrade pip
  if ($LASTEXITCODE -ne 0) { throw 'pip upgrade failed inside .venv-gpu' }

  & $VenvPy -m pip install --upgrade 'faster-whisper>=1.1.0' 'ctranslate2>=4.6.0' 'nvidia-cublas-cu12' 'nvidia-cudnn-cu12'
  if ($LASTEXITCODE -ne 0) { throw 'Failed to install faster-whisper CUDA packages inside .venv-gpu' }

  Write-Step 'Verifying CTranslate2 CUDA DLL loading & Blackwell float16 support'
  $VerifyScript = @'
import os, site
from pathlib import Path

roots = [Path(p) for p in site.getsitepackages()]
user_sp = site.getusersitepackages()
if user_sp:
    roots.append(Path(user_sp))
added = []
for root in roots:
    nv = root / "nvidia"
    if not nv.is_dir():
        continue
    for b in sorted(nv.glob("*/bin")):
        resolved = str(b.resolve())
        os.add_dll_directory(resolved)
        os.environ["PATH"] = resolved + os.pathsep + os.environ.get("PATH", "")
        added.append(resolved)

import ctranslate2
import faster_whisper

count = ctranslate2.get_cuda_device_count()
print(f"DLL dirs registered: {len(added)}")
print(f"faster-whisper:      {faster_whisper.__version__}")
print(f"ctranslate2:         {ctranslate2.__version__}")
print(f"CUDA device count:   {count}")
if count > 0:
    types = sorted(ctranslate2.get_supported_compute_types("cuda"))
    print(f"CUDA compute types:  {', '.join(types)}")
    if "float16" not in types:
        raise RuntimeError("CUDA float16 compute type not available!")
else:
    print("WARNING: No CUDA GPU detected by CTranslate2; faster-whisper will fall back to CPU int8.")
'@
  $VerifyScript | & $VenvPy -
  if ($LASTEXITCODE -ne 0) { throw 'CUDA verification failed inside .venv-gpu' }
}

if ($CreateArtefactsDir) {
  Write-Step "Ensuring artefacts directory exists: $ArtefactsDir"
  New-Item -ItemType Directory -Force -Path $ArtefactsDir | Out-Null
}

Write-Step 'Enabling tracked Git hooks (.githooks/post-commit)'
Invoke-Py $PyCmd @((Join-Path $RepoRoot 'scripts\install-hooks.py'))

$KokoroReady = Join-Path $RepoRoot 'src\vendor\kokoro\ready.json'
if (-not (Test-Path $KokoroReady)) {
  Write-Step 'Fetching optional in-browser Kokoro-82M runtime'
  Invoke-Py $PyCmd @((Join-Path $RepoRoot 'scripts\fetch-kokoro-runtime.py'))
}

Write-Step 'Building Chromium and Firefox extensions'
Invoke-Py $PyCmd @((Join-Path $RepoRoot 'scripts\build.py'))

if (-not $SkipTests) {
  Write-Step 'Running automated test suite (Node.js / jsc)'
  Invoke-Py $PyCmd @((Join-Path $RepoRoot 'scripts\test.py'))
}

Write-Host "`nSetup complete!" -ForegroundColor Green
Write-Host 'Next steps:'
Write-Host "  1. Drop recordings (.mp4/.mkv/.mov/.webm/.png) into: $ArtefactsDir"
Write-Host '  2. Scan pending artefacts:'
Write-Host '       .\.venv-gpu\Scripts\python.exe scripts\process-debug-artefacts.py --scan'
Write-Host '  3. Extract compact packets + optional RTX 5080 Whisper transcript index:'
Write-Host '       .\.venv-gpu\Scripts\python.exe scripts\process-debug-artefacts.py --all-pending'
Write-Host '  4. Ask Antigravity in this repo to process the pending debug artefacts into docs\debug-reports\DR-NNN.md'
