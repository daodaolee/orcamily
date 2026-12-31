# 任务 4 行为场景 · 自定义配置漂移对账、内置吉祥物头像与摘要紧凑分片持久化

Purpose: 为任务 4 的五项同步与兼容性修复提供可观察、可重跑的验收场景矩阵（含失效降级、零居民空态、窄屏 `320×640` 单语展示与日夜主题场景）。

材料版本 = v1
权威规格 = [Spec](../../../openspec/changes/003-bot-sync-reconciliation-and-mascot-avatars/spec.md)

| 产物编号 | 上游编号 | 输入条件 | 适用角色 | 可观察结果 |
| --- | --- | --- | --- | --- |
| S1 | R1 | `sourceMode='custom'` 配置含正常活跃居民、1 个在 `orca bot list` 与本地目录均已删除的旧居民，以及 2 个未写入 `orcamily.json` 的活跃本地居民 | Worker 采集器 / 岛屿菜单读者 | 跳过已删居民的 `orca bot item list` 探测，全岛与健康居民保持 `signalQuality='confirmed'` 且零串扰告警，待办信箱不被拖成 `?`；已删居民单独标记 `isMissing=true` 与 `unavailable` 说明，`configWarnings` 在中英单语下清晰列出缺失配置居民与未配置活跃居民 |
| S2 | R2 | 多个活跃居民中仅居民 X 的 `orca bot item list` 探测超时或返回分页未读全游标，其余居民 Y、Z 正常返回 | Worker 采集器 / 面板读者 | 全岛 `signalQuality` 记为 `partial` 并保留岛级摘要告警，仅居民 X 收到 `signalQuality='partial'` 与自身告警；健康居民 Y、Z 保持 `signalQuality='confirmed'` 且 `signalWarnings` 为空 |
| S3 | R3 | 居民未配置自定义光栅头像且目录内无 `avatar.{png,jpg,jpeg,webp,gif}`，`bot.json` 含 `avatar: "mascot:T1"`、`avatarColor`、`avatarOutfit`（以及含 `<script>`/`onload`/非法字符的对抗样本） | 头像解析器 / 面板渲染器 | 合法 `mascot:*` 生成零外链确定性 SVG Data URI 并随编码、配色与装束变化，在名册与抽屉正常显示；非法或注入样本严格过滤或回退至默认西高地徽章，零脚本与零外发请求 |
| S4 | R4 | `auto` 模式下存在字母序靠前的子目录（如 `ai`）与默认主目录 `bot`，且 `MEMORY.md` 含偶发运维/代码词；同时 `MILESTONES.md` 含已退役同目录名前身（如 `ai (Legacy Digest)`）与短英文目录名标题词 | 自动发现器 / 溯源解析器 | `SOUL.md` 与显示名权重高于 `MEMORY.md` 偶发词，`bot` 稳定锚定中央广场 `slot 0`（`general`），关联宿主工作区可按明确引用的仓库名绑定；退役前身归属其承接居民，不与复用同目录名的新居民或普通英文词短语混淆 |
| S5 | R5 | 含多居民共享里程碑与长引文的 `DiskProvenanceDigest`（原始 JSON `> 700 KiB`）写入 `orca.storage`，以及模拟宿主 `storage.set` 抛出超限或存储错误 | Worker 存储适配器 | 去重压缩后单键 `<= 180 KiB` 直接写入、超阈值自动按 `<= 160 KiB` 分片写入 `orcamily.diskDigest.v3.part.<N>` 并无损还原（单次 `storage.set` 均低于宿主 `256 KiB` 上限）；存储异常经脱敏写入 `orca.log` 且不阻断快照返回；`320×640` 与桌面视口 `0` 溢出、`0` 控制台错误 |
