import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { displaySnapshot, strings } from '../src/panel/i18n.ts';
import { inbox, work } from '../src/panel/views.ts';
import {
  clearCliLiveCache,
  collectIslandSnapshot,
  type CliExecRunner,
} from '../src/worker/collector.ts';

async function makeTempHome(prefix: string) {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  const orcaDir = path.join(homeDir, '.orca');
  const botsDir = path.join(orcaDir, 'bots');
  await fs.mkdir(botsDir, { recursive: true });
  return { homeDir, orcaDir, botsDir };
}

async function seedBotDir(
  botsDir: string,
  slug: string,
  meta: Record<string, unknown>,
  soulMd: string,
  memoryMd = ''
) {
  const dir = path.join(botsDir, slug);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'bot.json'), JSON.stringify(meta), 'utf8');
  await fs.writeFile(path.join(dir, 'SOUL.md'), soulMd, 'utf8');
  if (memoryMd) await fs.writeFile(path.join(dir, 'MEMORY.md'), memoryMd, 'utf8');
  return dir;
}

function makeDriftCliRunner(queriedItemBots: string[]): CliExecRunner {
  const liveBots = [
    { id: 'uuid-hub', name: 'Advisor', paused: false, chats: { count: 8 } },
    { id: 'uuid-ops', name: 'Beacon', paused: false, chats: { count: 3 } },
    { id: 'uuid-fde', name: 'Field Delivery', paused: false, chats: { count: 1 } },
    { id: 'uuid-ai', name: 'Course Studio', paused: false, chats: { count: 2 } },
  ];
  return async (_cmd, args) => {
    if (args[0] === 'bot' && args[1] === 'list') {
      return { stdout: JSON.stringify({ ok: true, result: { bots: liveBots } }) };
    }
    if (args[0] === 'automations') {
      return { stdout: JSON.stringify({ ok: true, result: { automations: [] } }) };
    }
    const botArg = args[args.indexOf('--bot') + 1] ?? '';
    queriedItemBots.push(botArg);
    if (botArg === 'uuid-ghost') throw new Error('No bot named uuid-ghost');
    return { stdout: JSON.stringify({ ok: true, result: { items: [] } }) };
  };
}

