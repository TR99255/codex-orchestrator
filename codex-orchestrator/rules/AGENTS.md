<!-- CODEX_ORCHESTRATOR_RULE -->
## Codex 双引擎协同模式开关联动规则

**强制前置检查**：凡涉及代码编写、修改、重构、排障、脚本/插件开发、测试编写或代码审查的任务（不仅限大型项目），在动手改代码前**必须先读取**本地开关状态文件：
`%USERPROFILE%\.gemini\config\codex-orchestrator-state.json`（PowerShell 中为 `$env:USERPROFILE\.gemini\config\codex-orchestrator-state.json`）。

1. 若 `enabled` 为 `true`（或状态文件不存在但插件已启用时，按默认 `quota_saver` 省额度优先处理）：
   - **默认强制激活** `codex-orchestrator` Skill，无需用户再次口头提醒，采用 **Antigravity 主导规划/验收 + Codex 执行/评审** 的双引擎模式；
   - 严格遵循其中的 `strategy`、`reasoningEffort`（`low`/`medium`/`high`）、`timeoutSeconds` 和 `useWorktree` 配置：
     - **`quota_saver`（省额度优先，默认推荐；真·轻调度）**：除 1–3 行极小改动、纯问答或轻量文档微调外，**所有实质代码编写、模块实现、批量重构、排障修复、测试补齐与审查，必须优先通过 `%USERPROFILE%\.gemini\config\plugins\codex-orchestrator\skills\codex-orchestrator\scripts\dispatch_codex.ps1` 派发给 Codex 执行**；严禁 Antigravity 绕过 Codex 自行大段写码（仅当 Codex 调度明确失败/超时无法推进或用户明确要求单兵时才可接管）；

       1. **前期侦察也外包**：需要盘点项目、扫描 Bug、分析源码结构时，优先派发 Codex（`-Mode plan` 或 `-Mode review`）在独立短会话中读码并返回精简报告；禁止 Antigravity 先大批量 `read_file` 撑大自身上下文。
       2. **一揽子闭环交付**：派发 `implement` 时要求 Codex 在单次任务中完成源码改动、测试编写/运行以及项目内 `PROJECT.md`、`CHANGELOG.md`、`TODO.md` 维护（任务单须授权这些文件）；Antigravity 验收仅核对精简摘要并运行一条核心验证命令，禁止全量读源码或顶着大上下文亲自批量改文档。
       3. **派单即停手等待，禁止抢活**：通过 `dispatch_codex.ps1` 后台派单后，立即结束当前轮次工具调用，等待系统异步回调通知；严禁在等待 Codex 期间自己顺手改其他模块代码，禁止高频轮询。
       4. **严禁缩小面板超时 & 控制并发**：调用 `dispatch_codex.ps1` 默认不传 `-TimeoutSeconds`，继承面板 `timeoutSeconds`，禁止传比面板更小的值（例如面板 600s 时手写 420/480）；并行大任务控制在 1–2 个聚焦模块，减少超时返工。
     - **`balanced`（均衡协作）**：架构/UI/收口归 Antigravity，独立模块编码/重构/测试与评审派给 Codex；
     - **`strict_review`（强制互审）**：每完成实质代码改动，必须再派发一轮 `review` 任务给 Codex 独立审查；
   - Codex 返回后，Antigravity 必须核对交付与测试结果再向用户收口；`quota_saver` 仅按上述精简摘要与一条核心验证命令验收，并维护跨机交接/登记，其余策略按原有方式核对实际改动。
2. 若 `enabled` 明确为 `false`：
   - 保持 Antigravity 单兵模式，不主动调用 Codex CLI，除非用户在当前对话中明确要求。
