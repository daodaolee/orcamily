import path from 'node:path';
import zlib from 'node:zlib';

import type { BotArchetype } from '../protocol.ts';

const ARCHETYPE_ACCENT_HEX: Record<BotArchetype, { accent: string; ring: string }> = {
  engineering: { accent: '#235B4B', ring: '#79C496' },
  content: { accent: '#A84D2A', ring: '#F0B67F' },
  media: { accent: '#2E5678', ring: '#EE6A3E' },
  ops: { accent: '#3B626E', ring: '#83CCD3' },
  general: { accent: '#5E5473', ring: '#E0BE7D' },
};

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Generates a compact zero-network archetype-tinted Low-poly Westie SVG data URI avatar
 * for bots without a valid local raster image file.
 */
export function buildFallbackAvatarSvgDataUri(_name: string, archetype: BotArchetype): string {
  const colors = Object.hasOwn(ARCHETYPE_ACCENT_HEX, archetype)
    ? ARCHETYPE_ACCENT_HEX[archetype]
    : ARCHETYPE_ACCENT_HEX.general;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">` +
    `<rect width="64" height="64" rx="16" fill="${colors.accent}"/>` +
    `<polygon points="0,0 64,0 64,26 0,42" fill="#FFFFFF" opacity="0.11"/>` +
    `<polygon points="17,27 21,11 30,22" fill="#FBF9F4"/>` +
    `<polygon points="20.5,24 22.3,15.2 27.5,22" fill="#F1D9CB"/>` +
    `<polygon points="47,27 43,11 34,22" fill="#F4EFE4"/>` +
    `<polygon points="43.5,24 41.7,15.2 36.5,22" fill="#F1D9CB"/>` +
    `<polygon points="20,23 32,19 44,23 49,33 45,45 32,50 19,45 15,33" fill="#FDFBF6"/>` +
    `<polygon points="32,19 44,23 49,33 45,45 32,50" fill="#EAE3D5" opacity="0.5"/>` +
    `<polygon points="22,47 32,50 42,47 45,57 19,57" fill="#FAF7F0"/>` +
    `<path d="M22 49.5 Q32 53.5 42 49.5" fill="none" stroke="${colors.ring}" stroke-width="2.5" stroke-linecap="round"/>` +
    `<circle cx="25" cy="34.5" r="2.7" fill="#1B1D20"/><circle cx="24.2" cy="33.7" r="0.95" fill="#FFFFFF"/>` +
    `<circle cx="39" cy="34.5" r="2.7" fill="#1B1D20"/><circle cx="38.2" cy="33.7" r="0.95" fill="#FFFFFF"/>` +
    `<polygon points="29,39.2 35,39.2 32,42.8" fill="#181A1D"/>` +
    `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function detectImageMime(filePath: string): string | null {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  return null;
}

export function sniffRasterMime(buf: Buffer): string | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG_SIGNATURE)) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 6) {
    const head6 = buf.subarray(0, 6).toString('ascii');
    if (head6 === 'GIF87a' || head6 === 'GIF89a') return 'image/gif';
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

function unfilterRowHasTransparency(
  raw: Buffer,
  rowStart: number,
  stride: number,
  bpp: number,
  prev: Uint8Array,
  curr: Uint8Array
): boolean {
  const filter = raw[rowStart]!;
  for (let i = 0; i < stride; i++) {
    const x = raw[rowStart + 1 + i]!;
    const left = i >= bpp ? curr[i - bpp]! : 0;
    const up = prev[i]!;
    const upLeft = i >= bpp ? prev[i - bpp]! : 0;
    const recon =
      filter === 0 ? x
      : filter === 1 ? (x + left) & 0xff
      : filter === 2 ? (x + up) & 0xff
      : filter === 3 ? (x + ((left + up) >> 1)) & 0xff
      : (x + paeth(left, up, upLeft)) & 0xff;
    curr[i] = recon;
    if (i % bpp === bpp - 1 && recon < 250) return true;
  }
  return false;
}

export function pngHasTransparency(pngBytes: Buffer): boolean {
  if (sniffRasterMime(pngBytes) !== 'image/png') return false;
  let offset = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0, hasTrns = false;
  const idats: Buffer[] = [];
  while (offset + 8 <= pngBytes.length) {
    const len = pngBytes.readUInt32BE(offset);
    const type = pngBytes.subarray(offset + 4, offset + 8).toString('ascii');
    const chunk = pngBytes.subarray(offset + 8, offset + 8 + len);
    if (type === 'IHDR' && len >= 13) {
      width = chunk.readUInt32BE(0);
      height = chunk.readUInt32BE(4);
      bitDepth = chunk[8]!;
      colorType = chunk[9]!;
      interlace = chunk[12]!;
    } else if (type === 'tRNS') {
      hasTrns = colorType !== 3 || chunk.some((b) => b < 250);
    } else if (type === 'IDAT') {
      idats.push(chunk);
    }
    offset += 12 + len;
  }
  if (colorType === 0 || colorType === 2 || colorType === 3) return hasTrns;
  if ((colorType !== 4 && colorType !== 6) || bitDepth !== 8 || interlace !== 0 || !width || !height) return true;
  try {
    const raw = zlib.inflateSync(Buffer.concat(idats));
    const bpp = colorType === 6 ? 4 : 2;
    const stride = width * bpp;
    let prev = new Uint8Array(stride);
    let curr = new Uint8Array(stride);
    for (let y = 0; y < height; y++) {
      if (unfilterRowHasTransparency(raw, y * (1 + stride), stride, bpp, prev, curr)) return true;
      [prev, curr] = [curr, prev];
    }
    return false;
  } catch {
    return true;
  }
}
