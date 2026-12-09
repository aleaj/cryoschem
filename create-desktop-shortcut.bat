@echo off
rem Puts a "CryoSchem" shortcut with the logo icon on the desktop (runs start-cryoschem.bat). Run again after moving the folder.
setlocal
cd /d "%~dp0"
powershell -NoProfile -Command "$d=[Environment]::GetFolderPath('Desktop'); $s=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $d 'CryoSchem.lnk')); $s.TargetPath='%~dp0start-cryoschem.bat'; $s.WorkingDirectory='%~dp0'; $s.IconLocation='%~dp0docs\logo.ico'; $s.Description='Start CryoSchem'; $s.Save(); Write-Host ('Shortcut created: ' + (Join-Path $d 'CryoSchem.lnk'))"
if errorlevel 1 (
  echo Could not create the shortcut.
  pause
  exit /b 1
)
ping -n 4 127.0.0.1 >nul
