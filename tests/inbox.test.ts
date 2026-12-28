import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDemoIslandSnapshot } from '../src/worker/collector.ts';
import { sanitizeSnapshot } from '../src/worker/provenance.ts';
import { strings } from '../src/panel/i18n.ts';
import { activity, inbox, letters, work } from '../src/panel/views.ts';

function island() {
  const s = buildDemoIslandSnapshot();
  s.sourceMode = 'custom';
  for (const b of s.bots) {
    b.activeItems = [];
    b.runningWorkers = [];
    b.state = 'idle';
    b.signalQuality = 'confirmed';
  }
  return s;
}

test('inbox counts decisions, distinguishes confirmed zero from incomplete and offline', () => {
  const s = island();
  assert.equal(inbox(s).badge, '0');
  s.signalQuality = 'partial';
  assert.equal(inbox(s).badge, '?');
  const [a, b] = s.bots;
  a.activeItems = [
    { number: 1, title: 'First', updatedAt: 1, status: 'needs_you', workerState: 'waiting' },
    { number: 2, title: 'Second', updatedAt: 2, status: 'open', workerState: 'blocked' },
    { number: 3, title: 'Third', updatedAt: 3, status: 'working' },
  ];
  a.runningWorkers.push({ title: 'First', agent: 'worker', state: 'waiting' });
  b.runningWorkers.push({ title: 'Editor', agent: 'worker', state: 'permission' });
  assert.equal(inbox(s).badge, '3+');
  s.signalQuality = 'unavailable';
  assert.equal(inbox(s).badge, '?');
  s.signalQuality = 'confirmed';
  const { badge, total, rows } = inbox(s);
  assert.equal(badge, '3');
  assert.deepEqual(rows.map(r => r.tasks.length), [2, 1]);
  const html = rows.map(r => letters(r.bot, r.tasks, strings('en'))).join('');
  assert.equal(html.match(/data-job=/g)?.length, total);
  assert.doesNotMatch(html, /Third/);
  assert.match(work(a, s, strings('en'), 'item-2'), /data-task="item-2"[^]*data-task="item-1"/);
  a.runningWorkers.push({ title: 'First', agent: 'worker', state: 'waiting', workspaceName: 'Separate' });
  assert.equal(inbox(s).total, 4);
});

test('short previews leave Markdown in the redacted source and expose only read actions', () => {
  const s = island();
  s.bots[0].activeItems.push({
    number: 33, title: 'Pick `one`', status: 'needs-you', updatedAt: 5,
    decision: '**Keep** `both`?', question: 'Original `note` password=dummySecret123456',
    description: '<dialog> token=anotherDummySecret123456',
  });
  const safe = sanitizeSnapshot(s);
  const [{ bot, tasks }] = inbox(safe).rows;
  const short = letters(bot, tasks, strings('zh'));
  assert.match(short, /Keep both/);
  assert.doesNotMatch(short, /[\x60*]|Original/);
  const item = work(bot, safe, strings('zh'));
  assert.match(item, /Original `note`/);
  assert.match(item, /&lt;dialog&gt;/);
  assert.doesNotMatch(item, /orca bot item show|data-focus=/);
  assert.doesNotMatch(item, /Secret123456|<dialog>/);
  safe.sourceMode = 'demo';
  assert.doesNotMatch(work(bot, safe, strings('zh')), /orca bot item/);
});

test('activity keeps a direct route to a recent entry alongside dated file changes', () => {
  const b = island().bots.find(bot => bot.provenance.length)!;
  b.recentNotes = [{ relativePath: 'garden/<note>.md', sizeBytes: 42, updatedDate: '2026-01-03' }];
  const trail = activity(b, strings('en'));
  assert.match(trail, /data-history="0"/);
  assert.match(trail, /2026-01-03/);
  assert.match(trail, /garden\/&lt;note&gt;\.md/);
});

test('latest activity comes before expandable repository and workspace details', () => {
  const b = island().bots.find(bot => bot.provenance.length)!;
  b.activeWorkspaces = [{ path:'/tmp/example',branch:'main',label:'Harbor' }];
  b.repos = [{ repoPath:'/tmp/harbor',repoName:'Harbor',branch:'main',dirtyCount:2,
    commits:[{ sha:'1234567',date:'2026-01-01',subject:'Add a pier' }] }];
  const html = activity(b, strings('en'));
  assert.match(html,/data-history="0"[^]*<details class="repo">[^]*Add a pier[^]*data-copy="1234567"/);
  assert.ok(html.indexOf('data-history') < html.indexOf('/tmp/example'));
});
