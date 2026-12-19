@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
title dsh-session-hub 一键安装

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
  echo [错误] 未检测到 Node.js，也未找到 DeepSeek Harness 内置 Node 运行时。
  echo 建议直接改用 DSH 界面安装方式：打开 DeepSeek Harness - 插件 - 安装本地 .tgz 包。
  pause
  exit /b 1
)

set "INSTALL_SCRIPT=%ROOT_DIR%\scripts\install-dsh-plugin.mjs"
if not exist "%INSTALL_SCRIPT%" set "INSTALL_SCRIPT=%ROOT_DIR%\install-dsh-plugin.mjs"
echo 正在安装 dsh-session-hub（DSH 跨会话中枢插件）...
"%NODE_BIN%" "%INSTALL_SCRIPT%"
if errorlevel 1 (
  echo.
  echo [失败] 安装过程中出现异常，请检查上方报错信息。
  pause
  exit /b 1
)

echo.
echo ============================================================
echo   安装成功！请重启 DeepSeek Harness 即可生效。
echo   生效后：
echo   - 左侧边栏会出现「会话中枢」调度台
echo   - 聊天框可输入 /hub 查看或控制跨会话拓扑
echo   - 模型已获得 hub_* 跨会话分发与分支控制工具
echo ============================================================
echo.
pause
