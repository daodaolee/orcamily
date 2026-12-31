# 任务 4 规格增量 · 自定义配置漂移对账、内置吉祥物头像与摘要紧凑分片持久化

Purpose: 作为轻量薄指针关联任务 4 的 OpenSpec 权威增量规格与行为场景，确保零双份维护（`F7`、`C12`、`F21`）。

材料版本 = v1
规格变更 = 增量（保持 `orca-plugin.json` 四项只读能力与既有快照契约向后兼容，新增 `BotRuntimeSnapshot.isMissing` 可选标记、漂移对账告警、内置 `mascot:*` 矢量头像合成、单点探测告警隔离、自动发现与退役目录名消歧，以及 `< 256 KiB` 紧凑/分片摘要持久化）
权威规格 = [Spec](../../../openspec/changes/003-bot-sync-reconciliation-and-mascot-avatars/spec.md)
验收场景 = [Spec](../../../openspec/changes/003-bot-sync-reconciliation-and-mascot-avatars/spec.md#3-bdd-acceptance-scenarios-bdd--c3)
