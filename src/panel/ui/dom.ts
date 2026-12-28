export function label(el: HTMLElement, value: string): void {
  el.title = value;
  el.setAttribute('aria-label', value);
}

export function visible(el: HTMLElement, open: boolean): void {
  el.inert = el.hidden = !open;
  el.dataset.open = String(open);
}

function controlKey(node: HTMLElement): string {
  const { bot, job, record, lensTag, event, task, tag, section } = node.dataset;
  const owner = node.closest<HTMLElement>('[data-task]')?.dataset.task;
  if (node.id) return node.id;
  const hasIdentity =
    bot || record || lensTag !== undefined || event || owner || tag || section;
  return hasIdentity
    ? JSON.stringify([
        node.tagName, bot, job, record, lensTag, event, task, tag, section, owner, node.dataset.focus, node.className,
      ])
    : '';
}

export function replace(el: HTMLElement, html: string): void {
  const controls = 'button,summary,input,[tabindex]';
  const current = document.activeElement as HTMLElement | null;
  const index =
    current && el.contains(current) ? Array.from(el.querySelectorAll(controls)).indexOf(current) : -1;
  // A refreshed roster may insert a different resident or item at the same index.
  const key = index >= 0 ? controlKey(current!) : '';
  const opened = new Set(
    Array.from(el.querySelectorAll('details'), (d, i) =>
      d.open ? d.dataset.cite ?? (controlKey(d) || i) : null
    )
  );
  const y = el.scrollTop;
  const pageY = el.querySelector('.paper-scroll')?.scrollTop;
  el.innerHTML = html;
  el.querySelectorAll('details').forEach((d, i) => {
    d.open = opened.has(d.dataset.cite ?? (controlKey(d) || i));
  });
  el.scrollTop = y;
  const scroll = el.querySelector('.paper-scroll');
  if (scroll && pageY) scroll.scrollTop = pageY;
  if (index >= 0) {
    const next = el.querySelectorAll<HTMLElement>(controls);
    const focus = key ? Array.from(next).find((n) => controlKey(n) === key) : next[index];
    (focus ?? el.closest<HTMLElement>('aside')?.querySelector<HTMLElement>('[data-close]'))?.focus({
      preventScroll: true,
    });
  }
}

export function replacedButtonSelector(d: Record<string, string | undefined>): string {
  if ('index' in d && d.index !== undefined) return '[data-index]';
  if ('tags' in d && d.tags !== undefined) return '[data-tags]';
  if (d.section) return `#mark-${CSS.escape(d.section)}`;
  const escAttr = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape : (s: string) => s;
  for (const [key, attr] of [
    ['mode', 'data-mode'],
    ['day', 'data-day'],
    ['filter', 'data-filter'],
    ['lang', 'data-lang'],
    ['year', 'data-year'],
    ['boundary', 'data-boundary'],
    ['visit', 'data-visit'],
  ] as const) {
    if (d[key]) return `[${attr}="${escAttr(d[key]!)}"]`;
  }
  if (d.lensTag !== undefined) return `[data-lens-tag="${escAttr(d.lensTag)}"]`;
  return '';
}

function findReplacedButton(layer: HTMLElement, rawTarget: HTMLButtonElement): HTMLElement | null {
  const sel = replacedButtonSelector(rawTarget.dataset);
  return sel ? layer.querySelector<HTMLElement>(sel) : null;
}

export function bindFastTapBounce(layer: HTMLElement, takeDownAt: () => number): void {
  layer.addEventListener('click', (ev) => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const rawTarget = (ev.target as Element | null)?.closest<HTMLElement>('button,summary');
    if (!rawTarget || rawTarget.matches(':disabled,[aria-disabled=true],.sent,[data-replay]')) return;
    const downAt = takeDownAt();
    const fast = !downAt || performance.now() - downAt < 55;
    let target: HTMLElement | null = rawTarget.isConnected ? rawTarget : null;
    if (!target && rawTarget instanceof HTMLButtonElement) {
      target = findReplacedButton(layer, rawTarget);
    }
    if (!target || (!fast && target === rawTarget)) return;
    delete target.dataset.tap;
    void target.offsetWidth;
    target.dataset.tap = fast ? 'press' : 'rebound';
    const node = target;
    node.addEventListener(
      'animationend',
      (e) => {
        if ((e as AnimationEvent).animationName.startsWith('tap-')) delete node.dataset.tap;
      },
      { once: true }
    );
  });
}

export function stepRovingGridKey(track: HTMLElement, e: KeyboardEvent): void {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
  const keys = Array.from(
    track.querySelectorAll<HTMLButtonElement>('button:not(:disabled,[aria-disabled=true])')
  );
  const i = keys.indexOf(e.target as HTMLButtonElement);
  if (i < 0) return;
  e.preventDefault();
  const cols = keys.filter((k) => k.offsetTop === keys[0].offsetTop).length || 1;
  const dir =
    e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' ? -cols : cols;
  const j = e.key === 'Home' ? 0 : e.key === 'End' ? keys.length - 1 : i + dir;
  keys[Math.min(keys.length - 1, Math.max(0, j))]?.focus();
}

export function bindRovingGridKeys(track: HTMLElement): void {
  track.addEventListener('keydown', (e) => stepRovingGridKey(track, e));
}

export function handleTablistKeydown(ev: KeyboardEvent): void {
  const btn = (ev.target as HTMLElement)?.closest?.('[role=tab]');
  if (!btn || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(ev.key)) {
    return;
  }
  ev.preventDefault();
  const list = Array.from(btn.parentElement!.querySelectorAll<HTMLButtonElement>('[role=tab]:enabled'));
  const i = list.indexOf(btn as HTMLButtonElement);
  const step = ['ArrowRight', 'ArrowDown'].includes(ev.key) ? 1 : -1;
  const next =
    ev.key === 'Home' ? 0 : ev.key === 'End' ? list.length - 1 : (i + step + list.length) % list.length;
  list[next].focus();
  list[next].click();
}

const ONBOARDING_DISMISSED_KEY = 'orcamily.onboardingDismissed.v1';
export const readOnboardingDismissed = (): boolean => {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('onboarding') === '1') return false;
    if (params.get('onboarding') === '0') return true;
    return window.localStorage?.getItem(ONBOARDING_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
};
export const markOnboardingDismissed = () => {
  try {
    window.localStorage?.setItem(ONBOARDING_DISMISSED_KEY, '1');
  } catch {
    // ignore
  }
};

// A visit to Lens destroys the drawer. Remember semantic references, never DOM nodes.
export function readingPlace(pane: HTMLElement) {
  const open = Array.from(pane.querySelectorAll<HTMLDetailsElement>('details[open]'),
    d => d.dataset.cite ?? d.className);
  const expanded = Array.from(pane.querySelectorAll<HTMLElement>('[data-read][aria-expanded=true]'),
    b => b.closest<HTMLElement>('[data-ink]')?.dataset.ink);
  return { open, expanded, scroll: pane.scrollTop };
}

export function resumeReading(pane: HTMLElement, place: ReturnType<typeof readingPlace>) {
  pane.querySelectorAll<HTMLDetailsElement>('details').forEach(d => {
    d.open = place.open.includes(d.dataset.cite ?? d.className);
  });
  pane.querySelectorAll<HTMLButtonElement>('.beats [data-read][aria-expanded=false]').forEach(btn => {
    const ink = btn.closest<HTMLElement>('[data-ink]')?.dataset.ink;
    if (ink && place.expanded.includes(ink)) btn.click();
  });
  pane.scrollTop = place.scroll;
}
