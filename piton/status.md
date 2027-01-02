# Orcamily Milestone & Governance Status · 状态总览

Purpose: Track verified repository baselines, active `piton` task records, and milestone roadmap state on disk (`C9`).

Last Updated: `2027-01-02`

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

## 2. Current Verified Baseline (`v1.1.1` + External `piton` `v0.6.0`, `v1.1.2` Upcoming)

- **3D Island & Sculpted Assets (`v0.1–v0.5`)**: 4-tier terrain, GPU ocean shader, 10 Blender 5.3.1 buildings, baked `westie-base` / `6k` `westie-lod`, 10 BVH-calibrated props, `60/30/0 fps` pacing, zero coplanar Z-fighting — gated by `tests/scene-geometry.test.ts` and `npm run build` (`< 1 MiB` per file).
- **3-Tier OSS Discovery & Privacy (`v0.6`)**: `custom` (`~/.orca/orcamily.json`), `auto` (read-only `~/.orca/bots/*`, `0..24+` rings), `demo` (5-bot neutral fixture), `zh`/`en` i18n, `redactSecrets`, `realpath` `192 KiB` confinement — gated by `tests/oss-config.test.ts`, `tests/provenance.test.ts`, and `node scripts/check-privacy.mjs`.
- **Tactile Paper HUD & Host Types (`v0.7–v0.8`)**: Icon-free 3-key Dock (`Overview`, `Lens`, `Lineage`), `ES2022,DOM` compatibility (zero `DOM.Iterable`), monthly stepping-stone Chronicle, extension registries (`docs/EXTENSIBILITY.md`) — gated by `node scripts/check-host-types.mjs`, `tests/hud.test.ts`, and `tests/chronicle.test.ts`.
- **Faceted Game UI, Inbox & Citation Truth (`v0.9–v0.9.1`)**: Waiting-mail inbox (`0` / `n+` / `?`), per-citation verification (`matched | moved | lineOnly | missing`), policy-release vs handoff guard (`isTransfer`), chamfered still-hover clipping & 3-tier iframe clipboard copy — gated by `tests/inbox.test.ts`, `tests/stories.test.ts`, and `tests/hud.test.ts`.
- **Avatars, Direct Island Navigation, Drift Reconciliation & Hardened Harness (`v1.0.1–v1.1.1` + Post-`v1.1.1` Hardening)**: RGBA-preserving `> 256 KiB` raster & `mascot:*` SVG avatars (`tests/avatars.test.ts`), render-token-verified task focus & clause-scoped transfer claims (`tests/navigation.test.ts`, `tests/claims.test.ts`), `custom` drift reconciliation, per-bot probe degradation isolation, `SOUL.md`-weighted hub/predecessor disambiguation, `<= 256 KiB` wire-safe multi-part digest sharding (`tests/reconciliation.test.ts`, `tests/auto-and-predecessors.test.ts`, `tests/mascot-and-digest.test.ts`), `realpath`-confined preview server + manifest-hashed out-of-tree toolchain cache (`tests/preview.test.ts`, `tests/toolchain.test.ts`), and `orca/testing` CI shim running `src/worker.test.ts` (`tests/worker-copy-and-shim.test.ts`).
- **Self-Evolving Governance, External `piton` `v0.6.0` & Scoped Rules (`Phase 1–1.6` → `EVO-013`)**: `AGENTS.md` (`≤ 85` lines, living-rules principle), canonical `piton/constitution.md` (`v0.6.0`) + thin-state external `daodaolee/piton` `v0.6.0` engine (`piton/.piton-manifest.json` `engine_mode: "external"`, SHA-pinned CI Action in `.github/workflows/ci.yml` with `--base` diff gate), 4 path-scoped `.agents/rules/*.md` files, all 13 local `.agents/skills/*` active in `governance/skills-manifest.json` (including `local-skill-game-loop` retained as `status: "active"` by owner decision), `openspec/` delta specs, `M5` ledger + `稳妥档` autonomy policy, `1.1.1` manifest parity, and neutral `docs/screenshots/` — gated by `node scripts/audit-harness.mjs`, `node scripts/check-readability.mjs --all`, `node scripts/check-privacy.mjs`, and `.github/workflows/ci.yml`.

---

## 3. Milestone & Governance Roadmap (Post-`v1.1.1`)

- **Phase 1.5 Clean-Context Audit Remediations (`L1–L2`, Completed)**: Resolved all P0 code/doc/sensor blockers (`lineagePath` & `orcamily.json` `realpath` + `192 KiB` confinement, `observatory-spire` neutralization, version parity, `check-readability.mjs --all` exit `0` + `EX-C6-018` retirement, 4 neutral `Demo` WebGL screenshots in `docs/screenshots/`, and `EVO-007` sensor hardening).
- **Phase 1.6 Official `piton` Onboarding → `v0.6.0` Externalization, Skills Registry & Scoped `.agents/rules/` (`L1`, Completed)**: Onboarded official `piton` records, subsequently decoupled the engine into thin-state external `daodaolee/piton` `v0.6.0` (`EVO-012`), registered all 13 local `.agents/skills/*` (`local-skill-game-loop` confirmed and retained as `status: "active"` by owner decision), and authored 4 path-scoped `.agents/rules/*.md` files.
- **Phase 2 Public Repository Publication (`L3`, Completed — `v1.0.0` → `v1.1.1`)**: Published clean orphan public history on `daodaolee/orcamily` (`0` pre-`v0.6` personal commits or checkpoint refs, `PRIVACY_HITS=0`) and shipped `v1.0.0`, `v1.0.1`, `v1.1.0`, and `v1.1.1`.
- **Phase 3 GitHub Native PM Bootstrap (`L2`, Completed)**: Synced `.github/labels.json`, initialized GitHub milestones (`v1.0.0 Public Launch`, `v1.1.2 Community Hardened`, `v1.2.0 Island Life`) and Projects v2 roadmap tracking, and bootstrapped repository issue/PR governance templates.
- **Phase 4 Scheduled Friday Triage & `v1.1.2 Community Hardened` (`L1–L2`, Active, `稳妥档`)**: Operating weekly Friday `22:00 Asia/Shanghai` triage loop under [governance/autonomy-policy.md](../governance/autonomy-policy.md) circuit breakers (max 2 Draft PRs/run, accepted issues only, human sign-off for external replies, merges, tags, and releases) toward the `v1.1.2 Community Hardened` milestone.

---

## 4. Active Technical Debt & `M5` Exceptions

- **Legacy >300-line modules (`M5`)**: 20 pre-Phase-1 TypeScript/CSS files exceed `C6`'s 300-line cap and are registered in [governance/exceptions.json](../governance/exceptions.json) through `2027-06-30` (`EX-C6-018` `src/panel/main.ts` retired in Phase 1.5; `src/worker/configSchema.ts` and `src/panel/ui/dom.ts` extracted). Extract cohesive submodules incrementally whenever an `L2` task modifies those files heavily.
- **Bundled character mesh license boundary**: `assets/models/westie-base.glb` and `westie-lod.glb` carry Tencent Hunyuan Community License territorial/MAU terms ([ASSETS-LICENSE.md](../ASSETS-LICENSE.md)); evaluating an optional 100% MIT character mesh alternative (`TRELLIS.2` or original Blender sculpt) remains tracked for post-launch community feedback.
