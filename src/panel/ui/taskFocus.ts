import type { NavigateInput, NavigateResult } from '../../protocol.ts';
import type { Key } from '../i18n.ts';

function buildNavigatePayload(d: DOMStringMap, target: 'chat' | 'worker'): NavigateInput {
  return {
    resident: d.resident!,
    number: Number(d.number),
    target,
    ...(d.itemUid ? { expectedItemUid: d.itemUid } : {}),
    ...(d.dispatchId ? { expectedDispatchId: d.dispatchId } : {}),
    ...(d.chatId ? { expectedChatId: d.chatId } : {}),
    ...(d.sessionId ? { expectedSessionId: d.sessionId } : {}),
    ...(d.workspaceId ? { expectedWorkspaceId: d.workspaceId } : {}),
    ...(d.terminalId ? { expectedTerminalId: d.terminalId } : {}),
  };
}

function outcomeNotice(result: NavigateResult | undefined): Key | null {
  if (!result) return 'focusFailed';
  if (result.ok) {
    if (result.outcome === 'chat' || result.outcome === 'terminal') return null;
    return result.outcome === 'home' ? 'homeOnly' : 'workspaceOnly';
  }
  return result.reason === 'stale-binding' ? 'focusStale' : 'focusFailed';
}

export function taskFocus(toast: HTMLElement, announce: (value: string) => void, t: (key: Key) => string) {
  let pending = false;
  let timer = 0;
  return async (btn: HTMLButtonElement) => {
    const { focus, resident } = btn.dataset;
    if (pending || !resident || (focus !== 'chat' && focus !== 'worker')) return;
    pending = true;
    btn.setAttribute('aria-busy', 'true');
    let message: Key = 'focusFailed';
    try {
      const plugin = (window as unknown as { orca?: typeof orca }).orca?.plugin;
      const payload = buildNavigatePayload(btn.dataset, focus);
      const reply = typeof plugin?.request === 'function' ? await plugin.request('island.navigate', payload) : undefined;
      const notice = outcomeNotice(reply);
      if (!notice) return;
      message = notice;
    } catch {
      // Host errors can include private data. Only show a localized, bounded status.
    } finally {
      pending = false;
      btn.removeAttribute('aria-busy');
    }
    window.clearTimeout(timer);
    announce((toast.textContent = t(message)));
    toast.hidden = false;
    timer = window.setTimeout(() => (toast.hidden = true), 3200);
  };
}
