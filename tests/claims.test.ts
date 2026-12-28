import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLineageAndBridges,
  parseMemoryMarkdown,
  sanitizeLineageBridge,
  type RawLineageHandoff,
} from '../src/worker/provenance.ts';
import { isTransfer, type BotConfig } from '../src/protocol.ts';
import { hasCompletion } from '../src/worker/claims.ts';
import { causal } from '../src/panel/ui/evidence.ts';
import { strings } from '../src/panel/i18n.ts';

const aliases: Record<string, string[]> = {
  灯塔: ['Lighthouse'],
  画室: ['Studio', 'Gallery'],
  书亭: ['Bookshop'],
};
const bots = ['灯塔', '画室', '书亭'].map((name) => ({ id: name, name, aliases: aliases[name] }) as BotConfig);
const byId = new Map(bots.map((b) => [b.id, b]));
const base: RawLineageHandoff = {
  id: 'card',
  date: '2026-12-24',
  kind: 'handoff',
  bridgeType: 'verified-handoff',
  fromBotId: '灯塔',
  toBotId: '画室',
  title: '素材访问放行',
  summary: '',
  before: '',
  why: '',
  after: '',
  evidence: [{ kind: 'commit', label: 'update', copyText: '123' }],
  rawRef: '',
};

for (const [completed, rows] of [
  [
    false,
    [
      '尚未交付任何文件',
      '已预约明天交付画室',
      '允许移交材料',
      '画室今后可以向灯塔询问素材',
      '授权已完成，交付仍未完成',
      '已解除限制，未发给画室',
      '灯塔已将样片发给书亭，画室尚未签收',
      '画室已将样片转交灯塔',
      '画室已向灯塔交付样片',
      '灯塔已从画室收到样片',
      'The proof hasn’t been sent.',
      'The proof hasn‘t been sent.',
      '灯塔将正式移交给画室',
      '灯塔拟将样片正式发给画室',
      '灯塔拟向画室正式移交样片',
      '灯塔打算将样片正式移交给画室',
      '灯塔将样片正式移交给画室',
      '灯塔授予画室查阅权限，若通过审核，灯塔将正式交付画室。',
      '灯塔确认不交付画室',
      '已确认无需交付画室',
      '此前已交付旧版，本次尚未发给画室。',
      'The proof has yet to be delivered to Studio.',
      'The draft failed to be delivered to Studio.',
      'The handoff was canceled after being dispatched to Studio.',
      'Lighthouse denied that it sent the proof to Studio.',
      'Not delivered to Gallery',
      'Scheduled to hand off tomorrow',
      'Can we hand off the file?',
      '名单：灯塔和画室',
    ],
  ],
  [
    true,
    [
      '灯塔已将样片发给画室',
      '灯塔将样片交给了画室',
      '灯塔已将项目计划书交付画室。',
      'The plan document was sent to Studio.',
      '灯塔已向画室交付样片',
      '画室已从灯塔收到样片',
      '灯塔已将样片发给画室并由画室签收',
      '灯塔向画室发出的校样已由画室签收。',
      '画室已签收样片',
      '画室已签收灯塔发来的样片',
      '原未交付，但画室现已签收样片',
      '已转交画室，尚未签收',
      '授权后正式移交画室',
      'The pending draft was handed off to Gallery.',
      'Sent the files to Gallery',
      'Gallery acknowledged receipt',
    ],
  ],
] as const) {
  for (const summary of rows) {
    test(summary, () => {
      const { bridges } = buildLineageAndBridges([{ ...base, summary }], [], byId);
      assert.equal(isTransfer(bridges[0]!), completed);
    });
  }
}

test('single-character resident names enforce transfer direction symmetrically with multi-character names', () => {
  const singleBots = ['甲', '乙', '丙'].map((name) => ({ id: name, name }) as BotConfig);
  const singleMap = new Map(singleBots.map((b) => [b.id, b]));
  const handoff = { ...base, fromBotId: '甲', toBotId: '乙' };
  const reversed = buildLineageAndBridges([{ ...handoff, after: '乙已将样片转交甲' }], [], singleMap);
  assert.equal(isTransfer(reversed.bridges[0]!), false);
  const thirdParty = buildLineageAndBridges([{ ...handoff, after: '丙已将样片转交乙' }], [], singleMap);
  assert.equal(isTransfer(thirdParty.bridges[0]!), false);
  const forward = buildLineageAndBridges([{ ...handoff, after: '甲已将样片转交乙' }], [], singleMap);
  assert.equal(isTransfer(forward.bridges[0]!), true);
});

function references(text: string) {
  const rosterBots = [...bots, { id: '工坊', name: '工坊' } as BotConfig];
  return parseMemoryMarkdown('- 2026-12-24 | ' + text, 'test.md', '画室', rosterBots).mentions;
}

