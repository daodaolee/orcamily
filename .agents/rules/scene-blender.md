---
description: Three.js WebGL scene lifecycle, <1 MiB GLB asset budgets, neutral spire mapping, and 0-draw idle pacing
globs: ["src/panel/scene/**/*.ts", "blender/**/*.py"]
alwaysApply: false
---

# Three.js Scene & Blender Asset Rules

Purpose: Guard `< 1 MiB` GLB budgets, Z-fighting offsets, single-clock Three.js lifecycle, and `0`-draw paused behavior across `src/panel/scene/` and `blender/`.

- **Asset & ID hygiene**: Keep every `.glb` `< 1 MiB` (package `< 50 MiB`) and map neutral `observatory-spire` model keys exclusively inside `src/panel/scene/assets.ts`.
- **Zero coplanar Z-fighting**: Separate roof, plinth, and ground contact planes with explicit offsets and lock triangle/size bounds in `tests/scene-geometry.test.ts`.
- **Single-clock scene seams**: Attach 3D extensions through `IslandScenePlugin` (`onTick`, `dispose`) instead of extra `requestAnimationFrame` loops, and dispose replaced geometries/materials/textures.
- **Idle frame discipline**: Drop hidden or paused tabs to `0` extra WebGL draws (`60/30/0 fps` adaptive pacing).
- **References**: [AGENTS.md](../../AGENTS.md), [ASSETS-LICENSE.md](../../ASSETS-LICENSE.md), [docs/EXTENSIBILITY.md](../../docs/EXTENSIBILITY.md), [three-js.md](../../piton/profiles/three-js.md).
