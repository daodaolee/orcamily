# 任务 4 验证记录与交付说明

Purpose: 保存任务 4 五项本地 Bot 同步与宿主存储兼容性修复（`S1`–`S5`）的红绿单测、全量门禁、无头 Chrome WebGL 双视口验证与只读干跑真实输出。

## 交付说明

按负责人在 `2026-12-31` 事项 371 编码前批准的五项修复范围（「是否同时给 Orcamily 开源仓提修复 PR 解决同步缺陷? → 一并提修复 PR」），先编写并跑红 `S1`–`S5` 反例单测及初审 `R1`–`R6` 边界回归红测，随后在 `src/worker/{autoClassify,reconcile,mascotSvg,predecessors,digestStorage}.ts` 及关联 Worker/Panel 边界完成最小实现，保持 `orca-plugin.json` 四项只读能力不变、零外发网络且不升版，待干净上下文独立复审与负责人裁定合并发版。

## 已验证

- 改前：在 `36d4bb1` 基线上运行新增的 6 项 `S1`–`S5` 反例红测（`fail 6`），在初审后先写 4 项 `R1`–`R5` 红测（`fail 4`）及标签前缀退役 ID 红测（`fail 1`），并在外部 PR #22 评审（`ca1332e`）后针对 `Object.prototype` 键名（`"constructor"`/`"__proto__"`/`"toString"`）、非抛错无效 `orca bot list` JSON 与 `MEMORY.md` 高信号 `supersedes` 先写 3 项 `F1`–`F3` 红测（`fail 3`）
  命令 = node --test tests/reconciliation.test.ts tests/auto-and-predecessors.test.ts tests/mascot-and-digest.test.ts
  输出 = Round-1 Red: fail 6; Round-2 Red: fail 4 (+1); Round-3 PR-22 Red (F1-F3): tests 12, pass 9, fail 3
  完整输出 = 无
- 改后：新增对账/自动归类消歧/吉祥物/原型键防御/分片存储单测、全量单元测试套件与 Orca CLI 插件四项检查全部通过且 0 跳过
  命令 = npm test && orca plugin validate . --json && orca plugin test . --json && orca plugin check . --json && orca plugin inspect . --json
  输出 = npm test pass 142/142 (fail 0, skipped 0); orca plugin validate/test/check/inspect valid=true ok=true (plugin test pass 144/144)
  完整输出 = 无
- 改后：TypeScript 类型检查、严格宿主 `ES2022+DOM` 类型门禁、生产构建（单文件 `< 1 MiB`、总包 `< 50 MiB`）、隐私与零网络扫描、自演进治理门禁、全仓 C6 可读性门禁与外部 Piton `v0.6.0` `--base origin/main` 全部退出 0
  命令 = npm run typecheck && node scripts/check-host-types.mjs && npm run build && node scripts/check-privacy.mjs && node scripts/audit-harness.mjs && node scripts/check-readability.mjs --all && uvx --from git+https://github.com/daodaolee/piton.git@v0.6.0 piton check . --base origin/main
  输出 = TypeScript 0 errors, HOST_TYPES_OK, Panel bundle 3839.0 KiB (242 files 10.31 MiB), PRIVACY_HITS=0 (224 files), HARNESS_AUDIT_OK, READABILITY_OK (69 files, warnings=20), piton v0.6.0 all 4 checkers + DIFF gate EXIT=0
  完整输出 = 无
- 改后：真实无头 Chrome WebGL 在 `320×640` 窄屏与 `1280×800` 桌面双视口（中英双语、日夜主题）下验证 `mascot:T1` 矢量头像渲染加载、岛屿菜单单语配置漂移提示、缺失居民抽屉提示且待办信箱保持 `0`、横向溢出 `0px`、控制台与页面异常 `0`
  命令 = node verify-browser-webgl.mjs .
  输出 = HEADLESS_WEBGL_OK 320x640 & 1280x800 hasWebgl=true inboxBadge="0" mascotLoaded=true menuZhHasLocalizedDrift=true menuEnHasLocalizedDrift=true ghostWorkEnHasNotice=true maxOverflowPx=0 consoleErrors=0 pageExceptions=0
  完整输出 = 无
- 改后：对本机真实 `~/.orca/orcamily.json` 与 `~/.orca/bots/*` 执行零写入只读干跑，确认 `custom` 与 `auto` 双模式均为 `11` 位活跃居民、`signalQuality="confirmed"`、`auto` 模式 `bot` 锚定中央广场 `slot 0`（`general`）且 `fde`/`ai` 均解析出 `mascot:*` SVG Data URI，原始 `779,979 B` 摘要压缩分片后单键外层序列化最大精确 `153,600 B`（`150 KiB < 256 KiB`）且 `deepStrictEqual` 100% 无损还原
  命令 = node verify-local-dryrun.mjs .
  输出 = LOCAL_DRYRUN_OK custom={activeBotCount:11,signalQuality:"confirmed",rawDigestBytes:779979,shardWrites:5,maxSingleKeyWireBytes:153600,totalStoredWireBytes:494993,losslessDeepEqual:true} auto={activeBotCount:11,signalQuality:"confirmed",slot0:{id:"bot",district:"central",archetype:"general"},fdeHasMascotSvg:true,aiHasMascotSvg:true}
  完整输出 = 无

## 未验证

- 未在本任务中直接重载替换已安装的生产插件目录或修改任何 `~/.orca/*` 用户文件（所有本机真实数据均在只读内存存储干跑下核验，待 PR 独立复审与负责人确认合并发版后再安装更新）。

## 已知问题

无

## 交付记录

- `v1.1.1` 四轮干净上下文独立评审闭环（`R1`–`R6` 与 `F1`–`F3` 全部关闭，终审 `PASS_READY_TO_MERGE` @ `257eb1bade2ee6423409ac3d759adca35534f70d`）与负责人发版批准（`2026-12-31` 事项 371 事件 `e4326` 答复「合入并发布补丁版本，同步升级本机」，PR #22 合入 `main` @ `bb83c6648b94cdd0f90a53f436cf459d4687d5b3` 并定版 `v1.1.1`）
  交付版本标识 = 257eb1bade2ee6423409ac3d759adca35534f70d
  最终评审结论 = [四轮外部 PR 独立复审终审结论（257eb1b 通过）](review-outcome-257eb1b.md)
