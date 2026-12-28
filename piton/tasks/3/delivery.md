# 任务 3 验证记录与交付说明

Purpose: 保存任务 3 针对初审 `95761bd55e5c084b4ef62c514bc88126851251f5`（`R1`–`R6`）、二轮复审 `932fd70ae9fa95fde6b0d2ab41e0b8c70759f20d`（`N1`–`N3`）、三轮独立终审 `63894af20da4b2b763d03f2b5569c2542a76cba0`（`PASS_READY_FOR_OWNER_L3`）及 `v1.1.0` L3 定版收尾的验证与交付记录。

## 交付说明

基于公开基线 `7b1178c62035f9cc7dbdb9a6be41e6e73f87555f`，历经初审 `95761bd55e5c084b4ef62c514bc88126851251f5`（`R1`–`R6`）、二轮复审 `932fd70ae9fa95fde6b0d2ab41e0b8c70759f20d`（`N1`–`N3`）与三轮独立干净上下文终审 `63894af20da4b2b763d03f2b5569c2542a76cba0`（结论 `PASS_READY_FOR_OWNER_L3`，全部问题验证关闭）；负责人于 `2026-12-28` 在事项 291 明确答复「按推荐来，走 PR」，事后豁免初版历史事前确认缺口（如实保留缺失记录，绝不倒填），并批准在 `SECURITY.md` 补充 1 句 `island.navigate` 固定本地 CLI 聚焦边界说明、升版至 `v1.1.0` 并经 PR / CI 合并发布。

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
- 改后：TypeScript（`ci-stubs` 与 `orca plugin types` 宿主类型）、严格 `ES2022+DOM`、生产构建与 `dist/` 一致性、着陆页构建、隐私扫描、治理门禁、C6 可读性与全部 4 份 Piton 记录检查脚本全部退出 0
  命令 = npm run typecheck && node scripts/check-host-types.mjs && npm run build && git diff --exit-code -- dist/ && node scripts/build-site.mjs && node scripts/check-privacy.mjs && node scripts/audit-harness.mjs && node scripts/check-readability.mjs --all && PYTHONDONTWRITEBYTECODE=1 python3 -B piton/scripts/check_small_change.py . && PYTHONDONTWRITEBYTECODE=1 python3 -B piton/scripts/check_feature_records.py . && PYTHONDONTWRITEBYTECODE=1 python3 -B piton/scripts/check_hotfix_records.py . && PYTHONDONTWRITEBYTECODE=1 python3 -B piton/scripts/check_discovery_records.py .
  输出 = TypeScript 0 errors, HOST_TYPES_OK, dist diff 0, site build OK, PRIVACY_HITS=0, HARNESS_AUDIT_OK, READABILITY_OK (warnings=20), all 4 piton scripts EXIT=0
  完整输出 = 无
- 改后：真实无头 Chrome WebGL 验证 `R1` 旧按钮点击零 CLI 聚焦拒绝并保留详情、`R2`/`R3` 航线拾取与纸飞机重放、`R6` `320×640` 与 `320×680` 中英日夜首屏完整显示结果与出处入口（横向溢出 `0`、错误 `0`、隐藏页额外绘制 `0`）
  命令 = node stale-check.mjs && node probe.mjs && node layout.mjs
  输出 = stale.mjs calls=[] result={ok:false,reason:'stale-binding'}; probe.mjs quote picks=0 replay=0, plan-object picks=2 flight=0.292; layout.mjs 320x640 & 320x680 y=0 body margin +47px source margin +1px overflow=0 errors=[]
  完整输出 = 无

## 未验证

- 未在自动化套件中触碰真实用户生产任务窗口切换（导航聚焦逻辑在注入/模拟 CLI 参数数组边界与本地只读测试版内完成验证；结构化 Worker 按宿主 CLI 契约仅打开工作区，原会话缺失时提示降级至主会话）。

## 已知问题

- 复合否定词缀保守降级取舍：如三轮独立终审 [findings-63894af.md](findings-63894af.md) 所述，同子句同时携带失败词缀的极少数复合表达（如 `without failing`）会按安全侧保守归入日志（`decision`），确保零虚假 3D 航线。
  处理状态 = 仍有影响

## 交付记录

- `v1.1.0` 三轮独立终审通过与负责人 L3 发版裁定（`2026-12-28` 事项 291 答复「按推荐来，走 PR」，豁免初版历史 F7/F12 事前确认缺口并逐字节保留全部三轮独立评审原件 [findings.md](findings.md)、[review-outcome.md](review-outcome.md)、[findings-932fd70.md](findings-932fd70.md)、[review-outcome-932fd70.md](review-outcome-932fd70.md)、[findings-63894af.md](findings-63894af.md)、[review-outcome-63894af.md](review-outcome-63894af.md)）
  交付版本标识 = 63894af20da4b2b763d03f2b5569c2542a76cba0
  最终评审结论 = [三轮独立终审结论（63894af 通过）](review-outcome-63894af.md)
