import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLineageAndBridges,
  parseMemoryMarkdown,
  type RawLineageHandoff,
} from '../src/worker/provenance.ts';
import { isTransfer, READABLE_LIMIT, type BotConfig } from '../src/protocol.ts';
import { classifyMemoryDecisionKind } from '../src/worker/claims.ts';
import { causal } from '../src/panel/ui/evidence.ts';
import { strings } from '../src/panel/i18n.ts';

const aliases: Record<string, string[]> = {
  灯塔: ['Lighthouse'],
  画室: ['Studio', 'Gallery'],
  书亭: ['Bookshop'],
};
const bots = ['灯塔', '画室', '书亭'].map(
  (name) => ({ id: name, name, aliases: aliases[name] }) as BotConfig
);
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

test('parseMemoryMarkdown decisionNodes unify semicolon and colon claims with claims.ts', () => {
  const retired = [
    { id: 'archive', label: 'archive (旧档案馆)', aliases: ['旧档案馆'], anchorBotId: '画室' },
  ];
  const lines = [
    '- 2025-04-03 访问放行；未移交文件。',
    '- 2025-04-03 访问放行；与前日合并记录一起生效。',
    '- 2025-04-03 访问放行；与 2025-04-02 合并记录已同步生效。',
    '- 2025-04-03 访问放行；已将文件发给画室。',
    '- 2025-04-03 访问放行；已合并两份档案。',
    '- 2025-04-03 访问放行：已将文件发给画室。',
    '- 2025-04-03 访问放行：已合并两份档案。',
    '- 2025-04-03 Approved policy: handed off the draft to Studio.',
    '- 2025-04-03 跨岛放行：旧档案馆并入画室，旧档案馆已归档。',
    '- 2025-04-03 交付通知：已将文件移交画室。',
    '- 2025-04-03 否认放行传闻：灯塔已移交画室，画室已签收。',
  ];
  const parsed = parseMemoryMarkdown(lines.join('\n'), 'memo.md', '灯塔', bots, retired);
  assert.deepEqual(
    parsed.decisionNodes.map((n) => n.kind),
    [
      'decision',
      'decision',
      'decision',
      'handoff',
      'merge',
      'handoff',
      'merge',
      'handoff',
      'merge',
      'decision',
      'decision',
    ]
  );
});

test('parseMemoryMarkdown decisionNodes propagate exact excerpt clipped state', () => {
  const head = '- 2025-04-04 | 架构拍板：';
  const exactEllipsis = head + '松'.repeat(READABLE_LIMIT - Array.from(head).length - 1) + '…';
  const rawOnlyClip = exactEllipsis + '续';
  const bothClip = exactEllipsis + '续'.repeat(28);
  const clipParsed = parseMemoryMarkdown(
    `${exactEllipsis}\n${rawOnlyClip}\n${bothClip}`,
    'memo.md',
    '灯塔',
    bots
  );
  assert.equal(clipParsed.decisionNodes[0]?.excerpts?.[0]?.clipped, false);
  assert.equal(clipParsed.decisionNodes[1]?.excerpts?.[0]?.clipped, true);
  assert.equal(clipParsed.decisionNodes[2]?.afterMeta?.clipped, true);
  assert.equal(clipParsed.decisionNodes[2]?.excerpts?.[0]?.clipped, true);
  assert.equal(causal(clipParsed.decisionNodes[0]!, strings('en'), true).includes('Only part'), false);
  assert.equal(
    causal(clipParsed.decisionNodes[1]!, strings('en'), true).split('class="sources"')[1]?.includes('Only part'),
    true
  );
  const [bodyHtml, sourceHtml] = causal(clipParsed.decisionNodes[2]!, strings('en'), true).split('class="sources"');
  assert.equal(bodyHtml?.includes('Only part'), true);
  assert.equal(sourceHtml?.includes('Only part'), true);
});

test('conditional 若, English nothing, and unapproved proposal prepositions block false transfers', () => {
  const blockedPairs: Array<[string, string]> = [
    ['Pine will send a draft to Studio.', 'Nothing has been received.'],
    ['若已签收请回复。', '原件已取消交付。'],
    ['倘若已交付画室请归档。', ''],
    ['尚未将对方的原件发给画室。', '签收前请勿交付。'],
    ['尚未签收灯塔发来的样片。', ''],
    ['未确认的副本已发给画室。', ''],
    ['已确认未交付的清单。', ''],
    ['尚未定稿的合并议案已由画室退回。', ''],
    ['未获通过的并入提议已由画室驳回。', ''],
    ['未通过审核的移交事项已向画室同步。', ''],
    ['尚未完成的交接问题已向画室反馈。', ''],
    ['待审核的合并草案已给画室过目。', ''],
    ['待审核的清单沿用了已交付的模板。', ''],
    ['灯塔已将尚未定稿的合并议案退回画室。', ''],
  ];
  for (const [summary, after] of blockedPairs) {
    const { bridges } = buildLineageAndBridges([{ ...base, summary, after }], [], byId);
    assert.equal(isTransfer(bridges[0]!), false, `${summary} | ${after}`);
    assert.equal(classifyMemoryDecisionKind(`${summary}；${after}`), 'decision', summary);
  }
});

