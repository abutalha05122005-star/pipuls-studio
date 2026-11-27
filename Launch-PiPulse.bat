@echo off
setlocal EnableExtensions
title PiPulse Studio Launcher
cd /d "%~dp0"

if exist "node_modules\electron\dist\electron.exe" (
    echo [PiPulse Studio] Launching native Electron desktop shell...
    call npx electron .
    exit /b 0
)

echo [PiPulse Studio] Starting PiPulse backend server on http://127.0.0.1:3847 ...
start "PiPulse Studio Backend" /b node src/backend/server.js

timeout /t 1 /nobreak >nul

where msedge >nul 2>nul
if %ERRORLEVEL% EQU 0 (
    start msedge --app=http://127.0.0.1:3847 --window-size=1440,900
    exit /b 0
)

if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" (
    start "" "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" --app=http://127.0.0.1:3847 --window-size=1440,900
    exit /b 0
)

if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" (
    start "" "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" --app=http://127.0.0.1:3847 --window-size=1440,900
    exit /b 0
)

where chrome >nul 2>nul
if %ERRORLEVEL% EQU 0 (
    start chrome --app=http://127.0.0.1:3847 --window-size=1440,900
    exit /b 0
)

if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (
    start "" "%ProgramFiles%\Google\Chrome\Application\chrome.exe" --app=http://127.0.0.1:3847 --window-size=1440,900
    exit /b 0
)

start http://127.0.0.1:3847
exit /b 0
