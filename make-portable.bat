@echo off
REM Rebuilds the portable bundle (dependencies + Chromium + Node runtime).
REM Requires Node.js + npm installed on THIS machine. Run once, then copy the
REM whole folder to a pendrive.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0make-portable.ps1"
pause
