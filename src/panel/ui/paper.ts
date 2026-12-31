import { redactSecrets, type BotSnapshot } from '../../protocol.ts';
import { buildWestieAvatarSvgDataUri, type Strings } from '../i18n.ts';
import { ICONS as I } from '../icons.ts';
import type { EventKindSpec } from '../registry.ts';

export function stampBadge(spec: EventKindSpec, ui: Strings) {
  return `<span class="stamp" data-ink="${spec.stampColorToken}">${I[spec.badgeIcon]}${ui.t(spec.labelKey)}</span>`;
}

export function esc(value: string) {
  return redactSecrets(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const RASTER_DATA_URI_RE = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/]+=*$/i;
const SAFE_SVG_DATA_URI_RE = /^data:image\/svg\+xml;charset=utf-8,[A-Za-z0-9%._~!*()-]+$/;

function isSafeAvatarDataUri(uri: string | null | undefined): uri is string {
  if (!uri) return false;
  if (RASTER_DATA_URI_RE.test(uri)) return true;
  if (!SAFE_SVG_DATA_URI_RE.test(uri)) return false;
  try {
    const decoded = decodeURIComponent(uri.slice(uri.indexOf(',') + 1));
    return (
      decoded.startsWith('<svg xmlns="http://www.w3.org/2000/svg"') &&
      !/<script|<foreignObject|\bon[a-z]+\s*=|javascript:|https?:\/\/(?!www\.w3\.org\/2000\/svg)/i.test(decoded)
    );
  } catch {
    return false;
  }
}

export function avatar({ config: c }: BotSnapshot) {
  const fallback = buildWestieAvatarSvgDataUri(c.archetype ?? 'general', c.prop);
  const src = isSafeAvatarDataUri(c.avatarDataUri)
    ? c.avatarDataUri
    : RASTER_DATA_URI_RE.test(c.avatar)
      ? c.avatar
      : fallback;
  return `<img class="avatar" alt="" src="${esc(src)}" data-fallback="${esc(fallback)}">`;
}

export function copyButton(label: string, value: string, setup = false) {
  const safe = esc(value);
  return `<span class="copy-wrap"><button class="copy${setup ? ' setup' : ''}" title="${safe}" data-copy="${safe}">
    <span>${I.copy}${esc(label)}</span><span class="feedback"></span></button><code class="preview" hidden>${safe}</code></span>`;
}

export interface ClipboardEnv {
  doc?: Document;
  writeClipboardText?: ((text: string) => Promise<void>) | null;
  hostCopyText?: ((text: string) => Promise<boolean>) | null;
  preferExecCommandFirst?: boolean;
}

function execCommandCopy(text: string, doc: Document): boolean {
  if (!doc.body || typeof doc.execCommand !== 'function') return false;
  const prev = doc.activeElement as HTMLElement | null;
  const ta = doc.createElement('textarea');
  ta.value = text;
  ta.readOnly = true;
  ta.tabIndex = -1;
  ta.setAttribute('aria-hidden', 'true');
  ta.style.cssText =
    'position:fixed;top:0;left:0;width:2em;height:2em;padding:0;border:0;outline:0;box-shadow:none;background:transparent;opacity:0;pointer-events:none;user-select:text;-webkit-user-select:text;';
  try {
    doc.body.append(ta);
    ta.focus({ preventScroll: true });
    ta.select();
    ta.setSelectionRange(0, text.length);
    return Boolean(doc.execCommand('copy'));
  } catch {
    return false;
  } finally {
    ta.remove();
    try {
      prev?.focus?.({ preventScroll: true });
    } catch {
      // ignore focus restore failure
    }
  }
}

/**
 * Sandboxed-iframe-resilient 3-tier clipboard copy:
 * 1. Inside an iframe (such as Orca's HTML plugin frame, where Permissions-Policy blocks
 *    `navigator.clipboard.writeText` with `NotAllowedError`), runs synchronous `execCommand('copy')`
 *    first while transient user activation is fresh, then tries `navigator.clipboard.writeText` in an
 *    isolated `try/catch` (and vice-versa in top-level windows).
 * 2. If both browser APIs are blocked by iframe sandboxing, falls back to our own `trusted-worker`
 *    handler (`orca.plugin.request('island.copy', { text })`) with zero extra manifest capabilities.
 */
export async function copyTextSafe(rawText: string, env: ClipboardEnv = {}): Promise<boolean> {
  const text = redactSecrets(rawText);
  if (!text) return false;

  const doc = env.doc ?? (typeof document !== 'undefined' ? document : undefined);
  const writeAsync =
    env.writeClipboardText !== undefined
      ? env.writeClipboardText
      : typeof navigator !== 'undefined' && navigator.clipboard?.writeText
        ? (v: string) => navigator.clipboard.writeText(v)
        : null;
  const plugin =
    typeof window !== 'undefined'
      ? (window as unknown as { orca?: typeof orca }).orca?.plugin
      : undefined;
  const hostCopy =
    env.hostCopyText !== undefined
      ? env.hostCopyText
      : plugin?.request
        ? async (v: string) => {
            const res = await plugin.request?.('island.copy', { text: v });
            return Boolean(res && typeof res === 'object' && res.ok);
          }
        : null;

  const inIframe =
    env.preferExecCommandFirst ??
    (typeof window !== 'undefined' &&
      (() => {
        try {
          return window.self !== window.top;
        } catch {
          return true;
        }
      })());

  if (inIframe && doc && execCommandCopy(text, doc)) {
    return true;
  }

  if (writeAsync) {
    try {
      await writeAsync(text);
      return true;
    } catch {
      // Permissions-Policy or clipboard denial: continue to synchronous/worker fallbacks!
    }
  }

  if (!inIframe && doc && execCommandCopy(text, doc)) {
    return true;
  }

  if (hostCopy) {
    try {
      if (await hostCopy(text)) return true;
    } catch {
      // ignore unavailable worker bridge
    }
  }

  return false;
}
