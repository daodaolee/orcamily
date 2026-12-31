import { needsAttention, type BotSnapshot, type IslandSnapshot, type LiveWorkItem, type TagMeta } from '../protocol.ts';
import { type Strings } from './i18n.ts';
import { copyActions, residentState } from './hudModel.ts';
import { ICONS as I } from './icons.ts';
import { avatar, copyButton, esc } from './ui/paper.ts';
import { art, skillArt } from './ui/relief.ts';
import { readable } from './ui/evidence.ts';
import { stories } from './ui/stories.ts';
export { avatar, copyButton, esc } from './ui/paper.ts';
export { causal } from './ui/evidence.ts';

export function stateLabel(b: BotSnapshot, s: IslandSnapshot, { t }: Strings) {
  const state = residentState(b, s.signalQuality);
  return `<span class="state ${state}">${b.paused && state !== 'paused' ? t('paused') + ' · ' : ''}${t(state)}</span>`;
}

export function tagButton(m: TagMeta) {
  return `<button data-tag="${esc(m.id)}" title="${esc(m.label)}">${skillArt(m)}<span>${esc(m.label)}</span></button>`;
}

type Job = {
  id: string;
  title: string;
  state: string;
  item?: LiveWorkItem;
  extra: string;
};

export function jobs(b: BotSnapshot) {
  const tasks: Job[] = b.activeItems.map(it => ({
    id: 'item-' + it.number, title: it.title, item: it,
    state: needsAttention(it.status) ? it.status : it.workerState || it.status,
    extra: [it.workerAgent, it.workerTitle !== it.title ? it.workerTitle : ''].filter(Boolean).join(' · '),
  }));
  // The collector echoes linked workers. A separate blocked worker with the
  // same title as an ordinary task must still appear in the inbox.
  const unique = b.runningWorkers.filter(w => w.workspaceName || !b.activeItems.some(it =>
    (it.workerTitle || it.title).trim() === w.title.trim() &&
    (it.workerState === w.state || (!it.workerState && it.status === w.state))));
  for (const [i, w] of unique.entries()) {
    tasks.push({
      id: JSON.stringify([w.agent, w.workspaceName, w.title, i]), title: w.title,
      state: w.state, extra: [w.agent, w.workspaceName].filter(Boolean).join(' · '),
    });
  }
  const places = (b.activeWorkspaces ?? []).filter(ws => !unique.some(w =>
    w.workspaceName && (ws.label === w.workspaceName || ws.label.startsWith(w.workspaceName + ' ('))));
  const schedules = b.automations.filter(a => a.enabled);
  return {
    waiting: tasks.filter(x => needsAttention(x.state)),
    other: tasks.filter(x => !needsAttention(x.state)), places, schedules,
    total: tasks.length + places.length + schedules.length,
  };
}

export function inbox(s: IslandSnapshot) {
  const rows = s.bots.map(bot => ({ bot, tasks: jobs(bot).waiting })).filter(r => r.tasks.length);
  const total = rows.reduce((n, r) => n + r.tasks.length, 0);
  const uncertain = s.signalQuality !== 'confirmed' || s.bots.some(b =>
    (!b.isMissing && b.signalQuality && b.signalQuality !== 'confirmed') ||
    (b.state === 'attention' && !rows.some(r => r.bot === b)));
  const badge = !uncertain ? String(total) : total && s.signalQuality !== 'unavailable' ? total + '+' : '?';
  return { rows, total, uncertain, badge };
}

function status(state: string, { t }: Strings) {
  switch (state.toLowerCase()) {
    case 'in_progress': case 'working': case 'running': return t('running');
    case 'needs_you': case 'needs-you': return t('reason');
    case 'waiting': return t('waiting');
    case 'blocked': return t('blocked');
    case 'permission': return t('permission');
    default: return state;
  }
}

const question = (job: Job) => job.item?.decision || job.item?.question || job.item?.description;
const number = (job: Job) => job.item?.number ? '#' + job.item.number : '';

