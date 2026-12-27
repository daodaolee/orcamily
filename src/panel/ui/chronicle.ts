import type { IslandSnapshot } from '../../protocol.ts';
import type { lineage } from '../hudModel.ts';
import type { Strings } from '../i18n.ts';
import { ICONS as I } from '../icons.ts';
import { bridgeKind, type EventKindSpec } from '../registry.ts';
import { esc } from './paper.ts';
import { stepRovingGridKey } from './dom.ts';
import { art } from './relief.ts';
import { stonePositions, type Page } from './stories.ts';

type Trail = ReturnType<typeof lineage>;
type StoneList = ReturnType<typeof stonePositions>;

export function milestones(trail: Trail, snapshot: IslandSnapshot) {
  const days = new Map(trail.dates.map((day) => [day, { day, count: 0, kinds: new Set<EventKindSpec>() }]));
  const all = { day: '', count: trail.eligible.length, kinds: new Set<EventKindSpec>() };
  for (const b of trail.eligible) {
    const kind = bridgeKind(b, snapshot);
    all.kinds.add(kind);
    const entry = days.get(b.date);
    if (entry) {
      entry.count++;
      entry.kinds.add(kind);
    }
  }
  return [all, ...days.values()];
}

function renderMonthDialog(dialog: HTMLDialogElement, page: Page, ui: Strings, year: number): void {
  const { t, zh } = ui;
  const chosen = page.period;
  const recent = page.dates.at(-1)?.slice(0, 7);
  const years = [...new Set(page.dates.map((d) => d.slice(0, 4)))];
  const fmt = new Intl.DateTimeFormat(zh ? 'zh-CN' : 'en', { month: 'short' });
  const cells = Array.from({ length: 12 }, (_, i) => {
    const m = String(year).padStart(4, '0') + '-' + String(i + 1).padStart(2, '0');
    const days = page.dates.filter((d) => d.startsWith(m)).length;
    const count = zh ? days + ' 天' : days + (days === 1 ? ' day' : ' days');
    return `<button data-month="${m}" aria-pressed="${m === chosen}" class="${days ? 'active-month' : ''}"
      title="${days ? m + ' · ' + count : t('quiet')}">${fmt.format(new Date(2000, i, 1))}
      ${days ? `<small>${count}</small>` : ''}</button>`;
  });
  const focus = dialog.querySelector<HTMLElement>(':focus')?.dataset.year;
  dialog.setAttribute('aria-label', t('date'));
  dialog.innerHTML = `<div class="row">${art.calendar}<h2>${t('date')}</h2><button data-dismiss aria-label="${t('close')}">${I.close}</button></div>
    <div class="year"><button data-year="-1" ${year <= 1 ? 'disabled' : ''} aria-label="${t('earlier')}">${I.left}</button>
    <strong aria-live="polite">${year}</strong>
    <button data-year="1" ${year >= 9999 ? 'disabled' : ''} aria-label="${t('later')}">${I.right}</button></div>
    <div class="month-grid">${cells.join('')}</div>
    ${years.length > 2 ? `<div class="years">${years.map((y) => `<button data-visit="${y}">${y}</button>`).join('')}</div>` : ''}
    <footer>${recent ? `<button data-month="${recent}">${t('recent')}</button>` : ''}
    ${page.undated ? `<button data-month="">${t('undated')}</button>` : ''}</footer>`;
  if (dialog.open) {
    (
      dialog.querySelector<HTMLButtonElement>(`[data-year="${focus}"]:enabled`) ??
      dialog.querySelector<HTMLButtonElement>('[data-month][aria-pressed=true]') ??
      dialog.querySelector<HTMLButtonElement>('.active-month') ??
      dialog.querySelector<HTMLButtonElement>('[data-month]')
    )?.focus();
  }
}

