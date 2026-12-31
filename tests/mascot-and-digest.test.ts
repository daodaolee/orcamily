import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import type { JsonValue, OrcaWorkerApi } from 'orca/worker';
import { pickLangText } from '../src/panel/i18n.ts';
import { localizeSignalWarning } from '../src/panel/localizeWarnings.ts';
import { avatar } from '../src/panel/views.ts';
import type { IslandSnapshot } from '../src/protocol.ts';
import activate, { deactivate } from '../src/worker.ts';
import { clearAvatarCache, collectIslandSnapshot, resolveBotAvatar } from '../src/worker/collector.ts';
import { DIGEST_STORAGE_KEY, loadStoredDigest } from '../src/worker/digestStorage.ts';
import { PARSER_VERSION } from '../src/worker/provenance.ts';

const ORCA_MAX_KEY_BYTES = 256 * 1024;

async function makeTempHome(prefix: string) {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  const orcaDir = path.join(homeDir, '.orca');
  const botsDir = path.join(orcaDir, 'bots');
  await fs.mkdir(botsDir, { recursive: true });
  return { homeDir, orcaDir, botsDir };
}

async function seedMascotBot(botsDir: string, slug: string, meta: Record<string, unknown>, soul: string) {
  const dir = path.join(botsDir, slug);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'bot.json'), JSON.stringify(meta), 'utf8');
  await fs.writeFile(path.join(dir, 'SOUL.md'), soul, 'utf8');
  return dir;
}

