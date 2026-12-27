import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { detectInitialLang, displaySnapshot, pickLangText, strings } from '../src/panel/i18n.ts';
import { cardRenderers, eventBook } from '../src/panel/ui/cards.ts';
import { bookPage, stories } from '../src/panel/ui/stories.ts';
import { doorplate, work } from '../src/panel/views.ts';
import { buildDemoIslandSnapshot, collectIslandSnapshot } from '../src/worker/collector.ts';

function hasMixedBilingualDot(text: string): boolean {
  const parts = text.split(' · ');
  if (parts.length < 2) return false;
  const hasHan = parts.some((p) => /\p{Script=Han}/u.test(p));
  const hasPureLatinWord = parts.some((p) => !/\p{Script=Han}/u.test(p) && /[A-Za-z]{2}/.test(p));
  return hasHan && hasPureLatinWord;
}

test('pickLangText extracts Chinese side cleanly in zh mode', () => {
  assert.equal(pickLangText('Engineering · 工程研发', 'zh'), '工程研发');
  assert.equal(pickLangText('Central Plaza · 中央广场', 'zh'), '中央广场');
  assert.equal(
    pickLangText(
      'Starter cabin · Add a SOUL.md to unlock a tailored courtyard · 新手小屋，写下 SOUL.md 解锁专属工坊',
      'zh'
    ),
    '新手小屋，写下 SOUL.md 解锁专属工坊'
  );
  assert.equal(pickLangText('Island resident · 驻岛西高地', 'zh'), '驻岛西高地');
  assert.equal(pickLangText('Atlas · 总控向导', 'zh'), '总控向导');
  assert.equal(pickLangText('Quill · 内容书亭 × Reel · 音画影棚', 'zh'), '内容书亭 × 音画影棚');
});

test('pickLangText extracts English side cleanly in en mode', () => {
  assert.equal(pickLangText('Engineering · 工程研发', 'en'), 'Engineering');
  assert.equal(pickLangText('Central Plaza · 中央广场', 'en'), 'Central Plaza');
  assert.equal(
    pickLangText(
      'Starter cabin · Add a SOUL.md to unlock a tailored courtyard · 新手小屋，写下 SOUL.md 解锁专属工坊',
      'en'
    ),
    'Starter cabin · Add a SOUL.md to unlock a tailored courtyard'
  );
  assert.equal(pickLangText('Island resident · 驻岛西高地', 'en'), 'Island resident');
  assert.equal(pickLangText('Atlas · 总控向导', 'en'), 'Atlas');
  assert.equal(pickLangText('Quill · 内容书亭 × Reel · 音画影棚', 'en'), 'Quill × Reel');
});

test('pickLangText leaves legitimate single-language strings with middle-dots or brand words untouched', () => {
  const negatives = [
    '保持独立 · 按目标平台媒介（音视频流 vs 微信图文）',
    'feat/x · 2 个改动',
    '灯塔驿站 · 石碑广场',
    '中央广场 · 岛心高地',
    'Anam 观测塔',
  ];
  for (const sample of negatives) {
    assert.equal(pickLangText(sample, 'zh'), sample, `zh must preserve "${sample}"`);
    assert.equal(pickLangText(sample, 'en'), sample, `en must preserve "${sample}"`);
  }
});

function assertAutoSnapshotLang(raw: ReturnType<typeof buildDemoIslandSnapshot>, lang: 'zh' | 'en') {
  const s = displaySnapshot(raw, lang);
  const ui = strings(lang);
  assert.equal(s.tags[0]!.id, 'Engineering · 工程研发', 'tag.id must remain stable');
  assert.equal(hasMixedBilingualDot(s.tags[0]!.label), false);
  assert.ok(!s.tags[0]!.shortDesc.includes(' / '));
  for (const b of s.bots) {
    assert.equal(hasMixedBilingualDot(b.config.districtLabel), false);
    assert.equal(hasMixedBilingualDot(b.config.courtyardName), false);
    assert.equal(hasMixedBilingualDot(b.config.propLabel), false);
    if (b.config.id === 'starter') assert.equal(hasMixedBilingualDot(b.soulTagline), false);
    if (b.config.id === 'eng-a') {
      assert.match(b.soulTagline, /^Claude Agent · 负责/, 'User SOUL.md prose must stay verbatim');
    } else {
      assert.equal(hasMixedBilingualDot(doorplate(b, s, ui)), false);
      assert.equal(hasMixedBilingualDot(work(b, s, ui)), false);
    }
  }
  const card = s.boundaryCards[0]!;
  assert.equal(s.tags.some((t) => t.id === card.tag), true, 'boundaryCard.tag must still match tag.id');
  assert.equal(hasMixedBilingualDot(card.sharedAspect), false);
  assert.equal(hasMixedBilingualDot(card.conclusion), false);
}

