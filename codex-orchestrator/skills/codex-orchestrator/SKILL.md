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
    - `quota_saver`（省额度优先）：执行真·轻调度四条硬约束（见下文），侦察、实现、测试与项目文档闭环优先派给 Codex，并优先用 `low` / `medium` 档位。
    - `strict_review`（强制互审）：任何实质代码改动完成后，必须再派发一轮 `review` 任务给 Codex 做独立交叉审查。
  - `reasoningEffort`：`low` | `medium` | `high`，仅影响 Codex 单次思考深度，不改变分工参与度。
  - `timeoutSeconds`：单次任务超时，默认由调度脚本继承面板配置。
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
- 调用 `dispatch_codex.ps1` 默认不传 `-TimeoutSeconds`，禁止传比面板 `timeoutSeconds` 更小的值。
- 复杂任务单优先写入 UTF-8 临时文件，通过 `-PromptFile` 传入。

## 3. 派发任务单标准模板与闭环验收

1. 派发 `implement` 前必须写清：背景与目标、允许修改的文件范围、禁止修改项、验收命令与汇报要求。
2. 在 `quota_saver` 下，要求 Codex 在单次 `implement` 中同步更新项目内 `PROJECT.md` / `CHANGELOG.md` / `TODO.md` 并执行测试；Antigravity 仅核对精简摘要并运行一条核心验证命令核对结果，随后维护跨机交接/登记，减少自身 token 消耗。
3. 其他策略下，Antigravity 必须亲自核对实际改动与测试结果，禁止盲信；验收通过后完成项目文档维护。

## 4. quota_saver 真·轻调度四条硬约束

1. **前期侦察也外包**：需要盘点项目、扫描 Bug、分析源码结构时，优先派发 Codex（`-Mode plan` 或 `-Mode review`）在独立短会话中读码并返回精简报告；禁止 Antigravity 先大批量 `read_file` 撑大自身上下文。
2. **一揽子闭环交付**：派发 `implement` 时要求 Codex 在单次任务中完成源码改动、测试编写/运行以及项目内 `PROJECT.md`、`CHANGELOG.md`、`TODO.md` 维护（任务单须授权这些文件）；Antigravity 验收仅核对精简摘要并运行一条核心验证命令，禁止全量读源码或顶着大上下文亲自批量改文档。
3. **派单即停手等待，禁止抢活**：通过 `dispatch_codex.ps1` 后台派单后，立即结束当前轮次工具调用，等待系统异步回调通知；严禁在等待 Codex 期间自己顺手改其他模块代码，禁止高频轮询。
4. **严禁缩小面板超时 & 控制并发**：调用 `dispatch_codex.ps1` 默认不传 `-TimeoutSeconds`，继承面板 `timeoutSeconds`，禁止传比面板更小的值（例如面板 600s 时手写 420/480）；并行大任务控制在 1–2 个聚焦模块，减少超时返工。
