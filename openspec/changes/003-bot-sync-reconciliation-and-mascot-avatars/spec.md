# Delta Spec: Reconcile Custom Bot Drift, Support Mascot Avatars, and Compact Digest Storage

- **ID / Issue**: `CHG-003-bot-sync-reconciliation-and-mascot-avatars`
- **Risk Tier**: `L2` · **Contract Impact (`C12`)**: `Additive` (adds optional `isMissing?: boolean` on `BotRuntimeSnapshot`; `orca-plugin.json` capabilities unchanged)
- **Status**: `Verified`

## 1. Problem & Requirement (`REQ` / `C1` / `C13`)

- **Problem & Evidence**:
  1. Tier 1 (`custom`) in `src/worker/collector.ts` never reconciles `cfg.bots` against `orca bot list --json` (`cliBundle.botsMeta`) or `~/.orca/bots/*`: a deleted resident triggers `orca bot item list` failures that degrade island-wide `signalQuality` to `'partial'`, while newly created active bots go unreported in `configWarnings`.
  2. A single-resident item-query failure (`src/worker/collector.ts:2714-2720`) copies `signalQuality: 'partial'` and `globalWarnings[0]` onto every healthy resident.
  3. `src/worker/avatars.ts` and `src/panel/ui/paper.ts` ignore Orca built-in `mascot:*` tokens (`avatar`, `avatarColor`, `avatarOutfit`) in `bot.json`, falling back to generic badges when no raster `avatar.*` exists.
  4. Tier 2 (`auto`) weights `MEMORY.md` equally with `SOUL.md` (allowing incidental keywords to misclassify general hubs and steal Central Plaza `slot 0` from `dirName === 'bot'`) and misses workspace bindings on `bot-<N>` folders; `src/worker/provenance.ts` collides when a retired directory slug (such as `ai`) is reused by a new active bot or when `<= 3`-char ASCII slugs match multi-word milestone headers.
  5. `orcamily.diskDigest.v3` serializes duplicate causal/excerpt strings (~750+ KiB on 11-bot histories), exceeding Orca's `256 KiB` per-key `storage.set` cap (`5 MiB` total store) and silently swallowing 100% of persistence errors.
- **Cost of Doing Nothing**: Stale `orcamily.json` entries poison healthy residents' status and inbox counts, new `mascot:*` bots remain invisible or lack distinct portraits, reused directory slugs misattribute historical provenance, and worker disk caching fails on every startup.
- **Open Questions**: `None`

## 2. DDD Layer & Contract Boundary (`SPEC`)

- **Pure Domain** (`src/protocol.ts`, `src/worker/mascotSvg.ts`, `src/worker/predecessors.ts`, `src/worker/autoClassify.ts`, `src/worker/reconcile.ts`, `src/worker/digestStorage.ts`, `src/worker/provenance.ts`, `src/panel/localizeWarnings.ts`):
  - Add optional `isMissing?: boolean` on `BotRuntimeSnapshot`.
  - Synthesize deterministic, zero-network `mascot:*` SVG data URIs with strict regex sanitization on code (`[A-Za-z0-9_-]{1,16}`), hex/token `avatarColor`, and `[A-Za-z0-9_-]{1,24}` `avatarOutfit`.
  - Weight `SOUL.md` and `bot.json` `name` (`3x`) above `MEMORY.md` (`0.5x`, capped), recognize `general` hub terms, anchor `slot 0` to `dirName === 'bot'` (then highest-chat `general` hub), and disambiguate reused `retiredPredecessors` slugs and `<= 3`-char ASCII directory slugs (`PARSER_VERSION = 'v2.6.2'`).
  - Pack `DiskProvenanceDigest` losslessly (deduplicating shared nodes, duplicate `CausalField.text`, and duplicate `rawRef`/`excerpt` strings) with localized `zh`/`en` drift warnings.
- **Worker I/O Adapter** (`src/worker.ts`, `src/worker/collector.ts`, `src/worker/avatars.ts`):
  - Cross-check `custom` `cfg.bots` against `botsMeta` and `botDir` `fs.stat`, skip `orca bot item list` for confirmed-deleted bots, isolate stale bots (`isMissing: true`, `signalQuality: 'unavailable'`), emit `configWarnings` for missing and unconfigured active bots, scope single-bot item failures to the failing bot, read `bot.json` confined within `canonicalRoots` for `mascot:*`, shard packed digests `> 180 KiB` into `<= 160 KiB` parts under `orcamily.diskDigest.v3.part.<N>`, and log redacted storage errors via `orca.log` without spamming.
