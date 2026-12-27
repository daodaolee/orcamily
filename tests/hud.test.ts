import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDemoIslandSnapshot } from '../src/worker/collector.ts';
import { navigation, residentState, lineage, copyActions } from '../src/panel/hudModel.ts';
import { computeDefaultOverviewSafeRect } from '../src/panel/scene/palette.ts';

test('source matrix uses committed count, first success, dismissal and warnings', () => {
  assert.equal(navigation(undefined, true).canExplore, false);
  for (const sourceMode of ['custom', 'auto', 'demo'] as const) {
    for (const activeBotCount of [0, 1, 2, 3, 10, 18, 24]) {
      const s = { ...buildDemoIslandSnapshot(), sourceMode, activeBotCount };
      const eligible = sourceMode === 'auto' && activeBotCount <= 1;
      const rules = navigation(s, true);
      assert.equal(rules.canExplore, eligible);
      assert.equal(rules.autoGuide, eligible);
      assert.equal(rules.canReturn, sourceMode === 'demo');
      assert.equal(rules.populated, activeBotCount > 0);
      assert.equal(navigation(s).autoGuide, false);
      assert.equal(navigation(s, true, true).autoGuide, false);
      assert.equal(navigation({ ...s, configWarnings: ['fallback'] }, true).autoGuide, false);
    }
  }
});

test('lens requires a matched tag or a card, lineage also admits mentions alone', () => {
  const s = buildDemoIslandSnapshot();
  s.bots.forEach((b) => (b.config.tags = []));
  assert.equal(navigation(s).tags.length, 2);
  s.boundaryCards = [];
  assert.equal(navigation(s).hasLens, false);
  s.bridges = [{ ...s.bridges[0], kind: 'mention' }];
  assert.equal(navigation(s).hasLineage, true);
  assert.equal(navigation({ ...s, bridges: [] }).hasLineage, true);
  s.bots.forEach(b => b.provenance = []);
  assert.equal(navigation({ ...s, bridges: [] }).hasLineage, false);
});

test('person, mention and day filters derive dates only from reachable events', () => {
  const [a, b] = buildDemoIslandSnapshot().bridges;
  const mention = {
    ...a,
    id: 'm',
    kind: 'mention' as const,
    date: '2025-11-17',
    historicalPredecessor: { id: 'old', label: 'Earlier', anchorBotId: 'anchor' },
  };
  const events = [a, b, mention, { ...a, id: 'bad', date: '2026-02-31' }];
  const on = lineage(events, a.toBotId, true, mention.date, null);
  assert.deepEqual(on.dates, [mention.date, a.date]);
  assert.equal(on.current.id, 'm');
  const off = lineage(events, a.toBotId, false, on.date, 'm');
  assert.equal(off.date, null);
  assert.equal(off.current.id, a.id);
  assert.deepEqual(off.dates, [a.date]);
  assert.equal(lineage(events, 'anchor', false, null, null).events.length, 0);
  assert.equal(lineage(events, 'anchor', true, null, null).current.id, 'm');
  assert.equal(lineage([{ ...mention, date: a.date }, a], null, true, null, null).current.id, a.id);
});

test('unavailable and partial data never turn into idle, pause preserves work', () => {
  const bot = buildDemoIslandSnapshot().bots[0];
  delete bot.signalQuality;
  assert.equal(residentState(bot, 'unavailable'), 'unavailable');
  assert.equal(residentState(bot, 'partial'), 'partial');
  bot.paused = true;
  assert.equal(residentState(bot, 'confirmed'), 'paused');
  bot.signalQuality = 'confirmed';
  bot.state = 'working';
  assert.equal(residentState(bot, 'unavailable'), 'working');
});

test('doorplate quotes shell arguments, deduplicates paths and excludes demo commands', () => {
  const b = buildDemoIslandSnapshot().bots[0];
  b.config.name = "O'Neil $(date)";
  b.config.botDir = '/tmp/my bot';
  b.config.boundRepos = ["/tmp/O'Neil/code", '/tmp/B/code', '/tmp/B/code'];
  const actions = copyActions(b, false, 'Task', 'Please help');
  assert.equal(actions.length, 4);
  assert.equal(
    actions[0].text,
    "orca orchestration send --to 'bot:O'\\''Neil $(date)' --type handoff --subject 'Task' --body 'Please help'"
  );
  assert.equal(actions[1].text, b.config.botDir);
  assert.equal(actions[2].text, "cd '/tmp/O'\\''Neil/code'");
  assert.equal(actions[3].label, 'B/code');
  assert.deepEqual(copyActions(b, true, '', ''), []);
});

