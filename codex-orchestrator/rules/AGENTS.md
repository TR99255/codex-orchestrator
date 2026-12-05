<!-- CODEX_ORCHESTRATOR_RULE -->
## Codex 双引擎协同模式开关联动规则

当开展中大型编码、重构、排障或架构设计任务时，先检查当前用户目录下的本地开关状态文件：
`%USERPROFILE%\.gemini\config\codex-orchestrator-state.json`（PowerShell 中为 `$env:USERPROFILE\.gemini\config\codex-orchestrator-state.json`）

1. 若 `enabled` 为 `true`：
   - 自动激活 `codex-orchestrator` Skill，采用 **Antigravity 主导规划/验收 + Codex 执行/评审** 的双引擎模式；
   - 遵循其中的 `strategy`（`balanced` 均衡协作 / `quota_saver` 省额度优先 / `strict_review` 强制互审）、`reasoningEffort`（`low`/`medium`/`high`）和 `useWorktree` 配置；
   - 1–3 行极小改动或纯问答可直接由 Antigravity 完成，避免无谓启动开销；
   - 实质代码改动或独立模块按策略通过 `%USERPROFILE%\.gemini\config\plugins\codex-orchestrator\skills\codex-orchestrator\scripts\dispatch_codex.ps1` 派发给 Codex，完成后必须亲自核对改动与测试结果再收口。
2. 若 `enabled` 为 `false`（或状态文件不存在）：
   - 保持 Antigravity 单兵模式，不主动调用 Codex CLI，除非用户在当前对话中明确要求。
