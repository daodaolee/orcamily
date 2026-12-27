import type { BotSnapshot, BoundaryCardConfig, IslandSnapshot, LineageBridge } from '../../protocol.ts';
import type { Strings } from '../i18n.ts';
import { ICONS as I } from '../icons.ts';
import { bridgeKind, type EventKindSpec } from '../registry.ts';
import { causal, readable } from './evidence.ts';
import { avatar, esc, stampBadge } from './paper.ts';
import { art } from './relief.ts';
import { sections, type Page, type Story } from './stories.ts';

function endpoint(id: string, snapshot: IslandSnapshot, ui: Strings, retired?: string) {
  const bot = snapshot.bots.find(r => r.config.id === id);
  if (bot && !retired) {
    return `<button class="endpoint" data-bot="${esc(id)}">${avatar(bot)}<bdi>${esc(bot.config.name)}</bdi></button>`;
  }
  const alias = retired?.match(/^([^()（）\s]+)\s*[（(]([^()（）]+)[）)]$/);
  const name = alias?.[2] || retired || id;
  const note = retired ? [ui.t('predecessor'), alias?.[1]].filter(Boolean).join(' · ') : '';
  return `<div class="endpoint"><i class="stele-mark"></i><div>${note ? `<small>${esc(note)}</small>` : ''}<bdi>${esc(name)}</bdi></div></div>`;
}

export function journeyStrip(b: LineageBridge, spec: EventKindSpec, s: IslandSnapshot, ui: Strings, mapped = true) {
  const historical = b.historicalPredecessor?.label || b.fromHistoricalLabel;
  const link = spec.summaryLayout === 'mention' ? `<span class="route">${art.chat}${ui.t('mentions')}</span>`
    : mapped ? `<button class="route" data-replay aria-label="${ui.t('replay')}" title="${ui.t('replay')}">${art.plane}</button>`
    : `<span class="route">${art.plane}</span>`;
  return `<div class="journey" data-ink="${spec.stampColorToken}">
    ${endpoint(b.fromBotId, s, ui, historical)}${link}${endpoint(b.toBotId, s, ui)}</div>`;
}

function lineageCard(b: LineageBridge, s: IslandSnapshot, ui: Strings, mapped: boolean, _count = 1, resident = false) {
  const spec = bridgeKind(b, s);
  return {
    heading: `${stampBadge(spec, ui)}<time>${esc(b.date)}</time>`,
    body: `${journeyStrip(b, spec, s, ui, mapped)}
      ${!mapped && !resident && b.kind !== 'mention' ? `<small>${ui.t('unmapped')}</small>` : ''}
      ${causal(b, ui, true)}`,
  };
}

export function storyTitle(story: Story, s: IslandSnapshot, ui: Strings) {
  const n = story.entry;
  if (n.kind !== 'mention') return n.title || n.summary || ui.t(story.kind.labelKey);
  const name = (id: string) => s.bots.find(b => b.config.id === id)?.config.name || id;
  return `${name(n.fromBotId)} ${ui.t('mentions')} ${name(n.toBotId)}`;
}

export function storyBody(story: Story, s: IslandSnapshot, ui: Strings, mapped: boolean, resident = false) {
  const n = story.entry;
  if ('fromBotId' in n && story.section !== 'journal') {
    return lineageCard(n, s, ui, mapped && !resident, 1, resident).body;
  }
  const people = resident ? '' : story.people.map(id => endpoint(id, s, ui)).join('');
  return (people ? `<div class="authors">${people}</div>` : '') + causal(n, ui, true);
}

export function eventBook(page: Page, s: IslandSnapshot, ui: Strings, mapped: boolean, choosing: boolean) {
  const { t } = ui;
  const current = page.current;
  if (!current) return '';
  const tabs = sections.map(key => {
    const count = page.today.filter(e => e.section === key).length;
    const icon = { transfer: art.plane, reference: art.chat, journal: art.book }[key];
    const active = key === current.section;
    return `<button role="tab" aria-controls="story-page" id="mark-${key}" data-section="${key}" tabindex="${active ? 0 : -1}"
      aria-selected="${active}" ${count ? '' : 'disabled'}>${icon}${t(key)}<small>${count}</small></button>`;
  }).join('');
  const more = page.entries.length > 1;
  const options = choosing ? page.entries.map(e =>
    `<button class="story-option" data-event="${esc(e.id)}" aria-pressed="${e.id === current.id}">
      ${I[e.kind.badgeIcon]}<span>${esc(storyTitle(e, s, ui))}${e.section === 'reference' ? `<small>${esc(e.entry.summary)}</small>` : ''}</span>
      ${e.id === current.id ? I.check : I.right}</button>`).join('') : '';
  const headline = current.section === 'reference' ? '' : `<div class="story-title">${readable(storyTitle(current, s, ui), ui, 50)}</div>`;
  return `<div class="marks" role="tablist" aria-orientation="vertical" aria-label="${t('types')}">${tabs}</div>
    <div class="page" id="story-page" role="tabpanel" aria-labelledby="mark-${current.section}">
    <div class="page-head"><time>${page.date || t('undated')}</time>${current.section === 'reference' ? '' : stampBadge(current.kind, ui)}
    ${more ? `<button data-index aria-expanded="${choosing}" title="${t('choose')}" aria-label="${t('choose')} · ${ui.records(page.entries.length)}">${I.guide}${ui.records(page.entries.length)}${I.down}</button>` : ''}
    <button data-read-page aria-label="${t('expand')}" aria-expanded="false">${I.down}</button><button data-close aria-label="${t('close')}">${I.close}</button></div>
    <div class="paper-scroll" tabindex="0">${options || headline + storyBody(current, s, ui, mapped)}</div></div>`;
}

function lensCard(
  c: BoundaryCardConfig,
  byId: (id: string) => BotSnapshot | undefined,
  tagName: (id: string) => string,
  { t }: Strings
) {
  const split = c.splits.map((p) => {
    const b = byId(p.botId);
    const name = esc(b?.config.name || p.botName);
    return { name, focus: esc(p.focus) };
  });
  const heading =
    !c.title || c.title === c.splits.map((p) => p.botName).join(' × ')
      ? esc(tagName(c.tag)) + t('roles')
      : esc(c.title);
  const body = `<p>${esc(c.conclusion)}</p>
    <details><summary>${t('split')}</summary>${esc(c.sharedAspect)}
    ${split.map(({ name, focus }) => `<p><strong>${name}</strong> · ${focus}</p>`).join('')}</details>`;
  return { heading, body };
}

export const cardRenderers = { lens: lensCard, lineage: lineageCard };
