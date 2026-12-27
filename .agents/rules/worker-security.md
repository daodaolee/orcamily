---
description: Confined 192 KiB read-only file I/O, strict JSON redaction, and handoff vs policy guards
globs: ["src/worker.ts", "src/worker/**/*.ts", "src/protocol.ts"]
alwaysApply: false
---

# Worker Security & Protocol Boundary Rules

Purpose: Enforce confined read-only disk reads, strict JSON redaction, and transfer vs policy invariants across `src/worker*` and `src/protocol.ts`.

- **Confined read-only I/O**: Route all disk reads (`SOUL.md`, `MEMORY.md`, `lineagePath`, `~/.orca/orcamily.json`) through `readBoundedSafeFile` / `readConfinedTextFile` (`fs.realpath`, `isFile()`, denylist, `≤ 192 KiB`); keep `~/.orca/bots/*` strictly read-only.
- **Strict IPC boundary**: Pass every `IslandSnapshot` and RPC response through `toStrictJson` (zero `undefined`, `NaN`, `Map`, `Set`, or class instances) and `redactSecrets`.
- **Policy vs transfer**: Filter governance/permission-release records via `isPermissionReleaseOnlyHandoff` and `isTransfer` so only verified inter-bot transfers draw 3D bridges.
- **Safe clipboard fallback**: Pipe `island.copy` text over stdin with `shell: false`; never execute copied commands or paths.
- **References**: [AGENTS.md](../../AGENTS.md), [SECURITY.md](../../SECURITY.md), [openspec/project.md](../../openspec/project.md), [nodejs.md](../../piton/profiles/nodejs.md).