test('rosters and negation stay scoped across semicolons while recovering later action clauses', () => {
  for (const join of [' 和 ', ' / ', '、', ' 与 ', '；', '; ']) {
    assert.deepEqual(references('名单：bot:灯塔' + join + 'bot:书亭'), []);
    assert.deepEqual(references('Roster: bot:灯塔' + join + 'bot:书亭'), []);
  }
  assert.deepEqual(references('名单：bot:灯塔；bot:工坊；bot:书亭'), []);
  assert.deepEqual(references('参与方（bot-1）与（bot-2）'), []);
  for (const text of [
    '名单：bot:灯塔，另提到 bot:书亭',
    '名单：bot:灯塔、bot:工坊；另提到 bot:书亭。',
    '值班名单：bot:灯塔 与 bot:工坊！另提到 bot:书亭。',
    'Ask bot:书亭 to update the bot list.',
    'I asked bot:书亭 about the roster, then left.',
    '未提及 bot:灯塔，但笔记提到 bot:书亭',
    '没有提到 bot:灯塔而是提到 bot:书亭',
  ]) {
    assert.deepEqual(
      references(text).map((m) => m.targetBotId),
      ['书亭'],
      text
    );
  }
});

test('请 bot:书亭 更新 bot 名单', () => {
  const studioBots = (
    [
      ['beacon', '灯塔'],
      ['gallery', '画室'],
      ['studio', '书亭'],
      ['workshop', '工坊'],
    ] as const
  ).map(([id, name]) => ({ id, name }) as BotConfig);
  const mentions = (line: string) =>
    parseMemoryMarkdown('- 2026-12-24 | ' + line, 'test.md', 'gallery', studioBots).mentions.map((m) => m.targetBotId);
  assert.deepEqual(mentions('请 bot:书亭 更新 bot 名单'), ['studio']);
  assert.deepEqual(mentions('名单：bot:灯塔；bot:工坊。请向 bot:书亭 确认'), ['studio']);
  assert.deepEqual(mentions('名单：bot:灯塔；bot:书亭'), []);
  assert.deepEqual(mentions('值班名单：bot:灯塔 与 bot:工坊！另提到 bot:书亭。'), ['studio']);
});

test('a clipped line remains labelled after stripping its date and sanitizing', () => {
  for (const size of [4, 8400]) {
    const m = references('提到 bot:灯塔 ' + '海'.repeat(size) + '…')[0]!;
    const { bridges } = buildLineageAndBridges(
      [],
      [{ ...m, fromBotId: '画室', toBotId: m.targetBotId, filePath: 'test.md' }],
      byId
    );
    const b = sanitizeLineageBridge(bridges[0]!);
    assert.equal(!!b.afterMeta?.clipped, size > 8192);
    assert.equal(causal(b, strings('en'), true).split('class="sources"')[0]!.includes('Only part'), size > 8192);
  }
});

test('the outcome precedes optional context in both readers', () => {
  const record = { ...base, before: 'earlier', why: 'reason', after: 'result', botIds: [] };
  const html = causal(record, strings('en'), true);
  assert.ok(html.indexOf('result') < html.indexOf('earlier'));
  assert.match(html, /<details class="context">[^]*reason/);
});

test('an unrelated actor and an authorization for future work are not delivery evidence', () => {
  const claims = [
    '已放行交付申请',
    '并非已经交付',
    '已批准移交画室',
    '已约定交付',
    '书亭已发给画室',
    '画室已签收书亭发来的样片',
    '已授予画室接收权限',
    '画室已收到交付通知',
    '已取消交付后续安排',
    'The file has never been delivered',
    'Approved sending the files',
    'The delivery was not signed for',
  ];
  for (const summary of claims) {
    const { bridges } = buildLineageAndBridges([{ ...base, summary }], [], byId);
    assert.equal(isTransfer(bridges[0]!), false, summary);
  }
});

test('past transfers keep the historical source while plans and policy remain in the journal', () => {
  const historic = {
    ...base,
    title: '素材库并入画室',
    fromBotId: 'archive',
    historicalPredecessor: { id: 'archive', label: '旧档案馆', anchorBotId: '画室' },
    evidence: [{ kind: 'predecessor' as const, label: '旧档案馆', copyText: 'archive' }],
  };
  for (const [summary, after, expected] of [
    ['素材库迁入画室', '旧库已归档', true],
    ['计划迁入画室', '旧库仍开放', false],
    ['已放行查询', '尚未交付', false],
  ] as const) {
    const { bridges } = buildLineageAndBridges([{ ...historic, summary, after }], [], byId);
    assert.equal(isTransfer(bridges[0]!), expected, summary);
  }
});

test('completed and negated actions stay local to the named party', () => {
  for (const summary of ['已授权查询并已发给画室', '画室签收了灯塔交付的样片', '灯塔已交付画室但尚未发给书亭']) {
    const { bridges } = buildLineageAndBridges([{ ...base, summary }], [], byId);
    assert.equal(isTransfer(bridges[0]!), true, summary);
  }
  for (const blocked of ['灯塔拟将样片正式发给画室', '灯塔打算将样片正式移交给画室', '灯塔将样片正式移交给画室', '移交画室']) {
    assert.equal(hasCompletion(blocked), false, blocked);
  }
  assert.equal(hasCompletion('授权后正式移交画室'), true);
});
