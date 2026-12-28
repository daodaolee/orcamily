# 任务 3 验证记录与交付说明

Purpose: 保存任务 3 针对初审 `95761bd55e5c084b4ef62c514bc88126851251f5`（`R1`–`R6`）与二轮复审 `932fd70ae9fa95fde6b0d2ab41e0b8c70759f20d`（`N1`–`N3`）的改前红测复现、改后全量门禁与真实无头浏览器 WebGL 实测三栏记录。

## 交付说明

基于公开基线 `7b1178c62035f9cc7dbdb9a6be41e6e73f87555f`、初审版本 `95761bd55e5c084b4ef62c514bc88126851251f5` 与二轮复审版本 `932fd70ae9fa95fde6b0d2ab41e0b8c70759f20d` 完成 `R1`–`R6` 与 `N1`–`N3` 补修及 Piton L2 记录对齐；代码与自动化门禁均已在本地干净克隆验证通过，当前任务维持「待评审」，等待独立干净上下文评审员复核新提交 SHA 及负责人裁定实现前确认历史缺口。

## 已验证

- 改前：在 `95761bd55e5c084b4ef62c514bc88126851251f5` 上运行 `R1`–`R4` 红测，复现旧按钮刷新错配、弯撇号 `hasn’t` 否定、`将正式移交`/`不交付`/`无需交付`/单字反向误判、`项目计划书` 与介词交付/签收被滤除、分号名单漏滤与叹号后提及丢失
  命令 = node --test tests/navigation.test.ts tests/claims.test.ts
  输出 = tests 50, pass 27, fail 23
  完整输出 = 无
- 改前：在 `932fd70ae9fa95fde6b0d2ab41e0b8c70759f20d` 上运行二轮复审新增的 9 项 `N1`/`N2` 红测，复现非紧邻 `拟/打算/将 ... 正式` 未来意向句、英文 `yet to / failed / canceled / denied` 句误判交接及中文 `请 bot:书亭 更新 bot 名单` 提及遗漏
  命令 = node --test tests/claims.test.ts
  输出 = tests 53, pass 44, fail 9
  完整输出 = 无
- 改后：全量单元、溯源、隐私、3D 几何测试与 Orca CLI 插件四项检查全部通过且 0 跳过
  命令 = npm test && orca plugin validate . --json && orca plugin test . --json && orca plugin check . --json && orca plugin inspect . --json
  输出 = npm test pass 130/130 (fail 0, skipped 0); orca plugin validate/test/check/inspect ok=true (plugin test pass 132/132)
  完整输出 = 无
- 改后：15 项历史边界反例、二轮对抗集 `ADV-09..ADV-16`（8/8）与 `R4`（9/9）全过，独立扩展样本交接符合数保持 `28/30`、提及符合数保持 `21/21`
  命令 = node --test tests/claims.test.ts
  输出 = claims 53/53 pass; boundary 15/15 pass; extended actions 28/30 align, extended mentions 21/21 align; more.mjs 17/17 & adv N1 8/8 + N2 9/9 expected outcomes
  完整输出 = 无
- 改后：TypeScript（`ci-stubs` 与 `orca plugin types` 宿主类型）、严格 `ES2022+DOM`、生产构建与 `dist/` 一致性、隐私扫描、治理门禁与 C6 可读性全部退出 0
  命令 = npm run typecheck && node scripts/check-host-types.mjs && npm run build && git diff --exit-code -- dist/ && node scripts/check-privacy.mjs && node scripts/audit-harness.mjs && node scripts/check-readability.mjs --all && node scripts/check-readability.mjs --base origin/main
  输出 = TypeScript 0 errors, HOST_TYPES_OK, dist diff 0, PRIVACY_HITS=0, HARNESS_AUDIT_OK, READABILITY_OK (warnings=20)
  完整输出 = 无
- 改后：真实无头 Chrome WebGL 验证 `R1` 旧按钮点击零 CLI 聚焦拒绝并保留详情、`R2`/`R3` 航线拾取与纸飞机重放、`R6` `320×640` 与 `320×680` 中英日夜首屏完整显示结果与出处入口（横向溢出 `0`、错误 `0`、隐藏页额外绘制 `0`）
  命令 = node stale-check.mjs && node probe.mjs && node layout.mjs
  输出 = stale.mjs calls=[] result={ok:false,reason:'stale-binding'}; probe.mjs quote picks=0 replay=0, plan-object picks=2 flight=0.292; layout.mjs 320x640 & 320x680 y=0 body margin +47px source margin +1px overflow=0 errors=[]
  完整输出 = 无

## 未验证

- 未触碰真实用户任务或执行真实桌面窗口切换、插件重装与升级（除负责人此前在本地测试版单路径点击「去会话」外，本轮导航均在注入/模拟 CLI 边界内验证）。
- 未运行远端 GitHub Actions Linux CI 或创建公开发版包（当前不推送远端、不改 `1.0.1` 版本号）。
- 尚未经新干净上下文独立评审员对修订后新提交 SHA 执行复核。

## 已知问题

- 实现前版本化确认缺失（F7/F12/F13 历史缺口）：初版 `95761bd` 缺少同关口版本化规格与场景的事前人工答复，`piton/scripts/check_feature_records.py`（及复用 `check_gate` 的 `check_hotfix_records.py`）对 `piton/tasks/3/confirmations/feature.md` 如实报告 `F12` 待确认关口，待负责人在独立复审通过后、公开发版前最终裁定。
  处理状态 = 待处理
- 初审 `R1`–`R6` 与二轮复审 `N1`–`N3` 待三轮独立复审闭环：逐字节保留初审 `95761bd` 原件 [review-outcome.md](review-outcome.md) 与二轮 `932fd70` 原件 [review-outcome-932fd70.md](review-outcome-932fd70.md) 的「请求修改 / 未收尾」原貌，待独立评审员按新 SHA 复核后更新结论。
  处理状态 = 待处理
