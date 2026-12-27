import { ICONS as I } from '../icons.ts';
import { esc } from './paper.ts';

export interface Choice {
  value: string;
  label: string;
  detail?: string;
  decoration?: string; // Trusted local markup only
}

// Highlighting an option never commits a filter.
export function optionIndex(key: string, index: number, count: number) {
  if (!count) return -1;
  switch (key) {
    case 'ArrowDown':
      return (index + 1) % count;
    case 'ArrowUp':
      return (index + count - 1) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return index;
  }
}

function renderChoicesMarkup(id: string, choices: Choice[], selected: number): string {
  return choices
    .map(
      (c, i) => `<div id="${id}-${i}" role="option" data-index="${i}" aria-selected="${i === selected}">
      <span>${i === selected ? I.check : ''}</span>${esc(c.label)}${c.decoration || ''}<small>${esc(c.detail || '')}</small></div>`
    )
    .join('');
}

interface PopoverActions {
  isHidden: () => boolean;
  getActive: () => number;
  getCount: () => number;
  open: () => void;
  close: (restore?: boolean) => boolean;
  choose: (idx: number) => void;
  highlight: (idx: number) => void;
}

function bindPopoverKeydown(host: HTMLElement, actions: PopoverActions): void {
  host.onkeydown = (ev) => {
    const k = ev.key;
    if (k === 'Tab') {
      actions.close();
      return;
    }
    if (actions.isHidden() && !['ArrowUp', 'ArrowDown'].includes(k)) return;
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End', 'Enter', ' ', 'Escape'].includes(k)) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (k === 'Escape') actions.close();
    else if (k === 'Enter' || k === ' ') actions.choose(actions.getActive());
    else if (actions.isHidden()) actions.open();
    else actions.highlight(optionIndex(k, actions.getActive(), actions.getCount()));
  };
}

function syncPopoverState(
  id: string,
  els: { trigger: HTMLButtonElement; list: HTMLElement },
  labelText: string,
  choices: Choice[],
  selected: number,
  pendingValue: string | undefined,
  actions: { close: () => boolean; highlight: (idx: number) => void }
): void {
  const current = choices[selected]?.label ?? labelText;
  els.trigger.disabled = !choices.length;
  els.trigger.innerHTML = `${I.calendar}${esc(current)}${I.up}`;
  els.trigger.setAttribute('aria-label', labelText + ' · ' + current);
  els.list.setAttribute('aria-label', labelText);
  els.list.innerHTML = renderChoicesMarkup(id, choices, selected);
  if (!choices.length) actions.close();
  else if (!els.list.hidden) {
    const i = choices.findIndex((c) => c.value === pendingValue);
    actions.highlight(i < 0 ? selected : i);
  }
}

function createListboxFocusController(host: HTMLElement, trigger: HTMLButtonElement, list: HTMLElement) {
  let active = 0;
  const highlight = (i: number) => {
    list.children[active]?.removeAttribute('data-active');
    active = i;
    const option = list.children[i];
    option.setAttribute('data-active', '');
    list.setAttribute('aria-activedescendant', option.id);
    option.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  const outside = (e: Event) => { if (!host.contains(e.target as Node)) close(false); };
  const close = (restore = true) => {
    if (list.hidden) return false;
    list.inert = list.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('focusin', outside, true);
    if (restore) trigger.focus({ preventScroll: true });
    return true;
  };
  const openAt = (initialIndex: number, count: number) => {
    if (!count) return;
    trigger.setAttribute('aria-expanded', 'true');
    list.inert = list.hidden = false;
    list.focus({ preventScroll: true });
    highlight(initialIndex);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
  };
  return { getActive: () => active, highlight, close, openAt };
}

export function customPopoverSelect(host: HTMLElement, id: string, change: (value: string) => void) {
  host.innerHTML = `<button aria-haspopup="listbox" aria-expanded="false" aria-controls="${id}"></button>
    <div class="paper stamp-list" id="${id}" role="listbox" tabindex="-1" hidden></div>`;
  const trigger = host.querySelector('button')!;
  const list = host.querySelector<HTMLElement>('[role=listbox]')!;
  const focusCtrl = createListboxFocusController(host, trigger, list);
  let choices: Choice[] = [];
  let selected = 0;

  const open = () => focusCtrl.openAt(selected, choices.length);
  const choose = (index: number) => { focusCtrl.close(); change(choices[index].value); };
  trigger.onclick = () => (list.hidden ? open() : focusCtrl.close());
  list.onclick = (e) => {
    const opt = (e.target as Element).closest<HTMLElement>('[role=option]');
    if (opt) choose(Number(opt.dataset.index));
  };
  bindPopoverKeydown(host, {
    isHidden: () => list.hidden, getActive: focusCtrl.getActive, getCount: () => choices.length,
    open, close: focusCtrl.close, choose, highlight: focusCtrl.highlight,
  });

  return {
    close: focusCtrl.close,
    render(labelText: string, options: Choice[], value: string) {
      const pending = choices[focusCtrl.getActive()]?.value;
      choices = options;
      selected = Math.max(0, choices.findIndex((c) => c.value === value));
      syncPopoverState(id, { trigger, list }, labelText, choices, selected, pending, {
        close: focusCtrl.close, highlight: focusCtrl.highlight,
      });
    },
  };
}
