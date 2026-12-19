@echo off
rem MultiMap launcher: double-click it to start the app.
rem The first start installs what the app needs. Options are passed on, for instance: MultiMap.cmd --mm-no-gpu
setlocal
title MultiMap
cd /d "%~dp0"
rem Set by some editors in their terminals: Electron would start as plain Node.js
set "ELECTRON_RUN_AS_NODE="

if not exist "package.json" (
  echo MultiMap files are missing. If you opened a ZIP file, extract it first, then run MultiMap.cmd from the extracted folder.
  pause
  exit /b 1
)

call node -e "const [a, b] = process.versions.node.split('.').map(Number); process.exit(a > 22 || (a === 22 && b >= 12) ? 0 : 1)" >nul 2>nul
if errorlevel 1 (
  echo MultiMap needs Node.js 22.12 or later, which was not found on this computer.
  echo The download page is about to open. Install the LTS version, then run MultiMap.cmd again.
  start "" "https://nodejs.org/en/download"
  pause
  exit /b 1
)

rem The copy of package-lock.json is written after a complete install: it differs after an update of MultiMap
set "FIRST_START="
if not exist "node_modules\.multimap-installed" set "FIRST_START=1"
set "READY=1"
fc /b "package-lock.json" "node_modules\.multimap-installed" >nul 2>nul || set "READY="
if not exist "node_modules\electron\dist\electron.exe" set "READY="

if not defined READY (
  echo Installing MultiMap. This can take a few minutes, and an Internet connection is needed...
  call npm install --include=dev --no-audit --no-fund && node "node_modules\electron\install.js"
  if errorlevel 1 (
    echo.
    echo The installation failed. Check your Internet connection, close MultiMap if it is running, then try again.
    pause
    exit /b 1
  )
  copy /y "package-lock.json" "node_modules\.multimap-installed" >nul
)

if defined FIRST_START (
  choice /c YN /m "Create a shortcut on the desktop"
  if not errorlevel 2 call npm run --silent shortcut
)

echo Starting MultiMap. Press F1 in the app for help.
start "" "node_modules\electron\dist\electron.exe" . %*
