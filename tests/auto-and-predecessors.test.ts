import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import type { BotConfig, RetiredPredecessorConfig } from '../src/protocol.ts';
import { clearCliLiveCache, collectIslandSnapshot } from '../src/worker/collector.ts';
import { parseMemoryMarkdown, parseMilestonesMarkdown } from '../src/worker/provenance.ts';

async function makeTempHome(prefix: string) {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  const botsDir = path.join(homeDir, '.orca', 'bots');
  await fs.mkdir(botsDir, { recursive: true });
  return { homeDir, botsDir };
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

test('auto discovery anchors dirName=bot at Central Plaza slot 0, weights SOUL.md over MEMORY.md, and excludes delegation SOUL mentions', async () => {
  const { homeDir, botsDir } = await makeTempHome('orcamily-auto-hub-');
  const stewardRepo = path.join(homeDir, 'project', 'steward-tauri');
  await fs.mkdir(stewardRepo, { recursive: true });
  try {
    await seedBotDir(
      botsDir, 'ai', { id: 'u-ai', name: 'Training Studio', avatar: 'mascot:T1' },
      '# Training Studio\nAI 课程研发、短期培训教案与讲义内容沉淀。\n',
      '- 2026-12-30 Checked cloud server security firewall and docker nginx deploy.\n'
    );
    await seedBotDir(
      botsDir, 'bot', { id: 'u-hub', name: 'General Advisor' },
      '# General Advisor\n你是通用协调顾问：处理跨 Bot 综合分诊；`steward-tauri` 代码转交 Desktop Steward 处理，切勿直接改代码。\n',
      '- 2026-12-29 Reviewed typescript react git repository compiler test build refactor.\n'
    );
    await seedBotDir(
      botsDir, 'bot-5', { id: 'u-steward', name: 'Desktop Steward' },
      '# Desktop Steward\n负责 `steward-tauri` 跨端桌面工具工程研发与测试。\n'
    );
    const snap = await collectIslandSnapshot({
      homeDir, enableCliProbe: false, enableGitProbe: false,
      hostInputs: {
        workspaces: [{ id: 'ws-1', name: 'steward-tauri', path: stewardRepo, branch: 'main', status: { state: 'working', terminalCount: 1, lastActivityAt: 1 } }],
      },
    });
    assert.equal(snap.bots[0]!.config.id, 'bot', 'dirName===bot must anchor Central Plaza slot 0');
    assert.equal(snap.bots[0]!.config.district, 'central');
    assert.equal(snap.bots[0]!.config.archetype, 'general');
    assert.deepEqual(snap.bots[0]!.config.boundRepos, []);
    assert.equal(snap.bots.find((b) => b.config.id === 'ai')!.config.archetype, 'content');
    const steward = snap.bots.find((b) => b.config.id === 'bot-5')!;
    assert.deepEqual(steward.config.boundRepos, [stewardRepo]);
    assert.equal(steward.state, 'working');
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('auto discovery promotes highest-chatCount general hub to slot 0 when dirName=bot is absent', async () => {
  const { homeDir, botsDir } = await makeTempHome('orcamily-chat-hub-');
  try {
    clearCliLiveCache();
    await seedBotDir(botsDir, 'alpha-hub', { id: 'u-a', name: 'Alpha Concierge' }, '# Alpha\nGeneral coordinator advisor.\n');
    await seedBotDir(botsDir, 'zeta-hub', { id: 'u-z', name: 'Zeta Concierge' }, '# Zeta\nGeneral coordinator advisor.\n');
    const snap = await collectIslandSnapshot({
      homeDir, enableCliProbe: true, enableGitProbe: false,
      cliRunner: async (_c, args) => args[1] === 'list'
        ? { stdout: JSON.stringify({ ok: true, result: { bots: [{ id: 'u-a', name: 'Alpha Concierge', chats: { count: 1 } }, { id: 'u-z', name: 'Zeta Concierge', chats: { count: 15 } }] } }) }
        : { stdout: JSON.stringify({ ok: true, result: { automations: [], items: [] } }) },
    });
    assert.equal(snap.bots[0]!.config.id, 'zeta-hub');
    assert.equal(snap.bots[0]!.config.district, 'central');
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

function mkTestBot(id: string, name: string, aliases: string[] = [name, id]): BotConfig {
  return {
    id, orcaBotId: `u-${id}`, name, courtyardName: name, district: 'harbor', districtLabel: 'Harbor',
    position: [0, 0, 0], facingAngle: 0, tags: [], archetype: 'content', avatar: '', prop: 'glasses',
    propLabel: 'Glasses', building: 'warm-paw-cabin', botDir: `/tmp/h/.orca/bots/${id}`, boundRepos: [], aliases,
  };
}

test('provenance disambiguates reused directory slugs (ai), former bots/ai retirement clauses, snapshot/Hot boundaries, and short ASCII slugs', () => {
  const bots = [
    mkTestBot('bot-ops', 'Cloud Steward', ['Cloud Steward']),
    mkTestBot('ai', 'Course Studio', ['Course Studio', 'ai']),
    mkTestBot('fde', 'FDE', ['FDE', 'fde']),
    mkTestBot('api', 'API', ['API', 'api']),
  ];
  const retired: RetiredPredecessorConfig[] = [
    { id: 'ai-legacy', label: 'ai (Hot)', anchorBotId: 'bot-ops', aliases: ['Hot', 'Daily Hot'] },
  ];
  const md = [
    '# Milestones',
    '### 2026-12-14 · [daily-hot / ai (Hot)] Consolidated digest into Cloud Steward',
    '- **核心成果**：将原 `ai`（Daily Hot，`bots/ai`）归档并入 Cloud Steward。',
    '### 2026-12-15 · [ai / Cloud Steward] 归档旧日报',
    '- **核心成果**：将原 `ai`（`bots/ai`）彻底归档并入 Cloud Steward。',
    '### 2026-12-20 · [AI Quota Ledger / Core API Gateway / Cloud Steward] Added quota audit table',
    '- **Outcome**: Synced gateway quota alerts.',
    '### 2026-12-30 · [ai / Course Studio] Exported lesson snapshot',
    '- **Outcome**: Published `ai` lesson snapshot workbook.',
  ].join('\n');

  const nodes = parseMilestonesMarkdown(md, '/tmp/h/MILESTONES.md', bots, retired);
  assert.deepEqual(nodes[0]!.botIds, ['bot-ops']);
  assert.equal(nodes[0]!.historicalPredecessor?.id, 'ai-legacy');
  assert.deepEqual(nodes[1]!.botIds, ['bot-ops']);
  assert.equal(nodes[1]!.historicalPredecessor?.id, 'ai-legacy');
  assert.deepEqual(nodes[2]!.botIds, ['bot-ops'], 'Short slugs ai/api must not match multi-word English phrases');
  assert.deepEqual(nodes[3]!.botIds, ['ai'], '"snapshot" must not collide with retired alias "Hot"');
  assert.equal(nodes[3]!.historicalPredecessor, undefined);

  const mem = '- 2026-12-15 已将原 `bots/ai` 彻底归档并入 Cloud Steward。\n';
  const parsedMem = parseMemoryMarkdown(mem, '/tmp/h/.orca/bots/bot-ops/MEMORY.md', 'bot-ops', bots, retired);
  assert.ok(!parsedMem.mentions.some((m) => m.targetBotId === 'ai'));
  assert.equal(parsedMem.decisionNodes[0]?.supersedes, 'ai (Hot)');
});
