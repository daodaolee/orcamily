import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import type { BotArchetype } from '../protocol.ts';
import {
  buildFallbackAvatarSvgDataUri,
  detectImageMime,
  pngHasTransparency,
  sniffRasterMime,
} from './avatarCodec.ts';
import {
  parseMascotAvatarSpec,
  parseMascotTokenSpec,
  synthesizeMascotSvgDataUri,
} from './mascotSvg.ts';
import { isPathWithinAllowedRoots, readBoundedSafeFile } from './provenance.ts';

export {
  buildFallbackAvatarSvgDataUri,
  detectImageMime,
  parseMascotAvatarSpec,
  sniffRasterMime,
  synthesizeMascotSvgDataUri,
};

const execFileAsync = promisify(execFile);

export const INLINE_DIRECT_BYTES = 262_144; // 256 KiB direct inline threshold
export const MAX_AVATAR_BYTES = INLINE_DIRECT_BYTES;
export const MAX_AVATAR_RAW_FALLBACK_BYTES = 1_048_576; // 1 MiB raw fallback if no resizer
export const MAX_AVATAR_SOURCE_BYTES = 4 * 1024 * 1024; // 4 MiB max accepted avatar source
export const MAX_CONFIGURED_DATA_URI_CHARS = 1_468_006; // ~1.4 MiB base64 data URI cap

const AVATAR_TARGET_MAX_EDGE = 160;
const AVATAR_CACHE_MAX_ENTRIES = 64;
const RESIZE_TIMEOUT_MS = 2500;
const AVATAR_FILENAMES = ['avatar.png', 'avatar.jpg', 'avatar.jpeg', 'avatar.webp', 'avatar.gif'] as const;

export interface ResolveAvatarOptions {
  resizer?: 'auto' | 'sips' | 'ffmpeg' | 'none';
  onResizeAttempt?: (tool: 'sips' | 'ffmpeg') => void;
}

const avatarDataUriCache = new Map<string, string>();

export function clearAvatarCache(): void {
  avatarDataUriCache.clear();
}

function readAvatarCache(key: string): string | null {
  const hit = avatarDataUriCache.get(key);
  if (!hit) return null;
  avatarDataUriCache.delete(key);
  avatarDataUriCache.set(key, hit);
  return hit;
}

function writeAvatarCache(key: string, dataUri: string): void {
  if (avatarDataUriCache.has(key)) avatarDataUriCache.delete(key);
  while (avatarDataUriCache.size >= AVATAR_CACHE_MAX_ENTRIES) {
    const oldest = avatarDataUriCache.keys().next().value;
    if (oldest === undefined) break;
    avatarDataUriCache.delete(oldest);
  }
  avatarDataUriCache.set(key, dataUri);
}

function expandHome(p: string, homeDir: string): string {
  if (p === '~') return homeDir;
  if (p.startsWith('~/')) return path.join(homeDir, p.slice(2));
  return p;
}

function validateConfiguredRasterDataUri(trimmed: string): string | null {
  if (trimmed.length > MAX_CONFIGURED_DATA_URI_CHARS) return null;
  const m = /^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(trimmed);
  if (!m) return null;
  const head = Buffer.from(m[2]!.slice(0, 32), 'base64');
  return sniffRasterMime(head) ? trimmed : null;
}

function encodeVerifiedBuffer(buf: Buffer): string | null {
  const actualMime = sniffRasterMime(buf);
  return actualMime ? `data:${actualMime};base64,${buf.toString('base64')}` : null;
}

