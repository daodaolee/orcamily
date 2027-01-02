# Delta Spec: Unify Memory Decision Transfer Claims, Conditional/Nothing Guards, Item-Modifier Scoping, and Excerpt Clipping

Purpose: Close the four remaining pure-parser edge cases from `origin/fix/story-evidence` on `main` across `src/worker/claims.ts` and `src/worker/provenance.ts` without changing `IslandSnapshot` schema or plugin capabilities.

- **ID / Issue**: `CHG-local-story-evidence-parser-edge-cases`
- **Risk Tier**: `L1` · **Contract Impact (`C12`)**: `None` (populates existing optional `SourceExcerpt.clipped` boolean on `decisionNodes` and refines pure `ProvenanceKind` / `isTransfer` classification; bumps `PARSER_VERSION` to `'v2.6.3'`)
- **Status**: `Verified`

## 1. Problem & Requirement (`REQ` / `C1` / `C13`)

- **Problem & Evidence**:
  1. `parseMemoryMarkdown` in `src/worker/provenance.ts:893-906` still classifies high-signal `decisionNodes` via pre-`v1.1.0` `PERMISSION_RELEASE_RE` / `EXECUTED_TRANSFER_RE` regexes instead of `src/worker/claims.ts`, misclassifying negated/prior-context memory notes (`访问放行；未移交文件。` → `'handoff'`, `访问放行；与前日合并记录一起生效。` → `'merge'`, `访问放行；已将文件发给 Lake。` → `'decision'`).
  2. `unreal` in `src/worker/claims.ts:59` omits English `\bnothing\b` (`Nothing has been received.`) and Chinese conditional `若(?!干)` (`若已签收请回复。`), allowing unexecuted or conditional statements to draw false 3D transfer routes.
  3. Clause-level `unreal` matches `未` / `^待` inside artifact noun modifiers (`尚未定稿的副本已发给...`, `待审核的样张已签收`, `已将未定稿的副本发给...`, `已交付未完成的样稿`), falsely suppressing genuinely executed deliveries and receipts.
  4. `parseMemoryMarkdown` sets `clipped` on `decisionNodes[].afterMeta` (`provenance.ts:919`) and `mentions` (`provenance.ts:871`), but omits `clipped` on `decisionNodes[].excerpts[0]` (`provenance.ts:942-949`), causing `<details class="sources">` to miss date-stripped clipping or mislabel an `8192`-char line ending in literal `'…'`.
- **Cost of Doing Nothing**: Policy notes with negated transfers or conditional receipts can render spurious 3D routes, real deliveries of draft/unreviewed artifacts lose their 3D routes, and memory decision source rubbings diverge from body clipping state.
- **Open Questions**: `None`

## 2. DDD Layer & Contract Boundary (`SPEC`)

- **Pure Domain** (`src/worker/claims.ts`, pure `parseMemoryMarkdown` in `src/worker/provenance.ts`):
  - Add `\bnothing\b`, `(?<!般|宛|恍|自|相|兰|杜)若(?!干|水)`, rumor cues (`传闻|谣言|误传|辟谣|\brumou?rs?\b`), and proposal-rejection verbs (`驳回|退回|撤回|否决|搁置`) to `unreal`, and expand `nonTransferMeta` with `(?:一[并起]|同步|同时|共同)\s*生效|生效(?!后|的)` so co-effective prior-record clauses stay decisions without suppressing multi-artifact deliveries (`与昨日/上次/此前...移交/发给/合并`) or `已生效的...` objects.
  - Add `splitClaims` (`splitTopicSentence` + `isBlockingTopicHeader` reusing `isUnreal` after stripping benign policy/ban-lift phrases `解除原暂不...限制` / `放行` / `批准` / `approved`) so policy topic headers unwrap cleanly without regex drift from `unreal`, while preserving `名单：`, `交付通知：`, and rejected/refused/prohibited/rumor headers across non-contrastive comma clauses.
  - Add idempotent `stripCompletedItemModifiers` gated by `completedDirectTransfer` / `completedDisposalTransfer` (rejecting bare prepositions, `了已...` / `已...<recipient>的<noun>` object-relative clauses, `并未`/`从未` clausal negators, and epistemic/reporting matrix verbs `发现`/`看到`/`听说`/`证实`) to strip single or coordinated `(?:尚未|仍未|还未|未|待)<item-state>的` noun modifiers across active, passive (`已由...签收`), double-object, quantifier, and determiner spans.
  - Export `classifyMemoryDecisionKind` from `src/worker/claims.ts`, wire it into `parseMemoryMarkdown` in `src/worker/provenance.ts` (deleting dead `PERMISSION_RELEASE_RE` and `EXECUTED_TRANSFER_RE`), set `clipped: rawClipped` on `decisionNodes[].excerpts[0]`, and bump `PARSER_VERSION` from `'v2.6.2'` to `'v2.6.3'`.
