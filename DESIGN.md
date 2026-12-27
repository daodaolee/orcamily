# Orcamily — Design Specification (`DESIGN.md`)

> **Positioning:** A cozy 3D Low-Poly miniature island plugin for Orca's sidebar and wide panel views. It visualizes your active Orca bots (from `0` to `24+` residents) as handcrafted Westie residents living in archetype-matched courtyards, driven by honest live work signals, capability boundary lenses, and verifiable causal provenance (`Before → Why → Outcome → Source`).
> **Aesthetic Motif:** *Islanders × Dorfromantik × Tiny Glade* tactile low-poly wood-and-stone craft paired with a restrained **Celadon & Pine Ink (Day) / Charred Wood & Brass (Night)** palette.

---

## 1. Sculpted Archipelago Terrain & Dynamic 0–24+ Layout

The island centers at world origin `(0, 0, 0)` surrounded by an analytical shallow-to-deep ocean shader and exponential atmospheric fog:

| Tier | District | Elevation (`y`) | Landmarks & Surface | Archetype Affinity |
| --- | --- | --- | --- | --- |
| **Submerged Reef** | Basalt Shoal | `-5.4 .. 0.0` | Inverted basalt reef shelf visible through turquoise coastal water | — |
| **Sea Level** | Harbor & Surf | `0.00 .. 0.05` | GPU ocean shader + broken shore surf + 3 circling seagulls + 5 harbor buoys | — |
| **Tier 1** | **Creator Harbor** (East / SE) | `0.48 .. 0.86` | Crescent sandy bay, 9-plank wooden jetty, moored skiff, stone footpaths | `content`, `media` |
| **Tier 2** | **Supply Bay** (West / SW) | `0.72 .. 0.96` | Dressed stone loading quay, wooden cargo crane, coastal bluffs | `ops`, `general` |
| **Tier 3** | **Central Plaza** (Core) | `1.62` | Octagonal bluestone terrace + data-driven Milestone Stele ring (`0..7` steles) | `general` (Hub) |
| **Tier 4** | **North Ridge** (Highland) | `2.36 .. 2.82` | Steep basalt cliffs (`>= 150` cliff faces) + graded central stone stairway | `engineering` |

### 1.1 Ten Sculpted Blender GLB Building Archetypes

Every resident maps cleanly by `BuildingArchetype` (explicitly via `~/.orca/orcamily.json`, or automatically via the local bilingual `SOUL.md` classifier) to one of 10 handcrafted Blender 5.3.1 low-poly buildings (`buildings-north.glb`, `buildings-mid.glb`, `buildings-south.glb`, `studio-av.glb`):

1. **`beacon-plaza`** — Octagonal bluestone lookout tower + cantilevered brass gallery + celadon spire + incremental MilestoneRig (`0..7` steles).
2. **`warm-paw-cabin`** — Warm cedar gable cabin + porch canopy + fenced rail (also used as the welcoming starter cabin for newly created bare bots).
3. **`glass-pavilion`** — Split-level minimalist monochrome gallery + vertical fluted-glass facade.
4. **`printshop`** — Celadon double-pitched editorial pavilion + noticeboard frame + timber awning.
5. **`letter-pavilion`** — Hexagonal flying-eave scholarly writing pavilion + backlit lattice screens + hanging lantern.
6. **`soundstage`** — Harbor acoustic soundstage (`studio-av.glb`) + counter-rotating rooftop film reels (`reel_A` / `reel_B`).
7. **`observatory-spire`** — Tall tapered north-ridge observatory tower + brass beacon gallery.
8. **`precision-workshop`** — Celadon-roofed workshop cabin + side timber workbench porch.
9. **`twin-lighthouse`** — Dual-tier slate-and-cream operations keep + elevated skybridge.
10. **`granary-library`** — Round thatched dome library + recessed arch + stacked crates.

### 1.2 Scaling Across 0–24+ Bots