// Render lightweight previews only. The field book keeps the source intact.
function preview(text: string) {
  return esc(text.replace(/\x60+/g, '').replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/^\s*(?:#{1,6}|[-*])\s+/gm, '').replace(/\s+/g, ' ').trim());
}

function route(b: BotSnapshot, it: LiveWorkItem, target: 'chat' | 'worker' = 'chat') {
  const uid = it.uid ? ` data-item-uid="${esc(it.uid)}"` : '';
  const dispatch = target === 'worker' && it.dispatch ? ` data-dispatch-id="${esc(it.dispatch)}"` : '';
  return `data-focus="${target}" data-resident="${esc(b.config.id)}" data-number="${it.number}"${uid}${dispatch}`;
}

function destinations(b: BotSnapshot, it: LiveWorkItem, {t}: Strings) {
  const chat = `<button ${route(b,it)}>${art.chat}${t('taskChat')}${I.arrow}</button>`;
  const worker = it.dispatch ? `<button ${route(b,it,'worker')}>${art.hammer}${t('taskWorker')}</button>` : '';
  return `<div class="item-entry">${chat}${worker}</div>`;
}

export function letters(b: BotSnapshot, tasks: Job[], ui: Strings, demo = false) {
  const id = esc(b.config.id);
  return `<section class="letters"><button class="sender" data-bot="${id}">${avatar(b)}<strong>${esc(b.config.name)}</strong>${I.right}</button>
    ${tasks.map(job => {
      const open = !demo && job.item?.uid;
      const jump = open ? route(b, job.item!) : '';
      const end = open ? `<small class="to-chat">${art.chat}${ui.t('taskChat')}</small>` : I.right;
      return `<button class="letter" data-job="${esc(job.id)}" data-bot="${id}" ${jump}>
    <span><small>${esc([number(job), status(job.state, ui)].filter(Boolean).join(' · '))}</small>
    <strong>${preview(job.title)}</strong>${question(job) ? `<span class="clamp">${preview(question(job)!)}</span>` : ''}</span>${end}</button>`; }).join('')}</section>`;
}

export function work(b: BotSnapshot, s: IslandSnapshot, ui: Strings, chosen = '') {
  const { t, time } = ui;
  const { waiting, other, places, schedules, total } = jobs(b);
  const signal = b.signalQuality ?? s.signalQuality;
  const unknown = signal !== 'confirmed';
  if (!total) {
    const note = unknown ? t('unread') : b.paused ? t('resume') : t('free');
    const sub = b.isMissing && b.signalWarnings?.[0]
      ? b.signalWarnings[0]
      : unknown || b.paused ? '' : b.config.courtyardName;
    return `<div class="rest">${unknown ? I.signal : art.sail}<strong>${note}</strong>
      <small>${esc(sub)}</small></div>`;
  }
  function task(job: Job, urgent: boolean) {
    const it = job.item;
    const meta = [status(job.state, ui), number(job), it && time(it.updatedAt)].filter(Boolean).join(' · ');
    const info = question(job);
    const extra = [...new Set([it?.question, it?.description, job.extra])].filter((v): v is string =>
      !!v && v !== info && v !== job.title);
    const canShow = it?.uid && Number.isSafeInteger(it.number) && it.number > 0 && s.sourceMode !== 'demo';
    return `<article class="task${urgent ? ' urgent' : ''}" data-task="${esc(job.id)}" tabindex="-1">
      <small>${urgent ? art.post : ''}${esc(meta)}</small><strong>${esc(job.title)}</strong>
      ${info ? readable(info, ui, 120) : urgent && it ? `<small>${t('unknownReason')}</small>` : ''}
      ${extra.length ? `<details><summary>${t('itemDetail')}</summary>${extra.map(v => readable(v,ui)).join('')}</details>` : ''}
      ${canShow ? destinations(b, it, ui) : ''}</article>`;
  }
  const ordered = chosen ? [...waiting].sort((a,b) => Number(b.id === chosen) - Number(a.id === chosen)) : waiting;
  return (unknown ? `<small class="notice">${t(signal === 'partial' ? 'partial' : 'unavailable')}</small>` : '') +
    ordered.map(j => task(j, true)).join('') +
    (other.length && waiting.length ? `<h3>${t('open')}</h3>` : '') +
    other.map(j => task(j, false)).join('') +
    places.map(ws => `<details><summary>${esc(ws.label)}</summary><code>${esc(ws.path)}</code></details>`).join('') +
    (schedules.length ? `<h3>${t('schedules')}</h3>${schedules.map(a => `<article><strong>${esc(a.name)}</strong><small>${esc(time(a.nextRunAt) || a.scheduleLabel)}</small></article>`).join('')}` : '');
}

export function activity(b: BotSnapshot, ui: Strings) {
  const { t, more, changes } = ui;
  const notes = b.recentNotes.map(n =>
    `<article><small>${esc(n.updatedDate)}</small><code>${esc(n.relativePath)}</code></article>`).join('');
  const repos = [...b.repos].sort((a,b) => (b.commits[0]?.date ?? '').localeCompare(a.commits[0]?.date ?? '')).map(r => {
    const commits = r.commits.map(c => `<article class="commit">
      <div><small>${esc(c.date)}</small>${readable(c.subject, ui, 66)}</div>
      ${copyButton(t('copy') + ' ' + c.sha, c.sha)}</article>`);
    return `<details class="repo"><summary>${I.branch}${esc(r.repoName)}<small>${changes(r.dirtyCount)}</small></summary>
      <small>${esc(r.branch)}</small>${commits.slice(0,2).join('')}
      ${commits.length > 2 ? `<details><summary>${more(commits.length - 2)}</summary>${commits.slice(2).join('')}</details>` : ''}</details>`;
  }).join('');
  const workspaces = (b.activeWorkspaces ?? []).map(ws =>
    `<details><summary>${I.island}${esc(ws.label)}</summary><code>${esc(ws.path)}</code></details>`).join('');
  const recent = b.provenance[0];
  const highlight = recent ? `<button class="past" data-history="0">${art.book}
    <span><small>${t('latest')} · ${esc(recent.date)}</small>${esc(recent.title)}</span>${I.right}</button>` : '';
  const updates = notes ? `<details><summary>${art.pen}${t('notes')}</summary>${notes}</details>` : '';
  return highlight + updates + workspaces + repos || `<div class="rest">${art.leaf}${t('noActivity')}</div>`;
}

export function doorplate(b: BotSnapshot, s: IslandSnapshot, ui: Strings) {
  const { t } = ui;
  const c = b.config;
  const related = stories(s, c.id);
  const rows = copyActions(b, s.sourceMode === 'demo', t('subject'), t('body')).map(a =>
    `<div class="address"><code>${esc(a.label)}</code>${copyButton(t(`${a.kind}Copy`), a.text)}</div>`).join('');
  const place = [...new Set([c.districtLabel || c.courtyardName, c.propLabel].filter(Boolean))].join(' · ');
  return `<h3>${art.tower}${esc(place || c.name)}</h3>${b.soulTagline ? readable(b.soulTagline, ui, 72) : ''}
    ${related.length ? `<button class="primary" data-jump>${art.plane}<span>${t('connections')}</span>${I.right}</button>` : ''}
    ${rows ? `<details class="tools"><summary>${art.hammer}${t('tools')}</summary>${rows}</details>` : ''}`;
}
