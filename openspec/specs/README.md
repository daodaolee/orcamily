# OpenSpec Thin Delta Workflow · 轻量增量规格工作流

Purpose: Keep every `L1–L3` change traceable (`REQ → SPEC → TASK → BDD → TEST`) using `≤ 1`-page delta specs without bureaucratic 50-page documents.

---

## 1. Directory Layout

```text
openspec/
├── project.md                         # Canonical positioning, Glossary, 3-layer DDD map & non-goals
├── specs/
│   └── README.md                      # This workflow guide
└── changes/
    ├── 000-baseline-v09/spec.md       # Proven v0.6–v0.9.1 invariants & test traceability matrix
    └── <issue>-<slug>/spec.md         # Active <=1-page delta spec for an L1–L3 issue/PR
```

---

## 2. Authoring Rules

1. **One page max (`≤ 80` lines)**: Copy [piton/templates/delta-spec.md](../../piton/templates/delta-spec.md) to `openspec/changes/<issue>-<slug>/spec.md` (use `local-<slug>` when working pre-issue offline).
2. **Block on `NEEDS CLARIFICATION` (`M3`)**: If a requirement has multiple incompatible interpretations (e.g., whether a new event type draws a 3D transfer bridge or stays in `journal`), write `NEEDS CLARIFICATION: <exact question>` and ask the owner before writing code.
3. **Canonical Glossary alignment**: Use exact terms from [openspec/project.md](../project.md) (`Transfer`, `Decision`, `Mention`, `Waiting Items`, `Cited Line`, `Unavailable`, `Custom/Auto/Demo`).
4. **Every scenario maps to a test**: Each `Given / When / Then` block in `spec.md` must name the concrete test file in `tests/*.test.ts` (or deterministic browser verification step) that proves it.
5. **Lifecycle**:
   - `Draft` → `Approved` (for `L2/L3` direction changes) → `Verified` (all CI & sensor commands exit `0` in the PR) → `Archived` (kept in `openspec/changes/` as durable causal history, and promoted into [openspec/project.md](../project.md) only if it introduces a permanent domain term or layer boundary).
