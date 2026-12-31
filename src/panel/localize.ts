import type { BoundaryCardConfig, BotSnapshot, IslandSnapshot } from '../protocol.ts';
import type { UiLang } from './i18n.ts';
import {
  localizeConfigWarning,
  localizeScheduleLabel,
  localizeSignalWarning,
  localizeWorkerTitle,
} from './localizeWarnings.ts';

const DEMO_NAMES = new Map<string, [zh: string, en: string]>([
  ['demo-general', ['总控向导', 'Atlas']],
  ['demo-engineering', ['工程工坊', 'Forge']],
  ['demo-content', ['内容书亭', 'Quill']],
  ['demo-media', ['音画影棚', 'Reel']],
  ['demo-ops', ['运维灯塔', 'Beacon']],
]);

const EXACT_BILINGUAL: Record<string, [zh: string, en: string]> = {
  'Starter cabin · Add a SOUL.md to unlock a tailored courtyard · 新手小屋，写下 SOUL.md 解锁专属工坊': [
    '新手小屋，写下 SOUL.md 解锁专属工坊',
    'Starter cabin · Add a SOUL.md to unlock a tailored courtyard',
  ],
  'Island resident · 驻岛西高地': ['驻岛西高地', 'Island resident'],
  'Demo island resident · 示例小岛岛民': ['示例小岛岛民', 'Demo island resident'],
  'Auto-suggested overlap · Define explicit splits in ~/.orca/orcamily.json to lock boundaries.': [
    '自动识别职责交集，可在 ~/.orca/orcamily.json 中固化分工边界。',
    'Auto-suggested overlap. Define explicit splits in ~/.orca/orcamily.json to lock boundaries.',
  ],
  '每日 02:00': ['每日 02:00', 'Daily 02:00'],
  'Architecture, coding, automated tests, and build pipelines': [
    '架构、编码、测试与工程交付',
    'Architecture, coding, automated tests, and build pipelines',
  ],
  'Technical writing, docs, newsletters, and brand copy': [
    '技术写作、文档、专栏与品牌文案',
    'Technical writing, docs, newsletters, and brand copy',
  ],
  'Audio/video transcription, editing pipelines, and visual assets': [
    '音视频转写、剪辑与视觉素材',
    'Audio/video transcription, editing pipelines, and visual assets',
  ],
  'Deployments, servers, security guardrails, and scheduled checks': [
    '部署、运维、安全与巡检',
    'Deployments, servers, security guardrails, and scheduled checks',
  ],
  'Triage, research notes, cross-bot handoffs, and daily coordination': [
    '分诊、调研笔记与跨 Bot 协同',
    'Triage, research notes, cross-bot handoffs, and daily coordination',
  ],
};

const BUILT_IN_FALLBACK_BIOS = new Set([
  'Starter cabin · Add a SOUL.md to unlock a tailored courtyard · 新手小屋，写下 SOUL.md 解锁专属工坊',
  'Island resident · 驻岛西高地',
  'Demo island resident · 示例小岛岛民',
]);

function isEnglishLabelSide(value: string): boolean {
  const t = value.trim();
  if (!t || /\p{Script=Han}/u.test(t) || t === 'HEAD') return false;
  if (!/^[A-Z]/.test(t) || !/[A-Za-z]{2}/.test(t)) return false;
  return !/^\S+\/\S+$/.test(t);
}

function isChineseLabelSide(value: string): boolean {
  const t = value.trim();
  return Boolean(t) && /^[\p{Script=Han}「『“]/u.test(t) && /\p{Script=Han}/u.test(t);
}

function splitBilingualPair(text: string, sep: ' · ' | ' / ', lang: UiLang): string | null {
  const parts = text.split(sep);
  if (parts.length !== 2) return null;
  const [left, right] = parts as [string, string];
  if (isEnglishLabelSide(left) && isChineseLabelSide(right)) {
    return lang === 'zh' ? right.trim() : left.trim();
  }
  if (isChineseLabelSide(left) && isEnglishLabelSide(right)) {
    return lang === 'zh' ? left.trim() : right.trim();
  }
  return null;
}

/**
 * Selects the active language side from Orcamily's built-in `"English · 中文"` or `"English / 中文"`
 * labels (and `×` boundary composites) without splitting single-language user prose, git branch
 * counts (`feat/x · 2 个改动`), or brand-prefixed names (`Anam 观测塔`).
 */
