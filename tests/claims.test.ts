import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLineageAndBridges, parseMemoryMarkdown, sanitizeLineageBridge, type RawLineageHandoff } from '../src/worker/provenance.ts';
import { isTransfer, type BotConfig } from '../src/protocol.ts';
import { causal } from '../src/panel/ui/evidence.ts';
import { strings } from '../src/panel/i18n.ts';

const bots = ['灯塔','画室','书亭'].map(name => ({ id: name, name } as BotConfig));
const byId = new Map(bots.map(b => [b.id,b]));
const base: RawLineageHandoff = {
  id: 'card', date: '2026-12-24', kind: 'handoff', bridgeType: 'verified-handoff',
  fromBotId: '灯塔', toBotId: '画室', title: '素材访问放行', summary: '', before: '', why: '', after: '',
  evidence: [{ kind:'commit', label:'update', copyText:'123' }], rawRef: '',
};
for (const [completed, rows] of [
  [false, ['尚未交付任何文件', '已预约明天交付画室', '允许移交材料', '画室今后可以向灯塔询问素材',
    '授权已完成，交付仍未完成', '已解除限制，未发给画室', '灯塔已将样片发给书亭，画室尚未签收',
    '画室已将样片转交灯塔', 'Not delivered to Gallery', 'Scheduled to hand off tomorrow',
    'Can we hand off the file?', '名单：灯塔和画室']],
  [true, ['灯塔已将样片发给画室', '画室已签收灯塔发来的样片', '原未交付，但画室现已签收样片',
    '已转交画室，尚未签收', '授权后正式移交画室', 'Sent the files to Gallery', 'Gallery acknowledged receipt']],
] as const) {
  for (const summary of rows) test(summary, () => {
    const { bridges } = buildLineageAndBridges([{ ...base, summary }], [], byId);
    assert.equal(isTransfer(bridges[0]!), completed);
  });
}

function references(text: string) {
  return parseMemoryMarkdown('- 2026-12-24 | ' + text, 'test.md', '画室', bots).mentions;
}
test('rosters and negation are scoped to each reference', () => {
  for (const join of [' 和 ', ' / ', '、',' 与 ']) assert.deepEqual(references('名单：bot:灯塔'+join+'bot:书亭'), []);
  for (const text of ['名单：bot:灯塔，另提到 bot:书亭','未提及 bot:灯塔，但笔记提到 bot:书亭',
    '没有提到 bot:灯塔而是提到 bot:书亭']) {
    assert.deepEqual(references(text).map(m => m.targetBotId), ['书亭']);
  }
});

test('a clipped line remains labelled after stripping its date and sanitizing', () => {
  for (const size of [4, 8400]) {
    const m = references('提到 bot:灯塔 '+ '海'.repeat(size) + '…')[0]!;
    const { bridges } = buildLineageAndBridges([], [{ ...m, fromBotId:'画室',toBotId:m.targetBotId,filePath:'test.md' }], byId);
    const b = sanitizeLineageBridge(bridges[0]!);
    assert.equal(!!b.afterMeta?.clipped, size > 8192);
    assert.equal(causal(b, strings('en'),true).split('class="sources"')[0]!.includes('Only part'), size > 8192);
  }
});

test('the outcome precedes optional context in both readers', () => {
  const record = { ...base, before:'earlier', why:'reason', after:'result', botIds:[] };
  const html = causal(record,strings('en'),true);
  assert.ok(html.indexOf('result') < html.indexOf('earlier'));
  assert.match(html, /<details class="context">[^]*reason/);
});

test('an unrelated actor and an authorization for future work are not delivery evidence', () => {
  const claims = ['已放行交付申请', '并非已经交付', '已批准移交画室', '已约定交付', '书亭已发给画室',
    '画室已签收书亭发来的样片', '已授予画室接收权限', '画室已收到交付通知', '已取消交付后续安排',
    'The file has never been delivered', 'Approved sending the files', 'The delivery was not signed for'];
  for (const summary of claims) {
    const { bridges } = buildLineageAndBridges([{ ...base, summary }], [], byId);
    assert.equal(isTransfer(bridges[0]!),false,summary);
  }
});

test('past transfers keep the historical source while plans and policy remain in the journal', () => {
  const historic = { ...base, title:'素材库并入画室', fromBotId:'archive',
    historicalPredecessor:{ id:'archive',label:'旧档案馆',anchorBotId:'画室' },
    evidence:[{ kind:'predecessor' as const,label:'旧档案馆',copyText:'archive' }] };
  for (const [summary,after,expected] of [
    ['素材库迁入画室','旧库已归档',true],
    ['计划迁入画室','旧库仍开放',false],
    ['已放行查询','尚未交付',false],
  ] as const) {
    const { bridges } = buildLineageAndBridges([{ ...historic, summary,after }], [],byId);
    assert.equal(isTransfer(bridges[0]!),expected,summary);
  }
});

test('completed and negated actions stay local to the named party', () => {
  for (const summary of ['已授权查询并已发给画室','画室签收了灯塔交付的样片','灯塔已交付画室但尚未发给书亭']) {
    const { bridges } = buildLineageAndBridges([{ ...base, summary }], [],byId);
    assert.equal(isTransfer(bridges[0]!),true,summary);
  }
});