test('Tier 1 custom mode isolates deleted ghost bots, skips their CLI item probe, and warns on unconfigured active bots', async () => {
  const { homeDir, orcaDir, botsDir } = await makeTempHome('orcamily-reconcile-');
  try {
    clearCliLiveCache();
    await seedBotDir(botsDir, 'bot', { id: 'uuid-hub', name: 'Advisor' }, '# Advisor\nGeneral hub coordinator.\n');
    await seedBotDir(botsDir, 'bot-ops', { id: 'uuid-ops', name: 'Beacon' }, '# Beacon\nCloud server monitoring.\n');
    await seedBotDir(botsDir, 'fde', { id: 'uuid-fde', name: 'Field Delivery', avatar: 'mascot:R3' }, '# FDE\nEnterprise delivery.\n');
    await seedBotDir(botsDir, 'ai', { id: 'uuid-ai', name: 'Course Studio', avatar: 'mascot:T1' }, '# Courses\nTraining curriculum.\n');
    await fs.writeFile(
      path.join(orcaDir, 'orcamily.json'),
      JSON.stringify({
        schemaVersion: 1,
        bots: [
          { id: 'bot', orcaBotId: 'uuid-hub', name: 'Advisor', archetype: 'general' },
          { id: 'bot-ops', orcaBotId: 'uuid-ops', name: 'Beacon', archetype: 'ops' },
          { id: 'bot-ghost', orcaBotId: 'uuid-ghost', name: 'GhostWriter', archetype: 'content' },
        ],
      }),
      'utf8'
    );
    const queried: string[] = [];
    const snap = await collectIslandSnapshot({
      homeDir, enableCliProbe: true, enableGitProbe: false, cliRunner: makeDriftCliRunner(queried),
    });
    assert.ok(!queried.includes('uuid-ghost'), 'Deleted ghost bot must skip orca bot item list');
    assert.equal(snap.signalQuality, 'confirmed');
    assert.equal(snap.signalWarnings, undefined);
    const hub = snap.bots.find((b) => b.config.id === 'bot')!;
    const ghost = snap.bots.find((b) => b.config.id === 'bot-ghost')!;
    assert.equal(hub.signalQuality, 'confirmed');
    assert.equal(hub.signalWarnings, undefined);
    assert.equal(ghost.isMissing, true);
    assert.equal(ghost.signalQuality, 'unavailable');
    assert.equal(inbox(snap).badge, '0');
    assert.ok(snap.configWarnings?.some((w) => w.includes('GhostWriter') && w.includes('bot-ghost')));
    assert.ok(snap.configWarnings?.some((w) => w.includes('Field Delivery') && w.includes('Course Studio')));
    const zh = displaySnapshot(snap, 'zh');
    const en = displaySnapshot(snap, 'en');
    assert.ok(zh.configWarnings?.every((w) => /\p{Script=Han}/u.test(w)));
    assert.ok(en.configWarnings?.every((w) => !/\p{Script=Han}/u.test(w)));
    assert.match(work(zh.bots.find((b) => b.config.id === 'bot-ghost')!, zh, strings('zh')), /不存在|未找到/);
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

function makeSingleFailRunner(failBotId: string): CliExecRunner {
  const bots = [
    { id: 'u-bot-x', name: 'Alpha', paused: false, chats: { count: 1 } },
    { id: 'u-bot-y', name: 'Bravo', paused: false, chats: { count: 2 } },
    { id: 'u-bot-z', name: 'Charlie', paused: false, chats: { count: 3 } },
  ];
  return async (_cmd, args) => {
    if (args[0] === 'bot' && args[1] === 'list') return { stdout: JSON.stringify({ ok: true, result: { bots } }) };
    if (args[0] === 'automations') return { stdout: JSON.stringify({ ok: true, result: { automations: [] } }) };
    if (args[args.indexOf('--bot') + 1] === failBotId) throw new Error('Timeout');
    return { stdout: JSON.stringify({ ok: true, result: { items: [] } }) };
  };
}

test('single-bot item query failure stays scoped to the failing bot without poisoning healthy siblings', async () => {
  const { homeDir, orcaDir, botsDir } = await makeTempHome('orcamily-scope-warn-');
  try {
    clearCliLiveCache();
    for (const [id, name] of [['bot-x', 'Alpha'], ['bot-y', 'Bravo'], ['bot-z', 'Charlie']] as const) {
      await seedBotDir(botsDir, id, { id: `u-${id}`, name }, `# ${name}\nEngineering builder.\n`);
    }
    await fs.writeFile(
      path.join(orcaDir, 'orcamily.json'),
      JSON.stringify({
        schemaVersion: 1,
        bots: [
          { id: 'bot-x', orcaBotId: 'u-bot-x', name: 'Alpha', archetype: 'engineering' },
          { id: 'bot-y', orcaBotId: 'u-bot-y', name: 'Bravo', archetype: 'engineering' },
          { id: 'bot-z', orcaBotId: 'u-bot-z', name: 'Charlie', archetype: 'engineering' },
        ],
      }),
      'utf8'
    );
    const snap = await collectIslandSnapshot({
      homeDir, enableCliProbe: true, enableGitProbe: false, cliRunner: makeSingleFailRunner('u-bot-x'),
    });
    assert.equal(snap.signalQuality, 'partial');
    assert.ok(snap.signalWarnings?.some((w) => w.includes('Alpha')));
    const botX = snap.bots.find((b) => b.config.id === 'bot-x')!;
    const botY = snap.bots.find((b) => b.config.id === 'bot-y')!;
    const botZ = snap.bots.find((b) => b.config.id === 'bot-z')!;
    assert.equal(botX.signalQuality, 'partial');
    assert.deepEqual(botX.signalWarnings, ['该岛民事项列表探测超时']);
    assert.equal(botY.signalQuality, 'confirmed');
    assert.equal(botY.signalWarnings, undefined);
    assert.equal(botZ.signalQuality, 'confirmed');
    assert.equal(botZ.signalWarnings, undefined);
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

function makeR2CliRunner(queriedItems: string[], failAll = false): CliExecRunner {
  const bots = [
    { id: 'uuid-hub', name: 'General Hub', paused: false, chats: { count: 9 } },
    { id: 'uuid-steward', name: 'Desktop Steward', paused: false, chats: { count: 2 } },
  ];
  return async (_c, args) => {
    if (failAll) throw new Error('CLI offline');
    if (args[0] === 'bot' && args[1] === 'list') return { stdout: JSON.stringify({ ok: true, result: { bots } }) };
    if (args[0] === 'automations') return { stdout: JSON.stringify({ ok: true, result: { automations: [] } }) };
    const target = args[args.indexOf('--bot') + 1] ?? '';
    queriedItems.push(target);
    if (target !== 'uuid-hub' && target !== 'uuid-steward') throw new Error(`No bot ${target}`);
    return { stdout: JSON.stringify({ ok: true, result: { items: [] } }) };
  };
}

test('R2 regressions: omitted orcaBotId hydration, archive-only dirs, offline CLI non-false-positive, and warm fallback preservation', async () => {
  const { homeDir, orcaDir, botsDir } = await makeTempHome('orcamily-r2-');
  try {
    clearCliLiveCache();
    await seedBotDir(botsDir, 'bot', { id: 'uuid-hub', name: 'General Hub' }, '# General Hub\nCoordinator.\n');
    await seedBotDir(botsDir, 'bot-5', { id: 'uuid-steward', name: 'Desktop Steward' }, '# Steward\nEngineering.\n');
    await seedBotDir(botsDir, 'old-retired', { id: 'uuid-old', name: 'OldRetired' }, '# Old\nArchived.\n');
    await seedBotDir(botsDir, 'archived-cfg', { id: 'uuid-arch', name: 'ArchivedCfg' }, '# Arch\nDeleted in Orca.\n');
    await fs.writeFile(path.join(orcaDir, 'orcamily.json'), JSON.stringify({
      schemaVersion: 1,
      retiredPredecessors: [{ id: 'old-retired', label: 'old-retired (OldRetired)', anchorBotId: 'bot' }],
      bots: [
        { id: 'bot', name: 'General Hub', archetype: 'general' },
        { id: 'bot-5', name: 'Desktop Steward', archetype: 'engineering' },
        { id: 'archived-cfg', name: 'ArchivedCfg', archetype: 'content' },
        { id: 'remote-only', orcaBotId: 'uuid-remote', name: 'RemoteBot', archetype: 'ops' },
      ],
    }), 'utf8');

    const offline = await collectIslandSnapshot({ homeDir, enableCliProbe: false, enableGitProbe: false });
    assert.equal(offline.bots.find((b) => b.config.id === 'remote-only')!.isMissing, undefined);
    assert.ok(!offline.configWarnings?.some((w) => w.includes('RemoteBot')));

    const queried: string[] = [];
    const live = await collectIslandSnapshot({ homeDir, enableCliProbe: true, enableGitProbe: false, cliRunner: makeR2CliRunner(queried) });
    assert.deepEqual(queried.sort(), ['uuid-hub', 'uuid-steward']);
    assert.equal(live.signalQuality, 'confirmed');
    assert.equal(live.bots.find((b) => b.config.id === 'bot')!.chatCount, 9);
    assert.equal(live.bots.find((b) => b.config.id === 'archived-cfg')!.isMissing, true);
    assert.equal(live.bots.find((b) => b.config.id === 'remote-only')!.isMissing, true);
    assert.ok(!live.configWarnings?.some((w) => w.includes('OldRetired')));
    assert.ok(displaySnapshot(live, 'zh').configWarnings?.every((w) => /\p{Script=Han}/u.test(w)));

    const degraded = await collectIslandSnapshot({ homeDir, enableCliProbe: true, enableGitProbe: false, previousSnapshot: live, cliRunner: makeR2CliRunner([], true) });
    assert.equal(degraded.bots.find((b) => b.config.id === 'remote-only')!.isMissing, true);
    assert.equal(degraded.bots.find((b) => b.config.id === 'remote-only')!.signalQuality, 'unavailable');
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('F2 regression: non-throwing invalid orca bot list JSON treats CLI as unavailable instead of marking residents missing', async () => {
  const { homeDir, orcaDir, botsDir } = await makeTempHome('orcamily-f2-');
  try {
    clearCliLiveCache();
    await seedBotDir(botsDir, 'bot', { id: 'uuid-hub', name: 'General Hub' }, '# General Hub\nCoordinator.\n');
    await fs.writeFile(path.join(orcaDir, 'orcamily.json'), JSON.stringify({
      schemaVersion: 1,
      bots: [{ id: 'bot', orcaBotId: 'uuid-hub', name: 'General Hub', archetype: 'general' }],
    }), 'utf8');
    for (const badPayload of [{ ok: false }, { ok: true, result: {} }]) {
      const snap = await collectIslandSnapshot({
        homeDir, enableCliProbe: true, enableGitProbe: false,
        cliRunner: async (_c, args) => args[1] === 'list'
          ? { stdout: JSON.stringify(badPayload) }
          : { stdout: JSON.stringify({ ok: true, result: { automations: [], items: [] } }) },
      });
      assert.equal(snap.bots[0]!.isMissing, undefined);
      assert.ok(!snap.configWarnings?.some((w) => w.includes('missing from Orca')));
    }
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});
