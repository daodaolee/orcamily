# 独立复审 · 岛上导航与证据阅读（R1–R6 修订复核）

本记录在隔离克隆上独立复核候选修订版本的目标绑定、交接与提及语义、Piton 流程记录及紧凑视口界面行为。所有例句、居民名称与任务均为合成样本。

- 公开基线为 `7b1178c62035f9cc7dbdb9a6be41e6e73f87555f`，初审版本为 `95761bd55e5c084b4ef62c514bc88126851251f5`，本轮受审版本为 `932fd70ae9fa95fde6b0d2ab41e0b8c70759f20d`。
- 核对范围覆盖协议、Worker 导航与语义解析、面板视图、样式、构建产物、Orca 插件检查、Piton 脚本与无头 Chrome WebGL 实测。无版本擅自变更（保持 `1.0.1`），无能力扩展，无 `SECURITY.md` 改动。
- 复审结论为请求修改：初审 `R1`、`R3`、`R5`（结构与诚实性）、`R6` 已验证关闭；对抗测试在 `src/worker/claims.ts` 新复现未执行/失败/取消/否认语句仍画 3D 航线（`N1`，阻塞），以及中英名单动作句不对称（`N2`）与验证记录命令笔误（`N3`）。

## R1

**已验证关闭 · 渲染时绑定双层校验生效。** `src/panel/views.ts`、`src/panel/ui/taskFocus.ts`、`src/protocol.ts`、`src/worker/navigation.ts`。

在 14 项对抗用例中复验了缓存与实时 CLI 同步切换分派（`ctx_1 -> ctx_2`）、同号替换 UID（`uid_initial -> uid_replaced`）、仅 CLI 漂移、缺失/空白/非法绑定、归属居民冲突、固定会话时阻止主会话降级、`worker-show` 分派失配、伪造 `expectedWorkspaceId`/`expectedTerminalId`、句柄类型切换（`term_1` 至 `structworker_1`）、孤儿终端、多活跃分派歧义以及命令标志注入，全部返回拒绝且聚焦 CLI 调用数为 `0`。真实无头 Chrome `830×840` 点击过期「去工作区」按钮时返回 `stale-binding`、零 CLI 调用、保留事项详情并展示单语刷新提示。合法匹配绑定仍可正常返回对应目标。

## R2

