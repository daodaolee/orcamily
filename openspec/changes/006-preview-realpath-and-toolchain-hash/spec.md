# Delta Spec: Confine Preview Static Paths via Realpath and Hash-Key Toolchain Cache

Purpose: Confine `scripts/preview.mjs` static file responses strictly to canonical `dist/panel/` and `assets/models/` paths via `fs.realpath`, and key `scripts/toolchain.mjs` out-of-tree caches by the SHA-256 digest of `package.json` and `package-lock.json`.

- **ID / Issue**: `CHG-006-preview-realpath-and-toolchain-hash` (`Closes #6`)
- **Risk Tier**: `L1` · **Contract Impact (`C12`)**: `None` (dev preview & build toolchain scripts only; zero runtime `IslandSnapshot` or capability change)
- **Status**: `Verified`

## 1. Problem & Requirement (`REQ` / `C1` / `C13`)

- **Problem & Evidence**:
  1. `scripts/preview.mjs` checks `fullPath.startsWith(rootDir)` without a trailing `path.sep` boundary or `fs.realpath` canonicalization, allowing sibling-prefix paths (e.g. `/..%2Forcamily-sibling/...`), symlink escapes, and arbitrary repository files outside `dist/panel/` and `assets/models/` (such as `/package.json` or `/.git/HEAD`) to be read, while echoing raw `err` paths in `404` responses.
  2. `scripts/toolchain.mjs` reuses a fixed `$TMPDIR/orcamily-toolchain-v1` directory solely by checking whether three `package.json` files exist, leaving stale `node_modules` active after `package.json` or `package-lock.json` changes.
- **Cost of Doing Nothing**: Local preview requests can escape `rootDir` into sibling directories or leak repository internals via symlinks, and dependency/lockfile updates silently typecheck or bundle against stale cached packages.
- **Open Questions**: `None`

## 2. DDD Layer & Contract Boundary (`SPEC`)

- **Pure Domain**: `Unchanged`
- **Worker I/O Adapter**: `Unchanged`
- **Panel Rendering / Extension Seam**: `Unchanged`
- **Build & Local Preview Scripts** (`scripts/preview.mjs`, `scripts/toolchain.mjs`, `tests/preview.test.ts`, `tests/toolchain.test.ts`):
  - Export `resolveConfinedPreviewFile` and `createPreviewServer` from `scripts/preview.mjs` (auto-listening only when invoked directly as main entry); validate raw request targets before URL parsing (`//`, `\`, NUL, invalid percent-encoding); enforce `path.sep`-bounded lexical and `fs.realpath` canonical confinement strictly inside `realpath(projectRoot)`'s `dist/panel/` and `assets/models/`, rejecting traversal, sibling-prefix paths, non-allowlisted repo paths, symlinked roots, and live or dangling intermediate/leaf escaping symlinks with `403`, reading regular files via `O_NOFOLLOW` single-FD `open`, and returning path-free `404` for missing files.
  - Export `computeToolchainHash` and update `ensureOutOfTreeToolchain` in `scripts/toolchain.mjs` to key an owner-verified `0o700` cache under `$TMPDIR/orcamily-toolchain-v1/<sha256-prefix>` using length-framed `package.json` + `package-lock.json` bytes and verify `.toolchain-hash`, `package.json`, and declared top-level packages before reusing `node_modules`.
- **Glossary & Invariant Check**: Preserves canonical terms (`openspec/project.md`), `ES2022,DOM` (no `DOM.Iterable`), zero outbound network, `< 1 MiB` per-file budget, and read-only `~/.orca/bots/*`.

## 3. BDD Acceptance Scenarios (`BDD` / `C3`)

```gherkin
Scenario: Confined preview serves valid panel and GLB assets
  Given built assets under dist/panel/ and 3D meshes under assets/models/
  When a local client requests "/", "/dist/panel/app.js", or "/assets/models/westie-lod.glb"
  Then preview.mjs responds 200 with matching MIME types and no-store cache headers

Scenario: Preview rejects sibling-prefix traversal, repo-root files, and symlink escapes
  Given a sibling "<root>-secret/leak.txt", repo "package.json", and leaf, intermediate, or root symlinks targeting outside files
  When a client requests "/..%2F<root>-secret/leak.txt", "/package.json", "/dist/panel/escape-link", "/dist/panel/symdir/missing.txt", "/dist/panel\app.js", or "//%E0%A4%A"
  Then preview.mjs rejects with 403 Forbidden without leaking file contents, existence oracles, or host filesystem paths
  And a missing regular path "/dist/panel/missing.js" returns 404 Not Found

Scenario: Out-of-tree toolchain cache invalidates on package.json or package-lock.json changes
  Given a warm out-of-tree toolchain cache for a project's package.json and package-lock.json
  When package-lock.json or package.json bytes change (or package-lock.json is added/removed, or a previous install threw)
  Then ensureOutOfTreeToolchain computes a new SHA-256 cache key (or cleans partial state) and provisions fresh node_modules
```

## 4. Dual-Track TDD Red-Green Plan (`TASK → TEST` / `C4`)

- [x] **Red**: Reproduce `200` leaks on `/package.json`, sibling/symlink escapes, and stale cache reuse before production edits.
- [x] **Green**: Implement `fs.realpath` confinement in `scripts/preview.mjs` and SHA-256 hash-keyed cache invalidation in `scripts/toolchain.mjs` within `C6` bounds (`≤ 40` lines/fn, `≤ 300` lines/file, `≤ 3` nesting; split into `tests/preview.test.ts` and `tests/toolchain.test.ts` so each suite stays `< 220` lines).
- [x] **Verify**: Run `npm run typecheck`, `node scripts/check-host-types.mjs`, `npm test`, `npm run build`, `node scripts/check-privacy.mjs`, `node scripts/audit-harness.mjs`, `node scripts/check-readability.mjs --all`, Piton `v0.6.0` `--base origin/main`, and `orca plugin` checks.

## 5. Untested Boundaries & Harness Impact (`C10` / `C13`)

- **Untested / Manual-Only Boundaries**: `ensureOutOfTreeToolchain` live `npm install` execution continues to be exercised directly by `npm run typecheck` and `npm run build` in CI and locally, while unit tests inject a deterministic offline installer callback.
- **Harness Evolution Check**: `No change needed` (existing `check-readability`, `check-privacy`, `check-host-types`, and `audit-harness` gates validate `scripts/*.mjs` and `tests/*.test.ts`).