test('item modifiers, passive receipts, multi-modifiers, and prior-batch coordinations preserve real transfers', () => {
  const executedPairs: Array<[string, string]> = [
    ['尚未定稿的副本已发给画室。', '未发给其他人。'],
    ['待审核的样张已签收。', '不移交原件。'],
    ['尚未定稿的样张已由画室签收。', ''],
    ['已由画室签收尚未定稿的样张。', ''],
    ['已由画室正式签收未定稿的样张。', ''],
    ['已将未定稿的副本发给画室。', '仍未签收。'],
    ['已将尚未定稿的、未完成的副本发给画室。', ''],
    ['已交付尚未定稿的及未完成的样稿。', ''],
    ['本次已交付待审核的未定稿的样稿。', ''],
    ['已交付未完成的样稿。', '不移交原件。'],
    ['灯塔已向画室交付未定稿的样片。', ''],
    ['灯塔已发给画室未定稿的样片。', ''],
    ['灯塔已交付两份未完成的样稿。', ''],
    ['灯塔已将这份尚未定稿的副本发给画室。', ''],
    ['画室已签收灯塔发来的未定稿的样片。', ''],
    ['灯塔已向画室移交若干样片。', ''],
    ['灯塔已将般若主题样片发给画室。', ''],
    ['灯塔已将已生效的合同移交画室。', ''],
    ['灯塔已将本批样片与昨日补拍素材一并移交画室。', ''],
    ['灯塔已将补丁与上次遗留文件发给画室。', ''],
    ['灯塔已将新版索引与此前归档草案合并并移交画室。', ''],
    ['尚未定稿的说明已并入画室的知识库。', ''],
    ['尚未定稿的副本已发给画室的收件箱。', ''],
  ];
  for (const [summary, after] of executedPairs) {
    const { bridges } = buildLineageAndBridges([{ ...base, summary, after }], [], byId);
    assert.equal(isTransfer(bridges[0]!), true, `${summary} | ${after}`);
  }
  assert.equal(classifyMemoryDecisionKind('灯塔已将新版索引与此前归档草案合并并移交画室。'), 'merge');
  assert.equal(classifyMemoryDecisionKind('尚未定稿的说明已并入画室的知识库。'), 'merge');
});

test('clausal negations, rejected/rumor topic headers, and object-relative clauses stay blocked', () => {
  const blocked: string[] = [
    '并未发现对方的文件已移交画室。',
    '从未听说灯塔的样片已发给画室。',
    '尚未发现灯塔的样片已发给画室。',
    '尚未看到灯塔的样片已移交画室。',
    '并未查到任何关于画室的样片已签收。',
    '尚未证实灯塔的样片已交付画室。',
    'Proposal rejected: merged files into Studio.',
    'Handoff refused: sent the draft to Studio.',
    'Transfer declined: delivered files to Studio.',
    '禁止外发：灯塔已将文件发给画室。',
    '不允许：灯塔已将文件发给画室。',
    '不批准：灯塔已将文件发给画室。',
    '不放行：灯塔已将文件发给画室。',
    '不同意：灯塔已将文件发给画室。',
    '不授权：灯塔已将文件发给画室。',
    '不外发：灯塔已将文件发给画室。',
    '放行传闻：灯塔已移交画室。',
    '尚未定稿的方案：灯塔已将文件发给画室。',
    '待审核的清单沿用了已发给画室的模板。',
    '尚未定稿的说明引用了已移交画室的记录。',
    '待审核的清单参考已发给画室的模板。',
    '待审核的目录收录已由画室签收的档案。',
    '尚未定稿的索引指向已将副本发给画室的批次。',
  ];
  for (const summary of blocked) {
    const { bridges } = buildLineageAndBridges([{ ...base, summary }], [], byId);
    assert.equal(isTransfer(bridges[0]!), false, summary);
    assert.equal(classifyMemoryDecisionKind(summary), 'decision', summary);
  }
  const lifted = '解除原暂不联动限制：灯塔已将文件发给画室。';
  const { bridges } = buildLineageAndBridges([{ ...base, summary: lifted }], [], byId);
  assert.equal(isTransfer(bridges[0]!), true, lifted);
  assert.equal(classifyMemoryDecisionKind(lifted), 'handoff', lifted);
});
