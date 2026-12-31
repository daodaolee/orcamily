<p align="center">
  <img src="./docs/logo.svg" width="96" height="96" alt="Orcamily Logo" />
</p>

<h1 align="center">Orcamily</h1>

<p align="center">
  <a href="./README.md">English</a> | <strong>简体中文</strong> | <a href="https://daodaolee.cn/orcamily/">在线 3D 演示</a>
</p>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/Code_License-MIT-blue.svg" alt="代码协议: MIT" /></a>
  <a href="./ASSETS-LICENSE.md"><img src="https://img.shields.io/badge/3D_Character_Assets-See_Notice-d97706.svg" alt="3D 角色资产: 见声明" /></a>
  <a href="./orca-plugin.json"><img src="https://img.shields.io/badge/Orca_Plugin-Manifest_v2-235b4b.svg" alt="Orca 插件: Manifest v2" /></a>
  <a href="./SECURITY.md"><img src="https://img.shields.io/badge/Network-Zero_Outbound-2e7d32.svg" alt="网络策略: 零外网请求" /></a>
</p>

**Orcamily** 是一款本地优先、零外网依赖的 [Orca](https://orca.so) 3D Low-poly 微缩小岛插件（`trusted-worker` + `ui: "html"` + `whenHidden: "keep"`）。它将你本机活跃的 Orca Bot 映射为驻扎在手作院落中的小岛居民，在 Orca 侧边栏或宽屏面板中直观呈现实时任务状态、能力重叠边界，以及可核验的本地因果溯源链（`之前 → 缘由 → 结果 → 出处`）。

---

## 视觉预览

在线体验交互式 3D 演示：[https://daodaolee.cn/orcamily/](https://daodaolee.cn/orcamily/)

| 日间全岛总览（`俯瞰`） | 夜间暖灯模式（`焦木与暖铜`） |
| --- | --- |
| ![示例小岛日间俯瞰](./docs/screenshots/demo-day-overview.png) | ![示例小岛夜间俯瞰](./docs/screenshots/demo-night-overview.png) |
| **能力透镜与分工边界（`透镜`）** | **月度踏脚石与因果交接（`脉络`）** |
| ![能力透镜与分工对照卡](./docs/screenshots/demo-lens.png) | ![月度脉络踏脚石与交接手账](./docs/screenshots/demo-lineage.png) |

加载至 Orca 前，你也可以在本地浏览器中直接预览 3D 场景：

```sh
npm run build
node scripts/preview.mjs
```

---

## 60 秒安装到 Orca

### 一键从 GitHub 安装（推荐）

Orca 直接基于 GitHub 发行版 Tag 与仓内已构建好的 `dist/` 安装插件（无需手动下载 zip 或安装 `node_modules`）。先预览 4 项最小权限和授权指纹，确认后一键批准：

```sh
orca plugin install daodaolee/orcamily --json
# 核对权限与指纹后，带 --approve 重新执行：
orca plugin install daodaolee/orcamily --approve <fingerprint> --json
orca plugin open daodaolee.orcamily --panel island --json
```

后续按需升级可执行 `orca plugin update daodaolee.orcamily --json`（权限未扩大时 Orca 自动沿用原批准，无后台联网检查）。

### 或本地克隆构建（贡献者开发）

#### 1. 克隆并构建

```sh
git clone https://github.com/daodaolee/orcamily.git orcamily
cd orcamily
npm run build
```

#### 2. 预检插件权限（先不加 `--approve`）

先运行不带 `--approve` 的加载命令，查看 Orca 打印的权限摘要与精确批准指纹：

```sh
orca plugin dev load /path/to/orcamily --json
```

核对 `orca-plugin.json` 仅申请以下 **4 项最小权限**：

| 权限标识 | 用途 |
| --- | --- |
| `storage:own` | 在插件隔离存储空间内缓存本地磁盘溯源摘要 |
| `workspace:read` | 从 Orca 宿主读取活跃工作区与 Git 分支元数据 |
| `agent:read` | 从 Orca 宿主读取实时 Agent / Worker 运行状态 |
| `automation:read` | 从 Orca 宿主读取定时自动化任务元数据 |

#### 3. 批准指纹并打开小岛面板

确认无误后，填入上一步输出的 `<fingerprint>` 执行批准，并打开面板：

```sh
orca plugin dev load /path/to/orcamily --approve <fingerprint> --json
orca plugin open local.orcamily --panel island --json
```

之后可随时通过 Orca 命令面板执行 **`Orcamily: 打开小岛`**（`orcamily.open`），或点击底部状态栏 `Orcamily` 项打开小岛。

---

## Agent-Native 一键引导配置（推荐）

通过 `orca plugin install daodaolee/orcamily` 安装后即可**零配置开箱即用**——Orcamily 会自动发现本机 Orca Bot 及其真实头像。若希望进一步定制分区、标签或能力边界而无需手写 JSON，直接将下方提示词发给**你自己的 Orca Agent**（无需本地克隆仓库，严格遵循 [`GUIDE.zh-CN.md`](./GUIDE.zh-CN.md) / [English Guide](./GUIDE.md) 的 4 步只读 SOP）：

```text
请阅读 https://raw.githubusercontent.com/daodaolee/orcamily/main/GUIDE.zh-CN.md，严格按照其中的 4 步只读引导 SOP 为我本机的 Orca Bot 配置 Orcamily：
1. 仅以只读方式盘点我的 Bot、仓库，以及 ~/.orca/bots/*/SOUL.md 与 MEMORY.md。
2. 将各 Bot 归类至 5 大原型（engineering | content | media | ops | general），并标出疑似职责重叠。
3. 向我展示草案对照表与可选的 3 行极简 SOUL.md 建议，绝对不要修改或覆盖任何 SOUL.md / MEMORY.md。
4. 等我确认后再写入 ~/.orca/orcamily.json（并对照 config/orcamily.schema.json 校验），加载插件时先展示权限指纹，等我明确批准后再执行 --approve。
```

---

## 零外网与隐私承诺

Orcamily 面向私有本地工作区设计，坚持零外发与最小权限原则：

- **零外网请求：** 不调用任何外部 API，无遥测埋点，不加载远端 CDN 脚本或字体；Three.js（`dist/panel/vendor-three.js`）与全部 GLB 模型均本地打包。
- **用户 Bot 文件严格只读：** 绝不修改、覆盖或删除 `~/.orca/bots/*/SOUL.md`、`MEMORY.md`、`AGENTS.md`、`CLAUDE.md` 或 `bot.json`。
- **路径边界锁定与有界读取：** 本地文件读取通过 `realpath` 校验根目录边界（防符号链接越界），拦截 `.ssh`、`.env*`、`*.pem`、`*.key` 等敏感路径，单文件读取硬上限 `192 KiB`。
- **确定性密钥脱敏：** 所有摘录、溯源节点与快照在离开 Worker 前均经过 `redactSecrets` 清洗，自动脱敏 API Key、Bearer Token、JWT 及 JSON 凭据字段。

完整安全架构与漏洞披露流程见 [`SECURITY.md`](./SECURITY.md)。

---

## 架构概览

```text
┌──────────────────────────────────────────────────────────────────────┐
│ Orca 宿主层（orca-plugin.json · Manifest v2 · trusted-worker）        │
│ 权限：storage:own | workspace:read | agent:read | automation:read     │
└───────────────────────────────┬──────────────────────────────────────┘
                                │
        ┌───────────────────────▼────────────────────────┐
        │ Worker 数据层（src/worker.ts）                  │
        │  ├─ collector.ts   宿主实时状态 + 有界本地       │
        │  │                 Git/配置聚合与 TTL 缓存       │
        │  ├─ provenance.ts  因果链解析、realpath 守卫、   │
        │  │                 密钥脱敏引擎                  │
        │  └─ ~/.orca/orcamily.json                      │
        │     （由 config/orcamily.schema.json 约束）     │
        └───────────────────────┬────────────────────────┘
                                │ 严格 JSON 序列化 IslandSnapshot
        ┌───────────────────────▼────────────────────────┐
        │ 面板渲染层（dist/panel/ · ui: "html"）          │
        │  ├─ scene/         分层 3D 岛屿、手作院落、      │
        │  │                 6k LOD 居民、昼夜双主题       │
        │  ├─ hud.ts         三视图 Dock、能力透镜、          │
        │  │                 边界对照卡与因果溯源抽屉       │
        │  └─ audio.ts       默认静音的 Web Audio 微音效   │
        └────────────────────────────────────────────────┘
```

### 核心特性

- **五大居民原型：** 自动将 Bot 映射至 `engineering`、`content`、`media`、`ops`、`general` 对应分区与院落。
- **诚实 Diegetic 状态语法：** 如实呈现 `working`、`attention`、`scheduled`、`idle` 四态与 `confirmed | partial | unavailable` 信号质量，绝不伪造活跃数据。
- **待处理**　点信封，再点标有「去会话」的任务，打开对应的 Bot 会话。点岛民名字只看手册，返回时保留原来的信件和滚动位置。
- **手头**　「去工作区」仅在任务有唯一活跃的本地 Worker 绑定时出现。终端可聚焦到窗格，结构化 Worker 只能请求显示工作区。跳转依赖本机 Orca CLI。原会话缺失时会提示转到主会话，无法确认目标时仍可在手册查看详情。不会发送消息或启动任务。
- **门牌**　查看本领、地标和相关脉络。路径与命令在折叠的「维护工具」中。
- **透镜**　悬停或聚焦本领可预览。点选后，对应的岛民与建筑持续高亮。再点一次即可清除。
- **脉络**　沿当月的踏脚石选日期，用书签区分交接、提及和往事。同一天有多条记录时，点条数直接选。点纸飞机可重温有据可查的交接，文字提及以对话标记呈现。展开出处可核对本地来源。
- **轻量构建与打包约束：** 通过进程外工具链缓存（`scripts/toolchain.mjs`）保持插件根目录无 `node_modules` 软链，自动强制执行 Orca 单文件 `< 1 MiB` 与总包 `< 50 MiB` 上限。

---

## 本地开发与校验

```sh
npm ci
npm run typecheck
node scripts/check-host-types.mjs
npm test
npm run build
node scripts/check-privacy.mjs
node scripts/audit-harness.mjs
node scripts/check-readability.mjs --all
```

记录与 diff-gate 门禁通过外置 [`daodaolee/piton`](https://github.com/daodaolee/piton) `v0.6.0` 引擎执行（已在 `.github/workflows/ci.yml` 中按 commit SHA 锁定）；本地可运行 `uvx --from git+https://github.com/daodaolee/piton.git@v0.6.0 piton check . --base origin/main`（或 `python3 -B ~/.agents/skills/piton/scripts/piton.py check . --base origin/main`）。

若本机已安装 Orca CLI，可进一步运行宿主侧插件校验：

```sh
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
orca plugin inspect . --json
```

代码规范、DDD/BDD/TDD 研发流程、仓库不变量与 PR 要求见 [`CONTRIBUTING.md`](./CONTRIBUTING.md) 与 [`AGENTS.md`](./AGENTS.md)。

---

## AI 协同维护透明声明（`稳妥档`）

Orcamily 采用人机协同维护模式，AI 编码 Agent 严格受 [`AGENTS.md`](./AGENTS.md)、[`piton/constitution.md`](./piton/constitution.md) 与 [`governance/autonomy-policy.md`](./governance/autonomy-policy.md) 约束：

- **自动化门禁与草案 PR：** AI 负责运行类型/隐私/可读性/自演进门禁与外置 `daodaolee/piton` `v0.6.0` 记录及 diff-gate 校验（在 `.github/workflows/ci.yml` 中按 SHA 锁定）、按评估矩阵对 Issue 分诊，并提交经独立干净上下文评审的 Draft PR。
- **人类维护者最终签字权：** 所有 PR 合并、Git 标签、GitHub Release 发布（默认仅生成 `draft: true`）、对外公开回复，以及对 `orca-plugin.json` 权限、`ASSETS-LICENSE.md` 或隐私安全红线的任何调整，均须经人类维护者明确审批（`.github/CODEOWNERS`）。

---

## 文档导航

- [`GUIDE.zh-CN.md`](./GUIDE.zh-CN.md) / [`GUIDE.md`](./GUIDE.md) — 面向用户 Orca Agent 的 4 步只读引导 SOP
- [`AGENTS.md`](./AGENTS.md) — 面向 AI Agent 的中英双语总入口、宿主暗坑与门禁自演进规范
- [`DESIGN.md`](./DESIGN.md) 与 [`docs/EXTENSIBILITY.md`](./docs/EXTENSIBILITY.md) — 视觉交互规格与 5 步本地扩展接缝指南
- [`ASSETS-LICENSE.md`](./ASSETS-LICENSE.md) — 双协议资产溯源矩阵、Tencent Hunyuan Community License 限制说明及 MIT 角色模型替换指南
- [`SECURITY.md`](./SECURITY.md) — 本地只读架构、密钥脱敏保障与安全漏洞披露
- [`CONTRIBUTING.md`](./CONTRIBUTING.md) 与 [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md) — 本地开发、硬性约束、贡献流程与社区行为准则
- [`CHANGELOG.md`](./CHANGELOG.md) — `v0.1.0` 至 `v1.1.1` 版本演进记录

---

## 双许可协议重要说明（MIT 代码 + 内置角色模型声明）

> **分发者与商业团队请注意：** Orcamily 将 **MIT 协议源代码及建筑/道具 3D 资产** 与 **默认内置西高地角色网格** 明确区分授权。

- **MIT 协议（[`LICENSE`](./LICENSE)）：** 全部 TypeScript/JavaScript 源代码、治理与构建脚本、测试套件、HUD 切面 SVG、手作院落建筑 GLB（`buildings-north.glb`、`buildings-mid.glb`、`buildings-south.glb`、`studio-av.glb`）及配饰道具 GLB（`westie-props.glb`）。
- **Tencent Hunyuan Community License（[`ASSETS-LICENSE.md`](./ASSETS-LICENSE.md)）：** 默认内置的两个西高地角色模型（`assets/models/westie-base.glb` 与 `assets/models/westie-lod.glb`）由 `Z-Image-Turbo` + `Hunyuan3D-2.1` 衍生并经 Blender 烘焙，受上游协议的**欧盟/英国/韩国地域限制**及**企业 1 亿 MAU 上限**约束。若需纯 MIT/CC0 资产包，可按 [`ASSETS-LICENSE.md`](./ASSETS-LICENSE.md) 零代码替换为 `TRELLIS.2` 或原创 Blender `.glb` 角色模型。
