# Orcamily Milestone & Governance Status · 状态总览

Purpose: Track verified repository baselines, active `piton` task records, and pending owner-gated OSS launch phases on disk (`C9`).

Last Updated: `2026-12-31`

---

## 1. Piton Task Index · 任务索引

| 任务编号 | 当前档位 | 当前状态 | 任务记录链接 |
| --- | --- | --- | --- |
| 1 | 小改动 | 已交付 | [Phase 1.6 安装完整官方 piton、登记本地技能与路径规则](tasks/1.md) |
| 2 | 小改动 | 已交付 | [v1.0.1 修复超 256 KiB 真实头像静默丢弃与中英文混排标签](tasks/2.md) |
| 3 | 新功能 | 已交付 | [岛上任务直达导航与证据阅读（v1.1.0，含三轮独立评审闭环）](tasks/3.md) |
| 4 | 新功能 | 已交付 | [自定义配置漂移对账、内置吉祥物头像、探测告警隔离、自动归类消歧与摘要紧凑分片持久化（v1.1.1）](tasks/4.md) |
| 5 | 小改动 | 已交付 | [统一记忆决策交接判定、补齐否定/条件词与未定稿定语修饰剥离](tasks/5.md) |

---

Delivered `v1.1.1` · [Task 4 record](tasks/4.md) & [OpenSpec delta](../openspec/changes/003-bot-sync-reconciliation-and-mascot-avatars/spec.md) · Four-round clean-context independent review closed `R1`–`R6` & `F1`–`F3` (`PASS_READY_TO_MERGE` on `257eb1bade2ee6423409ac3d759adca35534f70d`, squash-merged in PR #22 `bb83c6648b94cdd0f90a53f436cf459d4687d5b3`), owner pre-coding & release confirmations recorded on `2026-12-31` (`e4326`). No capability change.

## 2. Current Verified Baseline (`v0.9.1` + Phase 1.6 Governance)

- **3D Island & Sculpted Assets (`v0.1–v0.5`)**: 4-tier terrain, GPU ocean shader, 10 Blender 5.3.1 buildings, baked `westie-base` / `6k` `westie-lod`, 10 BVH-calibrated props, `60/30/0 fps` pacing, zero coplanar Z-fighting — gated by `tests/scene-geometry.test.ts` and `npm run build` (`< 1 MiB` per file).
- **3-Tier OSS Discovery & Privacy (`v0.6`)**: `custom` (`~/.orca/orcamily.json`), `auto` (read-only `~/.orca/bots/*`, `0..24+` rings), `demo` (5-bot neutral fixture), `zh`/`en` i18n, `redactSecrets`, `realpath` `192 KiB` confinement — gated by `tests/oss-config.test.ts`, `tests/provenance.test.ts`, and `node scripts/check-privacy.mjs`.
- **Tactile Paper HUD & Host Types (`v0.7–v0.8`)**: Icon-free 3-key Dock (`Overview`, `Lens`, `Lineage`), `ES2022,DOM` compatibility (zero `DOM.Iterable`), monthly stepping-stone Chronicle, extension registries (`docs/EXTENSIBILITY.md`) — gated by `node scripts/check-host-types.mjs`, `tests/hud.test.ts`, and `tests/chronicle.test.ts`.
- **Faceted Game UI, Inbox & Citation Truth (`v0.9–v0.9.1`)**: Waiting-mail inbox (`0` / `n+` / `?`), per-citation verification (`matched | moved | lineOnly | missing`), policy-release vs handoff guard (`isTransfer`), chamfered still-hover clipping & 3-tier iframe clipboard copy — gated by `tests/inbox.test.ts`, `tests/stories.test.ts`, and `tests/hud.test.ts`.
- **Self-Evolving Governance, Full `piton` Kit & Scoped Rules (`Phase 1–1.6`)**: `AGENTS.md` (`≤ 85` lines, living-rules principle), canonical `piton/constitution.md` (`v0.6.0-orcamily.1`) + full upstream `piton` kit (`v0.2.0`, `--profiles nodejs,three-js,motion,web-basics`, self-contained `piton/scripts/check_*.py`), 4 path-scoped `.agents/rules/*.md` files, all 13 local `.agents/skills/*` registered in `governance/skills-manifest.json`, `openspec/` baseline, `M5` ledger + `稳妥档` autonomy policy, `v0.9.1` manifest parity, confined `lineagePath`/`orcamily.json` reads, neutralized `observatory-spire`, neutral `docs/screenshots/`, and upstream `piton` feedback ledger (`EVO-007..008`) — gated by `node scripts/audit-harness.mjs`, `node scripts/check-readability.mjs --all`, `node scripts/check-privacy.mjs`, `piton/scripts/check_*.py`, and `.github/workflows/ci.yml`.

---

## 3. Open Roadmap Toward Public `v1.0` Launch

- **Phase 1.5 Clean-Context Audit Remediations (`L1–L2`, Completed)**: Resolved all P0 code/doc/sensor blockers (`lineagePath` & `orcamily.json` `realpath` + `192 KiB` confinement, `observatory-spire` neutralization, `0.9.1` version parity, `check-readability.mjs --all` exit `0` + `EX-C6-018` retirement, 4 neutral `Demo` WebGL screenshots in `docs/screenshots/`, and `EVO-007` sensor hardening).
- **Phase 1.6 Full Official `piton`, Local Skills Registry & Scoped `.agents/rules/` (`L1` / `小改动`, Completed)**: Installed full official `piton` (`--lang zh --profiles nodejs,three-js,motion,web-basics`), bundled self-contained `piton/scripts/*.py` into CI with `PYTHONDONTWRITEBYTECODE=1 python3 -B`, registered all 13 local `.agents/skills/*` (`game-loop` flagged `review` for owner keep/prune decision), added 4 ultra-thin `.agents/rules/*.md` files, and logged living-rules + upstream `piton` feedback in `governance/EVOLUTION.md`.
- **Phase 2 Public Repository Publication (`L3` — Requires `[Human]` Sign-Off)**:
  - Export clean single-commit orphan release history (`0` pre-`v0.6` personal commits or `.git/refs/orca/checkpoints/*` refs) and re-verify `PRIVACY_HITS=0` before opening public `daodaolee/orcamily` (`v0.9.1`).
- **Phase 3 GitHub Native PM Bootstrap (`L2` — Requires `[Human]` Approval for Write Calls)**:
  - Sync `.github/labels.json`, enable GitHub Discussions & Private Vulnerability Reporting, and initialize the GitHub Projects v2 Roadmap board.
- **Phase 4 Scheduled Friday Triage Automation (`L2`, `稳妥档`)**:
  - Enable Friday `22:00 Asia/Shanghai` triage loop adhering to [governance/autonomy-policy.md](../governance/autonomy-policy.md) circuit breakers (max 2 Draft PRs/run, accepted issues only, human sign-off for external replies/merges/releases).

---

## 4. Active Technical Debt & `M5` Exceptions

- **Legacy >300-line modules (`M5`)**: 20 pre-Phase-1 TypeScript/CSS files exceed `C6`'s 300-line cap and are registered in [governance/exceptions.json](../governance/exceptions.json) through `2027-06-30` (`EX-C6-018` `src/panel/main.ts` retired in Phase 1.5; `src/worker/configSchema.ts` and `src/panel/ui/dom.ts` extracted). Extract cohesive submodules incrementally whenever an `L2` task modifies those files heavily.
- **Bundled character mesh license boundary**: `assets/models/westie-base.glb` and `westie-lod.glb` carry Tencent Hunyuan Community License territorial/MAU terms ([ASSETS-LICENSE.md](../ASSETS-LICENSE.md)); evaluating an optional 100% MIT character mesh alternative (`TRELLIS.2` or original Blender sculpt) remains tracked for post-launch community feedback.
