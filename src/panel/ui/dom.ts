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
        node.tagName, bot, job, record, lensTag, event, task, tag, section, owner, node.className,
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

function findReplacedButton(layer: HTMLElement, rawTarget: HTMLButtonElement): HTMLElement | null {
  const d = rawTarget.dataset;
  const sel = d.mode
    ? `[data-mode="${CSS.escape(d.mode)}"]`
    : d.day
      ? `[data-day="${CSS.escape(d.day)}"]`
      : d.lensTag !== undefined
        ? `[data-lens-tag="${CSS.escape(d.lensTag)}"]`
        : d.section
          ? `#mark-${CSS.escape(d.section)}`
          : d.filter
            ? `[data-filter="${CSS.escape(d.filter)}"]`
            : d.lang
              ? `[data-lang="${CSS.escape(d.lang)}"]`
              : d.year
                ? `[data-year="${CSS.escape(d.year)}"]`
                : '';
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

export function bindRovingGridKeys(track: HTMLElement): void {
  track.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    const keys = Array.from(track.querySelectorAll('button'));
    const i = keys.indexOf(e.target as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    const cols = keys.filter((k) => k.offsetTop === keys[0].offsetTop).length;
    const dir =
      e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' ? -cols : cols;
    const j = e.key === 'Home' ? 0 : e.key === 'End' ? keys.length - 1 : i + dir;
    keys[Math.min(keys.length - 1, Math.max(0, j))]?.focus();
  });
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
