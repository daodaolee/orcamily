import type { Key } from '../i18n.ts';

export function taskFocus(toast: HTMLElement, announce: (value: string) => void, t: (key: Key) => string) {
  let pending = false;
  let timer = 0;
  return async (btn: HTMLButtonElement) => {
    const { focus, number, resident } = btn.dataset;
    if (pending || !resident || (focus !== 'chat' && focus !== 'worker')) return;
    pending = true;
    btn.setAttribute('aria-busy','true');
    let message: Key = 'focusFailed';
    try {
      const plugin = (window as unknown as { orca?: typeof orca }).orca?.plugin;
      const result = await plugin?.request?.('island.navigate', { resident, number: Number(number), target: focus });
      if (result === 'chat' || result === 'terminal') return;
      if (result === 'home') message = 'homeOnly';
      if (result === 'workspace') message = 'workspaceOnly';
    } catch {
      // Host errors can include private data. Only show a localized, bounded status.
    } finally {
      pending = false;
      btn.removeAttribute('aria-busy');
    }
    clearTimeout(timer);
    announce((toast.textContent = t(message)));
    toast.hidden = false;
    timer = window.setTimeout(() => (toast.hidden = true), 3200);
  };
}
