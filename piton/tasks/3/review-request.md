# 任务 3 送审请求 · 初审记录归档与 R1–R6 修订复审

Purpose: 为独立干净上下文评审提供任务 3 的目标、实际交付范围、关联材料版本、受审版本标识与可重跑验证入口（排除实现者自评结论）。

任务目标 = 在零网络与既有四项只读插件能力边界内，提供核对渲染时与实时绑定的本地任务跳转、准确的已执行交接航线与名单提及消歧，以及 `320×640` / `320×680` 短屏首屏可读体验，并闭环初审 `R1`–`R6` 与二轮复审 `N1`–`N3`。
实际交付范围 = `src/protocol.ts`、`src/worker.ts`、`src/worker/navigation.ts`、`src/worker/claims.ts`、`src/worker/provenance.ts`、`src/panel/views.ts`、`src/panel/ui/taskFocus.ts`、`src/panel/i18n.ts`、`src/panel/styles.css`、`tests/navigation.test.ts`、`tests/claims.test.ts`、`src/worker.test.ts`、`dist/panel/app.js`、`dist/panel/styles.css`、`SECURITY.md`、`CHANGELOG.md`、`package.json`、`package-lock.json`、`orca-plugin.json`、`site/index.html` 及 `piton/tasks/3*`、`piton/status.md`、`governance/EVOLUTION.md`。
已确认的规格或项目决策 = [实现前确认记录（历史缺口如实保留与负责人事后豁免）](confirmations/feature.md)、[OpenSpec 增量规格](../../../openspec/changes/local-island-navigation/spec.md)
适用的行为场景 = [行为场景 S1–S6](scenarios.md)
改动版本标识 = `63894af20da4b2b763d03f2b5569c2542a76cba0`（三轮独立终审 `PASS_READY_FOR_OWNER_L3` 通过版本；初审 `95761bd55e5c084b4ef62c514bc88126851251f5` 原件保留于 [findings.md](findings.md) 与 [review-outcome.md](review-outcome.md)，二轮 `932fd70ae9fa95fde6b0d2ab41e0b8c70759f20d` 原件保留于 [findings-932fd70.md](findings-932fd70.md) 与 [review-outcome-932fd70.md](review-outcome-932fd70.md)，三轮 `63894af20da4b2b763d03f2b5569c2542a76cba0` 终审原件保留于 [findings-63894af.md](findings-63894af.md) 与 [review-outcome-63894af.md](review-outcome-63894af.md)）
验证证据 = [验证结果](delivery.md)

## 材料版本

- [规格增量](specification.md)，v1
- [行为场景](scenarios.md)，v1
