# 任务 4 送审请求 · 自定义配置漂移对账、内置吉祥物头像与摘要紧凑分片持久化

Purpose: 为独立干净上下文评审提供任务 4 的目标、交付文件范围、关联规格场景版本与受审改动版本标识（排除实现者自评）。

任务目标 = 在保持 `orca-plugin.json` 四项只读能力、零外发网络与不升版前提下，修复自定义配置漂移对账与已删居民拖累、单居民探测告警串扰、内置 `mascot:*` 头像退化、`auto` 模式主岛归类与复用目录名消歧，以及 `orcamily.diskDigest.v3` 超过宿主单键 `256 KiB` 上限导致的持久化失败。
实际交付范围 = `src/protocol.ts`、`src/worker.ts`、`src/worker/collector.ts`、`src/worker/autoClassify.ts`、`src/worker/reconcile.ts`、`src/worker/avatarCodec.ts`、`src/worker/avatars.ts`、`src/worker/mascotSvg.ts`、`src/worker/predecessors.ts`、`src/worker/digestStorage.ts`、`src/worker/provenance.ts`、`src/panel/localize.ts`、`src/panel/localizeWarnings.ts`、`src/panel/ui/paper.ts`、`src/panel/views.ts`、`tests/reconciliation.test.ts`、`tests/auto-and-predecessors.test.ts`、`tests/mascot-and-digest.test.ts`、`tests/oss-config.test.ts`、`dist/panel/app.js`、`governance/EVOLUTION.md` 及 `openspec/changes/003-bot-sync-reconciliation-and-mascot-avatars/spec.md`、`piton/status.md`、`piton/tasks/4*`。
已确认的规格或项目决策 = [实现前确认记录](confirmations/feature.md)、[OpenSpec 增量规格](../../../openspec/changes/003-bot-sync-reconciliation-and-mascot-avatars/spec.md)
适用的行为场景 = [行为场景 S1–S5](scenarios.md)
改动版本标识 = `worktree-diff:6989f480efc6@ca1332e0a073`
验证证据 = [验证结果](delivery.md)

## 材料版本

- [规格增量](specification.md)，v1
- [行为场景](scenarios.md)，v1
