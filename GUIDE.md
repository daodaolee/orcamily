# Orcamily Agent-Native Onboarding Guide

**English** | [简体中文](./GUIDE.zh-CN.md)

> **Audience:** This document is a 4-step, strictly read-only Standard Operating Procedure (SOP) written to be read and executed directly by **a new user's own Orca Agent** when onboarding Orcamily to their local Orca installation.

---

## Hard Guardrails (Non-Negotiable)

Before executing any step below, the Agent **MUST** observe every guardrail:

1. **Strictly Read-Only on User Bot Files:** NEVER write to, overwrite, edit, or delete `~/.orca/bots/*/SOUL.md`, `MEMORY.md`, `AGENTS.md`, `CLAUDE.md`, or `bot.json`. Any `SOUL.md` improvement must be presented only as optional copy-paste text in chat.
2. **Two Mandatory User Approval Gates:**
   - **Gate 1 (end of Step 3):** Stop and wait for explicit user approval before writing `~/.orca/orcamily.json`.
   - **Gate 2 (middle of Step 4):** Stop and wait for explicit user approval of the printed plugin permission summary and fingerprint before running `orca plugin dev load ... --approve <fingerprint>`. Never self-approve plugin permissions.
3. **Zero Secret Leakage:** Never copy API keys, tokens, passwords, `.env` values, or private personal excerpts into `~/.orca/orcamily.json` or chat output.
4. **Zero Outbound Network:** Perform all discovery, classification, and schema validation locally. Do not upload bot profiles or memory files to external endpoints.

---

## Step 1 — Read-Only Local Discovery

Gather the user's current Orca setup using read-only commands and bounded file reads:

1. List active bots and registered repositories:
   ```sh
   orca bot list --json
   orca repo list --json
   ```
   *(If `--json` is unavailable in an older CLI version, run `orca bot list` and `orca repo list` and parse plain text.)*
2. For each active bot directory under `~/.orca/bots/<bot-id>/`, read **only** `SOUL.md` and `MEMORY.md` (read-only; skip missing files gracefully; never follow symlinks outside `~/.orca/bots`; never read `.env`, `*.key`, or credential files).
3. Read `config/orcamily.schema.json` from the cloned Orcamily repository so you know the exact required fields, types, and constraints before drafting configuration.

Do not modify any file during Step 1.

---

## Step 2 — Archetype Classification & Overlap Analysis

Classify every active bot into exactly one of the **5 canonical archetypes**:

| Archetype | Typical Responsibilities |
| --- | --- |
| `engineering` | Software development, debugging, architecture, refactoring, tests, CI/CD, repo maintenance |
| `content` | Long-form writing, newsletters, documentation, editorial workflows, knowledge curation, social copy |
| `media` | Audio/video processing, image generation, visual/brand design, 3D modeling, creative production |
| `ops` | System administration, cloud/host management, scheduled automations, monitoring, triage/routing |
| `general` | General advisor, research, daily assistant, cross-domain coordination, miscellaneous |

While classifying:

1. Assign each bot concise capability tags and list its bound local repositories (derived from `orca repo list` and read-only `SOUL.md` / `MEMORY.md` cues).
2. **Flag suspected capability overlaps:** Identify any two or more bots whose stated responsibilities, capability tags, or bound repositories materially intersect without a clear handoff boundary.
3. For each flagged overlap, note:
   - Which bots overlap and on what shared capability.
   - A concise suggested split or handoff boundary for the user to confirm.

---

## Step 3 — Present Draft Table & Optional 3-Line `SOUL.md` Suggestions (Approval Gate 1)

Present your findings to the user in chat **without writing any files yet**.

### Required Output Structure

1. **Draft Resident Mapping Table:**

   | Bot ID | Display Name | Archetype | Capability Tags | Bound Repos | Suspected Overlap / Notes |
   | --- | --- | --- | --- | --- | --- |
   | `<bot-id>` | `<name>` | `engineering \| content \| media \| ops \| general` | `<tags>` | `<repos or none>` | `<overlap flag or clean>` |

2. **Flagged Overlap Summary (if any):** Briefly list each overlapping pair/group and the proposed boundary distinction.

3. **Optional 3-Line Minimal `SOUL.md` Suggestions (Read-Only):**
   Only for bots with a missing/unclear `SOUL.md` or a flagged overlap, offer a compact 3-line suggestion the user may copy manually if they choose:
   ```markdown
   - Role: <one-sentence core responsibility>
   - Owns: <explicit tasks, outputs, or repositories>
   - Boundary: <what stays out of scope and which bot handles handoffs>
   ```
   Explicitly reassure the user: **"No `SOUL.md` or `MEMORY.md` files have been modified."**

4. **Pause for Approval:** Ask the user to confirm or adjust the archetype assignments, display names, and overlap boundaries, and ask for explicit permission to write `~/.orca/orcamily.json`.

**STOP HERE until the user replies with approval.**

---

## Step 4 — Write Validated Config & Two-Phase Plugin Load (Approval Gate 2)

Execute Step 4 **only after** the user approves the Step 3 draft.

### 4.1 Write and Validate `~/.orca/orcamily.json`

1. Write `~/.orca/orcamily.json` incorporating any user edits from Step 3 and conforming strictly to `config/orcamily.schema.json`.
   - Omit `avatar` (or set `null`) unless the user requested a custom image path: Orcamily automatically follows Orca's live `~/.orca/bots/<bot-id>/avatar.*` (`png`/`jpg`/`jpeg`/`webp`/`gif` up to 4 MiB, auto-resized and cached).
   - Keep `~/.orca/orcamily.json` as a regular file inside `~/.orca/` (not an external symlink), and list the parent directory in `allowedRoots` if a custom `lineagePath` resides outside `~/.orca/` or bound bot repositories.
2. Validate `~/.orca/orcamily.json` against `config/orcamily.schema.json`:
   - Verify valid JSON syntax.
   - Verify every required schema field is present and every bot's archetype is strictly one of `engineering | content | media | ops | general`.
   - Verify no secrets, tokens, or unrequested edits were introduced.
   - If the repository ships a schema validation script or test helper, run it against `~/.orca/orcamily.json`.

### 4.2 Build Plugin (If Needed)

If `dist/panel/index.html` is not yet built in `<path-to-orcamily>`, run:

```sh
npm run build
```

### 4.3 Phase 1 Load — Show Permission Fingerprint (NO `--approve`)

Run the dev loader **without** `--approve`:

```sh
orca plugin dev load <path-to-orcamily> --json
```

Show the user:
- The exact approval `<fingerprint>` printed by Orca.
- Confirmation that `orca-plugin.json` requests only the 4 declared least-privilege capabilities:
  - `storage:own`
  - `workspace:read`
  - `agent:read`
  - `automation:read`

**STOP HERE and wait for the user's explicit confirmation before running `--approve`.**

### 4.4 Phase 2 Load — Approve & Open Island Panel

Only after the user explicitly approves the fingerprint, run:

```sh
orca plugin dev load <path-to-orcamily> --approve <fingerprint> --json
orca plugin open local.orcamily --panel island --json
```

Confirm to the user that the island is open (and note they can reopen it anytime via the Command Palette entry **`Orcamily: 打开小岛`** / `orcamily.open`).

---

## Updating or Reverting Later

- **After adding or retiring bots:** Re-run Steps 1–4; the SOP will re-inspect read-only and update `~/.orca/orcamily.json` only after your confirmation.
- **To reset local customization:** Remove `~/.orca/orcamily.json`.
- **To unload the dev plugin:** Run `orca plugin dev unload local.orcamily --json` (or disable it in Orca's plugin manager).
