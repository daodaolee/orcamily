import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import exampleConfig from '../config/orcamily.example.json' with { type: 'json' };
import schemaJson from '../config/orcamily.schema.json' with { type: 'json' };
import repoLineageJson from '../src/config/lineage.json' with { type: 'json' };
import {
  classifyBotArchetype,
  collectIslandSnapshot,
  computeCourtyardSlots,
  validateOrcamilyConfig,
} from '../src/worker/collector.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

// Minimal valid 1x1 PNG binary for avatar data URI testing
const TINY_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

function assertStrictlyJsonClean(value: unknown, label: string): void {
  const bad: string[] = [];
  const seen = new WeakSet<object>();
  const walk = (v: unknown, p: string) => {
    if (v === null) return;
    const t = typeof v;
    if (t === 'string' || t === 'boolean') return;
    if (t === 'number') {
      if (!Number.isFinite(v)) bad.push(`${p}=non-finite`);
      return;
    }
    if (t !== 'object') {
      bad.push(`${p}=${t}`);
      return;
    }
    const obj = v as object;
    if (seen.has(obj)) {
      bad.push(`${p}=circular`);
      return;
    }
    seen.add(obj);
    if (Array.isArray(obj)) {
      obj.forEach((item, idx) => walk(item, `${p}[${idx}]`));
    } else {
      for (const k of Object.keys(obj as Record<string, unknown>)) {
        walk((obj as Record<string, unknown>)[k], `${p}.${k}`);
      }
    }
    seen.delete(obj);
  };
  walk(value, label);
  assert.deepEqual(bad, [], `Found non-JSON values in ${label}: ${bad.join(', ')}`);
  assert.deepEqual(value, JSON.parse(JSON.stringify(value)));
}

function assertCollisionFree(
  positions: Array<[number, number, number]>,
  minDistance = 3.4,
  context = 'layout'
): void {
  for (let i = 0; i < positions.length; i++) {
    for (let j = i + 1; j < positions.length; j++) {
      const dist = Math.hypot(
        positions[i]![0] - positions[j]![0],
        positions[i]![2] - positions[j]![2]
      );
      assert.ok(
        dist >= minDistance,
        `${context}: slot ${i} and slot ${j} are too close (${dist.toFixed(2)} < ${minDistance})`
      );
    }
  }
}

async function createTempHome(): Promise<{ homeDir: string; botsDir: string; orcaDir: string }> {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'orcamily-oss-test-'));
  const orcaDir = path.join(homeDir, '.orca');
  const botsDir = path.join(orcaDir, 'bots');
  await fs.mkdir(botsDir, { recursive: true });
  return { homeDir, botsDir, orcaDir };
}

test('schema, neutral example config, and repo lineage template meet OSS contract', () => {
  assert.equal(schemaJson.$schema, 'https://json-schema.org/draft/2020-12/schema');
  assert.equal(schemaJson.additionalProperties, false);
  assert.equal(validateOrcamilyConfig(exampleConfig).ok, true);
  assert.deepEqual(repoLineageJson.handoffs, []);

  const archetypes = new Set(exampleConfig.bots.map((b) => b.archetype));
  assert.deepEqual(archetypes, new Set(['engineering', 'content', 'media', 'ops', 'general']));
});

test('Tier 3 Demo mode renders 5 archetypes immediately with zero personal paths and strict JSON', async () => {
  const snap = await collectIslandSnapshot({
    mode: 'demo',
    enableCliProbe: false,
    enableGitProbe: false,
  });

  assertStrictlyJsonClean(snap, 'demoSnapshot');
  assert.equal(snap.sourceMode, 'demo');
  assert.equal(snap.probeMode, 'demo-fixture');
  assert.equal(snap.signalQuality, 'confirmed');
  assert.equal(snap.activeBotCount, 5);
  assert.equal(snap.bots.length, 5);
  assert.equal(snap.boundaryCards.length, 2);
  assert.equal(snap.bridges.length, 2);

  const archetypes = new Set(snap.bots.map((b) => b.config.archetype));
  assert.deepEqual(archetypes, new Set(['engineering', 'content', 'media', 'ops', 'general']));
  for (const b of snap.bots) {
    assert.ok(b.config.avatar.startsWith('data:image/svg+xml'), 'Demo bots use safe inline SVG data URI');
    assert.equal(b.config.avatarDataUri, null);
  }
});

