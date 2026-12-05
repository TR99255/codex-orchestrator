@echo off
chcp 65001 >nul
setlocal

set "SRC_DIR=%~dp0codex-orchestrator"
set "TARGET_ROOT=%USERPROFILE%\.gemini\config\plugins"
set "TARGET_DIR=%TARGET_ROOT%\codex-orchestrator"

echo ==================================================
echo   Codex 双引擎协同插件 (v1.1.0) 一键安装
echo ==================================================
echo.

if not exist "%SRC_DIR%\plugin.json" (
    echo [错误] 未找到插件目录：%SRC_DIR%
    echo 请先完整解压压缩包后再运行本脚本。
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
echo   1. 请重启 Antigravity（或在 Plugins Manager 中刷新并启用「Codex 双引擎协同」）
echo   2. 确保本机已安装并登录 Codex CLI（命令行输入 codex --version 可正常返回）
echo   3. 在右侧边栏打开「Codex 双引擎协同」面板，一键开启即可使用！
echo.
pause