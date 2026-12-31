当前状态 = 请求修改
评审结论 = 请求修改。初版候选 `worktree-diff:2582a778f14c@36d4bb1b64ed` 检出 4 项阻塞问题（`R1`、`R2` 为 P1，`R3`、`R4` 为 P2）与 2 项非阻塞改进项（`R5`、`R6` 为 P3），须补齐反例红测并修复后提交二轮独立复审。详见[初版独立评审发现](findings-2582a77.md)。
改动版本标识 = worktree-diff:2582a778f14c@36d4bb1b64ed

## 问题

- R1 [初审条目](findings-2582a77.md#r1)，分片外层 JSON 二次转义字节核算、超 16 分片裁剪保留 `rawRef`、指纹核对与串行写入队列。
  处理决定 = 采纳并修复
  处置状态 = 待复核
- R2 [初审条目](findings-2582a77.md#r2)，`!cliOk` 离线不谎报 Orca 缺失、残留/退役只读目录对账、省略 `orcaBotId` 自动从 `bot.json` 补齐、`realpath` 对齐与热降级保留 `isMissing`。
  处理决定 = 采纳并修复
  处置状态 = 待复核
- R3 [初审条目](findings-2582a77.md#r3)，`原 \`ai\`` / `原 \`bots/ai\`` 退役句识别、退役别名 ASCII 词边界匹配与 `2`–`3` 字符短标识独立段匹配。
  处理决定 = 采纳并修复
  处置状态 = 待复核
- R4 [初审条目](findings-2582a77.md#r4)，`auto` 模式过滤 `SOUL.md` 转交/排除子句防总控抢绑专职仓库，并在无 `bot` 目录时按实时 `chatCount` 决胜 `slot 0`。
  处理决定 = 采纳并修复
  处置状态 = 待复核
- R5 [初审条目](findings-2582a77.md#r5)，支持 `orcamily.json` 显式配置 `"avatar": "mascot:*"` 并将 `"none"` / `"default"` 装束归一为无配饰。
  处理决定 = 采纳并修复
  处置状态 = 待复核
- R6 [初审条目](findings-2582a77.md#r6)，无 `keys()` 存储端口全量清理 `keepCount..MAX_SHARDS-1` 分片，`tests/oss-config.test.ts` 动态遍历 `src/worker` 与 `tests` 全量文件。
  处理决定 = 采纳并修复
  处置状态 = 待复核
