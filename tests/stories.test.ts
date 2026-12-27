import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDemoIslandSnapshot } from '../src/worker/collector.ts';
import { bookPage, stonePositions, stories } from '../src/panel/ui/stories.ts';
import { eventBook } from '../src/panel/ui/cards.ts';
import { causal } from '../src/panel/ui/evidence.ts';
import { strings } from '../src/panel/i18n.ts';

test('a month path visits every reachable day once with adjacent steps', () => {
  for (let days = 1; days <= 31; days++) for (let width = 1; width <= 20; width++) {
    const trail = stonePositions(days, width);
    assert.equal(new Set(trail.map(p => p.row + '/' + p.col)).size, days);
    for (let i = 1; i < trail.length; i++) {
      const { row, col } = trail[i];
      assert.ok(col >= 0 && col < width);
      assert.equal(Math.abs(col - trail[i-1].col) + Math.abs(row - trail[i-1].row), 1);
    }
  }
});

test('mention-only month, empty month, mixed day, shared history and undated records', () => {
  const s = buildDemoIslandSnapshot();
  const a = s.bridges[0];
  const mentioned = { ...a, id: 'quote', kind: 'mention' as const, date: '2024-12-31', provenanceNodeId: undefined };
  s.bridges.push(mentioned, { ...mentioned, date: a.date, id: 'other' });
  const node = { ...s.bots.flatMap(b => b.provenance)[0], date: a.date, id: 'story' };
  s.bots[0].provenance.push(node, { ...node, date: '?', id: 'other' });
  s.bots[1].provenance.push(node);
  const book = stories(s);
  assert.equal(book.filter(e => e.section === 'journal').length, 2);
  assert.deepEqual(bookPage(book, '2024-12').days, [mentioned.date]);
  const quote = bookPage(book, '2024-12');
  assert.equal(quote.current?.id, mentioned.id);
  assert.doesNotMatch(eventBook(quote, s, strings('en'), false, false), /data-replay/);
  assert.equal(bookPage(book, '2025-02').current, undefined);
  assert.equal(bookPage(book, '').current?.date, '?');
  const mixed = bookPage(book, a.date.slice(0, 7), a.date, null, 'journal');
  assert.equal(mixed.today.length, 3);
  assert.equal(mixed.current?.id, 'record:story');
  assert.equal(bookPage(book, a.date.slice(0, 7), a.date, a.id).current?.section, 'transfer');
});

test('omit absent beats, mark inference, keep readable escaped long body', () => {
  const m = buildDemoIslandSnapshot().bridges[0];
  delete m.beforeMeta;
  m.before = '';
  m.whyMeta = { text: 'inference', source: 'inferred', evidenceIds: [] };
  m.afterMeta = { text: 'A'.repeat(550) + '<tail>', source: 'quoted', evidenceIds: [] };
  const body = causal(m, strings('en'), true);
  assert.doesNotMatch(body, /Before|Unverified|<tail>/);
  assert.match(body, /Inferred/);
  assert.match(body, /&lt;tail&gt;/);
  assert.match(body, /data-read/);
});

test('an unverified cited line and a truncated original are separately labelled', () => {
  const m = buildDemoIslandSnapshot().bridges[0];
  m.evidence = [{ kind: 'file', label: 'garden.md:3', copyText: 'garden.md:3' }];
  m.excerpts = [{filePath: 'garden.md', startLine: 3, endLine: 3, excerpt: 'Unrelated line', verification: 'lineOnly'}];
  m.rawRef = 'G'.repeat(8191) + '…';
  const html = causal(m, strings('en'), true);
  assert.match(html, /Line only/);
  assert.match(html, /View record/);
  assert.match(html, /Only part of this text is available/);
  assert.doesNotMatch(html, /Verified|Excerpt moved/);
});

test('decision bridges route to journal without paper-plane strip, render faceted beat icons, and trim duplicate mention stamp', () => {
  const s = buildDemoIslandSnapshot();
  const policyBridge = {
    ...s.bridges[0]!,
    id: 'bridge-policy-release',
    storyKind: 'decision' as const,
    relation: 'collab' as const,
    date: '2026-12-26',
  };
  const mentionBridge = {
    ...s.bridges[0]!,
    id: 'bridge-text-mention',
    kind: 'mention' as const,
    relation: 'mention' as const,
    storyKind: undefined,
    provenanceNodeId: undefined,
    date: '2026-12-26',
    before: '',
    beforeMeta: { text: '', source: 'unknown' as const, evidenceIds: [] },
    why: '',
    whyMeta: { text: '', source: 'unknown' as const, evidenceIds: [] },
  };
  s.bridges = [policyBridge, mentionBridge];
  const book = stories(s);

  // 1. Policy release bridge routes to `journal` as `Decision` without a paper-plane journey strip
  const journalPage = bookPage(book, '2026-12', '2026-12-26', 'bridge-policy-release');
  assert.equal(journalPage.current?.section, 'journal');
  const journalHtml = eventBook(journalPage, s, strings('zh'), false, false);
  assert.match(journalHtml, /决定/);
  assert.match(journalHtml, /class="authors"/);
  assert.doesNotMatch(journalHtml, /class="journey"|data-replay/);
  // Before, Why, Outcome, and Source all render decorative low-poly SVG beat icons
  assert.equal(journalHtml.match(/class="beat-title"><svg aria-hidden="true"/g)?.length, 4);

  // 2. Mention card omits duplicate header `.stamp` while preserving direction + honest `仅文字提及`
  const refPage = bookPage(book, '2026-12', '2026-12-26', 'bridge-text-mention');
  assert.equal(refPage.current?.section, 'reference');
  const refHtml = eventBook(refPage, s, strings('zh'), false, false);
  assert.doesNotMatch(refHtml, /class="page-head">[^]*?class="stamp"/);
  assert.match(refHtml, /提到/);
  assert.match(refHtml, /仅文字提及/);
  assert.equal(refHtml.match(/class="beat-title"><svg aria-hidden="true"/g)?.length, 2);
});