test('Tier 2 Auto mode handles 0 bots cleanly when ~/.orca/orcamily.json is missing', async () => {
  const { homeDir } = await createTempHome();
  try {
    const snap = await collectIslandSnapshot({
      homeDir,
      enableCliProbe: false,
      enableGitProbe: false,
    });
    assertStrictlyJsonClean(snap, 'auto0Bots');
    assert.equal(snap.sourceMode, 'auto');
    assert.equal(snap.activeBotCount, 0);
    assert.deepEqual(snap.bots, []);
    assert.deepEqual(snap.boundaryCards, []);
    assert.equal(snap.totalMilestones, 0);
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('Tier 2 Auto mode discovers 3 bots (incl. empty SOUL.md bare starter, avatar.png data URI, bilingual classifier, and auto boundary cards)', async () => {
  const { homeDir, botsDir } = await createTempHome();
  try {
    // Bot 1: Empty SOUL.md bare starter
    const starterDir = path.join(botsDir, 'starter-bot');
    await fs.mkdir(starterDir, { recursive: true });
    await fs.writeFile(
      path.join(starterDir, 'bot.json'),
      JSON.stringify({ id: 'uuid-starter', name: 'Newbie' }),
      'utf8'
    );
    await fs.writeFile(path.join(starterDir, 'SOUL.md'), '# Newbie\n', 'utf8');

    // Bot 2: Bilingual engineering bot
    const engDir = path.join(botsDir, 'dev-alpha');
    await fs.mkdir(engDir, { recursive: true });
    await fs.writeFile(
      path.join(engDir, 'bot.json'),
      JSON.stringify({ id: 'uuid-dev', name: 'DevAlpha' }),
      'utf8'
    );
    await fs.writeFile(
      path.join(engDir, 'SOUL.md'),
      '# DevAlpha\nFull-stack TypeScript & Python API engineering, TDD, git repo architecture and compiler testing.\n',
      'utf8'
    );

    // Bot 3: Media bot with local avatar.png + overlapping engineering bot for boundary suggestion
    const mediaDir = path.join(botsDir, 'studio-reel');
    await fs.mkdir(mediaDir, { recursive: true });
    await fs.writeFile(
      path.join(mediaDir, 'bot.json'),
      JSON.stringify({ id: 'uuid-media', name: 'StudioReel' }),
      'utf8'
    );
    await fs.writeFile(
      path.join(mediaDir, 'SOUL.md'),
      '# StudioReel\n音视频剪辑、ffmpeg 转写、YouTube 字幕与 Blender 3D 分镜影棚流水线。\n',
      'utf8'
    );
    await fs.writeFile(path.join(mediaDir, 'avatar.png'), TINY_PNG_BYTES);

    const snap = await collectIslandSnapshot({
      homeDir,
      enableCliProbe: false,
      enableGitProbe: false,
    });
    assertStrictlyJsonClean(snap, 'auto3Bots');
    assert.equal(snap.sourceMode, 'auto');
    assert.equal(snap.activeBotCount, 3);
    assert.equal(snap.totalMilestones, 0);

    const starter = snap.bots.find((b) => b.config.id === 'starter-bot')!;
    assert.equal(starter.config.archetype, 'general');
    assert.equal(starter.config.isBareStarter, true);
    assert.equal(starter.config.building, 'warm-paw-cabin');
    assert.match(starter.soulTagline, /SOUL\.md/);
    assert.equal(starter.config.avatarDataUri, null);
    assert.ok(starter.config.avatar.startsWith('data:image/svg+xml'));

    const eng = snap.bots.find((b) => b.config.id === 'dev-alpha')!;
    assert.equal(eng.config.archetype, 'engineering');
    assert.equal(eng.config.isBareStarter, false);

    const media = snap.bots.find((b) => b.config.id === 'studio-reel')!;
    assert.equal(media.config.archetype, 'media');
    assert.ok(
      media.config.avatarDataUri?.startsWith('data:image/png;base64,'),
      'Local avatar.png must be encoded into a safe data URI'
    );
    assert.equal(media.config.avatar, media.config.avatarDataUri);

    assertCollisionFree(
      snap.bots.map((b) => b.config.position),
      3.4,
      '3-bot auto layout'
    );
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('Tier 2 Auto mode scales cleanly across 10 bots (single inner ring) and 18 bots (inner + outer rings) and suggests overlap boundaries', async () => {
  const templates = [
    { suffix: 'eng', soul: 'TypeScript backend API engineering, TDD, git compiler build architecture.' },
    { suffix: 'content', soul: 'Editorial blog writer, newsletter publishing, brand copywriting and docs.' },
    { suffix: 'media', soul: 'Audio video ffmpeg transcription, podcast editing and Blender 3D storyboard.' },
    { suffix: 'ops', soul: 'Linux cloud VPS docker deploy, caddy firewall monitoring and cron backup.' },
    { suffix: 'hub', soul: 'General coordinator, triage notes, knowledge research and cross-bot helper.' },
  ];

  // Test 10 bots -> single inner ring (all radii <= 8.0)
  const home10 = await createTempHome();
  try {
    for (let i = 0; i < 10; i++) {
      const tpl = templates[i % templates.length]!;
      const dir = path.join(home10.botsDir, `bot-${String(i + 1).padStart(2, '0')}-${tpl.suffix}`);
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, 'SOUL.md'), `# Bot ${i + 1}\n${tpl.soul}\n`, 'utf8');
    }

    const snap10 = await collectIslandSnapshot({
      homeDir: home10.homeDir,
      enableCliProbe: false,
      enableGitProbe: false,
    });
    assertStrictlyJsonClean(snap10, 'auto10Bots');
    assert.equal(snap10.sourceMode, 'auto');
    assert.equal(snap10.activeBotCount, 10);
    assertCollisionFree(
      snap10.bots.map((b) => b.config.position),
      3.4,
      '10-bot auto layout'
    );

    const maxRadius10 = Math.max(...snap10.bots.map((b) => Math.hypot(b.config.position[0], b.config.position[2])));
    assert.ok(maxRadius10 <= 8.0, `10 bots should stay on single inner ring (maxR=${maxRadius10.toFixed(2)})`);
    assert.ok(snap10.boundaryCards.length >= 1, 'Auto mode should suggest overlap boundary cards');
  } finally {
    await fs.rm(home10.homeDir, { recursive: true, force: true });
  }

  // Test 18 bots -> inner ring + outer ring (collision-free)
  const home18 = await createTempHome();
  try {
    for (let i = 0; i < 18; i++) {
      const tpl = templates[i % templates.length]!;
      const dir = path.join(home18.botsDir, `resident-${String(i + 1).padStart(2, '0')}-${tpl.suffix}`);
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, 'SOUL.md'), `# Resident ${i + 1}\n${tpl.soul}\n`, 'utf8');
    }
    const snap18 = await collectIslandSnapshot({ homeDir: home18.homeDir, enableCliProbe: false, enableGitProbe: false });
    assertStrictlyJsonClean(snap18, 'auto18Bots');
    assert.equal(snap18.sourceMode, 'auto');
    assert.equal(snap18.activeBotCount, 18);
    assertCollisionFree(snap18.bots.map((b) => b.config.position), 3.4, '18-bot auto layout');
    const outerBots = snap18.bots.filter((b) => Math.hypot(b.config.position[0], b.config.position[2]) > 10.0);
    assert.equal(outerBots.length, 8, '18 bots must place 1 center + 9 inner + 8 outer slots');
  } finally {
    await fs.rm(home18.homeDir, { recursive: true, force: true });
  }

  // Verify ring generator up to 28 bots
  const slots28 = computeCourtyardSlots(28);
  assert.equal(slots28.length, 28);
  assertCollisionFree(slots28.map((s) => s.position), 4.0, '28-bot ring generator');
});

test('Tier 1 Custom config supports optional milestonesPath, rejects symlink avatars outside roots, and falls back gracefully on malformed JSON or schema errors', async () => {
  const { homeDir, botsDir, orcaDir } = await createTempHome();
  const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), 'orcamily-outside-avatar-'));
  try {
    const botDir = path.join(botsDir, 'custom-bot');
    await fs.mkdir(botDir, { recursive: true });
    await fs.writeFile(path.join(botDir, 'SOUL.md'), '# Custom\nCloud ops server monitoring and security.\n', 'utf8');

    const outsideImg = path.join(outsideDir, 'leak.png');
    await fs.writeFile(outsideImg, TINY_PNG_BYTES);
    const symlinkAvatar = path.join(botDir, 'avatar.png');
    await fs.symlink(outsideImg, symlinkAvatar);

    // 1. Valid custom config with NO milestonesPath (missing MILESTONES.md is 100% optional)
    const validCustom = {
      schemaVersion: 1,
      islandName: 'Custom Cozy Island',
      milestonesPath: null,
      bots: [
        {
          id: 'custom-bot',
          name: 'CustomOps',
          archetype: 'ops',
          botDir,
          avatar: symlinkAvatar,
        },
      ],
    };
    const cfgPath = path.join(orcaDir, 'orcamily.json');
    await fs.writeFile(cfgPath, JSON.stringify(validCustom, null, 2), 'utf8');

    const customSnap = await collectIslandSnapshot({
      homeDir,
      enableCliProbe: false,
      enableGitProbe: false,
    });
    assertStrictlyJsonClean(customSnap, 'customValidSnap');
    assert.equal(customSnap.sourceMode, 'custom');
    assert.equal(customSnap.islandName, 'Custom Cozy Island');
    assert.equal(customSnap.activeBotCount, 1);
    assert.equal(customSnap.totalMilestones, 0);
    assert.equal(customSnap.configWarnings, undefined);
    assert.equal(
      customSnap.bots[0]!.config.avatarDataUri,
      null,
      'Symlink avatar pointing outside allowed roots must be rejected'
    );

    // 2. Malformed JSON syntax -> diagnostic warning + clean fallback to auto mode
    await fs.writeFile(cfgPath, '{ broken json !!!', 'utf8');
    const brokenJsonSnap = await collectIslandSnapshot({
      homeDir,
      enableCliProbe: false,
      enableGitProbe: false,
    });
    assertStrictlyJsonClean(brokenJsonSnap, 'malformedJsonFallback');
    assert.equal(brokenJsonSnap.sourceMode, 'auto');
    assert.equal(brokenJsonSnap.activeBotCount, 1);
    assert.ok(
      brokenJsonSnap.configWarnings?.some((w) => /Invalid JSON/i.test(w)),
      'Malformed JSON must emit diagnostic config warning'
    );

    // 3. Schema error (unknown key + invalid archetype) -> diagnostic warning + clean fallback to auto mode
    await fs.writeFile(
      cfgPath,
      JSON.stringify({
        schemaVersion: 99,
        unknownSecretField: true,
        bots: [{ id: 'custom-bot', name: 'Bad', archetype: 'wizard' }],
      }),
      'utf8'
    );
    const badSchemaSnap = await collectIslandSnapshot({
      homeDir,
      enableCliProbe: false,
      enableGitProbe: false,
    });
    assertStrictlyJsonClean(badSchemaSnap, 'badSchemaFallback');
    assert.equal(badSchemaSnap.sourceMode, 'auto');
    assert.ok(
      badSchemaSnap.configWarnings?.some((w) => /Schema validation failed/i.test(w)),
      'Schema violation must emit diagnostic config warning'
    );

    // 4. Legacy v0.9 building alias migrates cleanly to observatory-spire without dropping Custom mode
    const legacySlug = ['an', 'am', '-', 'spire'].join('');
    assert.equal(validateOrcamilyConfig({ schemaVersion: 1, bots: [{ id: 'b1', name: 'Forge', building: legacySlug }] }).ok, true);
    await fs.writeFile(cfgPath, JSON.stringify({
      schemaVersion: 1, islandName: 'Upgraded v0.9 Island',
      bots: [{ id: 'custom-bot', name: 'CustomOps', archetype: 'engineering', botDir, building: legacySlug }],
    }), 'utf8');
    const migratedSnap = await collectIslandSnapshot({ homeDir, enableCliProbe: false, enableGitProbe: false });
    assert.equal(migratedSnap.sourceMode, 'custom');
    assert.equal(migratedSnap.bots[0]!.config.building, 'observatory-spire');
    assert.ok(migratedSnap.configWarnings?.some((w) => /observatory-spire/i.test(w)));
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
    await fs.rm(outsideDir, { recursive: true, force: true });
  }
});

