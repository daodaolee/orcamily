# 三轮独立终审 · 岛上导航与证据阅读（N1–N3 补修复核与全量闭环）

本记录在隔离克隆上独立复核候选终版对 `N1`–`N3` 的补修及 `R1`–`R6` 整体闭环。所有例句、居民名称与任务均为合成样本。

- 公开基线为 `7b1178c62035f9cc7dbdb9a6be41e6e73f87555f`，前两轮受审版本分别为 `95761bd55e5c084b4ef62c514bc88126851251f5` 与 `932fd70ae9fa95fde6b0d2ab41e0b8c70759f20d`，本轮受审版本为 `63894af20da4b2b763d03f2b5569c2542a76cba0`。
- 核对范围覆盖 `src/worker/claims.ts`、`tests/claims.test.ts`、`piton/tasks/3*`、全量构建与 `dist/` 一致性、Orca 插件检查、Piton 脚本与无头 Chrome WebGL 复测。版本号保持 `1.0.1`，四项只读能力及 `SECURITY.md` 无改动。
- 终审结论为通过（具备进入负责人 L3 裁定与发版准备条件）：`R1`–`R6` 与 `N1`–`N3` 均已验证关闭，零新增阻塞缺陷；历史 `F7/F12` 实现前确认缺口如实保留待负责人最终裁定。

## N1

**已验证关闭 · 非紧邻未来/意向 `正式` 句与英文失败/取消/否认句均已拦截，未误伤已完成交接。** `src/worker/claims.ts:52–74`、`tests/claims.test.ts`。

二轮复审提出的全部 8 条反例（`灯塔拟将样片正式发给画室`、`灯塔拟向画室正式移交样片`、`灯塔打算将样片正式移交给画室`、`灯塔将样片正式移交给画室`、`The proof has yet to be delivered to Studio.`、`The draft failed to be delivered to Studio.`、`The handoff was canceled after being dispatched to Studio.`、`Lighthouse denied that it sent the proof to Studio.`）在 `buildLineageAndBridges` 与 `isTransfer` 中全部返回 `false`（`decision`），无头 Chrome 复测 `n1-zh-ni` 与 `n1-en-fail` 均落入 `往事` 且纸飞机重放按钮数为 `0`。

同时复核 4 条新增边界句：`灯塔已将样片正式发给画室。`、`灯塔将样片正式发给了画室。` 与 `The draft was finally delivered to Studio, not canceled.` 均准确识别为已执行交接（`handoff`，可重放）；`The proof has been sent to Studio without failing.` 因同子句含 `failing` 保守归入 `decision`（不画虚假航线，属安全侧预期取舍）。

## N2

**已验证关闭 · 中文名单维护动作句与英文对称恢复提及。** `src/worker/claims.ts:13–25`。

`请 bot:书亭 更新 bot 名单` 返回 `['studio']`，与英文对照句 `Ask bot:书亭 to update the bot list.`（`['studio']`）一致；纯分号名单 `名单：bot:灯塔；bot:书亭` 仍返回空，混合句 `值班名单：bot:灯塔 与 bot:工坊！另提到 bot:书亭。` 仍仅返回 `['studio']`，扩展集 21/21 全对齐。

## N3

**已验证关闭 · 验证命令记录与两轮独立评审原件链路完整。** `piton/tasks/3/delivery.md:33–36`、`piton/tasks/3/findings-932fd70.md`、`piton/tasks/3/review-outcome-932fd70.md`。

`piton/tasks/3/delivery.md` 无头浏览器验证条目的 `命令 =` 已更正为实际浏览器验证命令并补充 `N1`/`N2` 红绿验证记录。初审原件（`findings.md`、`review-outcome.md`）与二轮复审原件（`findings-932fd70.md`、`review-outcome-932fd70.md`）均与外部独立产出逐字节一致。`piton/tasks/3/confirmations/feature.md` 维持 `待确认`，无伪造或倒填批准。

## R1–R6 整体复核状态

- **R1**：已验证关闭（未改动导航模块，保持 14/14 对抗用例与浏览器零 CLI 聚焦拒绝）。
- **R2**：已验证关闭（原 5 例、任务书 8 例及 `N1` 8 例全部返回 `decision`，零虚假航线）。
- **R3**：已验证关闭（原 5 例、处置式完成句与 `FRESH-1/2/3` 均恢复交接航线与纸飞机重放）。
- **R4**：已验证关闭（原 2 例、`N2` 中文句及 21/21 扩展提及全通过）。
- **R5**：已验证关闭（结构与诚实性达标，`check_feature_records.py` 正常检查 `F7/F15/F16` 并如实标出 `F12` 待确认关口；历史 `F7/F12` 缺口交负责人裁定）。
- **R6**：已验证关闭（未改动样式，保持 `320×640` 与 `320×680` 中英日夜首屏完整可读与零横向溢出）。

## Verified

- 全量门禁：`npm run typecheck`（`ci-stubs` 与 `host-types` 双模式 0 错）、`node scripts/check-host-types.mjs`、`npm test`（130/130）、`npm run build` 与 `git diff --exit-code -- dist/`、`node scripts/check-privacy.mjs`（`PRIVACY_HITS=0`）、`node scripts/audit-harness.mjs`、`node scripts/check-readability.mjs`（`--all` 与 `--base` 均退出 0）。
- Orca CLI 插件检查：`validate`、`test`（132/132）、`check`、`inspect` 全过，纯净目录 `contentHash` 精确匹配 `a1e523c14806b85ea7d687869da38234ca06c76c3e16af6dfa91561e2732b8f5`（`fileCount: 272`）。
- 4 份 Piton 检查脚本独立执行完毕；`N1` 8/8、`N2/R4` 9/9、既有 `R2/R3` 18/18、`more.mjs` 17/17、历史边界 15/15、扩展样本交接 28/30 与提及 21/21 及无头 Chrome WebGL 复测（零控制台错误、零页面异常、零外部请求、零横向溢出）均已独立验证。

## Unverified

未在真实宿主桌面窗口点击切换真实任务或安装升级插件，未执行远端 CI 或公开发版操作。

## Known Issues

技术与治理记录层面已无阻塞缺陷；历史 `F7/F12` 实现前确认缺口（`piton/tasks/3/confirmations/feature.md` 待确认）及后续 L3 公开发版定号与 `SECURITY.md` 同步说明待负责人最终裁定。规则分类器对极少数含否定词缀的复合表达（如 `without failing`）采取安全侧保守降级至日志，不产生虚假 3D 航线。