test('resolveBotAvatar & HUD avatar() synthesize crisp mascot:* SVGs and block injection tokens', async () => {
  const { homeDir, botsDir } = await makeTempHome('orcamily-mascot-');
  try {
    clearAvatarCache();
    const realRoot = await fs.realpath(path.join(homeDir, '.orca'));
    const dirA = await seedMascotBot(
      botsDir, 'mascot-a',
      { id: 'u-a', name: 'CourseBot', avatar: 'mascot:T1', avatarColor: '#c5dfb5', avatarOutfit: 'security' },
      '# CourseBot\nTraining curriculum.\n'
    );
    const dirB = await seedMascotBot(
      botsDir, 'mascot-b',
      { id: 'u-b', name: 'FieldBot', avatar: 'mascot:R3', avatarColor: '#f6e3a1', avatarOutfit: 'builder' },
      '# FieldBot\nEnterprise engineering.\n'
    );
    const dirBadCode = await seedMascotBot(
      botsDir, 'mascot-xss',
      { id: 'u-c', name: 'XssBot', avatar: 'mascot:T1" onload="alert(1)', avatarColor: '#fff' },
      '# XssBot\nTest.\n'
    );
    const dirBadAttrs = await seedMascotBot(
      botsDir, 'mascot-san',
      { id: 'u-d', name: 'SanBot', avatar: 'mascot:A2', avatarColor: 'url(javascript:alert(1))', avatarOutfit: '<script>x</script>' },
      '# SanBot\nTest.\n'
    );

    const resA = await resolveBotAvatar(dirA, null, [realRoot], 'CourseBot', 'content', homeDir);
    const resB = await resolveBotAvatar(dirB, null, [realRoot], 'FieldBot', 'engineering', homeDir);
    assert.ok(resA.avatarDataUri?.startsWith('data:image/svg+xml;charset=utf-8,'));
    assert.ok(resB.avatarDataUri?.startsWith('data:image/svg+xml;charset=utf-8,'));
    assert.notEqual(resA.avatarDataUri, resB.avatarDataUri);
    const svgA = decodeURIComponent(resA.avatarDataUri!.split(',')[1]!);
    assert.match(svgA, /#C5DFB5/i);
    assert.doesNotMatch(svgA, /https?:\/\/(?!www\.w3\.org\/2000\/svg)/i);

    const badCode = await resolveBotAvatar(dirBadCode, null, [realRoot], 'XssBot', 'general', homeDir);
    assert.equal(badCode.avatarDataUri, null);
    const cleanAttrs = await resolveBotAvatar(dirBadAttrs, null, [realRoot], 'SanBot', 'general', homeDir);
    assert.ok(cleanAttrs.avatarDataUri?.startsWith('data:image/svg+xml;charset=utf-8,'));
    assert.doesNotMatch(decodeURIComponent(cleanAttrs.avatarDataUri!.split(',')[1]!), /javascript:|<script|onload/i);

    const snap = await collectIslandSnapshot({ homeDir, enableCliProbe: false, enableGitProbe: false });
    const botA = snap.bots.find((b) => b.config.id === 'mascot-a')!;
    assert.ok(avatar(botA).includes(`src="${resA.avatarDataUri}"`));
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('R5 regression: explicit configuredAvatar="mascot:*" and avatarOutfit="none" resolve cleanly', async () => {
  const { homeDir, botsDir } = await makeTempHome('orcamily-mascot-r5-');
  try {
    clearAvatarCache();
    const realRoot = await fs.realpath(path.join(homeDir, '.orca'));
    const dirSec = await seedMascotBot(botsDir, 'm-sec', { id: 'u1', name: 'Sec', avatar: 'mascot:T1', avatarColor: '#c5dfb5', avatarOutfit: 'security' }, '# Sec\n');
    const dirPlain = await seedMascotBot(botsDir, 'm-plain', { id: 'u2', name: 'Plain', avatar: 'mascot:T1', avatarColor: '#c5dfb5', avatarOutfit: 'none' }, '# Plain\n');
    const resSec = await resolveBotAvatar(dirSec, null, [realRoot], 'Sec', 'content', homeDir);
    const resPlain = await resolveBotAvatar(dirPlain, 'mascot:T1', [realRoot], 'Plain', 'content', homeDir);
    assert.ok(resPlain.avatarDataUri?.startsWith('data:image/svg+xml;charset=utf-8,'));
    assert.notEqual(resPlain.avatarDataUri, resSec.avatarDataUri, 'outfit=none must omit security headgear');
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('F1 regression: Object.prototype keys in avatarColor and i18n lookup tables fall back to strings without crashing', async () => {
  const { homeDir, botsDir } = await makeTempHome('orcamily-proto-f1-');
  const protoKeys = ['constructor', '__proto__', 'toString'] as const;
  try {
    clearAvatarCache();
    for (let i = 0; i < protoKeys.length; i++) {
      const k = protoKeys[i]!;
      await seedMascotBot(botsDir, `p-${i}`, { id: `u-${i}`, name: `Proto${i}`, avatar: 'mascot:T1', avatarColor: k, avatarOutfit: k }, '# Proto\n');
      assert.equal(localizeSignalWarning(k, 'en'), k);
      assert.equal(pickLangText(k, 'en'), k);
      assert.equal(pickLangText(k, 'zh'), k);
    }
    const snap = await collectIslandSnapshot({ homeDir, enableCliProbe: false, enableGitProbe: false });
    assert.equal(snap.bots.length, 3);
    for (const b of snap.bots) {
      assert.ok(b.config.avatarDataUri?.startsWith('data:image/svg+xml;charset=utf-8,'));
    }
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('R1 regression: double-escaped quote-heavy shards stay < 256 KiB and mismatched inner fingerprint returns null', async () => {
  const { homeDir, orcaDir, botsDir } = await makeTempHome('orcamily-quote-shards-');
  try {
    const quoteHeavy = JSON.stringify({ cmd: 'echo "nested \\"quoted\\" payload"', sample: '"a\\b"'.repeat(700) });
    const botEntries = [];
    for (let i = 1; i <= 6; i++) {
      const id = `bot-${i}`;
      const dir = await seedMascotBot(botsDir, id, { id: `u-${i}`, name: `Res${i}` }, `# Res${i}\nEngineering.\n`);
      const lines = Array.from({ length: 12 }, (_, k) => `- 2026-12-${String((k % 28) + 1).padStart(2, '0')} 架构定版 ${i}-${k}：引文 ${quoteHeavy}`).join('\n');
      await fs.writeFile(path.join(dir, 'MEMORY.md'), lines, 'utf8');
      botEntries.push({ id, orcaBotId: `u-${i}`, name: `Res${i}`, archetype: 'engineering', botDir: dir });
    }
    await fs.writeFile(path.join(orcaDir, 'orcamily.json'), JSON.stringify({ schemaVersion: 1, bots: botEntries }), 'utf8');
    const prevHome = process.env.ORCAMILY_HOME;
    process.env.ORCAMILY_HOME = homeDir;
    try {
      const store = new Map<string, JsonValue>();
      const harness = createStrictCapWorkerHarness(store);
      const snap = await harness.requestSnapshot(true);
      assert.equal(snap.activeBotCount, 6);
      assert.ok(harness.setSizes.length >= 2 && harness.setSizes.every((b) => b <= ORCA_MAX_KEY_BYTES));
      assert.equal(harness.logs.length, 0);

      // Tamper inner part.0 fingerprint while keeping outer head fingerprint valid
      const p0 = String(store.get(`${DIGEST_STORAGE_KEY}.part.0`) ?? '');
      store.set(`${DIGEST_STORAGE_KEY}.part.0`, p0.replace(`${PARSER_VERSION}|`, `${PARSER_VERSION}|tampered-`));
      const loaded = await loadStoredDigest({ get: async (k) => store.get(k) ?? null, set: async () => undefined }, DIGEST_STORAGE_KEY, PARSER_VERSION);
      assert.equal(loaded, null, 'Mismatched inner shard fingerprint must be rejected');
    } finally {
      deactivate();
      if (prevHome === undefined) delete process.env.ORCAMILY_HOME;
      else process.env.ORCAMILY_HOME = prevHome;
    }
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

async function seedLargeHistoryHome() {
  const { homeDir, orcaDir, botsDir } = await makeTempHome('orcamily-large-digest-');
  const wsDir = path.join(homeDir, 'workspace');
  await fs.mkdir(wsDir, { recursive: true });
  const botEntries = [];
  for (let i = 1; i <= 10; i++) {
    const id = `bot-${i}`;
    const dir = await seedMascotBot(botsDir, id, { id: `u-${i}`, name: `Resident${i}` }, `# Resident${i}\nEngineering builder ${i}.\n`);
    const memLines = Array.from({ length: 18 }, (_, k) =>
      `- 2026-12-${String((k % 28) + 1).padStart(2, '0')} 架构定版决策 ${i}-${k}：已将独立流水线正式移交 Resident${(i % 10) + 1} 负责，确保跨模块可核验引文完整保留（细节锚点：${'段'.repeat(260)}）。`
    ).join('\n');
    await fs.writeFile(path.join(dir, 'MEMORY.md'), memLines, 'utf8');
    botEntries.push({ id, orcaBotId: `u-${i}`, name: `Resident${i}`, archetype: 'engineering', botDir: dir });
  }
  const msPath = path.join(wsDir, 'MILESTONES.md');
  const msBlocks = Array.from({ length: 45 }, (_, m) => [
    `### 2026-12-${String((m % 28) + 1).padStart(2, '0')} · [Resident1 / Resident2 / Resident3] Milestone ${m}`,
    `- **Outcome**: Delivered verified multi-resident milestone ${m} (${'果'.repeat(320)}).`,
    `- **Decision / Boundary**: Keep strict zero-network local confinement (${'界'.repeat(240)}).`,
  ].join('\n')).join('\n\n');
  await fs.writeFile(msPath, `# Milestones\n\n${msBlocks}\n`, 'utf8');
  await fs.writeFile(
    path.join(orcaDir, 'orcamily.json'),
    JSON.stringify({ schemaVersion: 1, milestonesPath: msPath, allowedRoots: [botsDir, wsDir], bots: botEntries }),
    'utf8'
  );
  return { homeDir, msPath };
}

function createStrictCapWorkerHarness(store: Map<string, JsonValue>, failWith?: string) {
  const logs: string[] = [];
  let snapshotHandler: ((input: unknown) => Promise<IslandSnapshot>) | null = null;
  const setSizes: number[] = [];
  const orca: OrcaWorkerApi = {
    log: (msg) => logs.push(msg),
    storage: {
      get: async (k) => store.get(k) ?? null,
      set: async (k, v) => {
        if (failWith) throw new Error(failWith);
        const bytes = Buffer.byteLength(JSON.stringify(v), 'utf8');
        setSizes.push(bytes);
        if (bytes > ORCA_MAX_KEY_BYTES) {
          throw Object.assign(new Error(`Value ${bytes} B exceeds 256 KiB`), { code: 'too_large' });
        }
        store.set(k, JSON.parse(JSON.stringify(v)) as JsonValue);
      },
      delete: async (k) => { store.delete(k); },
    },
    host: {
      has: () => false,
      call: async (method) => {
        if (method === 'workspace.list') return { workspaces: [] };
        if (method === 'agents.list') return { agents: [] };
        return { automations: [] };
      },
    },
    panels: {
      handle: (ch, fn) => { if (ch === 'island.snapshot') snapshotHandler = fn as (i: unknown) => Promise<IslandSnapshot>; },
      post: () => undefined,
    },
    commands: { register: () => undefined },
    events: { on: () => undefined },
  };
  activate(orca);
  return { logs, setSizes, requestSnapshot: (force = true) => snapshotHandler!({ forceRefresh: force }) };
}

test('worker compacts/shards >400 KiB provenance digest below Orca 256 KiB per-key cap, round-trips losslessly, and logs redacted storage errors', async () => {
  const { homeDir, msPath } = await seedLargeHistoryHome();
  const prevHome = process.env.ORCAMILY_HOME;
  process.env.ORCAMILY_HOME = homeDir;
  try {
    const store = new Map<string, JsonValue>();
    const run1 = createStrictCapWorkerHarness(store);
    const snap1 = await run1.requestSnapshot(true);
    assert.equal(snap1.totalMilestones, 45);
    assert.ok(store.has('orcamily.diskDigest.v3'), 'orcamily.diskDigest.v3 must persist without exceeding 256 KiB');
    assert.ok(run1.setSizes.length >= 1 && run1.setSizes.every((b) => b <= 200 * 1024));
    deactivate();

    // Remove MILESTONES.md body? No — keep mtime/size identical so cold worker2 reuses stored digest with 0 re-parse drift!
    assert.ok((await fs.stat(msPath)).size > 20_000);
    const run2 = createStrictCapWorkerHarness(store);
    const snap2 = await run2.requestSnapshot(true);
    assert.equal(run2.setSizes.length, 0, 'Unchanged files on cold worker boot must hit hydrated storage digest');
    assert.equal(snap2.totalMilestones, 45);
    assert.equal(snap2.bots[0]!.provenance.length, snap1.bots[0]!.provenance.length);
    assert.equal(snap2.bridges.length, snap1.bridges.length);
    deactivate();

    // Storage failure logs redacted warning cleanly without breaking snapshot response
    const failing = createStrictCapWorkerHarness(new Map(), 'Quota exceeded token=secretStoreTok987654');
    const snap3 = await failing.requestSnapshot(true);
    assert.equal(snap3.totalMilestones, 45);
    assert.equal(failing.logs.length, 1, 'Storage write failure must be logged rather than silently swallowed');
    assert.doesNotMatch(failing.logs[0]!, /secretStoreTok987654/);
  } finally {
    deactivate();
    if (prevHome === undefined) delete process.env.ORCAMILY_HOME;
    else process.env.ORCAMILY_HOME = prevHome;
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});