- **0 bots:** Show the empty archipelago. Hide the Dock and offer Reset view in the island menu. Only automatic discovery can offer a demo.
- **1–10 bots:** Slot 0 occupies Central Plaza `[0, 1.62, 0.4]`; slots 1–9 arrange cleanly on the terraced inner ring (`R = 7.4`) or exact custom coordinates from `~/.orca/orcamily.json`.
- **11–24+ bots:** Automatically expands the coastline smoothly (`coastScale`) and stamps level terrace pads on concentric outer rings (`R = 12.6+`) so every building plinth and selection ring remains 100% grounded with 0% clipping.

---

## 2. Sculpted Westie Residents & 10 Signature Props

Each resident stands outside their courtyard gate facing guests, combining the shared sculpted `westie-base.glb` (17.2k close-up) + UV-identical `westie-lod.glb` (6.0k overview LOD with 7.5–8.2m hysteresis) + BVH-calibrated V3 props (`westie-props.glb`):

| Prop ID | Visual Accent | Default Archetype Pool |
| --- | --- | --- |
| `glasses` | Thick dark round acetate glasses | `general` |
| `collar-ring` | Forest-green wide collar + silver ring | `general` |
| `narrow-shades` | Minimalist narrow dark sunglasses | `content` / `media` |
| `wechat-ball` | Emerald editorial sphere | `content` |
| `black-pen` | Lacquered ink brush-pen with brass band | `content` |
| `orange-headphones` | Studio-orange over-ear headphones | `media` |
| `bowlcut-chain` | Styled bob + gold chain emblem | `engineering` |
| `yellow-hardhat` | Yellow engineering safety helmet + visor | `engineering` / `ops` |
| `blue-beanie` | Tilted dusty-blue rib-knit beanie | `ops` |
| `baguette` | Golden crusty baguette | `general` |

When a bot has no local avatar image (`avatarDataUri === null`), the HUD renders a crisp, archetype-tinted Low-poly Westie SVG badge so there are never broken `<img>` placeholders.

---

## 3. Three-Tier Configuration & Zero-Network Privacy

1. **Tier 1 (`custom`):** `~/.orca/orcamily.json` validated against `config/orcamily.schema.json` (preserves exact custom coordinates, tags, boundary cards, optional milestones/lineage paths, and local avatars within `allowedRoots`).
2. **Tier 2 (`auto`):** Zero-config local discovery scanning `~/.orca/bots/*` read-only (`bot.json`, `SOUL.md`, `MEMORY.md`, optional `avatar.{png,jpg,jpeg,webp}`), classifying bots locally into 5 archetypes (`engineering`, `content`, `media`, `ops`, `general`) and detecting bare starters (`isBareStarter`).
3. **Tier 3 (`demo`):** Instant 5-bot neutral Demo Island built from `config/orcamily.example.json`, available through the guide for `auto` islands with at most one resident.

---

### 3.1 Source and navigation

| Snapshot | Open guide automatically | Guide action | Top left |
| --- | --- | --- | --- |
| No successful load | Never | None | Loading or retry |
| Custom, including zero | Never | Setup prompt | Configured name or Orcamily |
| Auto, zero or one | First success, unless dismissed or configuration warnings exist | Explore demo island | Orcamily |
| Auto, two or more | Never | Setup prompt | Orcamily |
| Demo | Never | Explore cottages | Demo island and one My island exit |

Use the successful snapshot's `activeBotCount`. Opening the island name shows full status, redacted warnings, live refresh and the guide. A pending request leaves the committed island visible. Only its latest revision may commit, fail or finish. Retry targets the failed request. A source change clears filters and details while keeping language, sound and theme.

The top right holds the inbox, day/night and sound controls, and the roster. The inbox counts actionable items and individual waiting workers, grouped by resident. A confirmed empty inbox reads 0. A partial count shows a plus sign when at least one item is known. Unknown status reads ?. The host status bar counts residents and labels the unit.

The three text keys in the Dock open Overview, Lens and Lineage. Overview clears filters and resets the camera. Unavailable keys keep their places and announce the reason. Lens counts exactly the residents tagged with each skill. A boundary card can describe a subset of them. Lineage opens the newest known handoff when possible. A month or day containing only text mentions remains reachable.