test('safe rectangle reserves the context strip and switches card placement at 620', () => {
  const narrow = computeDefaultOverviewSafeRect(619, 820, true, { cardHeight: 100, person: true });
  const wide = computeDefaultOverviewSafeRect(620, 820, true, { cardWidth: 304 });
  assert.equal(narrow.top, 172);
  assert.equal(narrow.bottom, 660);
  assert.equal(wide.top, 64);
  assert.equal(wide.right, 284);
  assert.equal(wide.bottom, 700);
});

test('built-in names localize without splitting custom names or mutating the original', async () => {
  const { displaySnapshot } = await import('../src/panel/i18n.ts');
  const s = buildDemoIslandSnapshot();
  const original = s.bots[0].config.name;
  const en = displaySnapshot(s, 'en');
  assert.deepEqual(en.bots.map((b) => b.config.name), ['Atlas', 'Forge', 'Quill', 'Reel', 'Beacon']);
  assert.equal(s.bots[0].config.name, original);
  assert.equal(displaySnapshot({ ...s, sourceMode: 'custom' }, 'en').bots[0].config.name, original);
});

test('history labels raw-only sources, per-excerpt verification and replaced evidence independently', async () => {
  const { causal } = await import('../src/panel/views.ts');
  const { strings } = await import('../src/panel/i18n.ts');
  const ui = strings('en');
  const item = buildDemoIslandSnapshot().bridges[0];
  assert.match(causal(item, ui), /View record/);
  assert.doesNotMatch(causal(item, ui), /View excerpt/);
  item.evidence = [{ kind: 'file', label: 'Notes', copyText: 'old.md' }];
  const prior = causal(item, ui);
  item.evidence[0].copyText = 'new.md';
  item.excerpts = (['matched', 'moved', 'missing'] as const).map((verification) => ({
    verification, startLine: 1, endLine: 2, filePath: 'new.md', excerpt: '<quoted>',
  }));
  const next = causal(item, ui);
  assert.match(prior, /old\.md/);
  assert.doesNotMatch(next, /old\.md|<quoted>/);
  for (const text of ['new.md', 'View excerpt', 'Excerpt moved', 'Excerpt not found', '&lt;quoted&gt;']) {
    assert.ok(next.includes(text));
  }
});

test('copyTextSafe survives iframe clipboard-write denial via execCommand and worker fallback, and doorplate uses faceted glider', async () => {
  const { copyTextSafe } = await import('../src/panel/ui/paper.ts');
  const { doorplate } = await import('../src/panel/views.ts');
  const { strings } = await import('../src/panel/i18n.ts');

  const execCopied: string[] = [];
  let restoredFocus = false;
  let appendedCount = 0;
  let removedCount = 0;
  let execResult = true;

  const fakePrev = {
    focus() {
      restoredFocus = true;
    },
  };
  const fakeDoc = {
    activeElement: fakePrev,
    body: {
      append() {
        appendedCount++;
      },
    },
    createElement() {
      const ta = {
        value: '',
        readOnly: false,
        tabIndex: 0,
        style: { cssText: '' },
        setAttribute() {},
        focus() {},
        select() {},
        setSelectionRange() {},
        remove() {
          removedCount++;
        },
      };
      return ta;
    },
    execCommand(cmd: string) {
      assert.equal(cmd, 'copy');
      if (execResult) execCopied.push('copied-via-execCommand');
      return execResult;
    },
  } as unknown as Document;

  const deniedClipboard = async () => {
    throw Object.assign(new Error('Permissions policy blocked clipboard-write'), {
      name: 'NotAllowedError',
    });
  };

  // 1. Top-level frame where writeText throws NotAllowedError -> falls back to execCommand('copy')!
  const okTopFallback = await copyTextSafe('orca bot item show 7 token=secretTok123456', {
    doc: fakeDoc,
    writeClipboardText: deniedClipboard,
    hostCopyText: null,
    preferExecCommandFirst: false,
  });
  assert.equal(okTopFallback, true);
  assert.equal(execCopied.length, 1);
  assert.equal(appendedCount, 1);
  assert.equal(removedCount, 1);
  assert.equal(restoredFocus, true);

  // 2. Iframe mode runs synchronous execCommand('copy') first without awaiting rejected writeText
  let writeCalledInIframe = false;
  const okIframeSync = await copyTextSafe('cd /tmp/alpha', {
    doc: fakeDoc,
    writeClipboardText: async () => {
      writeCalledInIframe = true;
      throw new Error('should not be needed when execCommand succeeds');
    },
    hostCopyText: null,
    preferExecCommandFirst: true,
  });
  assert.equal(okIframeSync, true);
  assert.equal(writeCalledInIframe, false);

  // 3. Strictly locked iframe where BOTH execCommand and writeText fail -> falls back to worker hostCopyText (redacted!)
  execResult = false;
  const hostPayloads: string[] = [];
  const okWorkerFallback = await copyTextSafe('cd /tmp/alpha password=mySecretPassword99', {
    doc: fakeDoc,
    writeClipboardText: deniedClipboard,
    hostCopyText: async (clean) => {
      hostPayloads.push(clean);
      return true;
    },
    preferExecCommandFirst: true,
  });
  assert.equal(okWorkerFallback, true);
  assert.equal(hostPayloads.length, 1);
  assert.doesNotMatch(hostPayloads[0]!, /mySecretPassword99/);
  assert.match(hostPayloads[0]!, /\[REDACTED\]/);

  // 4. All 3 unavailable -> returns false cleanly
  const allDenied = await copyTextSafe('cd /tmp/alpha', {
    doc: fakeDoc,
    writeClipboardText: deniedClipboard,
    hostCopyText: async () => false,
    preferExecCommandFirst: true,
  });
  assert.equal(allDenied, false);
  assert.equal(appendedCount, removedCount);

  // 5. Doorplate `[data-jump]` renders v0.9 faceted Low-poly relief glider icon
  const snap = buildDemoIslandSnapshot();
  snap.sourceMode = 'custom';
  const html = doorplate(snap.bots[0]!, snap, strings('zh'));
  assert.match(html, /class="primary" data-jump><svg class="relief"/);
});

