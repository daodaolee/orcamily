import { READABLE_LIMIT, type EvidenceRef, type LineageBridge, type ProvenanceNode, type SourceExcerpt } from '../../protocol.ts';
import type { Strings } from '../i18n.ts';
import { ICONS as I } from '../icons.ts';
import { esc } from './paper.ts';

type RecordData = LineageBridge | ProvenanceNode;
interface Slip {
  ref: EvidenceRef;
  excerpt?: SourceExcerpt;
}

export function pairEvidence(record: Pick<RecordData, 'evidence' | 'excerpts'>): Slip[] {
  const unused = new Set(record.excerpts);
  const slips = record.evidence.map((ref) => {
    if (ref.kind !== 'file') return { ref };
    const excerpt = Array.from(unused).find(
      (x) =>
        (x.citedLine !== undefined || x.verification !== 'moved') &&
        ref.copyText === x.filePath + ':' + (x.citedLine ?? x.startLine)
    );
    if (excerpt) unused.delete(excerpt);
    return { ref, excerpt };
  });
  // Legacy snapshots may have a quote but no provable original citation.
  for (const excerpt of unused) {
    const path = excerpt.filePath;
    const label = path.split(/[\\/]/).slice(-2).join('/') + ':' + excerpt.startLine;
    slips.push({ ref: { kind: 'file', label, copyText: path + ':' + excerpt.startLine }, excerpt });
  }
  return slips;
}

const labels: Record<EvidenceRef['kind'], (ref: EvidenceRef) => string> = {
  file: (r) => r.label || r.copyText,
  item: (r) => r.label || r.copyText,
  predecessor: (r) => r.label || r.copyText,
  commit: (r) => (/^commit\b/i.test(r.label) ? r.label : 'commit ' + (r.label || r.copyText)),
};


function limited(value: string, { t }: Strings, clipped?: boolean) {
  const cut = clipped ?? (value.endsWith('…') && Array.from(value).length >= READABLE_LIMIT);
  return cut
    ? `<small class="notice">${t('clipped')}</small>` : '';
}

export function readable(value: string, ui: Strings, max = 100, clipped?: boolean) {
  const chars = Array.from(value);
  if (chars.length <= max) return `<div class="prose">${esc(value)}${clipped ? limited(value, ui, true) : ''}</div>`;
  return `<div class="prose"><span>${esc(chars.slice(0, max).join('').trimEnd())}…</span>
    <span hidden>${esc(value)}${limited(value, ui, clipped)}</span>
    <button data-read aria-expanded="false">${ui.t('seeMore')}${I.down}</button></div>`;
}

export function evidenceSlip({ ref, excerpt: x }: Slip, ui: Strings) {
  const { t } = ui;
  const value = esc(ref.copyText);
  const label = esc(Object.hasOwn(labels, ref.kind) ? labels[ref.kind](ref) : ref.label || ref.copyText);
  const status = x?.verification ?? 'indexed';
  const face = `<bdi>${label}</bdi><span class="proof ${status}">${t(status)}</span>`;
  const range = x && x.startLine !== x.endLine ? '–' + x.endLine : '';
  const location = x?.filePath.split(/[\\/]/).pop() || '';
  const body = x?.excerpt
    ? `<details class="raw" data-cite="${value}">
    <summary aria-label="${t(status === 'lineOnly' ? 'cited' : 'excerpt')} · ${label} · ${t(status)}">${face}</summary>
    <div class="rubbing"><code title="${esc(x.filePath)}">${esc(location)}:<span>${x.startLine}${range}</span></code><pre>${esc(x.excerpt)}</pre>${limited(x.excerpt, ui, x.clipped)}</div>
    </details>`
    : `<div class="reference">${face}</div>`;
  const copy = value
    ? `<button class="copy" data-copy="${value}" title="${value}" aria-label="${t('copy')} · ${label}">
    <span>${I.copy}</span><span class="feedback"></span></button><code class="preview" hidden>${value}</code>`
    : '';
  return `<div class="slip">${body}${copy}</div>`;
}

const beatIcons = { before: I.beatBefore, why: I.beatWhy, after: I.beatAfter } as const;

export function storyBeatRail(n: RecordData, ui: Strings, fold = false) {
  const { t } = ui;
  const beats = (['before', 'why', 'after'] as const).map((key, i) => {
    const meta = n[`${key}Meta`];
    const value = (meta?.text ?? n[key])?.trim();
    if (!value) return '';
    const source = meta?.source ?? 'unmarked';
    const mention = n.kind === 'mention' && key === 'after';
    const title = mention ? 'textOnly' : key;
    const ink = mention ? 'lake' : (['stone', 'amber', 'pine'] as const)[i];
    const glyph = mention ? I.beatMention : beatIcons[key];
    return `<li data-ink="${ink}"><h4><span class="beat-title">${glyph}${t(title)}</span><small class="badge ${source}">${t(source)}</small></h4>
      ${readable(value, ui, 100, meta?.clipped)}</li>`;
  });
  if (!fold) return beats.some(Boolean) ? `<ol class="beats">${beats.join('')}</ol>` : '';
  const prior = beats.slice(0, 2).join('');
  const context = prior ? `<details class="context"><summary>${I.beatWhy}${t('background')}</summary><ol class="beats">${prior}</ol></details>` : '';
  return (beats[2] ? `<ol class="beats">${beats[2]}</ol>` : '') + context;
}

export function causal(n: RecordData, ui: Strings, fold = false) {
  const slips = pairEvidence(n).map(s => evidenceSlip(s, ui)).join('');
  const raw = !n.excerpts?.some(x => x.excerpt && x.verification !== 'lineOnly') && n.rawRef
    ? `<details class="raw"><summary>${ui.t('raw')}</summary><pre>${esc(n.rawRef)}</pre>${limited(n.rawRef, ui)}</details>` : '';
  const title = `<span class="beat-title">${I.beatSource}${ui.t('source')}</span>`;
  const sources = !slips && !raw ? `<small>${ui.t('noSource')}</small>` : fold
    ? `<details class="sources"><summary>${title}${I.down}</summary>${slips}${raw}</details>`
    : `<div class="sources"><h4>${title}</h4>${slips}${raw}</div>`;
  return storyBeatRail(n, ui, fold) + sources;
}
