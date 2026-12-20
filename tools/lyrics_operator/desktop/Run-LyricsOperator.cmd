@echo off
REM Portable launcher: keeps the console open if the app crashes on startup.
cd /d "%~dp0"
LyricsOperator.exe
if errorlevel 1 (
  echo.
  echo Lyrics Operator exited with an error.
  pause
)
