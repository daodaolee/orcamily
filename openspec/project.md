# Orcamily OpenSpec Project Overview · 领域模型与项目边界

Purpose: Define Orcamily's product positioning, canonical domain glossary, 3-layer DDD module map, and hard invariants as the single semantic anchor for specs, code, and reviews.

---

## 1. Positioning

**Orcamily** is a local-first, zero-network 3D Low-poly miniature island plugin for Orca (`manifestVersion: 2`, `execution: "trusted-worker"`, `ui: "html"`, `whenHidden: "keep"`). It maps `0` to `24+` local Orca bots onto handcrafted courtyard buildings and Westie residents, surfacing honest live work states, capability overlap lenses, waiting-mail decisions, and verifiable causal provenance (`Before → Why → Outcome → Source`).

---

## 2. Canonical Glossary (One Concept, One Name · 标准术语表)

| Canonical Term | Exact Domain Meaning & Code Anchor | Must NEVER Be Confused With |
| --- | --- | --- |
| **`Transfer`** | A verified directed handoff, merge, or branch-off between residents (`isTransfer(b) === true` in `src/protocol.ts`: `kind === 'verified-handoff'` and `storyKind` not `'milestone'` or `'decision'`). Eligible for 3D route arcs and paper-glider replay. | `Decision`, `Milestone`, or `Mention` (none of which may draw a 3D transfer bridge). |
| **`Decision`** | A recorded governance rule, policy release, or single-resident commitment (`ProvenanceKind = 'decision'` or `LineageBridge.storyKind = 'decision'`). Routes to the `journal` section (`src/panel/ui/stories.ts`) with faceted beat icons and zero paper-glider flight. | `Transfer` (inter-resident handoff). |
| **`Mention`** | An unverified or conversational textual cross-reference (`LineageBridge.kind = 'mention'`). Routes to `reference` with a speech mark and people highlight only. | `Transfer` or roster co-occurrence (rosters never create relationships). |
| **`Waiting Items`** | Total actionable `needs_you` / `blocked` / `waiting` items and waiting workers grouped in the top-right inbox (`0` confirmed empty, `n+` partial lower bound, `?` offline/unknown). | `Waiting Residents` (count of distinct bots currently in `attention` state). |
| **`Cited Line`** | Original line number recorded in a Markdown citation (`SourceExcerpt.citedLine`), preserved permanently even when nearby edits shift the file. | `Resolved Line` (`startLine..endLine` located on disk during verification). |
| **`Verification Status`** | Per-citation disk check (`SourceExcerpt.verification`): `matched` (quote confirmed at cited line), `moved` (relocated excerpt found elsewhere), `lineOnly` (file readable at line without anchor quote match), `missing` (file or line absent). | Causal field authorship (`CausalField.source`: `quoted | curated | inferred | unknown`). |
| **`Unavailable` / `Partial`** | Degraded host/probe telemetry (`SignalQuality = 'unavailable' | 'partial'`). Rendered honestly via `residentState()` (`src/panel/hudModel.ts`). | `Idle` (confirmed quiet bot with healthy telemetry) or `Paused` (`bot.paused === true`). |
| **`Source Mode`** | Origin of the active `IslandSnapshot` (`IslandSourceMode`): `custom` (`~/.orca/orcamily.json`), `auto` (zero-config `~/.orca/bots/*` scan), or `demo` (neutral 5-bot fixture from `config/orcamily.example.json`). | `Probe Mode` (`live-cli+disk | host-api+disk | disk-only | demo-fixture`). |
| **`Capability Lens`** | Dock mode (`lens`) filtering residents by `CapabilityTag` and surfacing `BoundaryCardConfig` overlap splits. Previewed on hover/focus; locked on click/Enter. | `Overview` (unfiltered map) or `Lineage` (monthly stepping-stone chronicle). |

---

## 3. Three-Layer Lightweight DDD Map (Matching Real `src/` Layout)

Dependencies point strictly inward toward Pure Domain (`Layer 3 / Layer 2 → Layer 1`). Do not introduce empty hexagonal wrapper folders (`C1`).

