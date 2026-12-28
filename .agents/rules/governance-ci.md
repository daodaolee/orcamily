---
description: Living-rules evolution, M6 safety locks, PRIVACY_HITS=0, dist freshness, and zero-bytecode piton checks
globs: ["AGENTS.md", "piton/**", "openspec/**", "governance/**", "scripts/**/*.mjs", ".github/**"]
alwaysApply: false
---

# Governance, Piton & CI Sensor Rules

Purpose: Keep living governance docs, `piton/` records, and CI sensors synchronized without weakening `M6` human-locked safety boundaries.

- **Living rules (`M6` lock)**: Revise rules, skills, and sensors via `governance/EVOLUTION.md` as defects or noise appear; amending `piton/constitution.md` or loosening safety, capability, or privacy locks requires `[Human]` sign-off (`CODEOWNERS`).
- **Privacy & bundle freshness**: Preserve `PRIVACY_HITS=0` (write `~/.orca/...` or `<home>/.orca/...`, zero personal names, paths, or private slugs) and verify committed `dist/` freshness (`git diff --exit-code -- dist/`).
- **External zero-bytecode `piton`**: Keep `piton/` thin-state (`engine_mode: "external"`, zero vendored `piton/scripts/*`) and run external `piton` `v0.6.0` checks with `PYTHONDONTWRITEBYTECODE=1 python3 -B` so zero `__pycache__` or `.pyc` files enter the worktree.
- **Upstream `piton` feedback**: Log generic kit or checker friction under "Upstream `piton` Feedback" in `governance/EVOLUTION.md` (zero private repo names or local home paths).
- **References**: [AGENTS.md](../../AGENTS.md), [piton/README.md](../../piton/README.md), [governance/EVOLUTION.md](../../governance/EVOLUTION.md), [governance/autonomy-policy.md](../../governance/autonomy-policy.md).
