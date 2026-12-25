@echo off
pwsh -NoProfile -ExecutionPolicy Bypass -File "%~dp0app.ps1" %*
if %ERRORLEVEL% NEQ 0 (echo pwsh exited with code %ERRORLEVEL% - press any key to close & pause >nul)
