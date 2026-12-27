# Orcamily Agent-Native 引导指南

[English](./GUIDE.md) | **简体中文**

> **阅读对象：** 本文档是一份面向**新用户自己的 Orca Agent** 编写的 4 步只读标准作业程序（SOP），用于安全地将本机 Orca Bot 体系接入 Orcamily 小岛。

---

## 硬性护栏（不可违反）

在执行以下任何步骤前，Agent **必须**严格遵守全部护栏：

1. **用户 Bot 文件严格只读：** 绝不修改、覆盖、编辑或删除 `~/.orca/bots/*/SOUL.md`、`MEMORY.md`、`AGENTS.md`、`CLAUDE.md` 或 `bot.json`。任何 `SOUL.md` 优化建议只能作为可选文本展示在对话中，供用户自行复制决定。
2. **两道强制人工确认闸门：**
   - **闸门 1（第 3 步末尾）：** 写入 `~/.orca/orcamily.json` 前必须暂停，等待用户明确确认。
   - **闸门 2（第 4 步中段）：** 运行 `orca plugin dev load ... --approve <fingerprint>` 前，必须先向用户展示权限摘要与指纹并等待明确批准。严禁替用户自动执行 `--approve`。
3. **零密钥泄露：** 严禁将 API Key、Token、密码、`.env` 内容或私密敏感记录写入 `~/.orca/orcamily.json` 或直接回显到对话中。
4. **零外网发送：** 所有盘点、分类与 Schema 校验均在本地完成，不得将用户 Bot 档案或记忆文件上传至任何外部服务。

---

## 第 1 步 — 只读盘点本机环境

使用只读命令与有界读取收集用户当前的 Orca 配置：

1. 列出当前活跃 Bot 与已注册仓库：
   ```sh
   orca bot list --json
   orca repo list --json
   ```
   *（若旧版 CLI 不支持 `--json`，可运行 `orca bot list` 与 `orca repo list` 解析纯文本输出。）*
2. 针对 `~/.orca/bots/<bot-id>/` 下每个活跃 Bot 目录，**仅以只读方式**读取 `SOUL.md` 与 `MEMORY.md`（文件缺失时优雅跳过；不跟随指向 `~/.orca/bots` 之外的符号链接；不读取 `.env`、`*.key` 等凭据文件）。
3. 读取已克隆 Orcamily 仓库中的 `config/orcamily.schema.json`，以掌握 `~/.orca/orcamily.json` 的精确字段、类型与约束规范。

第 1 步严禁写入或修改任何文件。

---

## 第 2 步 — 五大原型归类与重叠识别

将每位活跃 Bot 归入以下 **5 个标准原型** 之一：

| 原型标识 | 典型职责范围 |
| --- | --- |
| `engineering` | 编码开发、架构设计、排障调试、重构测试、CI/CD、代码仓库维护 |
| `content` | 长文写作、专栏与资讯采编、文档撰写、知识整理、社媒文案 |
| `media` | 音视频处理、图像生成、视觉/品牌设计、3D 建模、多媒体制作 |
| `ops` | 系统运维、云端/宿主机管理、定时自动化、监控巡检、总控分诊与调度 |
| `general` | 通用参谋、综合调研、日常助理、跨领域协同与其他综合支持 |

归类同时完成以下分析：

1. 为每位 Bot 提炼简洁的能力标签，并关联其绑定的本地仓库（结合 `orca repo list` 与只读 `SOUL.md` / `MEMORY.md` 线索）。
2. **标出疑似能力重叠：** 若两个或多个 Bot 的职责描述、能力标签或绑定仓库存在明显交集，且缺少清晰的交接边界，明确将其标记为疑似重叠。
3. 对每组疑似重叠，简述：
   - 重叠涉及的 Bot 及共享能力域；
   - 建议的分工切分或交接边界，供用户拍板。

---

## 第 3 步 — 呈现草案表与可选 3 行极简 `SOUL.md` 建议（确认闸门 1）

在**不写入任何文件**的前提下，向用户输出清晰草案：

### 必需输出内容

