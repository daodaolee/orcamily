# Security Policy

Orcamily is designed as a **strictly local, read-only observability plugin** for Orca. It never transmits user data over the network and never mutates user bot definitions or memory files.

## Security Architecture & Guarantees

### 1. Least-Privilege Orca Capabilities

`orca-plugin.json` declares only four minimal capabilities:

- `storage:own` — caches computed disk digests inside Orca's plugin-scoped storage (`orcamily.diskDigest.v3`).
- `workspace:read` — reads active workspace and branch metadata from the Orca host.
- `agent:read` — reads active agent/worker status from the Orca host.
- `automation:read` — reads scheduled automation metadata from the Orca host.

Orcamily does not request write capabilities, shell-execution permissions, or network permissions.

### 2. Read-Only Local Design

- Orcamily **never writes to, overwrites, or deletes** `~/.orca/bots/*/SOUL.md`, `MEMORY.md`, `AGENTS.md`, `CLAUDE.md`, `bot.json`, or any user Git repository files.
- The only configuration file intended for user-controlled customization is `~/.orca/orcamily.json`, which is created or updated only with explicit user approval.
- Task focus actions (`island.navigate`) invoke the local Orca CLI strictly via fixed argument arrays (`execFile`, `shell: false`, `--environment local`, `3800ms` timeout) to focus a verified local Bot chat, terminal pane, or structured-Worker workspace matching render-time `expectedItemUid` / `expectedDispatchId` bindings — never executing arbitrary shell input, starting tasks, or sending messages.

Local item previews use redacted titles, questions, decision prompts and descriptions. The field book can expose up to 8,192 code points per collected text field. Truncated fields are marked. It does not fetch item conversations or attachments. A source line without a matching quote or anchor is identified separately from verified text.

### 3. Zero Outbound Network

- The panel (`dist/panel/index.html`) bundles Three.js (`vendor-three.js`), CSS, and all 3D GLB assets locally.
- There are no external CDN scripts, remote fonts, analytics beacons, or outbound HTTP requests anywhere in the worker or panel.

### 4. Filesystem Confinement & Bounded Reads

All local Markdown reads in `src/worker/provenance.ts` pass through `readBoundedSafeFile`:

- **Canonical root confinement:** Paths are resolved via `fs.realpath` and verified against `resolveAllowedReadRoots` to prevent symlink escapes outside configured bot/workspace roots.
- **Regular-file check:** FIFOs, sockets, directories, and special devices are rejected.
- **Sensitive path denylist:** Paths matching `.ssh/`, `.config/ai-keys/`, `.env*`, `keys.env`, or key/certificate extensions (`.pem`, `.key`, `.p12`, `.pfx`) are unconditionally blocked.
- **Bounded read cap:** Reads are capped at `192 KiB` (`196,608` bytes) per file and sliced cleanly on UTF-8 and newline boundaries.

### 5. Deterministic Secret Redaction

Before any text excerpt, milestone title, provenance node, lineage bridge, or workspace reference leaves the worker (`redactSecrets` in `src/protocol.ts` and `sanitizeSnapshot` in `src/worker/provenance.ts`), Orcamily scrubs common secret patterns:

- Vendor token prefixes (`sk-*`, `AIza*`, `gh[pousr]_*`, `github_pat_*`, `xox*-*`, `glpat-*`, `hf_*`, `AQ.Ab8R*`, and three-segment JWTs).
- `Authorization: Bearer <token>` headers.
- Quoted JSON secret fields (`password`, `passwd`, `pwd`, `token`, `apiKey`, `access_token`, `refresh_token`, `auth_token`, `client_secret`, `private_key`, `secret`).
- Uppercase `*_API_KEY=`, `*_TOKEN=`, `*_SECRET=`, and `*_PASSWORD=` environment variable assignments.
- Generic `key=`, `token=`, `secret=`, and `password=` key-value pairs.

---

## Supported Versions

| Version | Security Updates |
| --- | --- |
| `1.x` (latest `main`) | Supported |

---

## Responsible Disclosure

If you discover a security vulnerability (such as a secret-redaction bypass, path-confinement bypass, or privilege escalation):

1. **Do not open a public GitHub issue.**
2. Report the finding privately using **GitHub Security Advisories** ("Report a vulnerability" under the repository's **Security** tab).
3. Include a concise description, reproduction steps, affected files/versions, and any suggested mitigation.

Maintainers aim to acknowledge private reports within **72 hours** and coordinate a fix before public disclosure.