### Layer 1 — Pure Domain & View Models (Zero DOM / Three.js / FS / Orca SDK)
- `src/protocol.ts` — Canonical domain types (`IslandSnapshot`, `BotSnapshot`, `ProvenanceNode`, `LineageBridge`, `SourceExcerpt`), `isTransfer()` invariant, and deterministic `redactSecrets()`.
- `src/worker/configSchema.ts` — Pure `config/orcamily.schema.json` validator (`validateOrcamilyConfig`) with zero filesystem or host dependencies.
- `src/panel/registry.ts` — Declarative `IslandModeDefinition` (`overview`, `lens`, `lineage`) and `EventKindSpec` (`handoff`, `merge`, `split`, `mention`, `milestone`, `decision`) registries.
- `src/panel/hudModel.ts` — Pure navigation matrix (`navigation`), honest state derivation (`residentState`), date validation (`validDay`), lineage filtering (`lineage`), and shell-safe `copyActions` (`quote`).
- `src/panel/ui/stories.ts` — Unified story projection (`stories`), monthly/undated pagination (`bookPage`), and serpentine stepping-stone layout math (`stonePositions`).
- `src/panel/i18n.ts` — Zero-dependency bilingual (`zh` / `en`) string tables and plural/date formatters (with guarded browser URL/locale/`localStorage` preference helpers `detectInitialLang` and `savePreferredLang` for panel boot).
- Pure Markdown/git parsers inside `src/worker/provenance.ts` (`parseMilestonesMarkdown`, `parseArchiveMarkdown`, `sanitizeSnapshot`, `toStrictJson`).

### Layer 2 — Worker & Local Disk Adapters (`trusted-worker` I/O Boundary)
- `src/worker.ts` — Orca plugin entry point: registers `orcamily.open`, status bar resident counter, host event listeners (`workspace.*`, `agent.status.changed`), TTL/singleflight snapshot coordination, and panel RPC handlers.
- `src/worker/collector.ts` — Three-tier discovery (`custom` / `auto` / `demo`), `config/orcamily.schema.json` validation, bilingual `SOUL.md` 5-archetype classifier (`classifyBotArchetype`), dynamic `0..24+` ring placement (`computeCourtyardSlots`), and live host/CLI status aggregation.
- File I/O guards in `src/worker/provenance.ts` — `resolveAllowedReadRoots`, `fs.realpath` symlink confinement, sensitive-path denylist, `readBoundedSafeFile` (`≤ 192 KiB`), and `verifyEvidenceExcerpts`.

### Layer 3 — Panel Rendering, Audio & Extension Seams (`dist/panel/`)
- `src/panel/main.ts` — Panel bootstrap, revision-fenced snapshot transactions, theme/resize observers, and `window.orcamilyDebug` test harness.
- `src/panel/hud.ts`, `src/panel/views.ts`, `src/panel/icons.ts`, `src/panel/styles.css`, and `src/panel/ui/{cards,chronicle,evidence,paper,popover,relief}.ts` — Paper-and-stone HUD, modal month picker, waiting inbox, resident field book, HTML escaping, and 3-tier `copyTextSafe`.
- `src/panel/scene/{islandScene,environment,buildings,westies,bridges,assets,palette,oceanShader,plugins}.ts` — Tiered archipelago terrain, GPU ocean shader, 10 Blender GLB courtyard archetypes, `17.2k / 6.0k` Westie LODs + 10 props, transfer paper glider, adaptive `60/30/0 fps` clock, and `IslandScenePlugin` lifecycle.
- `src/panel/audio.ts` — Default-muted procedural pentatonic Web Audio soundscape.

---

## 4. Hard Invariants & Explicit Non-Goals

- **Hard Invariants**: Zero outbound network; strictly read-only on `~/.orca/bots/*`; exactly 4 read-only capabilities in `orca-plugin.json` (`storage:own`, `workspace:read`, `agent:read`, `automation:read`); `< 1 MiB` per file and `< 50 MiB` total package; `ES2022 + DOM` compilation without `DOM.Iterable`; `PRIVACY_HITS=0`.
- **Explicit Non-Goals**: Mutating bot `SOUL.md`/`MEMORY.md` files; executing shell commands from panel buttons; cloud telemetry or remote sync; multi-user SaaS backends; bundling heavy UI frameworks (React/Vue) into the lightweight HTML panel; adding speculative abstractions with only one caller (`C1`).
