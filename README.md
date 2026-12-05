# Codex Orchestrator（Antigravity + Codex 双引擎协同插件 v1.1.5）

在 **Antigravity** 侧边栏提供一键开关与策略控制面板，实现 **Antigravity 主导规划与验收 + 本机 OpenAI Codex CLI 专职执行与 Code Review** 的双引擎协同，显著分摊模型额度消耗。

## 核心亮点（v1.1.5）

- **默认强制「省额度优先（真·轻调度）」**：
  - 前期代码巡检与 Bug 排查优先派发 Codex（`plan` / `review`）返回精简报告，避免 Antigravity 自己大批量读源码撑大上下文；
  - `implement` 任务要求 Codex 一揽子完成源码改动、测试执行与项目文档更新，Antigravity 仅跑一条核心命令验收；
  - 后台派单后立即停手等待回调，禁止等待期间抢活写其他模块；
  - 严格继承面板超时配置，避免超时返工。
- **独立深/浅色主题配色**：采用独立 CSS 变量隔离宿主主题覆盖，深/浅色模式文字对比度均 ≥ 4.5:1，并明确区分「协作资源分配策略（分工参与度）」与「默认推理档位（单次思考深度）」。
- **跨环境稳定运行**：自动兼容 Codex 独立版、Codex Desktop 内置二进制与 npm 全局安装；支持实时状态追踪、日志查看、一键中止与原子写入保护。

## 前置条件

1. Windows 环境已安装 **Antigravity**。
2. 本机已安装并登录 **OpenAI Codex CLI**（或 Codex Desktop）。

## 快速安装

### 方式一：一键安装（推荐）
1. 点击 GitHub 页面 `Code -> Download ZIP` 下载并**完整解压**。
2. 双击运行 **`一键安装.bat`**，自动安装/覆盖至 `%USERPROFILE%\.gemini\config\plugins\codex-orchestrator`。
3. 重启 Antigravity（或在插件管理中重载该插件），**新开一个对话**即可启用。

### 方式二：手动安装
将本仓库中的 `codex-orchestrator` 目录复制到：
`%USERPROFILE%\.gemini\config\plugins\codex-orchestrator`

## 仓库结构

```text
codex-orchestrator-github/
├── LICENSE
├── README.md
├── 一键安装.bat
└── codex-orchestrator/
    ├── plugin.json
    ├── assets/logo.svg
    ├── rules/AGENTS.md
    ├── skills/codex-orchestrator/
    │   ├── SKILL.md
    │   └── scripts/dispatch_codex.ps1
    └── sidecars/dashboard/
        ├── index.html
        ├── styles.css
        ├── app.js
        ├── main.mjs
        ├── package.json
        └── sidecar.json
```

## License

MIT
