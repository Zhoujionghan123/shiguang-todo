@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist "release\0.3.0\win-unpacked\拾光待办.exe" (
  echo 未找到拾光客户端，请先运行 npm run pack:win 打包，并保留完整的 win-unpacked 目录。
  pause
  exit /b 1
)
start "" "release\0.3.0\win-unpacked\拾光待办.exe"
