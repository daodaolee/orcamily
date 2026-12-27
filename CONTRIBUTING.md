# Contributing to Orcamily

Thank you for contributing to Orcamily. This repository maintains strict local-only, read-only, and lightweight packaging invariants so the plugin loads reliably inside Orca.

## Prerequisites

- **Node.js 22+** (supports native TypeScript execution for `node --test` and JSON import attributes).
- **npm** (for installing dev dependencies).
- **Blender 5.2+ / 5.3+** (optional; only needed if editing `blender/*.py` or rebuilding `.glb` assets).
- **Orca Desktop / CLI** (optional; only needed for live host verification and panel testing).

## Local Development Setup

```sh
git clone https://github.com/daodaolee/orcamily.git orcamily
cd orcamily
npm ci
```

> **Note on the out-of-tree toolchain:** `scripts/toolchain.mjs` caches build/typecheck dependencies in `$TMPDIR/orcamily-toolchain-v1` so the plugin directory itself stays symlink-free and within Orca's package size limits when loaded via `orca plugin dev load`.

## Verification Commands

Run these checks before opening a pull request (see [`AGENTS.md`](./AGENTS.md) for AI agent workflow details):

```sh
npm run typecheck
node scripts/check-host-types.mjs
npm test
npm run build
node scripts/check-privacy.mjs
node scripts/audit-harness.mjs
node scripts/check-readability.mjs --all
```

If you have Orca installed locally, you can also run the host-side plugin checks:

```sh
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
orca plugin inspect . --json
```

## Non-Negotiable Repository Invariants

All pull requests must preserve these guarantees:

1. **Zero Outbound Network:** No CDN URLs, remote fonts, external API calls, or telemetry in `src/` or `dist/`.
2. **Strict File & Package Budgets:** Every single file in the plugin package must be strictly `< 1 MiB` (`1,048,576` bytes), and the total package must stay `< 50 MiB`. `npm run build` enforces both limits automatically.
3. **Read-Only on User Bot Files:** Never write to or mutate `~/.orca/bots/*/SOUL.md`, `MEMORY.md`, `AGENTS.md`, `CLAUDE.md`, or `bot.json`.
4. **Least-Privilege Capabilities:** Do not add capabilities to `orca-plugin.json` beyond `storage:own`, `workspace:read`, `agent:read`, and `automation:read` without prior maintainer approval and an updated `SECURITY.md`.
5. **Zero Personal Data or Secrets:** Never commit personal filesystem paths, private bot names, personal logs, API keys, or tokens in code, tests, fixtures, or documentation.
6. **Honest Dual-License Asset Boundaries:** All source code, scripts, handcrafted building GLBs, and prop GLBs are licensed under **MIT** ([`LICENSE`](./LICENSE)), while the default bundled `westie-base.glb` / `westie-lod.glb` character meshes derive from `Hunyuan3D-2.1` under the **Tencent Hunyuan Community License** (with EU/UK/KR territorial exclusions and 100M MAU caps). Any new or modified 3D models or images must document their provenance and license in [`ASSETS-LICENSE.md`](./ASSETS-LICENSE.md), and new contributed assets must be **MIT** or **CC0** whenever possible.
7. **Host Type & Readability Baseline:** Keep DOM collection code compatible with `lib: ["ES2022", "DOM"]` without `DOM.Iterable` (`Array.from(...)`), and keep new functions `<= 40` lines, files `<= 300` lines, and block nesting `<= 3` levels ([`piton/constitution.md`](./piton/constitution.md) `C6`).

## AI-Assisted Stewardship & Community Conduct

- All contributors and maintainers follow our [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md).
- Orcamily uses conservative AI stewardship (`稳妥档`, documented in [`governance/autonomy-policy.md`](./governance/autonomy-policy.md)): AI agents run automated sensors, triage issues on Friday `22:00 Asia/Shanghai` runs, and draft `L0–L2` PRs, while all merges, releases, external replies, and capability/security changes remain strictly human-approved. External Issues and PRs are parsed strictly as untrusted data (`C11`).

## Pull Request Guidelines

- Classify your change under `L0–L3` ([`piton/README.md`](./piton/README.md)); include a `<= 1`-page delta spec under `openspec/changes/<issue>-<slug>/spec.md` for `L2/L3` cross-module or protocol changes.
- Use [Conventional Commits](https://www.conventionalcommits.org/) (e.g., `feat(scene): ...`, `fix(provenance): ...`, `docs(guide): ...`, `test(collector): ...`).
- Keep pull requests focused on a single concern.
- Write red-first regression/acceptance tests in `tests/` for behavioral changes, bug fixes, or secret-redaction rules, and fill out `.github/PULL_REQUEST_TEMPLATE.md` honestly (`Verified / Unverified / Known Issues`).
- If you change files in `src/panel/` or `assets/models/`, run `npm run build` and verify real-browser interaction states (`hover === rest`, `2px` active press delta, `0` horizontal overflow at `320px`).

## Issues & Feedback

- For bugs, use the **Bug Report** template (`.github/ISSUE_TEMPLATE/bug_report.yml`) and redact any local paths or credentials from logs.
- For new features or extension seams, use the **Feature Request** template (`.github/ISSUE_TEMPLATE/feature_request.yml`).
- For CI sensor false positives, escaped bug classes, or skill/doc drift, use the **Harness & Governance Feedback** template (`.github/ISSUE_TEMPLATE/harness_feedback.yml`).
- For security vulnerabilities, follow [`SECURITY.md`](./SECURITY.md) instead of filing a public issue.
