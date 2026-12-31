import type { BotArchetype } from '../protocol.ts';

export interface MascotAvatarSpec {
  code: string;
  bgHex: string;
  outfit: string | null;
}

const SAFE_MASCOT_CODE_RE = /^[A-Za-z0-9_-]{1,16}$/;
const SAFE_OUTFIT_RE = /^[A-Za-z0-9_-]{1,24}$/;
const NO_OUTFIT_TOKENS = new Set(['none', 'default', 'null', 'plain', 'off']);
const HEX3_RE = /^#([0-9a-fA-F]{3})$/;
const HEX6_RE = /^#([0-9a-fA-F]{6})$/;

const NAMED_MASCOT_COLORS: Record<string, string> = {
  sage: '#C5DFB5',
  mint: '#B8E0D2',
  sand: '#F6E3A1',
  amber: '#F2C98A',
  coral: '#F0B6A6',
  sky: '#B9D7EA',
  slate: '#C4CED9',
  plum: '#D6C4E3',
};

const ARCHETYPE_MASCOT_FALLBACK_BG: Record<BotArchetype, string[]> = {
  engineering: ['#B9DEC9', '#A8D5BA', '#C4DFD5'],
  content: ['#F3CFAF', '#EED4B5', '#F0C4A8'],
  media: ['#BCD4EC', '#C7D3F0', '#F3C7B4'],
  ops: ['#BCE0E4', '#C5D8E0', '#C5DFB5'],
  general: ['#D7CEE8', '#F6E3A1', '#CFE2C4'],
};

