@echo off
REM One-click launcher. Fully portable: uses the bundled Node runtime and the
REM bundled Chromium if present, otherwise falls back to a system-installed Node.
title WhatsApp Bulk Sender
cd /d "%~dp0"

echo ============================================
echo   WhatsApp Bulk Sender
echo   Opening http://localhost:3000
echo   Login: admin / admin  (change in .env)
echo   Keep this window open while using the app.
echo ============================================
echo.

REM Open the browser shortly after the server starts.
start "" /min cmd /c "timeout /t 5 >nul & start http://localhost:3000"

if exist "%~dp0runtime\node.exe" (
  "%~dp0runtime\node.exe" "%~dp0server.js"
) else (
  where node >nul 2>nul && ( node "%~dp0server.js" ) || (
    echo Node.js not found. Use the bundled runtime folder, or install Node.js.
  )
)

echo.
echo Server stopped. Press any key to close.
pause >nul
