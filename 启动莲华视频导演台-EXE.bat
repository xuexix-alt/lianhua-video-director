@echo off
setlocal
chcp 65001 >nul
set "ROOT_DIR=%~dp0"
set "APP_DIR=%ROOT_DIR%交付"
set "APP_EXE=%APP_DIR%\莲华视频导演台-5.6.6-便携版-选片时长.exe"
if not exist "%APP_EXE%" set "APP_EXE=%APP_DIR%\莲华视频导演台-5.6.6-便携版.exe"
if not exist "%APP_EXE%" (
  echo Lianhua portable exe not found.
  pause
  exit /b 1
)
set "LIANHUA_DEFAULT_DATA_DIR=%ROOT_DIR%data"
set "TEMP=%ROOT_DIR%runtime-temp"
set "TMP=%TEMP%"
set "TMPDIR=%TEMP%"
if not exist "%TEMP%" mkdir "%TEMP%"
start "" /D "%APP_DIR%" "%APP_EXE%"
endlocal
