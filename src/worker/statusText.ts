import type { IslandSnapshot } from '../protocol.ts';

export type WorkerLang = 'zh' | 'en';

export function normalizeWorkerLang(value: unknown, fallback: WorkerLang = 'zh'): WorkerLang {
  if (value === 'en' || value === 'zh') return value;
  return fallback;
}

export function isAutomatedTestEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.NODE_TEST_CONTEXT) || env.ORCA_PLUGIN_TEST === '1';
}

export function formatStatusBarPayload(
  snapshot: IslandSnapshot,
  lang: WorkerLang
): {
  id: 'orcamily-status';
  text: string;
  tone: 'warning' | 'accent' | 'neutral';
  tooltip: string;
} {
  const busyTotal = snapshot.workingBotCount + snapshot.attentionBotCount;
  const tone = snapshot.attentionBotCount > 0 ? 'warning' : busyTotal > 0 ? 'accent' : 'neutral';
  const modeTag = snapshot.sourceMode === 'demo' ? ' [Demo]' : '';

  if (lang === 'en') {
    const suffix =
      snapshot.signalQuality === 'unavailable'
        ? ' · Offline'
        : snapshot.signalQuality === 'partial'
          ? ' · Partial'
          : '';
    const text =
      snapshot.attentionBotCount > 0
        ? `Orcamily${modeTag} · ${snapshot.activeBotCount} (${snapshot.attentionBotCount} waiting)${suffix}`
        : snapshot.workingBotCount > 0
          ? `Orcamily${modeTag} · ${snapshot.activeBotCount} (${snapshot.workingBotCount} working)${suffix}`
          : `Orcamily${modeTag} · ${snapshot.activeBotCount}${suffix}`;
    const note =
      snapshot.signalQuality === 'partial'
        ? ' (partial signal)'
        : snapshot.signalQuality === 'unavailable'
          ? ' (live signal unavailable)'
          : '';
    return {
      id: 'orcamily-status',
      text,
      tone,
      tooltip: `Orcamily Island${modeTag}: ${snapshot.activeBotCount} active · ${snapshot.workingBotCount} working · ${snapshot.scheduledBotCount} scheduled${note}`,
    };
  }

  const degradedSuffix =
    snapshot.signalQuality === 'unavailable'
      ? ' · 离线'
      : snapshot.signalQuality === 'partial'
        ? ' · 状态不全'
        : '';
  const text =
    snapshot.attentionBotCount > 0
      ? `Orcamily${modeTag} · ${snapshot.activeBotCount} (${snapshot.attentionBotCount} 位岛民在等)${degradedSuffix}`
      : snapshot.workingBotCount > 0
        ? `Orcamily${modeTag} · ${snapshot.activeBotCount} (${snapshot.workingBotCount} 位忙碌)${degradedSuffix}`
        : `Orcamily${modeTag} · ${snapshot.activeBotCount}${degradedSuffix}`;
  const qualityNote =
    snapshot.signalQuality === 'partial'
      ? '（部分信号缺省）'
      : snapshot.signalQuality === 'unavailable'
        ? '（实时信号暂不可用）'
        : '';
  return {
    id: 'orcamily-status',
    text,
    tone,
    tooltip: `Orcamily 小岛${modeTag}：${snapshot.activeBotCount} 位活跃岛民 · ${snapshot.workingBotCount} 忙活 · ${snapshot.scheduledBotCount} 巡航${qualityNote}`,
  };
}

export function formatOpenCommandReply(snapshot: IslandSnapshot, lang: WorkerLang): string {
  if (lang === 'en') {
    return `Orcamily Island refreshed (${snapshot.activeBotCount} residents · ${snapshot.workingBotCount} working · ${snapshot.totalMilestones} milestones) — open the Orcamily icon in the sidebar to view the 3D island.`;
  }
  return `Orcamily 小岛已刷新（${snapshot.activeBotCount} 位岛民 · ${snapshot.workingBotCount} 处忙活 · ${snapshot.totalMilestones} 座里程碑）— 请在右侧边栏点击 Orcamily 图标查看 3D 小岛。`;
}
