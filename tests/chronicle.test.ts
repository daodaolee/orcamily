import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Scene } from 'three';
import { buildDemoIslandSnapshot } from '../src/worker/collector.ts';
import { lineage, navigation } from '../src/panel/hudModel.ts';
import { strings } from '../src/panel/i18n.ts';
import { dockModes, bridgeKind, eventKind, type IslandModeDefinition } from '../src/panel/registry.ts';
import { mountScenePlugins, type IslandScenePlugin } from '../src/panel/scene/plugins.ts';
import { optionIndex } from '../src/panel/ui/popover.ts';
import { milestones } from '../src/panel/ui/chronicle.ts';
import { cardRenderers } from '../src/panel/ui/cards.ts';
import { causal, pairEvidence } from '../src/panel/ui/evidence.ts';

test('dock orders a copy, defaults to text and distinguishes disabled from hidden', () => {
  const rules = navigation();
  assert.deepEqual(
    dockModes(rules).map((m) => [m.id, m.enabled, m.showIcon]),
    [
      ['overview', true, false],
      ['lens', false, false],
      ['lineage', false, false],
    ]
  );
  const base: IslandModeDefinition = {
    id: 'book',
    order: 50,
    labelKey: 'guide',
    hint: 'guide',
    isAvailable: () => true,
  };
  const defs = [
    base,
    { ...base, id: 'map', order: 10, showIcon: true, icon: 'island' as const },
    { ...base, id: 'empty', isAvailable: () => false },
  ];
  assert.deepEqual(
    dockModes(rules, defs).map((m) => [m.id, m.showIcon]),
    [
      ['map', true],
      ['book', false],
    ]
  );
  assert.equal(defs[0].id, 'book');
});

test('listbox navigates within bounds, without committing on Escape or moving on Enter', () => {
  for (const [key, index, count, next] of [
    ['ArrowUp', 0, 4, 3],
    ['ArrowDown', 3, 4, 0],
    ['Home', 2, 4, 0],
    ['End', 0, 4, 3],
    ['Enter', 2, 4, 2],
    ['Escape', 2, 4, 2],
    ['ArrowUp', 0, 1, 0],
    ['End', 0, 0, -1],
  ] as const)
    assert.equal(optionIndex(key, index, count), next);
});

test('date counts survive a day filter, mention overrides kind and unknown kinds use handoff', () => {
  const s = buildDemoIslandSnapshot();
  const [a, b] = s.bridges;
  const mention = { ...a, kind: 'mention' as const, id: 'mention', storyKind: 'merge' as const };
  const events = lineage([a, b, mention], null, true, b.date, null);
  assert.equal(events.events.length, 1);
  assert.deepEqual(
    milestones(events, s).map((m) => m.count),
    [3, 2, 1]
  );
  assert.equal(bridgeKind(mention, s).summaryLayout, 'mention');
  assert.equal(bridgeKind({ ...a, storyKind: 'split' }, s).labelKey, 'branchOff');
  assert.equal(eventKind('unregistered').id, 'handoff');
  assert.equal(
    new Set(['merge', 'handoff', 'split', 'mention'].map((k) => eventKind(k).stampColorToken)).size,
    4
  );
});

test('reordered excerpts from one file match original lines even if the new lines coincide', () => {
  const item = buildDemoIslandSnapshot().bridges[0];
  const file = (line: number) => ({
    kind: 'file' as const,
    label: 'book.md:' + line,
    copyText: 'harbor/book.md:' + line,
  });
  item.evidence = [file(1), { kind: 'commit', label: 'abc1234', copyText: 'abc1234' }, file(2), file(5)];
  const base = {
    filePath: 'harbor/book.md',
    startLine: 2,
    endLine: 3,
    excerpt: '<line>',
    verification: 'matched' as const,
  };
  item.excerpts = [
    base,
    { ...base, verification: 'moved', citedLine: 1 },
    { ...base, citedLine: 5, verification: 'missing', excerpt: '' },
  ];
  assert.deepEqual(
    pairEvidence(item).map((s) => s.excerpt?.verification),
    ['moved', undefined, 'matched', 'missing']
  );
  const html = causal(item, strings('en'));
  assert.equal(html.match(/class="slip"/g)?.length, 4);
  assert.equal(html.match(/<details/g)?.length, 2);
  assert.match(html, /book.md:1.*Excerpt moved/s);
  assert.match(html, /commit abc1234.*Index only/s);
  assert.doesNotMatch(html, /<line>/);
  delete item.excerpts[1].citedLine;
  const legacy = pairEvidence(item);
  assert.equal(legacy[0].excerpt, undefined);
  assert.equal(legacy.at(-1)?.ref.copyText, 'harbor/book.md:2');
});

test('field book separates its date, wraps long names and has no native picker', () => {
  const snapshot = buildDemoIslandSnapshot();
  const b = { ...snapshot.bridges[0], fromHistoricalLabel: '<archived>' + 'A'.repeat(200) };
  const { heading, body } = cardRenderers.lineage(b, snapshot, strings('zh'), true, 0);
  assert.ok(heading.includes('<time>' + b.date + '</time>'));
  assert.match(body, /stele-mark.*&lt;archived&gt;A{200}/s);
  assert.doesNotMatch(body, /<archived>/);
  const alias = cardRenderers.lineage(
    { ...b, fromHistoricalLabel: 'retired (Archive)' },
    snapshot,
    strings('en'),
    true,
    0
  );
  assert.match(alias.body, /Predecessor · retired<\/small><bdi>Archive<\/bdi>/);
  const panel = (file: string) => readFileSync(new URL('../src/panel/' + file, import.meta.url), 'utf8');
  assert.match(panel('styles.css'), /\.floating-card time,[^{]*\{\s*white-space: nowrap/);
  assert.doesNotMatch(
    panel('hud.ts') + panel('ui/chronicle.ts') + panel('ui/popover.ts'),
    /<select\b|type="range"/i
  );
});

test('scene layers share one clock, unmount in reverse once and cost no callback when empty', () => {
  const scene = {} as Scene;
  const seen: string[] = [];
  const toy = (id: string): IslandScenePlugin => ({
    mount(ctx) {
      assert.equal(ctx.scene, scene);
      seen.push('+' + id);
    },
    update(dt, state) {
      seen.push(id + dt + state.mode);
    },
    dispose() {
      seen.push('-' + id);
    },
  });
  assert.equal(mountScenePlugins(scene, []), undefined);
  const toys = mountScenePlugins(scene, [toy('a'), toy('b')])!;
  toys.update(0, { nightMix: 0, mode: 'lens', reducedMotion: true });
  toys.dispose();
  toys.dispose();
  assert.deepEqual(seen, ['+a', '+b', 'a0lens', 'b0lens', '-b', '-a']);
});
