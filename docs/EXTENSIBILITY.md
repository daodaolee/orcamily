# Island extensions in five steps

Work under `src/panel`. Choose the relevant column. All extensions are compiled locally with the panel.

| Step | Dock mode | Chronicle kind | Panel card | 3D toy |
| --- | --- | --- | --- | --- |
| 1. Define the input | Add a stable id to `modes` in `registry.ts`. This derives `IslandViewMode`. | Reuse an existing story id or extend `LineageBridge.storyKind` in `../protocol.ts` and populate it at collection. Keep bridge verification separate. | Give the renderer a typed record and `Strings`. See `ui/cards.ts`. | Implement `IslandScenePlugin` from `scene/plugins.ts` in a local module. |
| 2. Register | Supply order, labelKey, hint and isAvailable. An unavailable reason retains a disabled key. Icons require both icon and showIcon. | Add one entry to `kinds` with labelKey, ink, badgeIcon and summaryLayout. The story index and reader share this lookup. | Register the function in `cardRenderers`. Use the mode's renderBar host for a self-contained new panel. | Pass an instance in `plugins` to createIslandScene in `main.ts`. |
| 3. Render | Use renderBar(host, snapshot, ui) for local controls. Return a cleanup function if needed. | Supply both languages in `i18n.ts`. Use an existing SVG and paired day/night ink where possible. | Use `ui/paper.ts` for escaping, portraits and stamps. Reuse storyBeatRail and evidenceSlip from `ui/evidence.ts`. | Mount owned objects on ctx.scene. Reuse local assets. |
| 4. Handle changes | The host is cleared on exit and refreshed on language or snapshot changes. Stop timers and detach outside listeners in cleanup. | Route sections through ui/stories.ts. Only isTransfer entries may create directional geometry. Mentions always use the mention layout. Unknown ids on verified bridges fall back to handoff. | Keep event handling outside HTML. Use data attributes for actions. Only match excerpts by their own paths and citation lines. | Update on the island clock in seconds, including zero-delta syncs. Honor reducedMotion and nightMix. Dispose owned resources in reverse mount order. |
| 5. Verify | Test availability, ordering, keyboard focus and 320px width. | Check stamps, count and filters on mixed dates. | Check long labels, missing evidence, HTML escaping, both themes and languages. | Check an empty plugin list, manual advance, hidden tab and teardown. Never start another animation loop. |

The monthly path in `ui/chronicle.ts` uses the same dated stories as the resident log. Keep `bookPage` independent of scene geometry so an unmapped event remains readable. Use `storyBody` for both readers and keep the cited line distinct from a relocated excerpt. Add locally authored facets in `ui/relief.ts`. Connect new interactions to the island clock or a single user action.

Run `npm run typecheck`, `npm test` and `npm run build`. Keep DOM iteration compatible with ES2022 and DOM alone.
