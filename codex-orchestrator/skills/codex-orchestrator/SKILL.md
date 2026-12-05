---
name: codex-orchestrator
description: >-
  Antigravity 主导、调度本地 Codex CLI 协同完成项目的双引擎编排技能。
  当侧边栏「Codex 双引擎协同」开关处于开启状态，或用户要求“和 Codex 一起做”、
  “你来主导并分配给 Codex”、“双引擎协作”、“让 Codex 写模块/做 Code Review/给第二意见”时激活。
---

# Antigravity + Codex 双引擎协同编排 (Codex Orchestrator)

本 Skill 隶属于 `codex-orchestrator` 插件，配合侧边栏交互开关面板实现 **Antigravity 主导规划与验收 + Codex CLI 专职执行与评审** 的自动化双引擎协作。

## 1. 开关与策略状态文件

- 面板持久化状态：`%USERPROFILE%\.gemini\config\codex-orchestrator-state.json`
  - `enabled`：`true` 表示双引擎自动协同已开启；`false` 表示仅单兵模式。
  - `strategy`：
    - `balanced`（均衡协作）：架构/UI/收口由 Antigravity 主导，独立模块编码/重构/测试与独立评审按需派给 Codex。
    - `quota_saver`（省额度优先）：尽可能把大段代码编写、批量重构、测试补齐外包给 Codex，并优先用 `low` / `medium` 档位。
    - `strict_review`（强制互审）：任何实质代码改动完成后，必须再派发一轮 `review` 任务给 Codex 做独立交叉审查。
  - `reasoningEffort`：`low` | `medium` | `high`
  - `useWorktree`：`true` 时在 Git 仓库中启用 `--worktree` 隔离
- 历史运行记录：`%USERPROFILE%\.gemini\config\codex-orchestrator-runs.json`（由 `dispatch_codex.ps1` 自动写入，供侧边栏实时展示）。

## 2. 标准调度脚本

调度脚本路径：`%USERPROFILE%\.gemini\config\plugins\codex-orchestrator\skills\codex-orchestrator\scripts\dispatch_codex.ps1`

```powershell
powershell -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\plugins\codex-orchestrator\skills\codex-orchestrator\scripts\dispatch_codex.ps1" `
  -Mode review `
  -WorkDir "<项目根目录>" `
  -TaskId "T01-review" `
  -Prompt "<任务单内容>"
```

- 不显式传 `-ReasoningEffort` / `-UseWorktree` / `-TimeoutSeconds` 时，脚本自动继承侧边栏开关面板中的当前配置。
- 复杂任务单优先写入 UTF-8 临时文件，通过 `-PromptFile` 传入。

## 3. 派发任务单标准模板与闭环验收

1. 派发 `implement` 前必须写清：背景与目标、允许修改的文件范围、禁止修改项、验收命令与汇报要求。
2. Codex 返回后，Antigravity 必须亲自核对实际改动与测试结果，禁止盲信；验收通过后再更新 `PROJECT.md`、`CHANGELOG.md`、`TODO.md`。
