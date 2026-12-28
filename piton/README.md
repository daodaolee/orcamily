# Piton Risk-Tiered Delivery Guide · 四档风险治理指南

Purpose: Route every Orcamily change to the lightest governance tier (`L0–L3`) that protects privacy, read-only safety, host compatibility, and tactile 3D/HUD quality while keeping the official `piton` kit and CI scripts self-contained.

---

## 1. Risk Tiers (`L0–L3`) & `piton` Mapping

| Tier | Typical Orcamily Scope (`piton` Tier) | Spec & BDD Requirement | Review & Sign-Off Gate |
| --- | --- | --- | --- |
| **L0 — Trivial** | Typo/doc clarification, comment fix, single-token CSS polish with zero layout or state impact (`小改动`) | PR/commit description only (no `openspec/changes/` file needed) | All automated scripts green |
| **L1 — Contained** | Single-module bug fix, HUD copy/aria tweak, new unit test, governance rule/skill refresh, Blender prop tweak within `< 1 MiB` budget (`小改动` / `紧急修复`) | Regression test (`red → green`) + inline Gherkin in PR, `piton/tasks/<id>.md`, or thin delta spec | Automated scripts green + real-browser check if UI/CSS/3D touched |
| **L2 — Cross-Module** | `src/protocol.ts` field, collector/provenance rule, new Dock mode / Chronicle kind / card / 3D plugin (`docs/EXTENSIBILITY.md`), multi-file refactor (`新功能`) | Thin delta spec `openspec/changes/<issue>-<slug>/spec.md` (`≤ 1` page) + BDD scenarios + TDD | Automated scripts green + clean-context independent `[Review]` |
| **L3 — High-Impact** | `orca-plugin.json` capabilities, `SECURITY.md` confinement/redaction rules, `ASSETS-LICENSE.md` / `.glb` license changes, `piton/constitution.md`, `governance/autonomy-policy.md`, public GitHub release (`新功能` / `新项目`) | Full `L2` delta spec + `C13` 4-part decision record + migration/rollback plan | Automated scripts green + independent `[Review]` + explicit `[Human]` owner sign-off (`CODEOWNERS`) |

> **Escalation rule:** When a change spans two tiers, govern it at the higher tier. Any ambiguity on `L2/L3` direction stops at `M3` (`NEEDS CLARIFICATION`).

### Lean Mode: 4-Lever Fast Path (`piton v0.5.0`)

1. **One-line human confirmation or honest post-hoc waiver (`F7`/`F12`)**: Freeze scope before behavior, capability, or release changes. For retroactive audits, set `关口状态 = 已事后豁免` and fill `事后补录与风险豁免` with explicit human owner reply and residual risk—never backdate `已确认`.
2. **Zero double-entry with `openspec/`**: Keep `piton/tasks/<id>/specification.md` as a 4-line thin pointer (`材料版本`, `规格变更`, `权威规格 = [Spec](../../../openspec/changes/<issue>-<slug>/spec.md)`, `验收场景 = [Spec](../../../openspec/changes/<issue>-<slug>/spec.md)`) linking the canonical OpenSpec delta without copying prose (`F21` validates lightweight delta links directly).
3. **Counterexample tests + aligned runtime/browser proof + clean-context review (`C4`/`F11`/`F15`/`F16`)**: Ensure each verified entry's `命令` matches its claim (headless browser/WebGL claims must run browser QA scripts, not static lint commands), and generate immutable review handoffs via `piton/scripts/piton.py review-bundle . --task <id>`.
4. **`--base` diff-triggered CI gate (`DIFF`)**: `piton/scripts/piton.py check . --base origin/main` blocks substantive runtime diffs (`src/**`, `blender/**`, `site/**`, `assets/**`, `orca-plugin.json`) that omit a `piton/status.md` task update, while leaving governance-only and `package*.json` PRs unaffected.

---

## 2. Five-Step Execution Loop

