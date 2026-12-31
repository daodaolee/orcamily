# 任务 4 初版独立评审发现（`worktree-diff:2582a778f14c@36d4bb1b64ed`）

Purpose: 原样归档干净上下文只读评审子代理对初版候选 `worktree-diff:2582a778f14c@36d4bb1b64ed` 的 6 项反例发现（`R1`–`R6`）。

改动版本标识 = `worktree-diff:2582a778f14c@36d4bb1b64ed`
评审结论 = 请求修改（2 项 P1、2 项 P2、2 项 P3）

## R1

- 级别 = P1
- 位置 = `src/worker/digestStorage.ts:212-227`（`splitJsonIntoSafeShards`）、`src/worker/digestStorage.ts:83-130, 256-283`（`trimDigestOverflow` / `saveStoredDigest` / `loadStoredDigest`）、`src/worker.ts:166-219`
- 触发反例 =
  1. `splitJsonIntoSafeShards` 按原始 `packedJson` UTF-8 字节切分 `150 KiB`，未计入宿主 `orca.storage.set(partKey, shard)` 外层 `JSON.stringify(shard)` 对引号与反斜杠的二次转义膨胀；含大量 JSON/命令引文的 `153,600 B` 分片经外层序列化后可达 `288,979 B`（`> 256 KiB`），仍触发 `too_large`。
  2. `trimDigestOverflow` 删除 `excerpts` 前未回填被省略的 `rawRef`，且超 `16` 分片时 `saveStoredDigest` 仍写入 `17+` 分片，而 `loadStoredDigest` 因 `count > MAX_SHARDS` 每次冷启动返回 `null`。
  3. `loadStoredDigest` 未校验解包后 `unpacked.fingerprint === rec.fingerprint`，且并发非强制/强制刷新可能交错写入分片。

## R2

- 级别 = P1
- 位置 = `src/worker/reconcile.ts:190-275`、`src/worker/collector.ts:1449-1455, 1980-2009, 2177-2188, 2276-2304`
- 触发反例 =
  1. `cliOk === false`（CLI 禁用或超时）时，`!cliOk` 分支将本地无目录但未向 Orca 核实的居民误判为 `isMissing: true` 并输出「在 Orca 与本地目录中均不存在」。
  2. 已在 Orca 删除但磁盘保留空目录或只读历史 `MEMORY.md`（`C8`）的旧居民，`findMissingBotDirs` 仅查 `st.isDirectory()` 导致未跳过 `orca bot item list`；而迁入 `retiredPredecessors` 后保留只读目录的退役居民在 `cliOk === true` 时仍被 `diskBots` 误报为「未列入 `orcamily.json` 的活跃 Bot」。
  3. `orcamily.json` 省略可选 `orcaBotId` 时未从受限 `botDir/bot.json` 补齐 UUID，`isActiveBotCovered` 未对齐 `realpath`，且热降级 `preservedBots` 丢失 `isMissing`。

## R3

- 级别 = P2
- 位置 = `src/worker/predecessors.ts:44-48, 84-97, 135-180`、`src/worker/provenance.ts:98-100, 282-340, 848-857`
- 触发反例 =
  1. 历史退役语句仅写 `将原 \`ai\`（\`bots/ai\`）彻底归档并入...` 而未重复括号别名时，`stripPathsUrlsAndCodePaths` 先抹去 `` `bots/ai` `` 且 `selectPredecessorTokens` 剔除了碰撞 ID `ai`，导致误归属给新活跃居民 `ai` 并在记忆解析产生虚假提及。
  2. `isReusedSlugClaimedByPredecessor` 使用裸 `.includes()`，当退役别名为 `Hot` 时，新居民里程碑 `Exported lesson snapshot` 因 `"snapshot".includes("hot")` 被误吞成未分配 `[]`。
  3. `matchesScopePartToken` 在 `bot.id.toLowerCase() === bot.name.toLowerCase()`（如 `{ id: 'api', name: 'API' }` 或 `{ id: 'fde', name: 'FDE' }`）时放行 `2`–`3` 字符短词的宽泛词边界匹配，使 `[Core API Gateway / Cloud Steward]` 误匹配 `api`。

## R4

- 级别 = P2
- 位置 = `src/worker/reconcile.ts:129-188`、`src/worker/collector.ts:1272-1283, 1703-1798`
- 触发反例 =
  1. `auto` 模式下总控居民 `bots/bot/SOUL.md` 写有分诊边界句（如 ``"`steward-tauri` 代码转交 Desktop Steward 处理"``）时，`inferAutoBoundWorkspaces` 将仓库同时绑给总控 `bot`（`slot 0`）与专职居民，导致 `matchWorkspaceToBotId` 优先命中 `bots[0]` 抢走活跃工作区。
  2. `selectAutoHubIndex` 的 `chatCount` 决胜逻辑在 `discoverBotsFromDisk` 执行时尚未获取 CLI `botsMeta`，生产路径恒为 `0`。

## R5

- 级别 = P3
- 位置 = `src/worker/avatars.ts:221-249`、`src/worker/mascotSvg.ts:88-90`
- 触发反例 = `orcamily.json` 显式配置 `"avatar": "mascot:T1"` 时因 `configuredAvatar` 非空被跳过；`bot.json` 含 `"avatarOutfit": "none"` 或 `"default"` 时被哈希成非空配饰。

## R6

- 级别 = P3
- 位置 = `src/worker/digestStorage.ts:229-240`、`tests/oss-config.test.ts:493-504`
- 触发反例 = 无 `storage.keys()` 的存储端口从 `10` 分片收缩至内联时仅清理 `.part.0..3`；`tests/oss-config.test.ts` 手工枚举 `src/worker/*.ts` 与 `tests/*.test.ts` 易漏扫新增文件。