function drawSteppingStones(
  bed: HTMLElement,
  stones: HTMLElement,
  calendar: HTMLElement,
  page: Page | undefined
): StoneList {
  if (!page || !bed.clientWidth || !page.days.length) return [];
  const stepWidth = matchMedia('(pointer:coarse)').matches ? 43 : 40;
  const cols = Math.max(1, Math.floor((bed.clientWidth - 6) / stepWidth));
  const positions = stonePositions(page.days.length, cols);
  const columns = Math.max(...positions.map((p) => p.col)) + 1;
  stones.style.setProperty('--columns', String(columns));
  calendar.style.left = Math.max(0, (bed.clientWidth - 6 - columns * 49) / 2 - 5) + 'px';
  const focused = stones.contains(document.activeElement);
  stones.innerHTML = positions
    .map(({ row, col, link }, i) => {
      const day = page.days[i];
      const on = day === page.date;
      return `<button data-day="${day}" data-link="${link}" aria-current="${on ? 'date' : 'false'}"
        title="${day}" aria-label="${day}" tabindex="${on ? 0 : -1}" style="grid-area:${row + 1}/${col + 1}">
        <b>${Number(day.slice(-2))}</b></button>`;
    })
    .join('');
  const current = stones.querySelector<HTMLElement>('[tabindex="0"]');
  if (current) {
    if (focused) current.focus({ preventScroll: true });
    if (bed.scrollHeight > bed.clientHeight) current.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  return positions;
}

function handleStoneArrowKey(
  e: KeyboardEvent,
  page: Page | undefined,
  positions: StoneList,
  pick: (day: string) => void
): void {
  if (!page) return;
  const i = page.days.indexOf((e.target as HTMLElement).dataset.day ?? '');
  if (i < 0 || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
  e.preventDefault();
  const { row, col } = positions[i];
  const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft');
  const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp');
  const j =
    e.key === 'Home'
      ? 0
      : e.key === 'End'
        ? page.days.length - 1
        : positions.findIndex((p) => p.col === col + dx && p.row === row + dy);
  if (j >= 0) pick(page.days[j]);
}

function wireDialogEvents(
  dialog: HTMLDialogElement,
  close: (restore?: boolean) => boolean,
  onStepYear: (visitYear: number | null, delta: number) => void,
  changeMonth: (month: string) => void
): void {
  dialog.oncancel = (e) => {
    e.preventDefault();
    close();
  };
  dialog.onkeydown = (e) => {
    const grid = (e.target as Element | null)?.closest?.<HTMLElement>('.month-grid');
    if (grid) stepRovingGridKey(grid, e);
  };
  dialog.onclick = (e) => {
    const btn = (e.target as Element).closest('button');
    if (!btn) {
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close();
      return;
    }
    const d = btn.dataset;
    if (d.year || d.visit) onStepYear(d.visit ? Number(d.visit) : null, Number(d.year || 0));
    else {
      close();
      if (d.month !== undefined) changeMonth(d.month);
    }
  };
}

function syncChronicleDom(
  els: { calendar: HTMLButtonElement; bed: HTMLElement; stones: HTMLElement; quiet: HTMLElement },
  page: Page,
  ui: Strings,
  draw: () => void
): void {
  els.calendar.title = [ui.t('date'), page.period || ui.t('undated')].join(' · ');
  els.calendar.setAttribute('aria-label', els.calendar.title);
  els.stones.setAttribute('aria-label', ui.t('trail'));
  els.quiet.hidden = !!page.days.length;
  els.bed.hidden = !els.quiet.hidden;
  if (els.bed.hidden) {
    els.calendar.style.left = '';
    els.stones.replaceChildren();
    els.quiet.innerHTML = `<span>${esc(page.period ? page.period + ' · ' : '')}${ui.t(page.period ? 'quiet' : 'undated')}</span>
      ${page.dates.length ? `<button>${ui.t('recent')}</button>` : ''}`;
  } else {
    draw();
  }
}

export function chronicleTrack(
  host: HTMLElement,
  pick: (day: string) => void,
  changeMonth: (month: string) => void,
  beforeOpen: () => void
) {
  host.innerHTML = `<button class="calendar" aria-haspopup="dialog">${art.calendar}</button>
    <div class="stone-bed"><div class="stones" role="group"></div></div>
    <div class="empty-month" hidden></div><dialog class="paper months"></dialog>`;
  const calendar = host.querySelector('button')!;
  const bed = host.querySelector<HTMLElement>('.stone-bed')!;
  const stones = host.querySelector<HTMLElement>('.stones')!;
  const quiet = host.querySelector<HTMLElement>('.empty-month')!;
  const dialog = host.querySelector('dialog')!;
  let page: Page | undefined;
  let ui: Strings | undefined;
  let year = new Date().getFullYear();
  let positions: StoneList = [];

  const draw = () => { positions = drawSteppingStones(bed, stones, calendar, page); };
  const close = (restore = true) => {
    if (!dialog.open) return false;
    dialog.close();
    if (restore) calendar.focus();
    return true;
  };
  calendar.onclick = () => {
    if (!page || !ui) return;
    beforeOpen();
    year = Number(page.period.slice(0, 4)) || new Date().getFullYear();
    dialog.showModal();
    renderMonthDialog(dialog, page, ui, year);
  };
  wireDialogEvents(dialog, close, (visit, delta) => {
    year = visit ?? year + delta;
    if (page && ui) renderMonthDialog(dialog, page, ui, year);
  }, changeMonth);
  new ResizeObserver(draw).observe(bed);
  stones.onclick = (e) => { const d = (e.target as Element).closest('button')?.dataset.day; if (d) pick(d); };
  stones.onkeydown = (e) => handleStoneArrowKey(e, page, positions, pick);
  quiet.onclick = (e) => { if (page && (e.target as Element).closest('button')) changeMonth(page.dates.at(-1)!.slice(0, 7)); };

  return {
    close,
    get open() { return dialog.open; },
    render(next: Page, strings: Strings) {
      ui = strings;
      page = next;
      syncChronicleDom({ calendar, bed, stones, quiet }, next, strings, draw);
      if (dialog.open) renderMonthDialog(dialog, next, strings, year);
    },
  };
}
