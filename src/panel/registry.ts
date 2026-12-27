import type { IslandSnapshot, LineageBridge } from '../protocol.ts';
import type { navigation } from './hudModel.ts';
import type { Key, Strings } from './i18n.ts';
import { ICONS as I } from './icons.ts';

type Rules = ReturnType<typeof navigation>;
export interface IslandModeDefinition {
  id: string;
  order: number;
  labelKey: Key;
  hint: Key;
  unavailable?: Key;
  icon?: keyof typeof I;
  showIcon?: boolean;
  isAvailable: (rules: Rules) => boolean;
  // Called on entry and data/language changes. Return cleanup for replacement or exit.
  renderBar?: (host: HTMLElement, snapshot: IslandSnapshot, ui: Strings) => void | (() => void);
}

const modes = [
  {
    id: 'overview',
    order: 10,
    labelKey: 'overview',
    hint: 'reset',
    icon: 'overview',
    isAvailable: () => true,
  },
  {
    id: 'lens',
    order: 20,
    labelKey: 'lens',
    hint: 'lensHint',
    unavailable: 'noLens',
    icon: 'lens',
    isAvailable: (r) => r.hasLens,
  },
  {
    id: 'lineage',
    order: 30,
    labelKey: 'lineage',
    hint: 'lineageHint',
    unavailable: 'noLineage',
    icon: 'lineage',
    isAvailable: (r) => r.hasLineage,
  },
] as const satisfies readonly IslandModeDefinition[];

export type IslandViewMode = (typeof modes)[number]['id'];
export function dockModes(rules: Rules, definitions: readonly IslandModeDefinition[] = modes) {
  return definitions
    .map((def) => ({
      ...def,
      enabled: def.isAvailable(rules),
      showIcon: def.showIcon ?? false,
    }))
    .filter((def) => def.enabled || def.unavailable)
    .sort((a, b) => a.order - b.order);
}

export interface EventKindSpec {
  id: string;
  labelKey: Key;
  stampColorToken: 'pine' | 'clay' | 'lake' | 'amber' | 'stone';
  badgeIcon: keyof typeof I;
  summaryLayout: 'transfer' | 'mention';
}

const kinds = [
  {
    id: 'handoff',
    labelKey: 'handoff',
    stampColorToken: 'pine',
    badgeIcon: 'handoff',
    summaryLayout: 'transfer',
  },
  {
    id: 'merge',
    labelKey: 'merge',
    stampColorToken: 'clay',
    badgeIcon: 'merge',
    summaryLayout: 'transfer',
  },
  {
    id: 'split',
    labelKey: 'branchOff',
    stampColorToken: 'amber',
    badgeIcon: 'fork',
    summaryLayout: 'transfer',
  },
  {
    id: 'mention',
    labelKey: 'mention',
    stampColorToken: 'lake',
    badgeIcon: 'mention',
    summaryLayout: 'mention',
  },
  {
    id: 'milestone',
    labelKey: 'milestone',
    stampColorToken: 'stone',
    badgeIcon: 'island',
    summaryLayout: 'transfer',
  },
  {
    id: 'decision',
    labelKey: 'decision',
    stampColorToken: 'stone',
    badgeIcon: 'check',
    summaryLayout: 'transfer',
  },
] satisfies EventKindSpec[];

export function eventKind(id?: string): EventKindSpec {
  return kinds.find((k) => k.id === id) ?? kinds[0];
}

export function bridgeKind(b: LineageBridge, snapshot: IslandSnapshot) {
  if (b.kind === 'mention') return eventKind('mention');
  if (b.storyKind) return eventKind(b.storyKind);
  const node = snapshot.bots
    .find((bot) => bot.config.id === b.toBotId)
    ?.provenance.find((n) => n.id === b.provenanceNodeId);
  return eventKind(node?.kind);
}