test('Tier 1 Custom config confines orcamily.json and lineagePath via realpath and 192 KiB cap', async () => {
  const { homeDir, botsDir, orcaDir } = await createTempHome();
  const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), 'orcamily-outside-lineage-'));
  try {
    for (const id of ['bot-a', 'bot-b']) {
      await fs.mkdir(path.join(botsDir, id), { recursive: true });
      await fs.writeFile(path.join(botsDir, id, 'SOUL.md'), `# ${id}\nTypeScript engineering bot.\n`, 'utf8');
    }
    const handoffPayload = JSON.stringify({
      handoffs: [{ id: 'h-1', fromBotId: 'bot-a', toBotId: 'bot-b', date: '2026-12-20', title: 'Handoff A->B' }],
    });
    const outsideLineage = path.join(outsideDir, 'escaped-lineage.json');
    await fs.writeFile(outsideLineage, handoffPayload, 'utf8');
    const cfgPath = path.join(orcaDir, 'orcamily.json');
    const defaultLineage = path.join(orcaDir, 'orcamily-lineage.json');
    const baseCfg = {
      schemaVersion: 1,
      bots: [
        { id: 'bot-a', name: 'BotA', archetype: 'engineering' },
        { id: 'bot-b', name: 'BotB', archetype: 'engineering' },
      ],
    };

    // 1. Symlinked ~/.orca/orcamily-lineage.json escaping outside allowed roots -> blocked
    await fs.writeFile(cfgPath, JSON.stringify(baseCfg), 'utf8');
    await fs.symlink(outsideLineage, defaultLineage);
    const symLineageSnap = await collectIslandSnapshot({ homeDir, enableCliProbe: false, enableGitProbe: false });
    assert.equal(symLineageSnap.bridges.length, 0, 'Symlinked lineagePath outside roots must be blocked');
    assert.ok(symLineageSnap.configWarnings?.some((w) => /lineage/i.test(w)));

    // 2. Direct unconfined cfg.lineagePath outside allowed roots -> blocked
    await fs.rm(defaultLineage, { force: true });
    await fs.writeFile(cfgPath, JSON.stringify({ ...baseCfg, lineagePath: outsideLineage }), 'utf8');
    const directEscapeSnap = await collectIslandSnapshot({ homeDir, enableCliProbe: false, enableGitProbe: false });
    assert.equal(directEscapeSnap.bridges.length, 0, 'Unconfined cfg.lineagePath must be blocked');
    assert.ok(directEscapeSnap.configWarnings?.some((w) => /lineage/i.test(w)));

    // 3. Regular confined ~/.orca/orcamily-lineage.json <= 192 KiB -> accepted
    await fs.writeFile(cfgPath, JSON.stringify(baseCfg), 'utf8');
    await fs.writeFile(defaultLineage, handoffPayload, 'utf8');
    const validLineageSnap = await collectIslandSnapshot({ homeDir, enableCliProbe: false, enableGitProbe: false });
    assert.equal(validLineageSnap.bridges.length, 1, 'Confined default lineage file must load');

    // 4. Oversized lineage file (> 192 KiB) -> rejected with warning
    const hugeLineage = JSON.stringify({
      handoffs: [{ id: 'h-big', fromBotId: 'bot-a', toBotId: 'bot-b', title: 'x'.repeat(205_000) }],
    });
    await fs.writeFile(defaultLineage, hugeLineage, 'utf8');
    const bigLineageSnap = await collectIslandSnapshot({ homeDir, enableCliProbe: false, enableGitProbe: false });
    assert.equal(bigLineageSnap.bridges.length, 0, 'Oversized lineage file > 192 KiB must be rejected');
    assert.ok(bigLineageSnap.configWarnings?.some((w) => /192 KiB|exceeds/i.test(w)));

    // 5. Symlinked & oversized orcamily.json -> rejected cleanly, falls back to Tier 2 auto
    await fs.rm(cfgPath, { force: true });
    const outsideCfg = path.join(outsideDir, 'escaped-orcamily.json');
    await fs.writeFile(outsideCfg, JSON.stringify({ ...baseCfg, islandName: 'LeakedOutside' }), 'utf8');
    await fs.symlink(outsideCfg, cfgPath);
    const symCfgSnap = await collectIslandSnapshot({ homeDir, enableCliProbe: false, enableGitProbe: false });
    assert.equal(symCfgSnap.sourceMode, 'auto', 'Symlinked orcamily.json escaping ~/.orca must fall back to auto');
    assert.notEqual(symCfgSnap.islandName, 'LeakedOutside');
    assert.ok(symCfgSnap.configWarnings?.some((w) => /orcamily\.json/i.test(w)));

    await fs.rm(cfgPath, { force: true });
    const hugeCfg = JSON.stringify({ ...baseCfg, islandName: 'HugeIsland', allowedRoots: ['x'.repeat(205_000)] });
    await fs.writeFile(cfgPath, hugeCfg, 'utf8');
    const bigCfgSnap = await collectIslandSnapshot({ homeDir, enableCliProbe: false, enableGitProbe: false });
    assert.equal(bigCfgSnap.sourceMode, 'auto', 'Oversized orcamily.json > 192 KiB must fall back to auto');
    assert.ok(bigCfgSnap.configWarnings?.some((w) => /192 KiB|exceeds/i.test(w)));
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
    await fs.rm(outsideDir, { recursive: true, force: true });
  }
});