test('displaySnapshot localizes auto-discovered tags, places, props, starter bios, and boundary cards while preserving tag.id and user SOUL.md', async () => {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'orcamily-i18n-auto-'));
  const botsDir = path.join(homeDir, '.orca', 'bots');
  try {
    for (const id of ['starter', 'eng-a', 'eng-b']) {
      await fs.mkdir(path.join(botsDir, id), { recursive: true });
    }
    await fs.writeFile(path.join(botsDir, 'starter', 'SOUL.md'), '# Newbie\n', 'utf8');
    await fs.writeFile(
      path.join(botsDir, 'eng-a', 'SOUL.md'),
      'Claude Agent · 负责 TypeScript backend API architecture, TDD, git repo compiler testing.\n',
      'utf8'
    );
    await fs.writeFile(
      path.join(botsDir, 'eng-b', 'SOUL.md'),
      'Full-stack TypeScript backend API engineering, TDD, git compiler testing.\n',
      'utf8'
    );

    const raw = await collectIslandSnapshot({ homeDir, enableCliProbe: false, enableGitProbe: false });
    assert.ok(raw.boundaryCards.length >= 1, 'Expected auto-suggested boundary card');
    assertAutoSnapshotLang(raw, 'zh');
    assertAutoSnapshotLang(raw, 'en');
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('Demo Island (config/orcamily.example.json) renders zero mixed bilingual middle-dot labels in zh and en', () => {
  const raw = buildDemoIslandSnapshot();
  for (const lang of ['zh', 'en'] as const) {
    const s = displaySnapshot(raw, lang);
    const ui = strings(lang);
    const byId = (id: string) => s.bots.find((b) => b.config.id === id);
    const tagName = (id: string) => s.tags.find((t) => t.id === id)?.label ?? id;

    assert.equal(hasMixedBilingualDot(s.islandName ?? ''), false, `${lang} islandName: ${s.islandName}`);
    for (const tag of s.tags) {
      assert.equal(hasMixedBilingualDot(tag.label), false, `${lang} tag.label: ${tag.label}`);
      assert.ok(!tag.shortDesc.includes(' / '), `${lang} tag.shortDesc: ${tag.shortDesc}`);
    }
    for (const b of s.bots) {
      assert.equal(hasMixedBilingualDot(b.config.name), false, `${lang} bot.name: ${b.config.name}`);
      assert.equal(hasMixedBilingualDot(b.soulTagline), false, `${lang} bio: ${b.soulTagline}`);
      assert.equal(hasMixedBilingualDot(doorplate(b, s, ui)), false, `${lang} doorplate`);
      assert.equal(hasMixedBilingualDot(work(b, s, ui)), false, `${lang} work`);
    }
    for (const c of s.boundaryCards) {
      assert.equal(hasMixedBilingualDot(c.title), false, `${lang} card.title: ${c.title}`);
      for (const sp of c.splits) {
        assert.equal(hasMixedBilingualDot(sp.botName), false, `${lang} split.botName: ${sp.botName}`);
      }
      const rendered = cardRenderers.lens(c, byId, tagName, ui);
      assert.equal(hasMixedBilingualDot(rendered.heading), false);
      assert.equal(hasMixedBilingualDot(rendered.body), false);
    }
    const page = bookPage(stories(s));
    assert.equal(hasMixedBilingualDot(eventBook(page, s, ui, true, false)), false);
  }
});

test('detectInitialLang checks orca.locale before navigator.language and displaySnapshot translates live schedules and warnings', () => {
  const detect = detectInitialLang as unknown as (env?: Record<string, string | null>) => 'zh' | 'en';
  assert.equal(detect({ search: '', savedLang: null, orcaLocale: 'zh-CN', navLang: 'en-US' }), 'zh');
  assert.equal(detect({ search: '', savedLang: null, orcaLocale: 'en-US', navLang: 'zh-CN' }), 'en');
  assert.equal(detect({ search: '?lang=en', savedLang: 'zh', orcaLocale: 'zh-CN', navLang: 'zh-CN' }), 'en');

  const base = buildDemoIslandSnapshot();
  const liveRaw = {
    ...base,
    sourceMode: 'auto' as const,
    signalWarnings: ['实时工作信号未启用或暂不可用，仅展示磁盘档案', '宿主接口部分未响应（automation.list）'],
    configWarnings: ['Schema validation failed for ~/.orca/orcamily.json (bad key); falling back to auto discovery.'],
    bots: base.bots.map((b, idx) =>
      idx === 0
        ? {
            ...b,
            runningWorkers: [{ title: '终端活跃任务', agent: 'orca-agent', state: 'working' }],
            automations: [
              { id: 'a1', name: 'Check', scheduleLabel: '每日 02:00', enabled: true, lastRunAt: null, nextRunAt: null },
              { id: 'a2', name: 'Weekly', scheduleLabel: '每周一 09:30', enabled: true, lastRunAt: null, nextRunAt: null },
              { id: 'a3', name: 'Manual', scheduleLabel: '按需触发', enabled: true, lastRunAt: null, nextRunAt: null },
            ],
          }
        : b
    ),
  };

  const en = displaySnapshot(liveRaw, 'en');
  assert.deepEqual(
    en.bots[0]!.automations.map((a) => a.scheduleLabel),
    ['Daily 02:00', 'Weekly Mon 09:30', 'On demand']
  );
  assert.equal(en.bots[0]!.runningWorkers[0]!.title, 'Active terminal task');
  assert.ok(en.signalWarnings?.every((w) => !/\p{Script=Han}/u.test(w)));

  const zh = displaySnapshot(liveRaw, 'zh');
  assert.ok(zh.configWarnings?.every((w) => /\p{Script=Han}/u.test(w)));
});
