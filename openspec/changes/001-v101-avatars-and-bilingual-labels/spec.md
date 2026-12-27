# Delta Spec: Support Real 4 MiB Orca Bot Avatars and Localize Bilingual Labels (v1.0.1)

- **ID / Issue**: `CHG-001-v101-avatars-and-bilingual-labels`
- **Risk Tier**: `L1` · **Contract Impact (`C12`)**: `None` (preserves `IslandSnapshot`, `tag.id`, and `orcamily.json` schema)
- **Status**: `Verified`

## 1. Problem & Requirement (`REQ` / `C1` / `C13`)

- **Problem & Evidence**:
  1. Orca saves uploaded bot portraits at `~/.orca/bots/<id>/avatar.png` as `512x512` RGBA PNGs (`~490–620 KiB`), which `src/worker/collector.ts` silently drops at `MAX_AVATAR_BYTES = 262_144` (`256 KiB`), forcing 100% of `auto`-discovered real avatars onto the generic Westie SVG fallback (and omitting `avatar.gif`).
  2. `src/panel/i18n.ts` (`displaySnapshot`) skips `auto` and `custom` snapshots, leaving built-in `"English · 中文"` tags, districts, courtyards, props, and fallback bios mixed on screen (and leaving `×` boundary titles and split names partially unlocalized in `demo`).
- **Cost of Doing Nothing**: Every zero-config `auto` user loses their real Orca bot avatars and sees mixed English/Chinese middle-dot labels across Roster, Resident Card, Doorplate, and Lens.
- **Open Questions**: `None`

## 2. DDD Layer & Contract Boundary (`SPEC`)

- **Pure Domain** (`src/panel/localize.ts`, `src/panel/localizeWarnings.ts`, re-exported by `src/panel/i18n.ts`, `src/worker/statusText.ts`, `src/worker/configSchema.ts`, `src/worker/provenance.ts`): Add deterministic `pickLangText(text, lang)`, `orca.locale` precedence, live schedule/warning localization, worker status-bar/command language formatting, SHA-256 legacy spire building alias normalization to `'observatory-spire'`, and context-qualified `PERMISSION_RELEASE_RE` / `EXECUTED_TRANSFER_RE` handoff classification.
- **Worker I/O Adapter** (`src/worker/avatars.ts` + pure codec `src/worker/avatarCodec.ts`, `src/worker.ts`, re-exported by `src/worker/collector.ts`): Inline `<= 256 KiB` valid raster files directly; accept up to `4 MiB` (`png|jpg|jpeg|webp|gif`), downscale `> 256 KiB` to `<= 160px` via `sips` (macOS) or `ffmpeg` (`shell: false`, `2500ms` timeout, alpha-preserving PNG vs compact JPEG 82), cache in memory by `realPath:size:mtimeMs` (`<= 64` entries), fall back to `<= 1 MiB` raw bytes if no resizer exists, enforce `realpath` confinement, reject `data:image/svg+xml` in `configuredAvatar`, and run system clipboard copy on non-test hosts lacking `statusBar.update`.
- **Panel Rendering / Extension Seam** (`src/panel/hud.ts`, `src/panel/ui/paper.ts`, `src/panel/ui/dom.ts`, `src/panel/ui/chronicle.ts`, `src/panel/styles.css`): Preserve `orca.plugin` receiver binding in `copyTextSafe`, render 8-sided `--ring-pill` / `--ring-key` `:focus-visible` polygon rings without corner clipping, close `#island-menu` on outside `pointerdown`, and wire roving Arrow/Home/End navigation on `.mode-compass` and `.month-grid` plus fast-tap replaced-button selectors.
- **Glossary & Invariant Check**: Preserves canonical terms (`openspec/project.md`), `ES2022,DOM` (no `DOM.Iterable`), zero outbound network, `< 1 MiB` per-file budget, and read-only `~/.orca/bots/*`.

## 3. BDD Acceptance Scenarios (`BDD` / `C3`)

```gherkin
Scenario: Auto-discovered 560 KiB 512x512 Orca avatar downscales, preserves alpha, and caches
  Given an auto-discovered bot with a ~560 KiB 512x512 PNG at ~/.orca/bots/<id>/avatar.png
  When collectIslandSnapshot runs twice and the panel opens Roster and Resident Card
  Then avatarDataUri is a valid < 80 KiB raster data URI (JPEG for opaque, PNG for transparent)
  And the second snapshot reuses the in-memory cache until mtimeMs or size changes

Scenario: Untrusted or oversized avatar inputs degrade safely
  Given a symlink escaping canonicalRoots, a > 4 MiB file, corrupt bytes, or configured data:image/svg+xml
  When resolveBotAvatar runs
  Then avatarDataUri is null and avatar falls back to the procedural Westie SVG without throwing

Scenario: Auto and Demo UI labels localize cleanly to single-language zh or en
  Given an auto or demo snapshot with built-in "English · 中文" tags, places, props, and starter bios
  When displaySnapshot formats for zh or en
  Then every built-in label renders in the active language alone while tag.id and user SOUL.md prose stay intact
```

## 4. Dual-Track TDD Red-Green Plan (`TASK → TEST` / `C4`)

- [x] **Red**: Add failing unit tests in `tests/avatars.test.ts` and `tests/i18n.test.ts`.
- [x] **Green**: Implement `src/worker/avatars.ts`, `src/worker/avatarCodec.ts`, `src/panel/localize.ts`, and minimal wiring within `C6` bounds.
- [x] **Verify**: Run full gate suite + real headless Chrome visual checks (`zh` & `en`, synthetic 560 KiB avatars).

## 5. Untested Boundaries & Harness Impact (`C10` / `C13`)

- **Untested / Manual-Only Boundaries**: Live Windows `ffmpeg.exe` binary absence is covered deterministically via `{ resizer: 'none' }` injection in unit tests.
- **Harness Evolution Check**: `No change needed` (existing `check-readability`, `check-privacy`, `check-host-types`, and `audit-harness` sensors cover all new files and `1.0.1` version parity).