- **Panel Rendering / Extension Seam** (`src/panel/ui/paper.ts`, `src/panel/views.ts`):
  - Render verified worker-synthesized `data:image/svg+xml;charset=utf-8,...` `avatarDataUri` portraits in `avatar()` (blocking scripts, event handlers, `foreignObject`, and external URLs), exclude `isMissing` ghosts from poisoning `inbox()` uncertainty, and show the localized missing-resident notice in `work()`.
- **Glossary & Invariant Check**: Preserves canonical terms (`openspec/project.md`), `ES2022,DOM` (no `DOM.Iterable`), zero outbound network, `< 1 MiB` per-file budget, 4 read-only capabilities, and read-only `~/.orca/bots/*`.

## 3. BDD Acceptance Scenarios (`BDD` / `C3`)

```gherkin
Scenario: Custom drift reconciliation and isolated single-bot probe warnings
  Given custom orcamily.json has healthy bots, 1 deleted ghost bot missing from botsMeta and disk, and 2 unconfigured active bots
  When collectIslandSnapshot probes Orca CLI and disk
  Then orca bot item list is skipped for the deleted bot, island signalQuality stays "confirmed", and healthy bots have zero signalWarnings
  And configWarnings names both the missing configured bot and the 2 unconfigured active bots in single-language zh/en
  And if one active bot fails item probing, only that bot (and island summary) degrades to "partial" while sibling bots stay "confirmed"

Scenario: Built-in mascot:* SVG synthesis and injection defense
  Given a bot without configuredAvatar or raster avatar.* whose bot.json sets avatar "mascot:T1", avatarColor "#c5dfb5", and avatarOutfit "security"
  When resolveBotAvatar and panel avatar() run (including with adversarial XSS strings in bot.json)
  Then valid mascot specs render a deterministic zero-network SVG data URI reflecting code, color, and outfit
  And malformed or script-bearing tokens are sanitized or rejected to the safe Westie fallback

Scenario: Auto hub placement, reused slug disambiguation, and compact/sharded digest storage
  Given auto bots where "ai" precedes "bot" alphabetically and MEMORY.md has incidental ops/code words, plus historical milestones for retired "ai (Legacy Digest)"
  When discoverBotsFromDisk, parseMilestonesMarkdown, and saveStoredDigest execute
  Then "bot" anchors Central Plaza slot 0 as general, retired "ai (Legacy Digest)" stays anchored to its successor without colliding with active "ai", and every storage.set payload stays < 200 KiB (< 256 KiB host cap) with logged error resilience
```

## 4. Dual-Track TDD Red-Green Plan (`TASK → TEST` / `C4`)

- [x] **Red**: Add failing unit tests in `tests/reconciliation.test.ts`, `tests/auto-and-predecessors.test.ts`, and `tests/mascot-and-digest.test.ts` covering all 5 defects and edge-case counterexamples.
- [x] **Green**: Implement `src/worker/{autoClassify,reconcile,mascotSvg,predecessors,digestStorage}.ts` and surgical wiring within `C6` bounds (`≤ 40` lines/fn, `≤ 300` lines/new file, `≤ 3` nesting).
- [x] **Verify**: Run `npm test`, `npm run typecheck`, `check-host-types`, `npm run build`, `check-privacy`, `audit-harness`, `check-readability --all`, headless browser UI verification, read-only local dry-run, and external `piton` `v0.6.0` `--base origin/main`.

## 5. Untested Boundaries & Harness Impact (`C10` / `C13`)

- **Untested / Manual-Only Boundaries**: Live Orca Desktop worker restart after merging PR (verified pre-merge via `orca plugin test`, headless Chrome HUD rendering, and read-only dry-run against real `~/.orca/` data).
- **Harness Evolution Check**: Update `tests/oss-config.test.ts` privacy scan roster to include the new `src/worker/*.ts` and `tests/*.test.ts` modules.
