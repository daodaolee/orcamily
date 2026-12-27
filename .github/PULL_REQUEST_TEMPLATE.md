## Summary

- **Issue / Spec**: Closes #___ · Delta spec: `N/A (L0/L1)` or `openspec/changes/<issue>-<slug>/spec.md`
- **Risk Tier (`piton/README.md`)**: `L0 | L1 | L2 | L3`
- **Contract Impact (`C12`)**: `None | Additive | Breaking (Requires Owner Sign-Off)`

One-paragraph summary of *why* this change is needed and what problem it solves (`C1`).

---

## Architecture, BDD & TDD Checklist

- [ ] **DDD & Glossary (`openspec/project.md`)**: Pure domain rules stay decoupled from DOM/Three.js/FS/Orca SDK; canonical terms (`Transfer` vs `Decision` vs `Mention`, `Unavailable` vs `Idle`, `Cited Line` vs `Resolved Line`) preserved.
- [ ] **BDD + Red-First TDD (`C3`, `C4`)**: Failing regression/acceptance test written first, covering failure, empty (`0` bots), degraded signal, or narrow (`320px` / `< 620px`) cases.
- [ ] **Readability (`C6`)**: New/modified functions `<= 40` lines, files `<= 300` lines, nesting `<= 3` levels; comments explain *why*, not *what*.
- [ ] **Safety & Privacy Locks (`M6`, `C8`, `C11`)**: Zero outbound network, strictly read-only on `~/.orca/bots/*`, zero new `orca-plugin.json` capabilities, and `PRIVACY_HITS=0`.

---

## Verification Evidence (`C4` / `C10`)

Paste real command outputs or summaries:

- [ ] `npm run typecheck` & `node scripts/check-host-types.mjs` (`lib: ["ES2022", "DOM"]`, zero `DOM.Iterable`)
- [ ] `npm test`
- [ ] `npm run build` (`< 1 MiB` per file, `< 50 MiB` total)
- [ ] `node scripts/check-privacy.mjs` (`PRIVACY_HITS=0`)
- [ ] `node scripts/audit-harness.mjs` (`HARNESS_AUDIT_OK`)
- [ ] `node scripts/check-readability.mjs --base main` (`READABILITY_OK`)
- [ ] **UI / CSS / 3D Real-Browser Check** *(required when touching `src/panel/` or `assets/`)*:
  - Chamfered controls keep `hover === rest` (`0px` shift) and `2px` active press delta
  - `0` horizontal overflow at `320px` & `< 620px`, both Day and Night themes, `zh` and `en`
  - `0` console errors and `0` extra draws when tab hidden/paused

### Honest 3-Bucket Status (`C10`)

- **Verified**:
- **Unverified / Untested Boundaries**:
- **Known Issues**:

---

## Self-Evolving Harness Check (`governance/EVOLUTION.md`)

- **Did this bug or review reveal a missing sensor, stale skill pointer, or noisy check?**
  - [ ] No harness change needed
  - [ ] Updated sensor / checklist / `governance/skills-manifest.json` and logged in `governance/EVOLUTION.md`
