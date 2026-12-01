@echo off
chcp 65001 >nul
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0"
if errorlevel 1 (
    echo 无法进入服务端目录，请将完整分发包解压到本机目录后再试。
    pause
    exit /b 1
)
where powershell.exe >nul 2>&1
if errorlevel 1 (
    echo 未找到 Windows PowerShell，请先自行确认系统已安装并可运行 PowerShell。
    pause
    popd
    exit /b 1
)
powershell.exe -NoProfile -File "%~dp0scripts\deploy-server.ps1" -InitializeOnly
set "DEPLOY_EXIT=%ERRORLEVEL%"
if not "%DEPLOY_EXIT%"=="0" echo 初始化未完成，请查看上方错误；如脚本被系统执行策略阻止，请联系管理员确认，不会绕过执行策略。
pause
popd
exit /b %DEPLOY_EXIT%
