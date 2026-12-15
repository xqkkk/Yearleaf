@echo off
setlocal
chcp 65001 >nul
set ELECTRON_RUN_AS_NODE=1
"%~dp0Yearleaf.exe" "%~dp0tools\verify-install.cjs"
pause
endlocal
