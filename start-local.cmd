@echo off
setlocal
cd /d "%~dp0"
set NEXT_TELEMETRY_DISABLED=1
if not exist node_modules\next\package.json (
  echo Dependencies are missing. Run npm ci in this folder first.
  pause
  exit /b 1
)
if not exist .next\BUILD_ID (
  call npm run build
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
echo Open http://127.0.0.1:3112 in your browser.
echo Press Ctrl+C here to stop the local server.
call npm start
if errorlevel 1 pause