test('panel stylesheet enforces completely still hover and downward press rebound across all buttons', () => {
  const css = fs.readFileSync(new URL('../src/panel/styles.css', import.meta.url), 'utf8');
  // Zero :hover rules or hover color tokens anywhere in panel CSS
  assert.doesNotMatch(css, /:hover\b/);
  assert.doesNotMatch(css, /--slab-hover\b/);
  // Crisp downward press + spring rebound + instant tap keyframes + reduced-motion override
  assert.match(css, /button:not\(:disabled,\[aria-disabled=true\]\):active,\s*summary:active\s*\{[^}]*translate:\s*0 2px;/);
  assert.doesNotMatch(css, /(:pair|\.pair|\.stones|\[data-tab\])[^}]*:active\s*\{[^}]*translate:\s*none/);
  assert.match(css, /@keyframes tap-press\b/);
  assert.match(css, /@keyframes tap-rebound\b/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});

test('copyTextSafe preserves window.orca.plugin receiver binding, CSS defines 8-sided focus polygons, and replacedButtonSelector covers fast-tap buttons', async () => {
  const { copyTextSafe } = await import('../src/panel/ui/paper.ts');
  const domMod = (await import('../src/panel/ui/dom.ts')) as Record<string, unknown>;

  let boundOk = false;
  const pluginObj = {
    marker: 'orca-plugin-receiver',
    async request(this: { marker?: string }, method: string, payload: { text: string }) {
      assert.equal(this?.marker, 'orca-plugin-receiver', 'plugin.request must keep receiver binding');
      assert.equal(method, 'island.copy');
      assert.equal(payload.text, 'cd /tmp/safe');
      boundOk = true;
      return { ok: true };
    },
  };
  const g = globalThis as unknown as { window?: unknown };
  const prevWin = g.window;
  g.window = { orca: { plugin: pluginObj } };
  try {
    const ok = await copyTextSafe('cd /tmp/safe', { writeClipboardText: null, preferExecCommandFirst: false });
    assert.equal(ok, true);
    assert.equal(boundOk, true);
  } finally {
    if (prevWin === undefined) delete g.window;
    else g.window = prevWin;
  }

  const css = fs.readFileSync(new URL('../src/panel/styles.css', import.meta.url), 'utf8');
  assert.match(css, /--ring-pill:\s*polygon\(/);
  assert.match(css, /--ring-key:\s*polygon\(/);
  assert.match(css, /\.pair button:focus-visible::before\s*\{[^}]*var\(--ring-pill\)/);

  const selFn = domMod.replacedButtonSelector as ((d: Record<string, string>) => string) | undefined;
  assert.equal(typeof selFn, 'function');
  assert.equal(selFn!({ index: '' }), '[data-index]');
  assert.equal(selFn!({ tags: '' }), '[data-tags]');
  assert.equal(selFn!({ boundary: 'card-1' }), '[data-boundary="card-1"]');
  assert.equal(selFn!({ visit: '2026' }), '[data-visit="2026"]');
});
