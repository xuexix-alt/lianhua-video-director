param([string]$Python)

$ErrorActionPreference = 'Stop'
$requirements = Join-Path $PSScriptRoot 'requirements.txt'
$pythonHome = Join-Path $env:LOCALAPPDATA 'Lianhua Shot Selector Python'
if ($Python) {
    & $Python -m venv $pythonHome
} else {
    & py -3.13 -m venv $pythonHome
}
if ($LASTEXITCODE -ne 0) { throw 'Unable to create the shot detection environment. Install Python 3.13, or pass -Python with a Python 3.12+ executable path.' }

$workerPython = Join-Path $pythonHome 'Scripts\python.exe'
& $workerPython -m pip install --index-url https://pypi.org/simple --only-binary=:all: --requirement $requirements
if ($LASTEXITCODE -ne 0) { throw 'Unable to install shot detection dependencies.' }
& $workerPython -m pip check
if ($LASTEXITCODE -ne 0) { throw 'The shot detection dependency check failed.' }

Write-Output "Shot detection dependencies installed in $pythonHome."
