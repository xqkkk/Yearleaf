@echo off
setlocal
chcp 65001 >nul
set ELECTRON_RUN_AS_NODE=1
"%~dp0Yearleaf.exe" "%~dp0tools\import-old-data.cjs"
pause
endlocal
