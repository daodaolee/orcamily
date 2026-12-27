# Baseline Traceability Spec (`v0.6` – `v0.9.1`)

- **ID**: `CHG-000-baseline-v09`
- **Risk Tier**: `L2` (Baseline Capture) · **Status**: `Verified`

Purpose: Anchor proven product, privacy, host-compatibility, and 3D/HUD invariants from `v0.6` through `v0.9.1` to their authoritative code modules and regression tests (`C2`).

---

## Traceability Matrix (`REQ → SPEC / Module → TEST`)

| ID | Proven Invariant (`v0.6–v0.9.1`) | Authoritative Code Modules | Regression / Sensor Coverage |
| --- | --- | --- | --- |
| `REQ-001` | **3-Tier OSS Discovery & Zero Personal Data**: `custom` (`~/.orca/orcamily.json`), `auto` (read-only `~/.orca/bots/*`, `0..24+` rings), and `demo` (neutral 5-bot fixture) emit strict JSON with zero personal paths or private bot names. | `src/worker/collector.ts`, `config/orcamily.schema.json`, `config/orcamily.example.json` | `tests/oss-config.test.ts`, `scripts/check-privacy.mjs` |
| `REQ-002` | **Filesystem Confinement & Secret Redaction**: Local reads resolve `fs.realpath` inside allowed roots, block `.ssh`/`.env*`/`*.pem`/`*.key`, cap reads at `192 KiB`, and scrub tokens/keys via `redactSecrets`. | `src/worker/provenance.ts`, `src/protocol.ts` | `tests/provenance.test.ts`, `src/worker.test.ts` |
| `REQ-003` | **Orca Host Type Compatibility (`ES2022,DOM`)**: Panel and worker compile cleanly without `DOM.Iterable` (`TS2488` immunity). | `src/panel/hud.ts`, `src/panel/ui/*.ts`, `scripts/typecheck.mjs` | `scripts/check-host-types.mjs` |
| `REQ-004` | **Honest Signal & Policy-Release Guard**: `unavailable` / `partial` never turn into `idle`; `isTransfer()` excludes `decision`, `milestone`, and `mention` from 3D transfer arcs and paper-glider replays; roster lists never fabricate mention edges. | `src/protocol.ts`, `src/panel/hudModel.ts`, `src/panel/ui/stories.ts`, `src/worker/collector.ts` | `tests/hud.test.ts`, `tests/stories.test.ts`, `tests/provenance.test.ts`, `tests/scene-geometry.test.ts` |
| `REQ-005` | **Per-Citation Verification & Relocated Excerpts**: Each citation independently preserves `citedLine` alongside disk verification (`matched`, `moved`, `lineOnly`, `missing`). | `src/worker/provenance.ts`, `src/panel/ui/evidence.ts` | `tests/provenance.test.ts`, `tests/chronicle.test.ts`, `tests/stories.test.ts` |
| `REQ-006` | **3-Tier Iframe Clipboard & Chamfered Tactile HUD**: `copyTextSafe` survives iframe clipboard-write denial (`navigator.clipboard` → `execCommand('copy')` → worker fallback); chamfered controls clip hover states cleanly with still-hover (`0px`) and `2px` active press. | `src/panel/ui/paper.ts`, `src/panel/hud.ts`, `src/panel/styles.css` | `tests/hud.test.ts` |
| `REQ-007` | **Icon-Free 3-View Dock, Waiting Inbox & Monthly Trail**: Dock exposes `Overview`, `Lens`, `Lineage` (retaining disabled keys with announced reasons); inbox distinguishes `0`, `n+`, and `?`; Chronicle navigates serpentine active-day stones and undated records. | `src/panel/registry.ts`, `src/panel/hud.ts`, `src/panel/ui/chronicle.ts` | `tests/chronicle.test.ts`, `tests/inbox.test.ts`, `tests/hud.test.ts` |
| `REQ-008` | **Local Extensibility & `< 1 MiB` Zero-Network Bundle**: 4 local seams (Dock mode, Chronicle kind, Panel card, `IslandScenePlugin` 3D toy) share one clock and compile into a self-contained `< 1 MiB`/file offline bundle with zero coplanar Z-fighting. | `src/panel/registry.ts`, `src/panel/scene/plugins.ts`, `src/panel/scene/buildings.ts`, `scripts/build.mjs` | `tests/chronicle.test.ts`, `tests/scene-geometry.test.ts`, `scripts/build.mjs`, `scripts/audit-harness.mjs` |