function hashToken(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function sanitizeMascotColor(rawColor: unknown, code: string, archetype: BotArchetype): string {
  if (typeof rawColor === 'string') {
    const trimmed = rawColor.trim();
    const m6 = HEX6_RE.exec(trimmed);
    if (m6) return `#${m6[1]!.toUpperCase()}`;
    const m3 = HEX3_RE.exec(trimmed);
    if (m3) {
      const [r, g, b] = m3[1]!.toUpperCase().split('');
      return `#${r}${r}${g}${g}${b}${b}`;
    }
    const key = trimmed.toLowerCase();
    if (Object.hasOwn(NAMED_MASCOT_COLORS, key)) return NAMED_MASCOT_COLORS[key]!;
  }
  const pool = Object.hasOwn(ARCHETYPE_MASCOT_FALLBACK_BG, archetype)
    ? ARCHETYPE_MASCOT_FALLBACK_BG[archetype]
    : ARCHETYPE_MASCOT_FALLBACK_BG.general;
  return pool[hashToken(code) % pool.length]!;
}

function shadeHex(hex: string, delta: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const clamp = (v: number) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0');
  const r = clamp(((n >> 16) & 0xff) + delta);
  const g = clamp(((n >> 8) & 0xff) + delta);
  const b = clamp((n & 0xff) + delta);
  return `#${r}${g}${b}`.toUpperCase();
}

function parseOptionalBotJsonObject(rawBotJsonText: string | null | undefined): Record<string, unknown> | null {
  if (!rawBotJsonText) return null;
  try {
    const raw = JSON.parse(rawBotJsonText);
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function parseMascotTokenSpec(
  mascotToken: string,
  rawBotJsonText: string | null | undefined,
  archetype: BotArchetype
): MascotAvatarSpec | null {
  const trimmed = mascotToken.trim();
  if (!trimmed.toLowerCase().startsWith('mascot:')) return null;
  const rawCode = trimmed.slice('mascot:'.length);
  if (!SAFE_MASCOT_CODE_RE.test(rawCode)) return null;

  const parsed = parseOptionalBotJsonObject(rawBotJsonText);
  const code = rawCode.toUpperCase();
  const bgHex = sanitizeMascotColor(parsed?.avatarColor, code, archetype);
  const rawOutfit = typeof parsed?.avatarOutfit === 'string' ? parsed.avatarOutfit.trim().toLowerCase() : '';
  const outfit =
    rawOutfit && SAFE_OUTFIT_RE.test(rawOutfit) && !NO_OUTFIT_TOKENS.has(rawOutfit)
      ? rawOutfit
      : null;
  return { code, bgHex, outfit };
}

export function parseMascotAvatarSpec(
  rawBotJsonText: string,
  archetype: BotArchetype
): MascotAvatarSpec | null {
  const parsed = parseOptionalBotJsonObject(rawBotJsonText);
  if (!parsed || typeof parsed.avatar !== 'string') return null;
  return parseMascotTokenSpec(parsed.avatar, rawBotJsonText, archetype);
}

function buildEarMarkup(variant: number, furMain: string, earInner: string): string {
  if (variant === 1) {
    return `<circle cx="19" cy="18" r="6.2" fill="${furMain}"/><circle cx="19" cy="18" r="3.2" fill="${earInner}"/>` +
      `<circle cx="45" cy="18" r="6.2" fill="${furMain}"/><circle cx="45" cy="18" r="3.2" fill="${earInner}"/>`;
  }
  if (variant === 2) {
    return `<polygon points="15,27 17,9 29,21" fill="${furMain}"/><polygon points="18,24 19,13 26,21" fill="${earInner}"/>` +
      `<polygon points="49,27 47,9 35,21" fill="${furMain}"/><polygon points="46,24 45,13 38,21" fill="${earInner}"/>`;
  }
  return `<polygon points="17,27 21,11 30,22" fill="${furMain}"/><polygon points="20.5,24 22.3,15.2 27.5,22" fill="${earInner}"/>` +
    `<polygon points="47,27 43,11 34,22" fill="${furMain}"/><polygon points="43.5,24 41.7,15.2 36.5,22" fill="${earInner}"/>`;
}

function buildOutfitMarkup(outfit: string | null, trimHex: string): string {
  if (!outfit) {
    return `<path d="M22 49.5 Q32 53.5 42 49.5" fill="none" stroke="${trimHex}" stroke-width="2.6" stroke-linecap="round"/>`;
  }
  if (outfit === 'security') {
    return `<path d="M18 22.5 C21 15, 43 15, 46 22.5 Z" fill="#283848"/>` +
      `<rect x="17" y="21.5" width="30" height="3" rx="1.4" fill="#1B2632"/>` +
      `<polygon points="32,17.2 34.4,18.6 33.6,21 30.4,21 29.6,18.6" fill="#E3B95B"/>` +
      `<path d="M21 50 Q32 54 43 50" fill="none" stroke="#283848" stroke-width="3.2" stroke-linecap="round"/>`;
  }
  if (outfit === 'builder' || outfit === 'engineer') {
    return `<path d="M18 23.5 C20 14.8, 44 14.8, 46 23.5 Z" fill="#EAB833"/>` +
      `<rect x="16" y="22.5" width="32" height="3" rx="1.5" fill="#CF9A1E"/>` +
      `<path d="M21 50 Q32 54 43 50" fill="none" stroke="#CF9A1E" stroke-width="2.8" stroke-linecap="round"/>`;
  }
  if (outfit === 'scholar' || outfit === 'academic') {
    return `<circle cx="25" cy="34.5" r="4.5" fill="none" stroke="#23272D" stroke-width="1.9"/>` +
      `<circle cx="39" cy="34.5" r="4.5" fill="none" stroke="#23272D" stroke-width="1.9"/>` +
      `<line x1="29.5" y1="34.5" x2="34.5" y2="34.5" stroke="#23272D" stroke-width="1.8"/>`;
  }
  const idx = hashToken(outfit) % 3;
  if (idx === 0) {
    return `<path d="M16 32 C16 17, 48 17, 48 32" fill="none" stroke="#D95B38" stroke-width="2.8"/>` +
      `<rect x="13" y="29" width="5" height="10" rx="2.2" fill="#D95B38"/><rect x="46" y="29" width="5" height="10" rx="2.2" fill="#D95B38"/>`;
  }
  if (idx === 1) {
    return `<path d="M17 24 C19 14, 39 13, 44 21 Z" fill="#46688A"/>`;
  }
  return `<path d="M20 49.5 Q32 55 44 49.5" fill="none" stroke="#B84B39" stroke-width="3.8" stroke-linecap="round"/>`;
}

/**
 * Deterministically synthesizes a zero-network Low-poly mascot SVG data URI from a sanitized
 * `bot.json` mascot specification (`mascot:<CODE>`, `avatarColor`, `avatarOutfit`).
 */
export function synthesizeMascotSvgDataUri(spec: MascotAvatarSpec): string {
  const h = hashToken(spec.code);
  const facetHex = shadeHex(spec.bgHex, -22);
  const trimHex = shadeHex(spec.bgHex, -58);
  const furTones = ['#FDFBF6', '#FAF3E6', '#F4EFE8', '#FBF7EE'] as const;
  const furMain = furTones[h % furTones.length]!;
  const furShade = shadeHex(furMain, -16);
  const earInner = '#F1D9CB';
  const badgeText = spec.code.slice(0, 4);

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">`,
    `<rect width="64" height="64" rx="16" fill="${spec.bgHex}"/>`,
    `<polygon points="0,0 64,0 64,25 0,41" fill="${facetHex}" opacity="0.34"/>`,
    buildEarMarkup(h % 3, furMain, earInner),
    `<polygon points="20,23 32,19 44,23 49,33 45,45 32,50 19,45 15,33" fill="${furMain}"/>`,
    `<polygon points="32,19 44,23 49,33 45,45 32,50" fill="${furShade}" opacity="0.52"/>`,
    `<polygon points="22,47 32,50 42,47 45,58 19,58" fill="${furMain}"/>`,
    `<circle cx="25" cy="34.5" r="2.6" fill="#1B1D20"/><circle cx="24.2" cy="33.7" r="0.9" fill="#FFFFFF"/>`,
    `<circle cx="39" cy="34.5" r="2.6" fill="#1B1D20"/><circle cx="38.2" cy="33.7" r="0.9" fill="#FFFFFF"/>`,
    `<polygon points="29.2,39.2 34.8,39.2 32,42.6" fill="#181A1D"/>`,
    `<path d="M29.4 44.1 Q32 45.9 34.6 44.1" fill="none" stroke="#7E756B" stroke-width="1.3" stroke-linecap="round"/>`,
    buildOutfitMarkup(spec.outfit, trimHex),
    `<rect x="40" y="48" width="20" height="12" rx="5" fill="${trimHex}" opacity="0.88"/>`,
    `<text x="50" y="56.6" text-anchor="middle" font-family="ui-monospace,monospace" font-size="7.5" font-weight="700" fill="#FFFFFF">${badgeText}</text>`,
    `</svg>`,
  ].join('');

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