- **Worker I/O Adapter**: `Unchanged` (existing `PARSER_VERSION` prefix check invalidates cached `orcamily.diskDigest.v3` automatically)
- **Panel Rendering / Extension Seam**: `Unchanged` (`src/panel/ui/evidence.ts` already reads `x.clipped`)
- **Glossary & Invariant Check**: Preserves canonical terms (`Transfer` vs `Decision` vs `Mention`), `ES2022,DOM` (no `DOM.Iterable`), zero outbound network, `< 1 MiB` per-file budget, and read-only `~/.orca/bots/*`.

## 3. BDD Acceptance Scenarios (`BDD` / `C3`)

```gherkin
Scenario: Memory decision classification matches claims.ts transfer semantics
  Given dated MEMORY.md lines for negated transfer, prior-day merge reference, and executed file send
  When parseMemoryMarkdown extracts decisionNodes
  Then their kinds are ["decision", "decision", "handoff"] respectively

Scenario: Conditional "若" and English "nothing" block unexecuted transfer routes while preserving "若干"
  Given curated handoffs stating "Nothing has been received." or "若已签收请回复。 / 原件已取消交付。"
  When buildLineageAndBridges classifies them
  Then isTransfer is false ("decision"), while "灯塔已向画室移交若干样片" remains a valid transfer

Scenario: Unfinished-artifact noun modifiers do not suppress completed deliveries or receipts
  Given claims "尚未定稿的副本已发给画室", "待审核的样张已签收", "已将未定稿的副本发给画室", and "已交付未完成的样稿"
  When buildLineageAndBridges classifies them alongside negated counterexamples ("尚未将对方的原件发给画室", "未确认的副本已发给画室")
  Then completed deliveries/receipts keep isTransfer === true while negated/unconfirmed counterexamples stay false

Scenario: Memory decision excerpts propagate exact post-redaction clipped state
  Given a >8192-char high-signal MEMORY.md line and an exact 8192-char line ending in literal "…"
  When parseMemoryMarkdown and causal() render both decisionNodes
  Then excerpts[0].clipped is true only for the >8192-char line and false for the complete literal-ellipsis line
```

## 4. Dual-Track TDD Red-Green Plan (`TASK → TEST` / `C4`)

- [x] **Red**: Add failing regression tests in `tests/claims-edge-cases.test.ts` covering all 4 gaps plus Round 1 adversarial counterexamples and run `node --test tests/claims-edge-cases.test.ts`.
- [x] **Green**: Implement `src/worker/claims.ts` and `src/worker/provenance.ts` fixes (`PARSER_VERSION = 'v2.6.3'`), register Piton Task `5` (`piton/tasks/5.md` + `piton/status.md`) within `C6` bounds.
- [x] **Verify**: Run full Completion Gate (`158/158` tests) + Piton `v0.6.0` `--base origin/main` + clean-context independent review & recheck.

## 5. Untested Boundaries & Harness Impact (`C10` / `C13`)

- **Untested / Manual-Only Boundaries**: Pure TypeScript parser change (`0` CSS/Three.js DOM edits); `evidence.ts` HTML output is asserted directly via `causal()`.
- **Harness Evolution Check**: Retires duplicate `PERMISSION_RELEASE_RE` / `EXECUTED_TRANSFER_RE` regex drift between `provenance.ts` and `claims.ts`.