**原 5 例已修，仍存在绕过（见 [N1](#n1)）。** `src/worker/claims.ts:46–55`。

初审 5 条反例（`The proof hasn’t been sent.`、`灯塔将正式移交给画室`、`灯塔确认不交付画室`、`已确认无需交付画室`、单字反向 `乙已将样片转交甲`）以及 8 条新反例（含 `The draft won’t be handed off.`、`灯塔尚未向画室交付计划书`、`灯塔拟将样片发给画室`、`画室确认未收到灯塔样片`、`乙拟向甲移交文档`）均已归入日志、无 3D 航线。但进一步对抗测试仍发现 8 条未执行、失败、取消或否认语句可绕过拦截生成 3D 航线，详见 `N1`。

## R3

**已验证关闭 · 名词对象、介词参与者与被动签收恢复航线。** `src/worker/claims.ts:46–130`。

初审 5 条反例（`灯塔已将项目计划书交付画室。`、`灯塔已向画室交付样片`、`画室已从灯塔收到样片`、`灯塔已将样片发给画室并由画室签收`、`画室已签收样片`）及新增句（`The plan document was sent to Studio.`、单字正向 `甲已将方案书转交乙`、处置式 `灯塔将样片交给了画室`、中英文被动与回执句）均准确识别为已执行交接并支持纸飞机重放。扩展集 30 条中 28 条一致，余下 2 条保守归入日志，无虚假航线。

## R4

**原 2 例已修，存在中英不对称（见 [N2](#n2)）。** `src/worker/claims.ts:8–44`、`src/worker/provenance.ts:495`。

`名单：bot:灯塔；bot:书亭` 返回空、`值班名单：bot:灯塔 与 bot:工坊！另提到 bot:书亭。` 仅保留 `书亭`，扩展集 21/21 对齐。但中文动作句仍存在遗漏，详见 `N2`。

## R5

**已验证关闭（结构与诚实性达标；历史缺口待负责人裁定，另见 [N3](#n3)）。** `piton/status.md`、`piton/tasks/3.md`、`piton/tasks/3/*`。

`piton/tasks/3/findings.md` 与 `piton/tasks/3/review-outcome.md` 与初审原件逐字节一致；`piton/tasks/3/confirmations/feature.md` 维持 `待确认`，无伪造或倒填事前批准。运行全部 4 份 Piton 脚本后，`check_feature_records.py`（退出码 `1`）实际执行了 `F7`/`F15`/`F16` 并如实标出 `F12` 待确认关口，无静默跳过。

## R6

**已验证关闭 · 短屏首屏完整容纳结果与出处入口。** `src/panel/styles.css:1049–1059`。

在真实无头 Chrome 中检查真实交接卡（含端点、纸飞机重放按钮、单行标题、单行结果与出处行）：`320×640`（中/英、日/夜）与 `320×680`（日/夜）全部测得 `scrollBottom=288px`、`bodyBottom=248px`（余量 `+40px`）、`sourceBottom=287px`（余量 `+1px`）、横向溢出 `0`，截图目检无裁切。`417×840` 夜间长标题展开引用及透镜往返位置恢复正常，隐藏页 1 秒额外 WebGL 绘制为 `0`。

## N1

**阻塞 · 非紧邻未来/意向 `正式` 句与英文失败/取消/否认句仍生成 3D 交接航线。** `src/worker/claims.ts:52–54`。

在 `buildLineageAndBridges` 与 `isTransfer` 对抗测试中（`from=灯塔/Lighthouse, to=画室/Studio`），以下 8 条未发生、失败、取消或否认语句均返回 `true`（`handoff`，可生成 3D 航线与重放）：

1. `灯塔拟将样片正式发给画室`
2. `灯塔拟向画室正式移交样片`
3. `灯塔打算将样片正式移交给画室`
4. `灯塔将样片正式移交给画室`
5. `The proof has yet to be delivered to Studio.`
6. `The draft failed to be delivered to Studio.`
7. `The handoff was canceled after being dispatched to Studio.`
8. `Lighthouse denied that it sent the proof to Studio.`

根因为 `complete` 的 `(?<!将|拟|待|未|没|不)正式` 仅检查前 1 字符，遇到宾语或介词短语隔开时单独 `正式` 仍触发完成判定，且 `unreal` 缺少中文 `打算`、`拟`（后接交接/介词）及英文 `yet to`、`failed`、`canceled`/`cancelled`、`denied`/`refused`/`rejected`/`declined`。应先以整句/子句维度拦截未发生、意向、失败、取消与否认谓词，并避免单独 `正式` 在存在未来/意向标记时证明执行。

## N2

**需处理（非阻塞） · 中文名单维护动作句遗漏有效提及。** `src/worker/claims.ts:13,25`。

在画室记忆行写入 `请 bot:书亭 更新 bot 名单`，预期识别 `书亭` 提及，实际返回空；对照英文句 `Ask bot:书亭 to update the bot list.` 正常返回 `书亭`。根因为 `inventory` 命中 `名单`，而 `action` 仅含英文 `ask`、未覆盖中文 `请`/`更新`/`维护`/`整理`/`确认` 等非名单动作词。影响文字提及，未见其生成 3D 航线。

## N3

**低优先级 · 验证记录命令字段笔误。** `piton/tasks/3/delivery.md:29`。

无头 Chrome WebGL 实测条目的 `命令 =` 误记为 `node scripts/check-privacy.mjs`，与下一行 `输出 =` 所引用的浏览器验证结果不匹配。建议更正为实际命令或注明本地无头浏览器脚本，保持 C4/F11 可追溯性。

## Verified

- 隔离克隆全量工程门禁：`npm run typecheck`（`ci-stubs` 与 `orca plugin types` 双模式 0 错）、`node scripts/check-host-types.mjs`、`npm test`（119/119）、`npm run build` 与 `git diff --exit-code -- dist/`、`node scripts/check-privacy.mjs`（`PRIVACY_HITS=0`）、`node scripts/audit-harness.mjs`、`node scripts/check-readability.mjs`（`--all` 与 `--base` 均退出 0）。
- Orca CLI 插件检查：`validate`、`test`（121/121）、`check`、`inspect` 全过，纯净目录 `contentHash` 与预期完全一致（`fileCount: 270`）。
- 4 份 Piton 检查脚本独立执行完毕；`R1` 14/14 对抗用例、`more.mjs` 17/17、历史边界 15/15、无头 Chrome `320×640` / `320×680` / `417×840` / `830×840` 9 张截图均已独立验证，零控制台错误、零页面异常、零外部请求、零横向溢出、隐藏页 0 额外绘制。

## Unverified

未在真实宿主桌面窗口点击切换真实任务或安装升级插件，未执行远端 CI 或公开发版操作。

## Known Issues

`N1` 为当前交付阻塞项，建议与 `N2`、`N3` 一并补修后再次独立复核。候选版本号保持 `1.0.1`；历史 `F7/F12` 实现前确认缺口及后续 L3 公开发版定号与 `SECURITY.md` 说明仍待负责人在代码复审通过后最终裁定。