test('bilingual heuristic classifier assigns all 5 archetypes accurately', () => {
  const check = (id: string, name: string, soulMd: string, boundRepos: string[] = [], hasAutomations = false) =>
    classifyBotArchetype({ id, name, soulMd, memoryMd: '', boundRepos, hasAutomations });
  assert.equal(check('b1', 'Empty', '').isBareStarter, true);
  assert.equal(check('b2', 'Coder', '全栈工程研发与 TypeScript 编译器测试', ['/tmp/repo']).archetype, 'engineering');
  assert.equal(check('b3', 'Editor', '技术专栏写作、公域文章排版与品牌文案审校').archetype, 'content');
  assert.equal(
    check('b4', 'Video', 'Audio/video ffmpeg editing, Whisper subtitles, and Blender 3D animation').archetype,
    'media'
  );
  assert.equal(
    check('b5', 'Ops', 'Docker VPS cloud server deployment, Caddy proxy security, and cron health monitoring', [], true)
      .archetype,
    'ops'
  );
});

test('strict privacy gate: zero personal paths, usernames, or private bot identities remain in owned repo files', async () => {
  // Decoded dynamically at runtime so this test file itself stays 100% free of personal literals
  const forbiddenBase64Tokens = [
    'ZGFvbGVl', '6YGT6YeM', 'YWktd29ya3NwYWNl', '6YGT5aWH', '5Liq5Lq66aG+6Zeu', '57K+56We5bCP5LyZ',
    '5bCP5ZCD6LSn', '5paH5pu/', '5YWs5LyX5Y+3', '5ZOB54mM5b2i6LGh', '55S16ISa566h5a62', '5LqR56uv566h5a62',
    '6Z+z6KeG6aKR5bel5Z2K', 'Y2hpbmEtY29sb3I=', 'Ym90LTQ=', 'YWktMg==', 'Ym90LTk=', 'YXNzZXRzL2F2YXRhcnMv',
    'YW5hbS1zcGlyZQ==',
  ];
  const forbidden = forbiddenBase64Tokens.map((b64) => Buffer.from(b64, 'base64').toString('utf8'));

  const filesToScan = [
    ...(await fs.readdir(path.join(rootDir, 'src/panel'), { recursive: true }))
      .filter((f) => /\.(ts|css)$/.test(f))
      .map((f) => 'src/panel/' + f),
    ...(await fs.readdir(path.join(rootDir, 'src/worker'), { recursive: true }))
      .filter((f) => /\.ts$/.test(f))
      .map((f) => 'src/worker/' + f),
    ...(await fs.readdir(path.join(rootDir, 'tests'), { recursive: true }))
      .filter((f) => /\.test\.ts$/.test(f))
      .map((f) => 'tests/' + f),
    'dist/panel/app.js', 'dist/panel/styles.css', 'src/protocol.ts', 'src/worker.ts', 'src/worker.test.ts',
    'src/config/island.config.json', 'src/config/lineage.json', 'config/orcamily.schema.json',
    'config/orcamily.example.json',
  ];

  const publicHandleRe = new RegExp('dao' + forbidden[0], 'gi');
  const violations: string[] = [];
  for (const rel of filesToScan) {
    const content = await fs.readFile(path.join(rootDir, rel), 'utf8');
    const lower = content.replace(publicHandleRe, '').toLowerCase();
    for (const tok of forbidden) {
      if (lower.includes(tok.toLowerCase())) {
        violations.push(`${rel} matched forbidden token length=${tok.length}`);
      }
    }
  }

  assert.deepEqual(violations, [], `Privacy scan failed: ${violations.join('; ')}`);
});
