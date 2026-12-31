@echo off
cd /d "%~dp0"
echo Getting the latest version...
git pull --ff-only
if errorlevel 1 (
  echo.
  echo Could not update automatically. Starting the version you already have.
  echo To force the latest version ^(this discards your own edits in this folder^), run:
  echo   git fetch origin
  echo   git reset --hard origin/main
  echo.
)
python serve.py
pause
