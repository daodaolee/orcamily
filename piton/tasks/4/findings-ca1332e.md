# 任务 4 三轮外部 PR 独立评审发现（`ca1332e0a0738cc65732b72653e0b414565f6fb4`）

Purpose: 原样归档外部干净上下文对抗性评审对 PR #22 首推提交 `ca1332e0a0738cc65732b72653e0b414565f6fb4` 的 3 项发现（1 项阻塞 `P2`、2 项非阻塞 `P3`）。

改动版本标识 = `ca1332e0a0738cc65732b72653e0b414565f6fb4`
评审结论 = 请求修改（`0` 项 P0/P1，`1` 项阻塞 `P2`，`2` 项非阻塞 `P3`）

## F1

- 级别 = P2（阻塞）
- 位置 = `src/worker/mascotSvg.ts:15-24, 51-52, 58`（`NAMED_MASCOT_COLORS`、`sanitizeMascotColor`、`shadeHex`）及关联面板静态表 `src/panel/localizeWarnings.ts:23-38, 77`（`EXACT_SIGNAL_ZH_TO_EN`）、`src/panel/localize.ts:18, 87`（`EXACT_BILINGUAL`）
- 触发反例 = `NAMED_MASCOT_COLORS[trimmed.toLowerCase()]` 在普通对象字面量上直接索引而未做 `Object.hasOwn` 守卫；当任意居民 `bot.json` 含 `"avatar": "mascot:T1"` 且 `"avatarColor": "constructor"` / `"__proto__"` / `"toString"` 时，命中 `Object.prototype` 属性并返回非字符串，触发 `shadeHex` 内 `TypeError: hex.slice is not a function` 未捕获异常导致全岛 `collectIslandSnapshot()` 失败；同理 `EXACT_SIGNAL_ZH_TO_EN[msg]` 与 `EXACT_BILINGUAL[text]` 对原型属性名分别返回函数对象或 `undefined`。
- 最小修复 = 对 `NAMED_MASCOT_COLORS`、`ARCHETYPE_MASCOT_FALLBACK_BG`、`ARCHETYPE_ACCENT_HEX`、`EXACT_SIGNAL_ZH_TO_EN`、`ZH_DOW_TO_EN`、`EN_DOW_TO_ZH` 及 `EXACT_BILINGUAL` 统一加上 `Object.hasOwn(...)` 守卫，并补齐 `"constructor"` / `"__proto__"` / `"toString"` 红绿回归单测。

## F2

- 级别 = P3（非阻塞纵深防御）
- 位置 = `src/worker/collector.ts:1407-1416`（`probeOrcaCliLive`）
- 触发反例 = 若 `orca bot list --json` 进程以退出码 `0` 返回 `{ "ok": false }` 或 `{ "ok": true, "result": {} }`（非数组 `bots`），原分支未抛错而将 `cliBundle.ok` 置为 `true` 且 `botsMeta` 为空，进而使 `reconcileCustomConfigDrift` 将全部配置居民误标为 `isMissing: true`。
- 最小修复 = 在 `JSON.parse(botListRes.stdout)` 后立即校验 `if (!botListJson?.ok || !Array.isArray(botListJson.result?.bots)) throw new Error('Invalid bot list');`。

## F3

- 级别 = P3（非阻塞一致性收口，承接二轮 `P3-1`）
- 位置 = `src/worker/provenance.ts:851-859, 892`（`parseMemoryMarkdown`）
- 触发反例 = 高信号 `MEMORY.md` 治理行仅写 `已将原 \`bots/ai\` 彻底归档并入...` 时，第 `851` 行 `linePred` 已用未剥离原始行识别退役前身并抑制虚假跨居民提及，但第 `892` 行未复用 `linePred`，使对应 `mem-*` 决策节点省略了可选 `supersedes` 标签。
- 最小修复 = 第 `892` 行直接复用 `const predecessor = linePred;`。
