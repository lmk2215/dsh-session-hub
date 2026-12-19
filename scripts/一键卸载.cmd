@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
title dsh-session-hub 一键卸载

set "ROOT_DIR=%~dp0"
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"

set "NODE_BIN="
where node >nul 2>&1 && set "NODE_BIN=node"

if not defined NODE_BIN (
  for %%P in (
    "%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\node.exe"
    "C:\Program Files\DeepSeek Harness\resources\runtime\primary-runtime\dependencies\node\node.exe"
    "D:\DeepSeek Harness\resources\runtime\primary-runtime\dependencies\node\node.exe"
    "%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\runtime\primary-runtime\dependencies\node\node.exe"
    "%LOCALAPPDATA%\Programs\deepseek-harness\resources\runtime\primary-runtime\dependencies\node\node.exe"
  ) do (
    if exist %%~P if not defined NODE_BIN set "NODE_BIN=%%~P"
  )
)

if not defined NODE_BIN (
  echo [错误] 未找到 Node.js，无法执行卸载脚本。
  pause
  exit /b 1
)

set "INSTALL_SCRIPT=%ROOT_DIR%\scripts\install-dsh-plugin.mjs"
if not exist "%INSTALL_SCRIPT%" set "INSTALL_SCRIPT=%ROOT_DIR%\install-dsh-plugin.mjs"
echo 正在卸载 dsh-session-hub...
"%NODE_BIN%" "%INSTALL_SCRIPT%" --uninstall
if errorlevel 1 (
  echo [失败] 卸载出错，请查看上方日志。
  pause
  exit /b 1
)

echo.
echo 已彻底卸载 dsh-session-hub，重启 DeepSeek Harness 后生效。
echo.
pause