## 4. Honest Diegetic State Grammar

No floating text badges clutter the 3D scene; live Orca state drives architecture and character cues directly:

| State | Trigger (Read-Only Live Signals) | Building Cue | Westie Cue |
| --- | --- | --- | --- |
| `working` | Open `in_progress` item or running workspace/agent | Chimney smoke puffs + `1.85×` kinetic spin + warm glow | Playful rhythmic hop & tail wag |
| `attention` | `needs_you` / `blocked` / `waiting` item or agent | Expanding amber ground ripple ring | Attentive head tilt toward viewer |
| `scheduled` | Enabled cron automation (no active work) | Steady cozy lantern light + gentle `0.92×` motion | Calm watchful sway |
| `idle` | No open items, workers, or schedules | Restrained idle light, zero fake smoke | Gentle breathing & rest pose |

---

## 5. Performance, Security & Accessibility Guardrails

- **Zero External Network:** Three.js, shaders, HUD, SVG avatars, and all 7 GLB assets bundle locally; every single file stays `< 1 MiB` and total package stays `< 50 MiB`.
- **Adaptive Performance:** `MeshStandardMaterial` across all Westies, static on-demand shadow map (`1536×1536`, `autoUpdate = false`), DPR cap `1.5` (graceful fallback `1.25`), and `60fps` active → `30fps` idle → `0fps` hidden tab pacing.
- **Secret Redaction:** Unified `redactSecrets()` scrubs vendor API tokens, Bearer headers, JSON secret fields, and `*_API_KEY=` assignments across both worker and panel.
- **Muted by Default:** Procedural Web Audio soundscape starts `muted = true` until explicit user click.
- **Bilingual HUD:** Zero-dependency `zh` / `en` i18n auto-detected from `navigator.language` with a live toggle in the guide and roster. Update document language, dates, errors and accessible names together.

## 6. HUD craft and input

The island is the main view. Match the paper, cut stone and wood to the paired day and night palettes in src/panel/styles.css. Light falls from the upper left. A key presses down 2px in 55ms and springs back over 180ms. Respect reduced motion.

Measure the open panel and Dock before framing the map. Below 620px the resident book opens at the bottom and hides the Dock. Wide panels use the space to the right. On entering a courtyard, hide the trail and route geometry so the resident and its hit target stay clear. Camera projections also position up to three waiting envelopes. They share the inbox data and disappear when a panel opens.

Only one roster, guide, event book or resident book is visible. The month picker uses a modal dialog. Escape closes the current layer and restores focus. The roster adds search above 12 residents. Open a letter to bring its item to the top of Work. Back restores the previous filter. Arrow keys switch Work, Activity, History and Doorplate. Copying a view command, message template, folder or shell-quoted repository command never runs it. Demo omits these actions.

Lens is an adaptive grid. Hover or keyboard focus previews an unlocked skill. Tap or press Enter to lock it. Choose it again or select All to clear. Members come before the optional boundary explanation. Navigation from a resident skill keeps a return bookmark.

### 6.1 Island chronicle

Only active days have stones. The path folds at alternating ends, with vertical overflow on short screens. Arrow keys move spatially. Home and End reach the first and last days. The calendar opens the selected year. Active months show their day counts. Empty months offer a return to the latest active month, and undated records have their own entry.

The side bookmarks separate verified transfers, textual references and individual history. Open the count for a direct choice among multiple entries. Only a mapped transfer offers a paper glider. A tap sends it once along the actual route and the recipient greets it. A reference shows a speech mark and highlights the people without creating a bridge. Reduced motion keeps the endpoints and route readable without a flight.

The event book and resident history share one reader. Show only supplied beats with their source classifications. Each citation retains its own location, redacted text and verification. Distinguish confirmed quotes, relocated excerpts, readable lines without a match, missing files and bare indexes. See [Island extensions](docs/EXTENSIBILITY.md).
