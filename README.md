# Codex 双引擎协同插件（Antigravity Native Plugin）

> 为 **Google Antigravity** 打造的原生侧边栏插件：一键开启 **Antigravity 主导架构与验收 + 本机 Codex CLI 专职编码与独立 Code Review** 的双引擎协同模式，实测大幅节省主模型额度。

## 核心特性（v1.1.0）

- **侧边栏一键开关**：随时切换「单兵模式」与「双引擎协同中」
- **三种协同策略**：
  - **均衡协作**：架构设计 / UI 归 Antigravity，独立模块自动派发 Codex
  - **省额度优先**：大块编码、批量重构与测试外包 Codex 分摊
  - **强制互审**：改完代码自动拉 Codex 做独立 Code Review
- **本机 CLI 三灯自检**：实时检测 `codex.exe`、运行环境与登录态
- **实时运行态 + 一键中止**：长任务脉冲计时，卡死直接点中止
- **侧边栏弹窗直看报告**：一键展开查看任务输出报告与 `stderr` 错误日志
- **日志集中不污染 Git**：统一存于 `%USERPROFILE%\.gemini\config\codex-orchestrator-logs\`，自动滚动清理，支持 Worktree 隔离

## 环境要求

1. Windows + **Antigravity**
2. 本机已安装并登录 **Codex CLI**（命令行输入 `codex --version` 可正常返回）
3. 本机已安装 **Node.js**（用于运行侧边栏本地面板）

## 快速安装

### 方式一：下载 Release 压缩包一键安装（推荐）
1. 在右侧 **Releases** 下载最新版 `Codex双引擎协同插件-v1.1.0.zip`（或点击绿色 **Code -> Download ZIP**）
2. **完整解压**到本地文件夹
3. 双击运行 **`一键安装.bat`**
4. 重启 **Antigravity**，在插件管理（Plugins Manager）中启用 **「Codex 双引擎协同」**
5. 在右侧边栏打开插件面板，打开总开关即可使用！

### 方式二：手动安装
将本仓库中的 `codex-orchestrator` 文件夹复制到：
```text
%USERPROFILE%\.gemini\config\plugins\codex-orchestrator
```
然后重启 Antigravity 即可。

## 卸载方法
删除 `%USERPROFILE%\.gemini\config\plugins\codex-orchestrator` 目录并重启 Antigravity。

## License
MIT