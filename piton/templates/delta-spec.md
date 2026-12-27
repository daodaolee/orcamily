# Delta Spec: <Short Imperative Title>

- **ID / Issue**: `CHG-<issue>-<slug>` (`Closes #<issue>`)
- **Risk Tier**: `L1 | L2 | L3` · **Contract Impact (`C12`)**: `None | Additive | Breaking (Requires Human Sign-Off)`
- **Status**: `Draft | Approved | Verified | Archived`

## 1. Problem & Requirement (`REQ` / `C1` / `C13`)

- **Problem & Evidence**: <One sentence describing the concrete user/observability defect or gap, citing file/issue evidence.>
- **Cost of Doing Nothing**: <One sentence explaining why existing behavior is insufficient.>
- **Open Questions**: `None` *(or `NEEDS CLARIFICATION: <question>` — blocks coding under `M3`!)*

## 2. DDD Layer & Contract Boundary (`SPEC`)

- **Pure Domain** (`src/protocol.ts`, `registry.ts`, `hudModel.ts`, `ui/stories.ts`, pure `provenance.ts` parsers): <Changes or `Unchanged`>
- **Worker I/O Adapter** (`src/worker.ts`, `collector.ts`, bounded `fs` / host RPC): <Changes or `Unchanged`>
- **Panel Rendering / Extension Seam** (`src/panel/hud.ts`, `ui/*`, `scene/*`, `styles.css`): <Changes or `Unchanged`>
- **Glossary & Invariant Check**: Preserves canonical terms (`openspec/project.md`), `ES2022,DOM` (no `DOM.Iterable`), zero outbound network, `< 1 MiB` per-file budget, and read-only `~/.orca/bots/*`.

## 3. BDD Acceptance Scenarios (`BDD` / `C3`)

```gherkin
Scenario: Primary happy path
  Given <initial snapshot / sourceMode / viewport / theme>
  When <user or host action>
  Then <observable state, DOM, or 3D scene outcome>

Scenario: Degraded, empty, or boundary failure path
  Given <0 bots | unavailable signal | narrow 320px viewport | denied iframe clipboard | malformed input>
  When <action>
  Then <graceful fallback without fabricated idle state, overflow, or leaked secret>
```

## 4. Dual-Track TDD Red-Green Plan (`TASK → TEST` / `C4`)

- [ ] **Red**: Add failing test in `tests/<suite>.test.ts` (or browser reproduction script) asserting the scenarios above.
- [ ] **Green**: Implement minimal fix within `C6` bounds (`≤ 40` lines/fn, `≤ 300` lines/file, `≤ 3` nesting).
- [ ] **Verify**: Run `npm run typecheck`, `node scripts/check-host-types.mjs`, `npm test`, `npm run build`, and `scripts/check-*.mjs` + `scripts/audit-harness.mjs`.

## 5. Untested Boundaries & Harness Impact (`C10` / `C13`)

- **Untested / Manual-Only Boundaries**: <e.g., Live Orca Desktop host IPC or visual shader aesthetic check, if not covered in headless Node.>
- **Harness Evolution Check**: <`No change needed` OR concrete update to `scripts/*.mjs`, PR checklist, `governance/skills-manifest.json`, and `governance/EVOLUTION.md`.>
