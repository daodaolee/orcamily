# Delta Spec: Run Worker Integration Suite in npm test and CI via Minimal orca/testing Shim

Purpose: Execute `src/worker.test.ts` and `island.copy` boundary tests in plain `npm test` and GitHub Actions CI via a zero-dependency Node 22 `orca/testing` loader shim while preserving native `orca plugin test` parity.

- **ID / Issue**: `CHG-004-worker-test-ci-shim` (`Closes #4`)
- **Risk Tier**: `L1` · **Contract Impact (`C12`)**: `None` (dev/CI test harness and `package.json` test script only; zero runtime `IslandSnapshot` or capability change)
- **Status**: `Verified`

## 1. Problem & Requirement (`REQ` / `C1` / `C13`)

- **Problem & Evidence**:
  1. `src/worker.test.ts` imports `orca/testing`, which is injected at runtime only by `orca plugin test .`; plain `npm test` (`package.json` `"node --test tests/*.test.ts"`) and bare Node 22 GitHub Actions CI runners skip `src/worker.test.ts` entirely (`ERR_MODULE_NOT_FOUND: Cannot find package 'orca'`).
  2. `src/worker.ts` `island.copy` branches for oversized inputs (`> READABLE_LIMIT * 2`), secret-only strings, and failing clipboard subprocesses lack dedicated unit assertions.
- **Cost of Doing Nothing**: Regressions in worker activation, TTL/singleflight snapshot coalescing, capability refusals, `orcamily.diskDigest.v3` storage upgrades, or `island.copy` bounds can pass `npm test` and GitHub Actions CI undetected.
- **Open Questions**: `None`

## 2. DDD Layer & Contract Boundary (`SPEC`)

- **Pure Domain**: `Unchanged`
- **Worker I/O Adapter**: `Unchanged` (`src/worker.ts` remains untouched at 313 lines; `src/worker.test.ts` remains untouched at 403 lines within `EX-C6-014`)
- **Panel Rendering / Extension Seam**: `Unchanged`
- **Test Harness & CI Loader** (`scripts/orca-testing-shim.mjs`, `scripts/register-orca-testing.mjs`, `scripts/orca-ci-stubs.d.ts`, `package.json`, `tests/worker-copy-and-shim.test.ts`):
  - Add `scripts/orca-testing-shim.mjs` implementing the documented `orca/testing` worker harness (`assert`, `test`, `describe`, `beforeEach`, `afterEach`, `hostError`, `mockHost`, `mountWorker`) backed by `orca-plugin.json` capabilities/contributions, strict JSON cloning (`256 KiB` single-key cap in CI shim), and `capability_denied` / `unknown_method` / `invalid_params` refusal tracking.
  - Add `scripts/register-orca-testing.mjs` using `module.registerHooks` (Node `>= 22.15`, zero `DEP0205` warning) with `module.register` fallback (`Node 22.0–22.14`), delegating to `nextResolve` first so native Orca `orca/testing` always takes precedence when present.
  - Update `package.json` `"test"` to `"node --import ./scripts/register-orca-testing.mjs --test src/worker.test.ts tests/*.test.ts"`.
  - Add `tests/worker-copy-and-shim.test.ts` (importing `orca/testing` so both `npm test` and `orca plugin test . --json` verify identical behavior) covering `island.copy` oversized, secret-only, and failing-subprocess branches plus `mockHost`/`mountWorker` capability, strict-JSON storage, and `invalid_params` refusal invariants.
- **Glossary & Invariant Check**: Preserves canonical terms (`openspec/project.md`), `ES2022,DOM` (no `DOM.Iterable`), zero outbound network, zero plugin-root `node_modules` symlinks, `< 1 MiB` per-file budget, and read-only `~/.orca/bots/*`.

## 3. BDD Acceptance Scenarios (`BDD` / `C3`)

```gherkin
Scenario: Bare Node 22 checkout runs both src/worker.test.ts and tests/*.test.ts in npm test
  Given a clean Node 22 checkout without the Orca desktop runtime installed
  When npm test runs
  Then scripts/register-orca-testing.mjs resolves "orca/testing" to scripts/orca-testing-shim.mjs
  And src/worker.test.ts and all tests/*.test.ts execute and pass with zero capability refusals

Scenario: island.copy enforces oversized, secret-only, and failing-subprocess branches
  Given a mounted Orcamily worker with deterministic clipboard writer injection
  When island.copy receives > READABLE_LIMIT * 2 characters, secret-only tokens, or a failing writer
  Then oversized input returns { ok: false } with 0 writer calls, secret-only text is scrubbed before write, and writer failure returns { ok: false }

Scenario: Native orca plugin test continues to pass unchanged
  Given a machine with the Orca CLI installed
  When orca plugin test . --json executes
  Then src/worker.test.ts and tests/worker-copy-and-shim.test.ts pass against native orca/testing
```

## 4. Dual-Track TDD Red-Green Plan (`TASK → TEST` / `C4`)

- [x] **Red**: Run `node --test src/worker.test.ts tests/worker-copy-and-shim.test.ts` without the shim and observe `ERR_MODULE_NOT_FOUND` on `'orca/testing'`.
- [x] **Green**: Implement `scripts/orca-testing-shim.mjs` and `scripts/register-orca-testing.mjs`, update `package.json`, and verify both `npm test` and `orca plugin test . --json` pass within `C6` bounds (`≤ 40` lines/fn, `≤ 300` lines/file, `≤ 3` nesting).
- [x] **Verify**: Run `npm run typecheck`, `node scripts/check-host-types.mjs`, `npm test`, `npm run build`, `node scripts/check-privacy.mjs`, `node scripts/audit-harness.mjs`, `node scripts/check-readability.mjs --all`, Piton `v0.6.0` `--base origin/main`, and `orca plugin` checks.

## 5. Untested Boundaries & Harness Impact (`C10` / `C13`)

- **Untested / Manual-Only Boundaries**: Declarative UI component `mount()` / `mockEditorHost()` APIs from `orca/testing` are intentionally out of scope (`C1`) because Orcamily uses `ui: "html"` + `trusted-worker`.
- **Harness Evolution Check**: Closes the bare-Node CI worker test gap directly in `package.json` `"test"` (`ci.yml` `Run unit, provenance, OSS privacy & 3D geometry tests` executes `src/worker.test.ts` automatically on every push and PR).
