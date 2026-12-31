# 任务 4 二轮独立复审发现（`worktree-diff:3d81d256d682@36d4bb1b64ed`）

Purpose: 原样归档干净上下文只读评审子代理对二轮修复候选 `worktree-diff:3d81d256d682@36d4bb1b64ed` 的 `F15`/`F16` 独立复核记录、新增发现与未查范围。

改动版本标识 = `worktree-diff:3d81d256d682@36d4bb1b64ed`
评审结论 = 通过（初审 `R1`–`R6` 全部关闭，`0` 项阻塞问题，`1` 项非阻塞 `P3` 可选观察项）

## R1–R6 复核状态

- `R1`（`P1`）= 已关闭（`src/worker/digestStorage.ts:89-142, 237, 259, 275-292`、`src/worker.ts:169, 309`）：`wireEscapedBytes` + `splitJsonIntoSafeShards` 按宿主 `JSON.stringify(shard)` 外层双引号与二次转义精确预算单键 `<= 153,600 B`（`150 KiB < 256 KiB`）；`dropRecordExcerpts` 裁剪前保留 `280` 字符有界 `rawRef` 且 `saveStoredDigest` 严守 `MAX_SHARDS = 16`；`loadStoredDigest` 校验分片解包后 `unpacked.fingerprint === rec.fingerprint`；`persistStoredDigestQueued` 串行化并发写入并去重脱敏记录存储告警。
- `R2`（`P1`）= 已关闭（`src/worker/reconcile.ts:26-55, 102-146`、`src/worker/collector.ts:1450-1457, 2028, 2324-2348`、`src/panel/localizeWarnings.ts:36-37, 119-123`）：从受限 `bot.json` 自动补齐省略的 `orcaBotId`；`findMissingBotDirs` 校验实际 Bot 标记文件；`cliOk === false` 时绝不误报 Orca 缺失；`cliOk === true` 时对不在 `botsMeta` 的配置居民统一跳过 `orca bot item list` 并区分双端消失与仅存本地归档目录的中英单语提示，过滤退役只读目录、`realpath` 对齐并在热降级中保留 `isMissing`。
- `R3`（`P2`）= 已关闭（`src/worker/predecessors.ts:20-23, 80-81, 108-118, 157, 165-218`、`src/worker/provenance.ts:288, 333, 858`）：`extractLabelSlugPrefix`（`rawSlugs`）与 `isExplicitRawIdRetirementClause` 在未剥离路径的原始文本上识别 `原 \`ai\`` / `原 \`bots/ai\`` 退役语句（兼容 `id: "ai"` 与 `id: "ai-legacy", label: "ai (...)"`）；`containsBoundedToken` 按词边界消除 `"snapshot"` 与 `"Hot"` 子串碰撞；`matchesScopePartToken` 拦截所有非独立段的 `2`–`3` 字符 ASCII 短词。
- `R4`（`P2`）= 已关闭（`src/worker/autoClassify.ts:43-44, 157-205`、`src/worker/collector.ts:1792, 2192-2209`）：`DELEGATED_REPO_CLAUSE_RE` 过滤 `SOUL.md` 转交/排除子句，`pruneHubDelegatedWorkspaces` 让专职居民优先持有推断工作区，且 `auto` 模式在无 `bot` 目录时按 CLI 实时 `chatCount` 重新决胜 `slot 0`。
- `R5`（`P3`）= 已关闭（`src/worker/avatars.ts:224-232`、`src/worker/mascotSvg.ts:11, 79-98`）：支持显式 `configuredAvatar: "mascot:*"` 并将 `none`/`default`/`null`/`plain`/`off` 归一为无配饰。
- `R6`（`P3`）= 已关闭（`src/worker/digestStorage.ts:221-223`、`tests/oss-config.test.ts:493-508`）：无 `keys()` 存储端口清理至 `MAX_SHARDS - 1`，隐私单测动态递归扫描 `src/panel`、`src/worker` 与 `tests` 全目录。

## P3-1

- 级别 = P3（非阻塞可选打磨）
- 位置 = `src/worker/provenance.ts:892`（`parseMemoryMarkdown` 内 `isHighSignal` 分支）
- 触发反例 = 当 `MEMORY.md` 高信号治理行仅写 `已将原 \`bots/ai\` 彻底归档并入 Cloud Steward` 而未带括号别名时，第 `853` 行 `linePred` 已传入原始行识别出退役前身并抑制了虚假跨居民 `mentions`（`botIds` 亦已正确归属当前居民，无归属错误与无虚假航线），但第 `892` 行生成 `mem-*` 决策节点时未复用 `linePred`，使该单条记忆节点省略了可选 `supersedes` 前身角标。
- 最小建议 = 后续打磨时直接复用第 `853` 行已计算的 `linePred`（本次保持已审代码 `worktree-diff:3d81d256d682@36d4bb1b64ed` 原样交付）。

## 未查范围

1. 只读评审沙箱未直接写入 `.orca/tsconfig.*.json` 或 `dist/*` 重跑构建脚本（通过静态审阅与外层主工作流 `typecheck`/`check-host-types`/`build` 互补核验）。
2. 只读评审沙箱未直接启停桌面 Orca 宿主或写入临时目录跑磁盘单测（通过 Node 26 内存执行复核全部 `R1`–`R6` 反例，并与外层 `npm test`、`orca plugin test`、无头 Chrome WebGL 及只读干跑互补）。