1. **Classify & check state (`C9`)**: Read [piton/status.md](status.md) and [governance/exceptions.json](../governance/exceptions.json). Assign `L0–L3`, consult matching [piton/profiles/](profiles/) or `.agents/rules/*.md`, and list exact target files (`C7`).
2. **Specify & go red (`C2`, `C3`, `C4`)**:
   - For `L2–L3` (and non-trivial `L1`), copy [piton/templates/delta-spec.md](templates/delta-spec.md) to `openspec/changes/<issue>-<slug>/spec.md` (official multi-file `piton` templates and `piton/scripts/piton.py new-task` scaffolding also live under `piton/templates/{small-change,feature,hotfix,project}/`).
   - Write the failing test in `tests/*.test.ts` (or deterministic browser reproduction) before editing `src/`.
3. **Implement within DDD & C6 bounds (`C6`)**:
   - Keep pure domain logic free of DOM/Three.js/FS/Orca SDK calls; keep new functions `≤ 40` lines, files `≤ 300` lines, nesting `≤ 3`.
   - Check `ES2022,DOM` compatibility (`Array.from(...)` on DOM collections) and strict JSON serialization (`toStrictJson` + `redactSecrets`).
4. **Run exhaustive verification (`C4`, `C10`)**:
   ```sh
   npm run typecheck && node scripts/check-host-types.mjs
   npm test && npm run build
   node scripts/check-privacy.mjs
   node scripts/audit-harness.mjs
   node scripts/check-readability.mjs --all
   PYTHONDONTWRITEBYTECODE=1 python3 -B piton/scripts/piton.py check . --base origin/main
   ```
5. **Evolve living rules & persist state (`C9`, `C13`)**:
   - All rules (`AGENTS.md`, `.agents/rules/*.md`), skills, `piton/` profiles, and CI sensors are living documents: when a defect escapes or a sensor misfires, update the check and log the lesson (including generic upstream `piton` feedback) in [governance/EVOLUTION.md](../governance/EVOLUTION.md). Hard safety/capability/constitutional locks still require `[Human]` sign-off (`M6`).
   - Update [piton/status.md](status.md) on milestone transitions and report `Verified / Unverified / Known Issues`.

---

## 3. Canonical Constitution & Installed Official `piton` Layout (`v0.5.0`)

- **Canonical Project Constitution (`M1–M6`, `C1–C13`)**: [piton/constitution.md](constitution.md) (`v0.6.0-orcamily.1`) is Orcamily's single authoritative constitution. `piton/constitution/constitution.md` is the unmodified upstream `piton` (`v0.5.0`) kit baseline retained read-only for `piton/.piton-manifest.json` upgrade parity and `piton/flow/*` relative links.
- **Live Milestone & Task Index**: [piton/status.md](status.md) and `piton/tasks/*.md`
- **Spec & Task Templates**: [piton/templates/delta-spec.md](templates/delta-spec.md) (Orcamily 1-page OpenSpec delta) alongside official `piton/templates/{small-change,feature,hotfix,project}/`
- **Installed Stack Profiles (`--profiles nodejs,three-js,motion,web-basics`)**: [piton/profiles/nodejs.md](profiles/nodejs.md), [piton/profiles/three-js.md](profiles/three-js.md), [piton/profiles/motion.md](profiles/motion.md), [piton/profiles/web-basics.md](profiles/web-basics.md)
- **Upstream Flow, Paradigms & Self-Contained Checkers (`v0.5.0`)**: `piton/flow/*.md`, `piton/paradigms/*.md`, `piton/locales/zh.json`, `piton/scripts/messages.en.json`, and `piton/scripts/{piton,install,diff_gate,record_io,messages,check_small_change,check_feature_records,check_hotfix_records,check_discovery_records}.py` (always invoke with `PYTHONDONTWRITEBYTECODE=1 python3 -B`)
- **Domain Glossary, Path Rules & Harness Evolution**: [openspec/project.md](../openspec/project.md), `.agents/rules/*.md`, [governance/EVOLUTION.md](../governance/EVOLUTION.md), and [governance/skills-manifest.json](../governance/skills-manifest.json)