1. **岛民配置草案对照表：**

   | Bot ID | 显示名称 | 归类原型 | 能力标签 | 绑定仓库 | 疑似重叠 / 备注 |
   | --- | --- | --- | --- | --- | --- |
   | `<bot-id>` | `<name>` | `engineering \| content \| media \| ops \| general` | `<tags>` | `<repos 或无>` | `<重叠提示或清晰>` |

2. **疑似重叠说明（如有）：** 逐条列出存在职责交叉的 Bot 组合与建议的边界划分。

3. **可选 3 行极简 `SOUL.md` 建议（仅建议、绝不落盘）：**
   仅针对缺少 `SOUL.md`、定位模糊或存在重叠的 Bot，提供可手工复制的 3 行极简模板：
   ```markdown
   - 定位：<一句话核心职责>
   - 负责：<明确承接的任务、产物或代码仓库>
   - 边界：<明确不负责的事项及移交对象>
   ```
   并在回复中明确说明：**「本次未修改或覆盖任何 `SOUL.md` 与 `MEMORY.md` 文件。」**

4. **等待用户确认：** 询问用户是否需要调整原型、名称或边界划分，并请求明确许可写入 `~/.orca/orcamily.json`。

**在此暂停，直到用户明确回复同意。**

---

## 第 4 步 — 写入校验后的配置并分两阶段加载插件（确认闸门 2）

**仅在**用户确认第 3 步草案后执行本步。

### 4.1 写入并校验 `~/.orca/orcamily.json`

1. 结合用户在第 3 步中的修改意见，严格按照 `config/orcamily.schema.json` 生成并写入 `~/.orca/orcamily.json`。
   - 除非用户指定自定义图片路径，否则省略 `avatar`（或设为 `null`）：Orcamily 会自动跟随 Orca 本机的 `~/.orca/bots/<bot-id>/avatar.*`（支持最大 4 MiB 的 `png`/`jpg`/`jpeg`/`webp`/`gif`，自动缩略并内存缓存）。
   - `~/.orca/orcamily.json` 须为 `~/.orca/` 内的常规文件（不可为指向目录外的符号链接）；若自定义 `lineagePath` 位于 `~/.orca/` 与绑定仓库之外，须将其父目录加入 `allowedRoots`。
2. 对照 `config/orcamily.schema.json` 校验已写入的 `~/.orca/orcamily.json`：
   - 校验 JSON 语法合法；
   - 校验全部必填字段完整，且每个 Bot 的原型严格属于 `engineering | content | media | ops | general`；
   - 确认文件中不含任何密钥、Token 或越权字段；
   - 若仓库提供 Schema 校验脚本或测试命令，执行校验确保通过。

### 4.2 构建插件（如尚未构建）

若 `<path-to-orcamily>/dist/panel/index.html` 尚不存在，先在仓库目录执行：

```sh
npm run build
```

### 4.3 第一阶段加载 — 展示权限指纹（不加 `--approve`）

执行不带 `--approve` 的加载命令：

```sh
orca plugin dev load <path-to-orcamily> --json
```

向用户完整展示：
- Orca 打印的精确批准指纹 `<fingerprint>`；
- 核对 `orca-plugin.json` 仅申请以下 4 项最小权限：
  - `storage:own`
  - `workspace:read`
  - `agent:read`
  - `automation:read`

**在此暂停，等待用户明确确认批准指纹后再执行下一步。**

### 4.4 第二阶段加载 — 批准并打开小岛面板

仅在用户明确批准后执行：

```sh
orca plugin dev load <path-to-orcamily> --approve <fingerprint> --json
orca plugin open local.orcamily --panel island --json
```

向用户确认小岛面板已打开（并提示后续可随时通过命令面板 **`Orcamily: 打开小岛`** / `orcamily.open` 重新唤起）。

---

## 后续更新与回退

- **新增或停用 Bot 后：** 重新运行第 1–4 步，Agent 会再次只读盘点并在你确认后更新 `~/.orca/orcamily.json`。
- **还原自定义配置：** 删除 `~/.orca/orcamily.json` 即可。
- **卸载开发版插件：** 运行 `orca plugin dev unload local.orcamily --json`（或在 Orca 插件管理器中停用）。
