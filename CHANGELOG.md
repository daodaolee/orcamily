# Changelog

Purpose: Document notable user-facing, architectural, and governance milestones across Orcamily releases.

All notable changes to this project are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

---

## [Unreleased]

---

## [1.1.1] - 2026-12-31

### Added
- **Built-In `mascot:*` Deterministic SVG Avatars (`src/worker/mascotSvg.ts`, `src/worker/avatars.ts`, `src/panel/ui/paper.ts`)**: Synthesizes crisp, zero-network Low-poly SVG data URIs from confined `bot.json` mascot tokens (`avatar: "mascot:<CODE>"`, `avatarColor`, `avatarOutfit`) or explicit `configuredAvatar: "mascot:<CODE>"` entries when no custom raster `avatar.*` file is present, normalizing `"none"` / `"default"` outfits cleanly.

### Fixed
- **Tier 1 (`custom`) Live Drift Reconciliation & Deleted-Bot Isolation (`src/worker/reconcile.ts`, `src/worker/collector.ts`, `src/panel/localizeWarnings.ts`, `src/panel/views.ts`)**: Cross-checks `orcamily.json` `bots[]` against `orca bot list --json` (validating `ok === true` and array `result.bots`) and local `botDir` markers, automatically hydrating omitted `orcaBotId` fields from confined `bot.json` and aligning `realpath` symlinks. Confirmed-deleted entries skip `orca bot item list` and isolate to `isMissing: true` (`signalQuality: 'unavailable'`) without poisoning healthy residents or inbox `?` uncertainty, while unconfigured active bots (excluding `retiredPredecessors` read-only archive folders) surface single-language `zh`/`en` configuration notices inside the Island Menu.
- **Scoped Single-Resident Probe Warnings (`src/worker/collector.ts`)**: Separated island-wide degradation signals from per-resident `orca bot item list` timeouts/truncations so a failure on one resident never copies partial warnings onto healthy sibling residents.
- **Tier 2 (`auto`) Hub Anchoring & Reused-Slug Provenance Disambiguation (`src/worker/autoClassify.ts`, `src/worker/predecessors.ts`, `src/worker/provenance.ts`)**: Weighted `SOUL.md` and display names (`3x`) over incidental `MEMORY.md` mentions (`0.5x`, capped), excluded triage delegation clauses from claiming specialist workspaces, anchored Central Plaza (`slot 0`) to `dirName === 'bot'` (or the highest-chat `general` hub), and disambiguated reused `retiredPredecessors` directory slugs and 2–3 character ASCII tokens (`PARSER_VERSION = 'v2.6.2'`).
- **Compact & Wire-Escaped Sharded Digest Storage (`src/worker/digestStorage.ts`, `src/worker.ts`)**: Deduplicated shared provenance nodes and causal fields in `orcamily.diskDigest.v3` and sharded payloads `> 180 KiB` across `.part.<N>` keys budgeted by outer `JSON.stringify(shard)` wire-escaped UTF-8 bytes (`<= 150 KiB` per key, well below Orca's `256 KiB` single-key cap), with serialized writes, inner fingerprint verification, bounded `rawRef` overflow preservation, and deduplicated redacted `orca.log` warnings.

### Security
- **Prototype-Safe Sanitizer & Panel SVG Confinement (`src/worker/mascotSvg.ts`, `src/worker/avatarCodec.ts`, `src/panel/localizeWarnings.ts`, `src/panel/localize.ts`, `src/panel/ui/paper.ts`)**: Guarded all static color and i18n lookup tables with `Object.hasOwn(...)` against `Object.prototype` keys (`"constructor"`, `"__proto__"`, `"toString"`), enforced strict regex validation on mascot codes/colors/outfits, verified zero scripts, event handlers, `foreignObject`, or external URLs before rendering worker-synthesized SVG data URIs, and upgraded `tests/oss-config.test.ts` to dynamic recursive directory scanning.

---

## [1.1.0] - 2026-12-28

### Added
- **Verified Local Task Focus Navigation (`src/worker/navigation.ts`, `src/panel/ui/taskFocus.ts`, `src/panel/views.ts`, `src/protocol.ts`)**: Added `island.navigate` controls in the waiting-mail roster (**Open chat** / **去会话**) and Resident Field Book **Work** tab (**Workspace** / **去工作区** when an item has one active local worker binding). Every focus button carries render-time `expectedItemUid` (and `expectedDispatchId` for workspace bindings) verified against both the Worker snapshot cache and live local Orca CLI lookups before focusing (`R1`); terminal workers focus their exact pane, structured workers open their assigned workspace (host CLI limit), missing task chats clearly disclose a Home chat fallback when unambiguous, and stale or unconfirmed targets return zero CLI focus calls while keeping details readable in place.

### Fixed
- **Executed Transfer vs Unexecuted / Negated Claim Disambiguation (`src/worker/claims.ts`, `src/worker/provenance.ts`)**: Normalized typographic apostrophes (`hasn’t`, `won’t`), blocked clause-level Chinese future/intent markers (`将`, `拟将/拟向`, `打算`) and bare verb negations (`不交付`, `无需交付`) even when non-adjacently paired with `正式`, blocked English unexecuted/failure/cancellation/denial predicates (`yet to`, `failed`, `canceled`/`cancelled`, `denied`/`refused`/`rejected`/`declined`), enforced symmetric single- and multi-character resident transfer direction across active, prepositional, and passive clauses, and preserved noun-artifact deliveries (`项目计划书`, `plan document`, `pending draft`), completed disposal `将...了` transfers, and compound passive receipts (`R2`, `R3`, `N1`).
- **Semicolon Roster Scope & Bilingual Action-Mention Recovery (`src/worker/claims.ts`, `src/worker/provenance.ts`)**: Maintained roster exclusion scope across semicolon-delimited bot lists while recovering trailing or standalone action mentions across sentence breaks and Chinese/English request or maintenance verbs (`请 ... 更新 bot 名单`, `Ask ... to update the bot list.`) (`R4`, `N2`).
- **Compact `320×640` / `320×680` Lineage First-Screen Budget & Concise Activity Summaries (`src/panel/styles.css`, `src/panel/views.ts`)**: Tuned `<= 700px` narrow Lineage card vertical spacing so single-line outcomes and the Source summary row remain 100% visible on first paint without horizontal overflow (`R6`), guarded absent host bridges gracefully, and archived all three clean-context independent review rounds under `piton/tasks/3/` (`R5`, `N3`).

### Security
- **Fixed-Argument Local CLI Focus Boundary (`SECURITY.md`, `src/worker/navigation.ts`)**: Documented that `island.navigate` invokes the local Orca CLI solely via fixed argument arrays (`execFile`, `shell: false`, `--environment local`, `3800ms` timeout, `2 MiB` buffer cap) for verified local session/workspace focus, rejecting option-flag injection and never executing arbitrary shell input, starting tasks, or sending messages within the existing four read-only plugin capabilities.

---

## [1.0.1] - 2026-12-28

### Fixed
- **Real Orca Bot Avatars up to 4 MiB (`src/worker/avatars.ts`, `src/worker/avatarCodec.ts`)**: Resolved silent dropping of Orca-uploaded `~/.orca/bots/<id>/avatar.*` portraits (`512x512` RGBA PNGs typically `~500–620 KiB`, plus `.gif` support) above the former `256 KiB` inline cap. Images `<= 256 KiB` inline directly; larger images up to `4 MiB` downscale to `<= 160px` via `sips` (macOS) or `ffmpeg` (`shell: false`, `2500ms` timeout, preserving transparent PNG alpha while encoding opaque portraits as compact `~7–12 KiB` JPEG 82), cache in memory by `realPath:size:mtimeMs`, and fall back to `<= 1 MiB` raw bytes when no external resizer is installed.
- **Full Single-Language `zh` / `en` Sync (`src/panel/localize.ts`, `src/panel/localizeWarnings.ts`, `src/panel/i18n.ts`, `src/worker/statusText.ts`)**: Added `pickLangText`, checked `orca.locale` before `navigator.language`, translated live cron `scheduleLabel` and `signalWarnings` / `configWarnings` across `auto`, `custom`, and `demo` snapshots without altering `tag.id` or user `SOUL.md` prose, and synced active UI language to worker `statusBar.update` and `orcamily.open`.
- **Legacy `v0.9` Config Migration & Clipboard Bridge Binding (`src/worker/configSchema.ts`, `src/panel/ui/paper.ts`, `src/worker.ts`)**: Accepted legacy `v0.9` spire building configs via neutralized SHA-256 alias normalization to `'observatory-spire'` (preserving `Custom` mode with a migration note), preserved `orca.plugin` receiver binding in `copyTextSafe`, and invoked the system clipboard writer in `island.copy` on non-test hosts lacking `statusBar.update`.
- **Faceted 8-Sided Focus Rings, Menu Dismissal, Roving Keys & Provenance Precision (`src/panel/styles.css`, `src/panel/hud.ts`, `src/panel/ui/dom.ts`, `src/panel/ui/chronicle.ts`, `src/worker/provenance.ts`)**: Added unclipped 8-sided `--ring-pill` / `--ring-key` `:focus-visible` polygon rings across `.pair button`, `.mode-btn`, `#tags button`, `.month-grid button`, `.calendar`, and `[data-tab]`; closed `#island-menu` on outside clicks and 3D drags; added Arrow/Home/End navigation to `.mode-compass` and `.month-grid` plus fast-tap rebound selector coverage; and tightened `PERMISSION_RELEASE_RE` / `EXECUTED_TRANSFER_RE` so editorial/review sign-off handoffs never false-positively downgrade to `decision`.

### Security
- **Raster Header & Confinement Documentation**: Verified magic-byte raster headers on local avatar files, rejected `data:image/svg+xml` in `configuredAvatar` (`avatarDataUri`), maintained `fs.realpath` canonical-root confinement, and documented `allowedRoots` / regular-file requirements in `config/orcamily.schema.json`, `GUIDE.md`, and `GUIDE.zh-CN.md`.

---

## [1.0.0] - 2026-12-28

First public release of Orcamily (`orca plugin install daodaolee/orcamily`), built on the clean single-commit public repository with full self-evolving Vibecoding governance.

### Added
- **Direct Orca Plugin Install**: Committed `dist/` bundle (zero `node_modules` symlinks, every file `< 1 MiB`) enables one-command install via `orca plugin install daodaolee/orcamily` pinned to tag `v1.0.0`.
- **Self-Evolving Engineering Governance (`Phase 1–1.6`)**: Added bilingual `AGENTS.md`, full official `piton` v0.2.0 (`zh`, `nodejs/three-js/motion/web-basics`, vendored `piton/scripts/check_*.py`), 4 path-scoped `.agents/rules/*.md` files, `openspec/` canonical Glossary + 3-layer DDD map + `000-baseline-v09` traceability matrix, `governance/` (`skills-manifest.json` registering all 13 local skills incl. retained `game-loop`, `EVOLUTION.md`, `exceptions.json`, conservative-tier `autonomy-policy.md`), Low-poly lighthouse `docs/logo.svg`, and 4 neutral Demo Island screenshots under `docs/screenshots/`.
- **Zero-Dependency Verification Sensors**: Added `scripts/check-host-types.mjs` (`lib: ["ES2022", "DOM"]` `TS2488` gate), `scripts/check-privacy.mjs` (`PRIVACY_HITS=0`, `AKIA*`/JWT/slug checks, and zero-network `src/` + `dist/` URL verification), `scripts/check-readability.mjs` (`C6` `--all` repository & `M5` baseline sensor), and `scripts/audit-harness.mjs` (skill review cadence, `M5` baseline/expiry, version parity, doc-path drift, and capability lock check).
- **GitHub Community & Release Guardrails**: Added `.github/CODEOWNERS`, `CODE_OF_CONDUCT.md`, `.github/PULL_REQUEST_TEMPLATE.md`, `.github/ISSUE_TEMPLATE/{config,harness_feedback}.yml`, upgraded `bug_report.yml` & `feature_request.yml`, `.github/dependabot.yml`, `.github/labels.json`, upgraded `.github/workflows/ci.yml` (`dist/` freshness & `--all` readability), and tag-verified draft-only `.github/workflows/release.yml`.

### Security
- **Confined `lineagePath` & `orcamily.json` Reads (`C11`)**: Routed `orcamily.json` and `lineagePath` through `fs.realpath` root confinement, regular-file checks, and the `192 KiB` read cap (`readBoundedSafeFile`), and neutralized the `observatory-spire` building archetype across protocol, schema, and docs.

---

## [0.9.1] - 2026-12-27

### Fixed
- **Chamfered Tactile Button Clipping**: Clipped hover and focus states cleanly inside polygon-chamfered HUD buttons while preserving still-hover (`0px`) and `2px` active press feedback.
- **3-Tier Iframe Clipboard Fallback**: Hardened `copyTextSafe` across sandboxed panel iframes (`navigator.clipboard` → offscreen `execCommand('copy')` → worker bridge fallback) and polished Doorplate glider affordances.

---

## [0.9.0] - 2026-12-26

### Added
- **Faceted Low-Poly HUD, Waiting-Mail Inbox & Monthly Trail**: Connected the top-right waiting inbox (`0` confirmed empty, `n+` partial, `?` offline), spatial Resident Field Book (`Work`, `Activity`, `History`, `Doorplate`), and monthly stepping-stone Chronicle with one-shot paper-glider transfer replay.
- **Independent Per-Citation Verification**: Verified each cited line independently (`matched`, `moved`, `lineOnly`, `missing`) while preserving original `citedLine` references alongside relocated disk excerpts.

### Fixed
- **Policy-Release vs Handoff Guard**: Routed policy-release and governance rule entries to `journal` (`Decision`) with faceted beat icons rather than directional 3D transfer arcs, and excluded multi-bot rosters from generating mention bridges.

---

## [0.8.0] - 2026-12-24

### Added
- **Icon-Free 3-View Dock & Local Extensibility Seams**: Introduced declarative registries in `src/panel/registry.ts` and `src/panel/scene/plugins.ts` (`docs/EXTENSIBILITY.md`) for Dock modes (`Overview`, `Lens`, `Lineage`), Chronicle story seals, Panel cards, and single-clock 3D scene plugins.
- **Keyboard Chronicle Trail**: Added stamped date navigation, serpentine day stones, and pausable story reading framed cleanly around open HUD panels.

---

## [0.7.0] - 2026-12-22

### Added
- **Tactile Paper-and-Stone Bilingual HUD**: Rebuilt bilingual (`zh` / `en`) island controls, revision-fenced source transactions, accessible copy previews, and offline panel bundle.

### Fixed
- **Orca Host Type Compatibility (`TS2488`)**: Eliminated `DOM.Iterable` assumptions when iterating DOM collections so Orca host-generated `.orca/types` compile with zero errors.

---

## [0.6.0] - 2026-12-20

### Added
- **Universal 3-Tier Open-Source Discovery**: Decoupled all personal configuration into Tier 1 `custom` (`~/.orca/orcamily.json` + `config/orcamily.schema.json`), Tier 2 `auto` (zero-config read-only `~/.orca/bots/*` scan with bilingual 5-archetype classifier and dynamic `0..24+` ring scaling), and Tier 3 `demo` (instant 5-bot neutral fixture).
- **Agent-Native Onboarding & OSS Docs**: Added 4-step read-only onboarding SOP (`GUIDE.md` / `GUIDE.zh-CN.md`), `SECURITY.md`, `ASSETS-LICENSE.md`, `CONTRIBUTING.md`, low-poly Westie SVG avatar badges, and bare-checkout CI type stubs.

---

## [0.5.0] - 2026-12-18

### Changed
- **Adaptive 60fps WebGL Pass**: Added `1.5` DPR cap, static on-demand `1536×1536` shadow map, `MeshStandardMaterial` unification, `6.0k` distance Westie LOD with `7.5–8.2m` hysteresis, `60/30/0 fps` active/idle/hidden frame pacing, and coplanar roof/plinth Z-fighting fixes.

---

## [0.4.0] - 2026-12-16

### Added
- **Sculpted Courtyard Architecture & Cozy Audio**: Integrated handcrafted Blender 5.3.1 low-poly courtyard buildings (`buildings-north.glb`, `buildings-mid.glb`, `buildings-south.glb`, `studio-av.glb`) with day/night `WindowGlass` amber glow, strict JSON worker singleflight/TTL cache, and default-muted pentatonic Web Audio soundscape.

---

## [0.3.0] - 2026-12-14

### Added
- **Baked Sculpted Westie & BVH-Calibrated Props**: Added Blender 5.3.1 Cycles high-to-low PBR normal/roughness/AO bake pipeline for `westie-base.glb` and calibrated all 10 signature V3 props (`westie-props.glb`) against mesh BVH anchors.

---

## [0.2.0] - 2026-12-12

### Added
- **Causal Provenance Truth & Sculpted Archipelago**: Added `realpath`-confined `192 KiB` disk excerpt verification, unified `redactSecrets`, `SignalQuality` honesty (`confirmed | partial | unavailable`), tiered basalt cliff terrain, and custom GLSL shallow-to-deep ocean shader.

---

## [0.1.0] - 2026-12-10

### Added
- **Initial Orca Island Plugin**: Bootstrapped `orca-plugin.json` Manifest v2 `trusted-worker` + zero-network Three.js HTML panel, 5 resident archetypes, out-of-tree toolchain cache (`scripts/toolchain.mjs`), and `< 1 MiB` per-file packaging check.
