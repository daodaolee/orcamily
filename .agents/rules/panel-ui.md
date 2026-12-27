---
description: Orca host DOM type limits, 3-tier iframe clipboard copy, and chamfered HUD states
globs: ["src/panel/**/*.ts", "src/panel/**/*.css"]
alwaysApply: false
---

# Panel UI & Faceted HUD Rules

Purpose: Prevent host `TS2488` DOM errors, sandboxed iframe clipboard failures, and chamfered HUD bleed under `src/panel/`.

- **No `DOM.Iterable` (`TS2488`)**: Wrap `NodeListOf`, `HTMLCollection`, and `DOMTokenList` in `Array.from(...)` before iterating or spreading (`lib: ["ES2022", "DOM"]`).
- **3-tier clipboard**: Route every copy button through `copyTextSafe` (`navigator.clipboard` → offscreen `textarea` + `execCommand('copy')` → `island.copy` worker bridge); omit local shell/path copy actions in `Demo` mode.
- **Chamfered tactile states**: Clip hover/focus inside chamfered polygons; keep still-hover (`hover === rest`, `0px`), drop active press `2px` in `55ms` with `180ms` spring-back, and honor `prefers-reduced-motion`.
- **Viewport & theme floor**: Preserve `0` horizontal overflow down to `320px` and verified Day/Night paper-and-stone contrast.
- **References**: [AGENTS.md](../../AGENTS.md), [DESIGN.md](../../DESIGN.md), [docs/EXTENSIBILITY.md](../../docs/EXTENSIBILITY.md), [web-basics.md](../../piton/profiles/web-basics.md), [motion.md](../../piton/profiles/motion.md).
