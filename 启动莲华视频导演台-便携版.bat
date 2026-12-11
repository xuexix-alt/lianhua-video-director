@echo off
setlocal
chcp 65001 >nul
call "%~dp0启动莲华视频导演台-EXE.bat"
exit /b %ERRORLEVEL%