async function runSipsResize(
  srcPath: string,
  scratchDir: string,
  sourceMime: string,
  onAttempt?: (tool: 'sips' | 'ffmpeg') => void
): Promise<Buffer | null> {
  onAttempt?.('sips');
  const edge = String(AVATAR_TARGET_MAX_EDGE);
  const jpgOut = path.join(scratchDir, 'out.jpg');
  const execOpts = { timeout: RESIZE_TIMEOUT_MS, windowsHide: true };
  try {
    if (sourceMime === 'image/jpeg') {
      await execFileAsync('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '82', '-Z', edge, srcPath, '--out', jpgOut], execOpts);
      return await fs.readFile(jpgOut);
    }
    const pngOut = path.join(scratchDir, 'out.png');
    await execFileAsync('/usr/bin/sips', ['-s', 'format', 'png', '-Z', edge, srcPath, '--out', pngOut], execOpts);
    const pngBuf = await fs.readFile(pngOut);
    if (pngHasTransparency(pngBuf)) return pngBuf;
    await execFileAsync('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '82', pngOut, '--out', jpgOut], execOpts);
    return await fs.readFile(jpgOut);
  } catch {
    return null;
  }
}

async function runFfmpegResize(
  srcPath: string,
  scratchDir: string,
  sourceMime: string,
  onAttempt?: (tool: 'sips' | 'ffmpeg') => void
): Promise<Buffer | null> {
  onAttempt?.('ffmpeg');
  const scale = `scale=${AVATAR_TARGET_MAX_EDGE}:${AVATAR_TARGET_MAX_EDGE}:force_original_aspect_ratio=decrease`;
  const jpgOut = path.join(scratchDir, 'ff-out.jpg');
  const execOpts = { timeout: RESIZE_TIMEOUT_MS, windowsHide: true };
  try {
    if (sourceMime === 'image/jpeg') {
      await execFileAsync('ffmpeg', ['-y', '-v', 'error', '-i', srcPath, '-vf', scale, '-frames:v', '1', '-q:v', '4', jpgOut], execOpts);
      return await fs.readFile(jpgOut);
    }
    const pngOut = path.join(scratchDir, 'ff-out.png');
    await execFileAsync('ffmpeg', ['-y', '-v', 'error', '-i', srcPath, '-vf', scale, '-frames:v', '1', pngOut], execOpts);
    const pngBuf = await fs.readFile(pngOut);
    if (pngHasTransparency(pngBuf)) return pngBuf;
    await execFileAsync('ffmpeg', ['-y', '-v', 'error', '-i', pngOut, '-q:v', '4', jpgOut], execOpts);
    return await fs.readFile(jpgOut);
  } catch {
    return null;
  }
}

async function resizeAvatarToDataUri(
  realPath: string,
  sourceMime: string,
  options?: ResolveAvatarOptions
): Promise<string | null> {
  const mode = options?.resizer ?? 'auto';
  if (mode === 'none') return null;
  const scratchDir = await fs.mkdtemp(path.join(os.tmpdir(), 'orcamily-avatar-'));
  try {
    let buf: Buffer | null = null;
    if (mode === 'sips' || (mode === 'auto' && process.platform === 'darwin')) {
      buf = await runSipsResize(realPath, scratchDir, sourceMime, options?.onResizeAttempt);
    }
    if (!buf && (mode === 'ffmpeg' || mode === 'auto')) {
      buf = await runFfmpegResize(realPath, scratchDir, sourceMime, options?.onResizeAttempt);
    }
    return buf ? encodeVerifiedBuffer(buf) : null;
  } finally {
    await fs.rm(scratchDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function loadUncachedAvatarUri(
  realPath: string,
  sizeBytes: number,
  extMime: string,
  options?: ResolveAvatarOptions
): Promise<string | null> {
  if (sizeBytes <= INLINE_DIRECT_BYTES) {
    return encodeVerifiedBuffer(await fs.readFile(realPath));
  }
  const resized = await resizeAvatarToDataUri(realPath, extMime, options);
  if (resized) return resized;
  if (sizeBytes <= MAX_AVATAR_RAW_FALLBACK_BYTES) {
    return encodeVerifiedBuffer(await fs.readFile(realPath));
  }
  return null;
}

async function resolveAvatarCandidate(
  candidate: string,
  canonicalRoots: string[],
  options?: ResolveAvatarOptions
): Promise<string | null> {
  const extMime = detectImageMime(candidate);
  if (!extMime) return null;
  try {
    const realPath = await fs.realpath(candidate);
    if (!isPathWithinAllowedRoots(realPath, canonicalRoots)) return null;
    const st = await fs.stat(realPath);
    if (!st.isFile() || st.size === 0 || st.size > MAX_AVATAR_SOURCE_BYTES) return null;

    const cacheKey = `${realPath}:${st.size}:${Math.trunc(st.mtimeMs)}:${options?.resizer ?? 'auto'}`;
    const cached = readAvatarCache(cacheKey);
    if (cached) return cached;

    const dataUri = await loadUncachedAvatarUri(realPath, st.size, extMime, options);
    if (dataUri) writeAvatarCache(cacheKey, dataUri);
    return dataUri;
  } catch {
    return null;
  }
}

/**
 * Safely resolves an optional local avatar image (explicit configured path/raster data URI or
 * `avatar.{png,jpg,jpeg,webp,gif}` inside `botDir`) within `canonicalRoots`:
 * - `<= 256 KiB` valid raster images inline directly;
 * - `256 KiB .. 4 MiB` images downscale to `<= 160px` (preserving PNG alpha or compact JPEG 82)
 *   with an in-memory `realPath:size:mtimeMs` cache (`<= 1 MiB` raw fallback if no resizer exists).
 */
export async function resolveBotAvatar(
  botDir: string,
  configuredAvatar: string | null | undefined,
  canonicalRoots: string[],
  botName: string,
  archetype: BotArchetype,
  homeDir: string,
  options?: ResolveAvatarOptions
): Promise<{ avatar: string; avatarDataUri: string | null }> {
  const fallback = buildFallbackAvatarSvgDataUri(botName, archetype);
  const candidates: string[] = [];

  if (configuredAvatar && typeof configuredAvatar === 'string') {
    const trimmed = configuredAvatar.trim();
    if (trimmed.toLowerCase().startsWith('mascot:')) {
      const botJson = botDir
        ? await readBoundedSafeFile(path.join(botDir, 'bot.json'), canonicalRoots, 32_768)
        : null;
      const spec = parseMascotTokenSpec(trimmed, botJson?.content, archetype);
      if (!spec) return { avatar: fallback, avatarDataUri: null };
      const mascotUri = synthesizeMascotSvgDataUri(spec);
      return { avatar: mascotUri, avatarDataUri: mascotUri };
    }
    if (trimmed.startsWith('data:image/')) {
      const validDataUri = validateConfiguredRasterDataUri(trimmed);
      if (validDataUri) return { avatar: validDataUri, avatarDataUri: validDataUri };
    } else if (trimmed.startsWith('/') || trimmed.startsWith('~/')) {
      candidates.push(expandHome(trimmed, homeDir));
    }
  }

  if (botDir) {
    for (const fname of AVATAR_FILENAMES) {
      candidates.push(path.join(botDir, fname));
    }
  }

  for (const candidate of candidates) {
    const dataUri = await resolveAvatarCandidate(candidate, canonicalRoots, options);
    if (dataUri) return { avatar: dataUri, avatarDataUri: dataUri };
  }

  if ((!configuredAvatar || !configuredAvatar.trim()) && botDir) {
    const botJson = await readBoundedSafeFile(path.join(botDir, 'bot.json'), canonicalRoots, 32_768);
    const mascotSpec = botJson ? parseMascotAvatarSpec(botJson.content, archetype) : null;
    if (mascotSpec) {
      const mascotUri = synthesizeMascotSvgDataUri(mascotSpec);
      return { avatar: mascotUri, avatarDataUri: mascotUri };
    }
  }

  return { avatar: fallback, avatarDataUri: null };
}
