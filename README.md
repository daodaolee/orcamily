<p align="center">
  <img src="./docs/logo.svg" width="96" height="96" alt="Orcamily logo" />
</p>

<h1 align="center">Orcamily</h1>

<p align="center">
  <strong>English</strong> | <a href="./README.zh-CN.md">简体中文</a> | <a href="https://daodaolee.cn/orcamily/">Live 3D Demo</a>
</p>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/Code_License-MIT-blue.svg" alt="Code License: MIT" /></a>
  <a href="./ASSETS-LICENSE.md"><img src="https://img.shields.io/badge/3D_Character_Assets-See_Notice-d97706.svg" alt="3D Character Assets: See Notice" /></a>
  <a href="./orca-plugin.json"><img src="https://img.shields.io/badge/Orca_Plugin-Manifest_v2-235b4b.svg" alt="Orca Plugin API: v2" /></a>
  <a href="./SECURITY.md"><img src="https://img.shields.io/badge/Network-Zero_Outbound-2e7d32.svg" alt="Network: Zero Outbound" /></a>
</p>

**Orcamily** is a local-first, zero-network 3D low-poly archipelago plugin for [Orca](https://orca.so) (`trusted-worker` + `ui: "html"` + `whenHidden: "keep"`). It visualizes your active Orca bots as residents in handcrafted island courtyards, surfacing live workload states, capability overlap boundaries, and verifiable local causal provenance (`Before → Why → Outcome → Source`) directly inside Orca's sidebar or widescreen panel.

---

## Visual Preview

Try the interactive 3D demo: [https://daodaolee.cn/orcamily/](https://daodaolee.cn/orcamily/)

| Day Overview (`Overview`) | Night Mode (`Charred Wood & Brass`) |
| --- | --- |
| ![Neutral Demo Island Day Overview](./docs/screenshots/demo-day-overview.png) | ![Neutral Demo Island Night Overview](./docs/screenshots/demo-night-overview.png) |
| **Capability Lens (`Lens`)** | **Causal Chronicle (`Lineage`)** |
| ![Capability Lens & Role Boundary Card](./docs/screenshots/demo-lens.png) | ![Monthly Stepping-Stone Trail & Causal Handoff Book](./docs/screenshots/demo-lineage.png) |

To preview the 3D scene locally in a browser before loading into Orca:

```sh
npm run build
node scripts/preview.mjs
```

---

## 60-Second Orca Install

### Quick Install from GitHub (Recommended)

Orca installs plugins directly from GitHub release tags (using the prebuilt `dist/` bundle committed in the repo — no zip archive or `node_modules` needed). Preview the 4 minimal capabilities and approval fingerprint first, then approve once:

```sh
orca plugin install daodaolee/orcamily --json
# Inspect capabilities & fingerprint, then re-run:
orca plugin install daodaolee/orcamily --approve <fingerprint> --json
orca plugin open daodaolee.orcamily --panel island --json
```

Upgrade later on demand with `orca plugin update daodaolee.orcamily --json` (Orca keeps your approval automatically when capabilities do not expand; no background network checks).

### Or Clone and Build Locally (Contributors)

#### 1. Clone and Build

```sh
git clone https://github.com/daodaolee/orcamily.git orcamily
cd orcamily
npm run build
```

#### 2. Inspect Permissions (Read-Only Load Preview)

Run `orca plugin dev load` **without** `--approve` first to inspect the exact capability summary and approval fingerprint printed by Orca:

```sh
orca plugin dev load /path/to/orcamily --json
```

Verify that `orca-plugin.json` requests only these **4 least-privilege capabilities**:

| Capability | Purpose |
| --- | --- |
| `storage:own` | Cache local disk provenance digests inside plugin-scoped storage |
| `workspace:read` | Read active workspace and Git branch metadata from the Orca host |
| `agent:read` | Read live agent/worker execution status from the Orca host |
| `automation:read` | Read scheduled automation metadata from the Orca host |

#### 3. Approve and Open the Island

Copy the `<fingerprint>` from the previous command output, approve once, and open the panel:

```sh
orca plugin dev load /path/to/orcamily --approve <fingerprint> --json
orca plugin open local.orcamily --panel island --json
```

You can also open the panel anytime from the Orca Command Palette via **`Orcamily: 打开小岛`** (`orcamily.open`) or by clicking the `Orcamily` status bar item.

---

## Agent-Native Setup (Recommended)

Installing via `orca plugin install daodaolee/orcamily` works **zero-config right out of the box** — Orcamily automatically discovers your local Orca bots and their real avatars. When you want custom districts, labels, or explicit capability boundaries without hand-editing JSON, give this prompt directly to **your own Orca Agent** (no local clone required; follows the strictly read-only 4-step SOP in [`GUIDE.md`](./GUIDE.md) / [中文指南](./GUIDE.zh-CN.md)):

```text
Read https://raw.githubusercontent.com/daodaolee/orcamily/main/GUIDE.md and follow its 4-step read-only onboarding SOP to configure Orcamily for my local Orca bots:
1. Inspect my bots, repos, and ~/.orca/bots/*/SOUL.md + MEMORY.md strictly read-only.
2. Classify each bot into the 5 archetypes (engineering | content | media | ops | general) and flag suspected capability overlaps.
3. Show me the draft table and optional 3-line SOUL.md suggestions without modifying SOUL.md or MEMORY.md.
4. Wait for my approval before writing ~/.orca/orcamily.json (validated against config/orcamily.schema.json), and wait for my explicit approval of the plugin permission fingerprint before running --approve.
```

---

## Zero-Network & Privacy Pledge

Orcamily is built for local-only observability over private workspaces:

- **Zero outbound network:** No remote API calls, no telemetry, no CDN scripts or web fonts. Three.js (`dist/panel/vendor-three.js`) and all GLB models are bundled locally.
- **Strictly read-only on user bot files:** Never modifies `~/.orca/bots/*/SOUL.md`, `MEMORY.md`, `AGENTS.md`, `CLAUDE.md`, or `bot.json`.
- **Canonical path confinement & bounded reads:** Local file reads resolve `realpath` within allowed roots, block sensitive paths (`.ssh`, `.env*`, `*.pem`, `*.key`), and cap reads at `192 KiB` per file.
- **Deterministic secret redaction:** All excerpts, provenance fields, and snapshots pass through `redactSecrets` to scrub API keys, Bearer tokens, JWTs, and quoted credential fields.

See [`SECURITY.md`](./SECURITY.md) for the full threat model and responsible disclosure policy.

---

## Architecture Overview

```text
┌──────────────────────────────────────────────────────────────────────┐
│ Orca Host (orca-plugin.json · Manifest v2 · trusted-worker)          │
│ Capabilities: storage:own | workspace:read | agent:read |            │
│               automation:read                                        │
└───────────────────────────────┬──────────────────────────────────────┘
                                │
        ┌───────────────────────▼────────────────────────┐
        │ Worker Layer (src/worker.ts)                   │
        │  ├─ collector.ts   Live host + bounded local   │
        │  │                 Git/config snapshot & TTL   │
        │  ├─ provenance.ts  Causal chain parser,        │
        │  │                 realpath guard, redaction   │
        │  └─ ~/.orca/orcamily.json                      │
        │     (validated by config/orcamily.schema.json) │
        └───────────────────────┬────────────────────────┘
                                │ Strict JSON IslandSnapshot
        ┌───────────────────────▼────────────────────────┐
        │ Panel Layer (dist/panel/ · ui: "html")         │
        │  ├─ scene/         Tiered 3D island, courtyards│
        │  │                 6k LOD residents, day/night │
        │  ├─ hud.ts         3-view text Dock, skills   │
        │  │                 lenses, boundary & lineage  │
        │  └─ audio.ts       Default-muted Web Audio SFX │
        └────────────────────────────────────────────────┘
```

### Core Capabilities

- **5 Resident Archetypes:** Maps bots cleanly into `engineering`, `content`, `media`, `ops`, and `general` districts and courtyards.
- **Honest Diegetic Status:** Reflects live `working`, `attention`, `scheduled`, and `idle` states alongside `confirmed | partial | unavailable` signal quality — never fabricates activity.
- **Waiting mail** opens the roster. Choose a task marked **Open chat** to visit its Bot conversation, or choose the resident to read the field book. Back restores the original letter.
- **Work** offers **Workspace** for one active local worker binding. The local Orca CLI can focus a terminal pane or request the workspace for a structured worker. If the task chat is missing, the panel identifies a Home fallback. If navigation fails, details stay available. No message or task is started.
- **Doorplate** shows skills, landmarks and related stories. Expand **Maintenance** to find paths and command templates.
- **Lens** previews a skill on hover or focus. Select it to keep matching residents and buildings highlighted. Select it again to clear.
- **Lineage** follows the month's active days. Choose a date, a bookmark and an entry. Tap the paper glider to replay a recorded handoff. Text mentions use a speech mark. Expand sources to check the local evidence.
- **Lightweight Packaging:** Out-of-tree toolchain cache (`scripts/toolchain.mjs`) keeps the plugin directory free of `node_modules` symlinks and strictly under Orca's `< 1 MiB` per-file and `< 50 MiB` total package limits.

---

## Development & Verification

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

Record and diff-gate checks run via the externalized [`daodaolee/piton`](https://github.com/daodaolee/piton) `v0.6.0` engine (SHA-pinned in `.github/workflows/ci.yml`); locally, run `uvx --from git+https://github.com/daodaolee/piton.git@v0.6.0 piton check . --base origin/main` (or `python3 -B ~/.agents/skills/piton/scripts/piton.py check . --base origin/main`).

Optional host-side verification when Orca CLI is installed locally:

```sh
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
orca plugin inspect . --json
```

See [`CONTRIBUTING.md`](./CONTRIBUTING.md) and [`AGENTS.md`](./AGENTS.md) for repository invariants, DDD/BDD/TDD workflow, and PR guidelines.

---

## AI-Assisted Maintenance & Governance (Conservative Tier)

Orcamily is developed and stewarded with AI coding agents governed by [`AGENTS.md`](./AGENTS.md), [`piton/constitution.md`](./piton/constitution.md), and [`governance/autonomy-policy.md`](./governance/autonomy-policy.md):

- **Automated sensors & Draft PRs:** AI stewards triage issues against a transparent rubric, run deterministic type/privacy/readability/harness sensors plus the externalized `daodaolee/piton` `v0.6.0` record & diff-gate engine (SHA-pinned in `.github/workflows/ci.yml`), and prepare clean-context reviewed Draft PRs.
- **Human-gated authority:** All PR merges, Git tags, GitHub Releases (`draft: true` by default), external issue replies, and changes to `orca-plugin.json` capabilities, `ASSETS-LICENSE.md`, or privacy/security locks require explicit human maintainer sign-off (`.github/CODEOWNERS`).

---

## Documentation Index

- [`GUIDE.md`](./GUIDE.md) / [`GUIDE.zh-CN.md`](./GUIDE.zh-CN.md) — Agent-Native 4-step read-only onboarding SOP
- [`AGENTS.md`](./AGENTS.md) — Concise bilingual entry point, runtime gotchas, and self-evolving harness rules for AI agents
- [`DESIGN.md`](./DESIGN.md) & [`docs/EXTENSIBILITY.md`](./docs/EXTENSIBILITY.md) — Visual/interaction spec and 5-step local extension seams
- [`ASSETS-LICENSE.md`](./ASSETS-LICENSE.md) — Dual-license provenance matrix, Tencent Hunyuan Community License caveats, and MIT GLB replacement guide
- [`SECURITY.md`](./SECURITY.md) — Read-only architecture, secret redaction guarantees, and vulnerability disclosure
- [`CONTRIBUTING.md`](./CONTRIBUTING.md) & [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md) — Development setup, invariants, contribution workflow, and community standards
- [`CHANGELOG.md`](./CHANGELOG.md) — Release history from `v0.1.0` through `v1.1.1`

---

## Dual-License Notice (MIT Code + Bundled Character Model Notice)

> **Important for redistributors and commercial teams:** Orcamily separates **MIT-licensed code & architectural/prop 3D assets** from the **default bundled Westie character meshes**.

- **MIT License ([`LICENSE`](./LICENSE)):** All TypeScript/JavaScript source code, governance & build scripts, tests, HUD SVG facets, handcrafted courtyard building GLBs (`buildings-north.glb`, `buildings-mid.glb`, `buildings-south.glb`, `studio-av.glb`), and accessory prop GLBs (`westie-props.glb`).
- **Tencent Hunyuan Community License ([`ASSETS-LICENSE.md`](./ASSETS-LICENSE.md)):** The two default bundled Westie character meshes (`assets/models/westie-base.glb` and `assets/models/westie-lod.glb`) are baked derivatives of `Z-Image-Turbo` + `Hunyuan3D-2.1` output and carry upstream territorial exclusions (**EU / UK / South Korea**) and enterprise MAU caps (**100M MAU**). Follow [`ASSETS-LICENSE.md`](./ASSETS-LICENSE.md) to swap in a 100% MIT/CC0 character `.glb` (such as a `TRELLIS.2` or original Blender mesh) with zero TypeScript edits.
