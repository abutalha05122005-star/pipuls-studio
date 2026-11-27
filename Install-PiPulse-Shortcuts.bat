@echo off
setlocal
title PiPulse Studio - Windows Desktop and Start Menu Installer
cd /d "%~dp0"

echo ============================================================================
echo   PiPulse Studio - Windows Application Shortcut Installer
echo ============================================================================
echo.

if not exist "assets\pipulse.ico" (
    echo [1/3] Generating PiPulse Studio Windows icon...
    node "src\native\generate-icon.js"
)

if not exist "PiPulseStudio.exe" (
    echo [2/3] Compiling native PiPulseStudio.exe launcher...
    "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /optimize+ /win32icon:assets\pipulse.ico /r:System.Windows.Forms.dll /r:System.Drawing.dll /out:PiPulseStudio.exe src\native\PiPulseLauncher.cs
)

echo [3/3] Creating Windows Desktop and Start Menu shortcuts...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$appDir = (Get-Location).Path; $exePath = Join-Path $appDir 'PiPulseStudio.exe'; $icoPath = Join-Path $appDir 'assets\pipulse.ico'; $wsh = New-Object -ComObject WScript.Shell; $desktopPath = [Environment]::GetFolderPath('Desktop'); $startMenuPath = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'; $s1 = $wsh.CreateShortcut((Join-Path $desktopPath 'PiPulse Studio.lnk')); $s1.TargetPath = $exePath; $s1.WorkingDirectory = $appDir; $s1.IconLocation = \"$icoPath,0\"; $s1.Description = 'PiPulse Studio - Raspberry Pi Desktop Control Center'; $s1.Save(); $s2 = $wsh.CreateShortcut((Join-Path $startMenuPath 'PiPulse Studio.lnk')); $s2.TargetPath = $exePath; $s2.WorkingDirectory = $appDir; $s2.IconLocation = \"$icoPath,0\"; $s2.Description = 'PiPulse Studio - Raspberry Pi Desktop Control Center'; $s2.Save(); Write-Host '  [+] Desktop Shortcut:   ' (Join-Path $desktopPath 'PiPulse Studio.lnk'); Write-Host '  [+] Start Menu Shortcut:' (Join-Path $startMenuPath 'PiPulse Studio.lnk');"

echo.
echo ============================================================================
echo   Done! You can now launch "PiPulse Studio" from your Desktop, Start Menu,
echo   or by double-clicking PiPulseStudio.exe!
echo ============================================================================