export function pickLangText(text: string, lang: UiLang): string {
  if (!text) return text;
  const ix = lang === 'zh' ? 0 : 1;
  if (Object.hasOwn(EXACT_BILINGUAL, text)) return EXACT_BILINGUAL[text]![ix];

  const repoMatch = /^Shared workspace\/repo \((.+)\) · 共享代码仓领地$/.exec(text);
  if (repoMatch) {
    return lang === 'zh' ? `共享代码仓领地（${repoMatch[1]}）` : `Shared workspace/repo (${repoMatch[1]})`;
  }
  const kwMatch = /^Strong domain overlap \((.+)\) · 领域关键词高度重叠$/.exec(text);
  if (kwMatch) {
    return lang === 'zh' ? `领域关键词高度重叠（${kwMatch[1]}）` : `Strong domain overlap (${kwMatch[1]})`;
  }

  if (text.includes(' × ')) {
    const operands = text.split(' × ');
    const localized = operands.map((part) => pickLangText(part, lang));
    if (localized.some((part, i) => part !== operands[i])) return localized.join(' × ');
  }

  return splitBilingualPair(text, ' · ', lang) ?? splitBilingualPair(text, ' / ', lang) ?? text;
}

function localizeLiveBio(text: string, lang: UiLang, isDemo: boolean): string {
  if (isDemo || BUILT_IN_FALLBACK_BIOS.has(text)) return pickLangText(text, lang);
  return text;
}

function localizeBotSnapshot(b: BotSnapshot, lang: UiLang, isDemo: boolean): BotSnapshot {
  const c = b.config;
  const ix = lang === 'zh' ? 0 : 1;
  const name = isDemo ? (DEMO_NAMES.get(c.id)?.[ix] ?? pickLangText(c.name, lang)) : c.name;
  return {
    ...b,
    config: {
      ...c,
      name,
      districtLabel: pickLangText(c.districtLabel, lang),
      courtyardName: pickLangText(c.courtyardName, lang),
      propLabel: pickLangText(c.propLabel, lang),
    },
    soulTagline: localizeLiveBio(b.soulTagline, lang, isDemo),
    runningWorkers: b.runningWorkers.map((w) => ({
      ...w,
      title: localizeWorkerTitle(w.title, lang),
    })),
    automations: b.automations.map((a) => ({
      ...a,
      name: isDemo ? pickLangText(a.name, lang) : a.name,
      scheduleLabel: localizeScheduleLabel(pickLangText(a.scheduleLabel, lang), lang),
    })),
    provenance: isDemo
      ? b.provenance.map((p) => ({ ...p, title: pickLangText(p.title, lang) }))
      : b.provenance,
    signalWarnings: b.signalWarnings?.map((w) => localizeSignalWarning(w, lang)),
  };
}

function localizeBoundaryCard(c: BoundaryCardConfig, lang: UiLang, isDemo: boolean): BoundaryCardConfig {
  return {
    ...c,
    title: pickLangText(c.title, lang),
    sharedAspect: pickLangText(c.sharedAspect, lang),
    conclusion: pickLangText(c.conclusion, lang),
    splits: c.splits.map((p) => ({
      ...p,
      botName: isDemo ? pickLangText(p.botName, lang) : p.botName,
      focus: isDemo ? pickLangText(p.focus, lang) : localizeLiveBio(p.focus, lang, false),
    })),
  };
}

export function displaySnapshot(s: IslandSnapshot, lang: UiLang): IslandSnapshot {
  const isDemo = s.sourceMode === 'demo';
  return {
    ...s,
    islandName: s.islandName ? pickLangText(s.islandName, lang) : s.islandName,
    signalWarnings: s.signalWarnings?.map((w) => localizeSignalWarning(w, lang)),
    configWarnings: s.configWarnings?.map((w) => localizeConfigWarning(w, lang)),
    tags: s.tags.map((t) => ({
      ...t,
      label: pickLangText(t.label, lang),
      shortDesc: pickLangText(t.shortDesc, lang),
    })),
    bots: s.bots.map((b) => localizeBotSnapshot(b, lang, isDemo)),
    boundaryCards: s.boundaryCards.map((c) => localizeBoundaryCard(c, lang, isDemo)),
    bridges: isDemo
      ? s.bridges.map((b) => ({ ...b, title: pickLangText(b.title, lang) }))
      : s.bridges,
  };
}
