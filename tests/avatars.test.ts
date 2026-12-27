import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';

import { clearAvatarCache, collectIslandSnapshot, resolveBotAvatar } from '../src/worker/collector.ts';

function hasCommand(cmd: string, args: string[]): boolean {
  try {
    execFileSync(cmd, args, { stdio: 'ignore', timeout: 2000 });
    return true;
  } catch {
    return false;
  }
}

const HAS_SIPS = process.platform === 'darwin' && hasCommand('/usr/bin/sips', ['--version']);
const HAS_FFMPEG = hasCommand('ffmpeg', ['-version']);
const HAS_RESIZER = HAS_SIPS || HAS_FFMPEG;

const TINY_GIF_BYTES = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  'base64'
);

function pngChunk(type: string, data: Buffer): Buffer {
  const tag = Buffer.from(type, 'ascii');
  const body = Buffer.concat([tag, data]);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body) >>> 0, 0);
  return Buffer.concat([len, body, crc]);
}

function makeSyntheticRgbaPng(width: number, height: number, transparentBg = false, seed = 7): Buffer {
  const rowLen = 1 + width * 4;
  const raw = Buffer.alloc(height * rowLen);
  let state = (seed * 2654435761) >>> 0;
  const half = width / 2;
  const radiusSq = (width * 0.4) ** 2;
  for (let y = 0; y < height; y++) {
    const rowOff = y * rowLen;
    raw[rowOff] = 0;
    for (let x = 0; x < width; x++) {
      if ((x & 1) === 0) {
        state = (state ^ (state << 13)) >>> 0;
        state = (state ^ (state >>> 17)) >>> 0;
        state = (state ^ (state << 5)) >>> 0;
      }
      const off = rowOff + 1 + x * 4;
      const noise = state & 0x3f;
      raw[off] = ((x * 220) / width + noise) & 0xff;
      raw[off + 1] = ((y * 200) / height + ((state >>> 6) & 0x3f)) & 0xff;
      raw[off + 2] = (((x + y) * 110) / width + ((state >>> 12) & 0x3f)) & 0xff;
      const inside = (x - half) ** 2 + (y - half) ** 2 <= radiusSq;
      raw[off + 3] = transparentBg && !inside ? 0 : 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = zlib.deflateSync(raw, { level: 4 });
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function decodeDataUriBytes(uri: string): { mime: string; bytes: Buffer } {
  const m = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(uri);
  assert.ok(m, `Expected raster base64 data URI, got ${uri.slice(0, 48)}`);
  return { mime: m[1]!.toLowerCase(), bytes: Buffer.from(m[2]!, 'base64') };
}

function readTopLeftPngAlpha(pngBytes: Buffer): number {
  let offset = 8;
  let width = 0;
  let colorType = 0;
  const idats: Buffer[] = [];
  while (offset + 8 <= pngBytes.length) {
    const len = pngBytes.readUInt32BE(offset);
    const type = pngBytes.subarray(offset + 4, offset + 8).toString('ascii');
    const chunk = pngBytes.subarray(offset + 8, offset + 8 + len);
    if (type === 'IHDR') {
      width = chunk.readUInt32BE(0);
      colorType = chunk[9]!;
    } else if (type === 'IDAT') {
      idats.push(chunk);
    }
    offset += 12 + len;
  }
  assert.equal(colorType, 6, 'Resized transparent PNG must preserve RGBA colorType 6');
  const raw = zlib.inflateSync(Buffer.concat(idats));
  assert.ok(HAS_RESIZER ? width > 0 && width <= 160 : width > 0 && width <= 512);
  const filter = raw[0]!;
  assert.ok(filter === 0 || filter === 1 || filter === 2 || filter === 3 || filter === 4);
  // Top-left pixel (x=0, y=0) has prior=0 and up=0 for every PNG filter type!
  return raw[4]!;
}

async function makeTempBotEnv(): Promise<{ homeDir: string; botsDir: string; botDir: string; roots: string[] }> {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'orcamily-avatar-test-'));
  const botsDir = path.join(homeDir, '.orca', 'bots');
  const botDir = path.join(botsDir, 'alpha-bot');
  await fs.mkdir(botDir, { recursive: true });
  const realRoot = await fs.realpath(path.join(homeDir, '.orca'));
  return { homeDir, botsDir, botDir, roots: [realRoot] };
}

test('auto discovery loads and downscales a realistic ~560 KiB 512x512 Orca avatar.png', async () => {
  const { homeDir, botDir } = await makeTempBotEnv();
  try {
    const realisticPng = makeSyntheticRgbaPng(512, 512, false, 11);
    assert.ok(
      realisticPng.length >= 480_000 && realisticPng.length <= 700_000,
      `Expected ~560 KiB synthetic PNG, got ${realisticPng.length} B`
    );
    await fs.writeFile(path.join(botDir, 'bot.json'), JSON.stringify({ id: 'u-1', name: 'Alpha' }), 'utf8');
    await fs.writeFile(path.join(botDir, 'SOUL.md'), '# Alpha\nTypeScript engineering builder.\n', 'utf8');
    await fs.writeFile(path.join(botDir, 'avatar.png'), realisticPng);

    const snap = await collectIslandSnapshot({ homeDir, enableCliProbe: false, enableGitProbe: false });
    const bot = snap.bots[0]!;
    assert.ok(bot.config.avatarDataUri, '560 KiB Orca avatar.png must not be silently dropped');
    const { mime, bytes } = decodeDataUriBytes(bot.config.avatarDataUri);
    if (HAS_RESIZER) {
      assert.ok(bot.config.avatarDataUri.length < 110 * 1024, 'Base64 data URI must be < 110 KiB');
      assert.ok(bytes.length < 80 * 1024, `Binary avatar payload must be < 80 KiB, got ${bytes.length} B`);
    } else {
      assert.equal(bytes.length, realisticPng.length, 'Without resizer, <=1 MiB PNG must inline raw');
    }
    if (mime === 'image/jpeg') {
      assert.equal(bytes[0], 0xff);
      assert.equal(bytes[1], 0xd8);
    } else {
      assert.equal(mime, 'image/png');
      assert.equal(bytes.subarray(0, 4).toString('hex'), '89504e47');
    }
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('transparent >256 KiB RGBA PNG preserves alpha transparency instead of turning corners black', async () => {
  const { homeDir, botDir, roots } = await makeTempBotEnv();
  try {
    const cutoutPng = makeSyntheticRgbaPng(512, 512, true, 23);
    assert.ok(cutoutPng.length > 262_144, `Expected >256 KiB cutout PNG, got ${cutoutPng.length} B`);
    await fs.writeFile(path.join(botDir, 'avatar.png'), cutoutPng);

    const res = await resolveBotAvatar(botDir, null, roots, 'CutoutBot', 'media', homeDir);
    assert.ok(res.avatarDataUri?.startsWith('data:image/png;base64,'), 'Transparent cutout must stay PNG');
    const { bytes } = decodeDataUriBytes(res.avatarDataUri!);
    assert.equal(readTopLeftPngAlpha(bytes), 0, 'Top-left corner alpha must remain 0 (transparent)');
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('in-memory cache serves repeated polls with 0 resize calls and invalidates on mtime or content update', async () => {
  const { homeDir, botDir, roots } = await makeTempBotEnv();
  try {
    clearAvatarCache();

    const avatarPath = path.join(botDir, 'avatar.png');
    await fs.writeFile(avatarPath, makeSyntheticRgbaPng(512, 512, false, 31));

    let resizeCalls = 0;
    const opts = { onResizeAttempt: () => { resizeCalls++; } };

    const first = await resolveBotAvatar(botDir, null, roots, 'Alpha', 'engineering', homeDir, opts);
    const second = await resolveBotAvatar(botDir, null, roots, 'Alpha', 'engineering', homeDir, opts);
    assert.ok(first.avatarDataUri);
    assert.equal(second.avatarDataUri, first.avatarDataUri);
    assert.equal(resizeCalls, 1, 'Second poll must hit in-memory cache without spawning resizer');

    const updatedPng = makeSyntheticRgbaPng(512, 512, true, 99);
    await fs.writeFile(avatarPath, updatedPng);
    const future = new Date(Date.now() + 5_000);
    await fs.utimes(avatarPath, future, future);

    const third = await resolveBotAvatar(botDir, null, roots, 'Alpha', 'engineering', homeDir, opts);
    assert.equal(resizeCalls, 2, 'Updated mtimeMs/size must invalidate cache and resize fresh');
    assert.notEqual(third.avatarDataUri, first.avatarDataUri);
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('supports avatar.gif and rejects symlink escapes outside canonicalRoots', async () => {
  const { homeDir, botDir, roots } = await makeTempBotEnv();
  const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), 'orcamily-avatar-outside-'));
  try {
    await fs.writeFile(path.join(botDir, 'avatar.gif'), TINY_GIF_BYTES);
    const gifRes = await resolveBotAvatar(botDir, null, roots, 'GifBot', 'content', homeDir);
    assert.ok(gifRes.avatarDataUri?.startsWith('data:image/gif;base64,'));

    await fs.rm(path.join(botDir, 'avatar.gif'));
    const outsidePng = path.join(outsideDir, 'secret.png');
    await fs.writeFile(outsidePng, makeSyntheticRgbaPng(64, 64, false, 3));
    await fs.symlink(outsidePng, path.join(botDir, 'avatar.png'));

    const escaped = await resolveBotAvatar(botDir, null, roots, 'SymBot', 'ops', homeDir);
    assert.equal(escaped.avatarDataUri, null);
    assert.ok(escaped.avatar.startsWith('data:image/svg+xml'));
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
    await fs.rm(outsideDir, { recursive: true, force: true });
  }
});

test('oversized (>4 MiB) and corrupt image files fall back gracefully to SVG without throwing', async () => {
  const { homeDir, botDir, roots } = await makeTempBotEnv();
  try {
    const avatarPath = path.join(botDir, 'avatar.png');
    await fs.writeFile(avatarPath, Buffer.alloc(4 * 1024 * 1024 + 2048, 0x41));
    const huge = await resolveBotAvatar(botDir, null, roots, 'HugeBot', 'general', homeDir);
    assert.equal(huge.avatarDataUri, null);
    assert.ok(huge.avatar.startsWith('data:image/svg+xml'));

    await fs.writeFile(avatarPath, Buffer.from('not-a-valid-png-binary-header', 'utf8'));
    const corrupt = await resolveBotAvatar(botDir, null, roots, 'CorruptBot', 'general', homeDir);
    assert.equal(corrupt.avatarDataUri, null);
    assert.ok(corrupt.avatar.startsWith('data:image/svg+xml'));
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('configuredAvatar rejects data:image/svg+xml XSS payloads and accepts bounded raster data URIs', async () => {
  const { homeDir, botDir, roots } = await makeTempBotEnv();
  try {
    const svgXss = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>';
    const rejected = await resolveBotAvatar(botDir, svgXss, roots, 'SafeBot', 'ops', homeDir);
    assert.equal(rejected.avatarDataUri, null, 'SVG data URI in configuredAvatar must not be trusted');
    assert.ok(rejected.avatar.startsWith('data:image/svg+xml;charset=utf-8,'));
    assert.ok(!decodeURIComponent(rejected.avatar).includes('onload'));

    const validGifUri = `data:image/gif;base64,${TINY_GIF_BYTES.toString('base64')}`;
    const accepted = await resolveBotAvatar(botDir, validGifUri, roots, 'SafeBot', 'ops', homeDir);
    assert.equal(accepted.avatarDataUri, validGifUri);
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('no-resizer fallback inlines raw image <= 1 MiB and safely drops raw image > 1 MiB', async () => {
  const { homeDir, botDir, roots } = await makeTempBotEnv();
  try {
    const avatarPath = path.join(botDir, 'avatar.png');

    const mediumPng = makeSyntheticRgbaPng(512, 512, false, 55);
    assert.ok(mediumPng.length > 262_144 && mediumPng.length <= 1_048_576);
    await fs.writeFile(avatarPath, mediumPng);

    const rawFallback = await resolveBotAvatar(botDir, null, roots, 'NoToolBot', 'media', homeDir, { resizer: 'none' });
    assert.ok(rawFallback.avatarDataUri?.startsWith('data:image/png;base64,'));
    assert.equal(decodeDataUriBytes(rawFallback.avatarDataUri!).bytes.length, mediumPng.length);

    const ffResized = await resolveBotAvatar(botDir, null, roots, 'FfBot', 'media', homeDir, { resizer: 'ffmpeg' });
    assert.ok(ffResized.avatarDataUri);
    if (HAS_FFMPEG) {
      assert.ok(decodeDataUriBytes(ffResized.avatarDataUri).bytes.length < 80 * 1024);
    } else {
      assert.equal(decodeDataUriBytes(ffResized.avatarDataUri).bytes.length, mediumPng.length);
    }

    const over1MiBPng = makeSyntheticRgbaPng(900, 900, false, 77);
    assert.ok(over1MiBPng.length > 1_048_576 && over1MiBPng.length < 4 * 1024 * 1024);
    await fs.writeFile(avatarPath, over1MiBPng);
    const future = new Date(Date.now() + 10_000);
    await fs.utimes(avatarPath, future, future);

    const dropped = await resolveBotAvatar(botDir, null, roots, 'BigNoTool', 'media', homeDir, { resizer: 'none' });
    assert.equal(dropped.avatarDataUri, null);
    assert.ok(dropped.avatar.startsWith('data:image/svg+xml'));
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});
