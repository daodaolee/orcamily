import type { Scene } from 'three';
import type { IslandViewMode } from '../registry.ts';

type SceneState = Readonly<{ mode: IslandViewMode; nightMix: number; reducedMotion: boolean }>;

export interface IslandScenePlugin {
  mount(ctx: { scene: Scene }): void;
  update?(dt: number, state: SceneState): void;
  dispose(): void;
}

// No plugins means no frame callback or state allocation. The island owns the only clock.
export function mountScenePlugins(scene: Scene, plugins?: readonly IslandScenePlugin[]) {
  if (!plugins?.length) return;
  const mounted = [...plugins];
  for (const plugin of mounted) plugin.mount({ scene });
  return {
    update(dt: number, state: SceneState) {
      for (const plugin of mounted) plugin.update?.(dt, state);
    },
    dispose() {
      while (mounted.length) mounted.pop()!.dispose();
    },
  };
}
