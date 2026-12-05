@echo off
chcp 65001 >nul
setlocal

set "SRC_DIR=%~dp0codex-orchestrator"
set "TARGET_ROOT=%USERPROFILE%\.gemini\config\plugins"
set "TARGET_DIR=%TARGET_ROOT%\codex-orchestrator"

echo ==================================================
echo   Codex 双引擎协同插件 (v1.1.5) 一键安装
echo ==================================================
echo.

if not exist "%SRC_DIR%\plugin.json" (
    echo [错误] 未找到插件目录：%SRC_DIR%
    echo 请先完整下载或解压本仓库后再运行本脚本。
    pause
    exit /b 1
)

if not exist "%TARGET_ROOT%" (
    mkdir "%TARGET_ROOT%"
)

if exist "%TARGET_DIR%" (
    echo 检测到已安装旧版本，正在覆盖更新...
    rmdir /s /q "%TARGET_DIR%"
)

xcopy /e /i /y "%SRC_DIR%" "%TARGET_DIR%" >nul
if errorlevel 1 (
    echo [错误] 复制文件失败，请检查权限或手动复制。
    pause
    exit /b 1
)

echo [成功] 插件已安装至：
echo   %TARGET_DIR%
echo.
echo 下一步：
echo   1. 重启 Antigravity（或在插件管理中禁用再启用 Codex 双引擎协同）
echo   2. 新开一个对话以加载最新轻调度省额度规则
echo   3. 打开侧边栏「Codex 双引擎协同」面板开启开关即可使用
echo.
pause
