# 任务 3 规格增量 · 岛上任务直达导航与证据阅读

Purpose: 定义岛上任务直达导航绑定校验、交接与提及语义判定及紧凑视口阅读体验的 L2 增量契约（对应 [openspec/changes/local-island-navigation/spec.md](../../../openspec/changes/local-island-navigation/spec.md)）。

材料版本 = v1
规格变更 = 增量（保持 `orca-plugin.json` 四项只读能力与 `IslandSnapshot` 兼容，强化 `island.navigate` 渲染时绑定校验与证据分流）
关联范围 = `src/protocol.ts`、`src/worker.ts`、`src/worker/navigation.ts`、`src/worker/claims.ts`、`src/worker/provenance.ts`、`src/panel/views.ts`、`src/panel/ui/taskFocus.ts`、`src/panel/i18n.ts`、`src/panel/styles.css`

## 需求

- R1 渲染时绑定双层核对与只读聚焦边界：面板在每个任务跳转按钮与 `island.navigate` 请求中携带渲染时稳定标识（事项 `expectedItemUid`、工作区按钮 `expectedDispatchId` 及可选目标句柄），Worker 作为唯一决定方使用固定参数数组（`execFile`、`shell: false`、`--environment local`、`3800ms` 超时、`2 MiB` 上限）同时比对 Worker 缓存快照与实时 CLI 查询；任何缺失或失配必须在调用 `open` / `switch` / `activate` 前返回 `{ ok: false, reason }`，保留详情可读并给出单语状态提示。
  验收场景 = [验收场景](scenarios.md#S1)、[验收场景](scenarios.md#S2)
- R2 交接执行证据、否定/未来时态拦截与单双字名方向一致性：归一化弯撇号后按子句谓词、时态助动词、否定词与介词参与者识别真实已执行交接；否定（含 `hasn’t`、`不交付`、`无需交付`）、未执行未来计划（`将正式移交`、`计划迁入`）及相反或第三方参与者（含单字居民名 `甲`/`乙` 与双字居民名对称校验）均归入往事/决定，不生成 3D 航线或纸飞机重放；名词性交付物（`项目计划书`、`pending draft`）、介词参与者（`向 X 交付`、`从 X 收到`）与复合被动签收（`并由 X 签收`）保留交接航线与重放。
  验收场景 = [验收场景](scenarios.md#S3)、[验收场景](scenarios.md#S4)
- R3 并列名单范围保持与独立提及恢复：纯名单/花名册跨 `、`、`/`、`和`、`与`、`；`、`;` 保持列表排除范围不产生虚假提及，遇到句末分隔（`。`、`！`、`!`、换行）或明确新动作谓词（如 `另提到`、`询问`、`ask`）时恢复识别真实文字提及，且保留超长截断标记。
  验收场景 = [验收场景](scenarios.md#S5)
- R4 紧凑短屏首屏可读与跨透镜阅读位置恢复：`320×640` 与 `320×680` 短屏打开单行标题与单行结果的脉络卡时完整显示结果行并让出处入口清晰可见可达，零横向溢出，不破坏 `417×840` / `830×840` 布局、八边形焦点环、静止悬停（`0px`）、`2px` 按压回弹、跨透镜阅读恢复与隐藏页 `0` 额外绘制。
  验收场景 = [验收场景](scenarios.md#S6)

完成标准 = `R1`–`R4` 对应红测在 `95761bd` 上失败、修订后全量单测与插件测试全绿，15 项旧边界反例与扩展样本无回归，类型、宿主 DOM、构建、`dist/` 一致性、隐私零命中、治理门禁、C6 可读性与真实无头 Chrome WebGL 检查全部通过，且任务正式纳入 `piton/` L2 记录待独立复审。
