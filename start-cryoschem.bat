@echo off
rem Start CryoSchem (Windows): checks Node.js, installs dependencies when needed, runs "npm run serve".
setlocal
cd /d "%~dp0"
title CryoSchem

where node >nul 2>nul
if errorlevel 1 goto nonode
where npm >nul 2>nul
if errorlevel 1 goto nonode
node scripts\check-node.mjs
if errorlevel 1 goto fail
node scripts\banner.mjs

rem Shortcut "CryoSchem" with the logo icon next to this file (a .bat cannot carry an icon itself); re-created each start so it follows the folder.
powershell -NoProfile -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut('%~dp0CryoSchem.lnk'); $s.TargetPath='%~f0'; $s.WorkingDirectory='%~dp0'; $s.IconLocation='%~dp0docs\logo.ico'; $s.Description='Start CryoSchem'; $s.Save()" >nul 2>nul

set NEEDINSTALL=0
if not exist node_modules\.package-lock.json set NEEDINSTALL=1
if "%NEEDINSTALL%"=="0" powershell -NoProfile -Command "if ((Get-Item package-lock.json).LastWriteTime -gt (Get-Item node_modules\.package-lock.json).LastWriteTime) { exit 1 }"
if errorlevel 1 set NEEDINSTALL=1
if "%NEEDINSTALL%"=="1" (
  echo Installing dependencies ^(first start or package-lock.json changed^)...
  call npm install
  if errorlevel 1 goto fail
)

echo Starting CryoSchem...
call npm run serve
echo.
echo CryoSchem has stopped.
pause
exit /b 0

:nonode
echo Node.js is not installed ^(or not on the PATH^).
echo Install the current LTS version from https://nodejs.org/ and run this file again.
:fail
echo.
pause
exit /b 1
