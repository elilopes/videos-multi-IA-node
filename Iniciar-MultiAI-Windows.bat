@echo off
setlocal
cd /d "%~dp0"
title MultiAI Film Studio - Instalador Windows
where powershell.exe >nul 2>nul
if errorlevel 1 (
  echo Windows PowerShell nao foi encontrado.
  pause
  exit /b 1
)
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0Instalar-MultiAI-Windows.ps1"
if errorlevel 1 pause
endlocal
