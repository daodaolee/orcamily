import test from 'node:test';
import assert from 'node:assert/strict';
import { focusTask, itemBinding } from '../src/worker/navigation.ts';
import { buildDemoIslandSnapshot } from '../src/worker/collector.ts';
import { letters, jobs, work } from '../src/panel/views.ts';
import { taskFocus } from '../src/panel/ui/taskFocus.ts';
import { strings } from '../src/panel/i18n.ts';

const owner = { botId: 'resident-1' };
const link = { kind: 'dispatch', ref: 'ctx_88', state: 'working' };
const item = { uid: 'task-12', number: 12, owner, assignee: owner, chat: { id: 'second' }, links: [link] };
const request = { resident: 'one', number: 12, target: 'chat' as const, expectedItemUid: 'task-12' };
const home = { id: 'home', home: true, closed: false };

function fixture() {
  const s = buildDemoIslandSnapshot();
  s.sourceMode = 'auto';
  const b = s.bots[0]!;
  b.config.id = 'one';
  b.config.orcaBotId = owner.botId;
  b.activeItems = [{ ...itemBinding(item), number: 12, title: 'Shell', status: 'waiting', updatedAt: 1 }];
  const calls: string[][] = [];
  async function run(input: unknown, ...replies: unknown[]) {
    return focusTask(s, input, async (args) => {
      calls.push(args);
      if (!replies.length) throw new Error('unavailable');
      return replies.shift();
    });
  }
  return { s, b, calls, run };
}

test('a task and its linked worker render exact render-time binding attributes without shell commands', () => {
  const { b, s } = fixture();
  for (const html of [letters(b, jobs(b).waiting, strings('zh')), work(b, s, strings('en'))]) {
    assert.match(html, /data-focus="chat"/);
    assert.match(html, /data-item-uid="task-12"/);
    assert.doesNotMatch(html, /orca bot item show/);
  }
  const workHtml = work(b, s, strings('zh'));
  assert.match(workHtml, /data-focus="worker"[^>]*data-item-uid="task-12"[^>]*data-dispatch-id="ctx_88"/);
});

test('only the bound chat can report exact focus, including reopenable tabs and matching expectedChatId', async () => {
  for (const closed of [true, false]) {
    const { run, calls } = fixture();
    const res = await run(
      { ...request, expectedChatId: 'second' },
      { item },
      { chats: [home, { id: 'second', closed }] },
      { chatId: 'second', focused: true }
    );
    assert.deepEqual(res, { ok: true, outcome: 'chat' });
    assert.deepEqual(calls[2], ['bot', 'chats', 'open', 'second', '--bot', owner.botId, '--focus']);
  }
});

test('absent chat falls back only to confirmed Home, failures and conflicting botId never claim success', async () => {
  const { run } = fixture();
  const list = { chats: [home] };
  assert.deepEqual(
    await run(request, { item: { ...item, chat: null } }, list, { chatId: 'home', focused: true }),
    { ok: true, outcome: 'home' }
  );
  assert.deepEqual(await run(request, { item }, list, { chatId: 'home', focused: false }), { ok: false, reason: 'unavailable' });
  assert.deepEqual(await run(request, { item }, list, { chatId: 'wrong', focused: true }), { ok: false, reason: 'unavailable' });
  assert.deepEqual(
    await run(request, { item }, { botId: 'other', chats: [item.chat] }, { botId: 'other', chatId: 'second', focused: true }),
    { ok: false, reason: 'unavailable' }
  );
  assert.deepEqual(await run(request, { item }, { chats: [] }), { ok: false, reason: 'unavailable' });
  assert.deepEqual(await run(request), { ok: false, reason: 'unavailable' });
});

test('reject missing binding tokens, stale refreshed snapshot bindings, CLI drift, and demo with zero focus calls', async () => {
  const { run, calls, s, b } = fixture();
  for (const bad of [null, {}, { ...request, number: '12' }, { ...request, number: 77 }, { ...request, target: 'send' }]) {
    assert.deepEqual(await run(bad), { ok: false, reason: 'unavailable' });
  }
  assert.deepEqual(await run({ resident: 'one', number: 12, target: 'chat' }), { ok: false, reason: 'missing-binding' });
  assert.deepEqual(
    await run({ resident: 'one', number: 12, target: 'worker', expectedItemUid: 'task-12' }),
    { ok: false, reason: 'missing-binding' }
  );
  assert.equal(calls.length, 0);

  // R1: Worker snapshot AND live CLI both swapped dispatch ctx_88 -> ctx_99 on the SAME item UID
  b.activeItems[0]!.dispatch = 'ctx_99';
  assert.deepEqual(
    await run({ ...request, target: 'worker', expectedDispatchId: 'ctx_88' }, { item: { ...item, links: [{ ...link, ref: 'ctx_99' }] } }),
    { ok: false, reason: 'stale-binding' }
  );
  assert.equal(calls.length, 0);

  // R1: Worker snapshot AND live CLI both replaced #12 with a new item UID
  b.activeItems[0]!.uid = 'task-replaced';
  assert.deepEqual(await run(request, { item: { ...item, uid: 'task-replaced' } }), { ok: false, reason: 'stale-binding' });
  assert.equal(calls.length, 0);

  // Restore snapshot cache, test CLI-only drift and ownership loss
  b.activeItems[0]!.uid = 'task-12';
  b.activeItems[0]!.dispatch = 'ctx_88';
  assert.deepEqual(await run(request, { item: { ...item, uid: 'new' } }), { ok: false, reason: 'stale-binding' });
  assert.deepEqual(await run({ ...request, expectedChatId: 'old-chat' }, { item }), { ok: false, reason: 'stale-binding' });
  assert.deepEqual(await run(request, { item: { ...item, number: 10 } }), { ok: false, reason: 'unavailable' });
  assert.deepEqual(await run(request, { item: { ...item, owner: null, assignee: null } }), { ok: false, reason: 'unavailable' });
  s.sourceMode = 'demo';
  assert.deepEqual(await run(request), { ok: false, reason: 'unavailable' });
  assert.equal(calls.length, 4);
});

test('reassignment searches stable ids and never borrows a title or unrelated home', async () => {
  const { run, calls } = fixture();
  const reassigned = { ...item, owner: { botId: 'another' } };
  assert.deepEqual(
    await run(request, { item: reassigned }, { chats: [home] }, { chats: [item.chat] }, { chatId: 'second', focused: true }),
    { ok: true, outcome: 'chat' }
  );
  assert.equal(calls.at(-1)![5], owner.botId);
});

const worker = { dispatchId: link.ref, agentTerminalHandle: 'term_1', worktreeId: 'repo::/demo' };
const dispatch = { id: link.ref, assigneeHandle: 'term_1', hostScope: { kind: 'local' } };
const projection = { outcome: 'in_progress', liveness: { verdict: 'live' } };
const info = { worker, dispatch, projection };
const terminal = { handle: 'term_1', worktreeId: worker.worktreeId, connected: true, orphaned: false };
const workRequest = { ...request, target: 'worker' as const, expectedDispatchId: link.ref };

test('only a matching live terminal and expected dispatch/terminal/workspace can confirm navigation', async () => {
  const { run, calls } = fixture();
  for (const navigated of [true, false]) {
    const res = await run(workRequest, { item }, info, { terminal }, { focus: { navigated } });
    assert.deepEqual(res, navigated ? { ok: true, outcome: 'terminal' } : { ok: false, reason: 'unavailable' });
    assert.deepEqual(calls.at(-1), ['terminal', 'switch', '--terminal', 'term_1']);
  }
  assert.deepEqual(
    await run({ ...workRequest, expectedTerminalId: 'term_other' }, { item }, info),
    { ok: false, reason: 'stale-binding' }
  );
  assert.deepEqual(
    await run({ ...workRequest, expectedWorkspaceId: 'repo::/other' }, { item }, info),
    { ok: false, reason: 'stale-binding' }
  );
  assert.deepEqual(await run(workRequest, { item }, info, { terminal: { ...terminal, worktreeId: 'wrong' } }), {
    ok: false,
    reason: 'unavailable',
  });
  assert.deepEqual(await run(workRequest, { item: { ...item, links: [] } }), { ok: false, reason: 'stale-binding' });
  assert.deepEqual(await run(workRequest, { item }, { ...info, projection: null }), { ok: false, reason: 'unavailable' });
});

test('a live structured worker can request only its own workspace', async () => {
  const { run, calls } = fixture();
  const handle = 'structworker_1';
  const structured = { ...info, worker: { ...worker, agentTerminalHandle: handle }, dispatch: { ...dispatch, assigneeHandle: handle } };
  const res = await run(workRequest, { item }, structured, { activated: true, worktreeId: worker.worktreeId });
  assert.deepEqual(res, { ok: true, outcome: 'workspace' });
  assert.deepEqual(calls.at(-1), ['worktree', 'activate', '--worktree', 'id:' + worker.worktreeId]);
  assert.deepEqual(await run(workRequest, { item }, structured, { activated: false }), { ok: false, reason: 'unavailable' });
  assert.deepEqual(
    await run(workRequest, { item }, { ...info, worker: { ...worker, agentTerminalHandle: 'unknown_1' }, dispatch: { ...dispatch, assigneeHandle: 'unknown_1' } }),
    { ok: false, reason: 'unavailable' }
  );
  assert.deepEqual(await run({ ...request, expectedChatId: '' }), { ok: false, reason: 'missing-binding' });
  assert.deepEqual(await run({ ...request, expectedWorkspaceId: '   ' }), { ok: false, reason: 'missing-binding' });
  assert.deepEqual(
    await run({ ...request, expectedChatId: 'c1', expectedSessionId: 'c2' }),
    { ok: false, reason: 'missing-binding' }
  );
  assert.deepEqual(itemBinding({ uid: '' }), {});
  assert.deepEqual(itemBinding({ ...item, links: [link, link] }), { uid: item.uid });
});

test('panel taskFocus forwards binding dataset tokens, preserves plugin this, and announces stale notices', async () => {
  const toast = { hidden: true, textContent: '' } as unknown as HTMLElement;
  const notices: string[] = [];
  const payloads: unknown[] = [];
  let timers: Array<() => void> = [];
  let nextReply: unknown = { ok: false, reason: 'stale-binding' };
  let shouldThrow = false;
  const g = globalThis as unknown as { window?: unknown };
  const prevWin = g.window;
  const plugin = {
    tag: 'host-plugin',
    async request(this: { tag?: string }, method: string, payload: unknown) {
      assert.equal(this?.tag, 'host-plugin');
      assert.equal(method, 'island.navigate');
      payloads.push(payload);
      if (shouldThrow) throw new Error('private token=secret');
      return nextReply;
    },
  };
  g.window = {
    orca: { plugin },
    setTimeout: (fn: () => void) => { timers.push(fn); return timers.length; },
    clearTimeout: () => undefined,
  };
  try {
    const ui = strings('zh');
    const click = taskFocus(toast, (v) => notices.push(v), ui.t);
    const makeBtn = (dataset: Record<string, string>) =>
      ({ dataset, setAttribute() {}, removeAttribute() {} }) as unknown as HTMLButtonElement;
    await click(makeBtn({ focus: 'invalid', resident: 'one', number: '12' }));
    assert.equal(payloads.length, 0);
    await click(
      makeBtn({
        focus: 'worker', resident: 'one', number: '12', itemUid: 'task-12', dispatchId: 'ctx_88',
        chatId: 'c1', sessionId: 'c1', workspaceId: 'r::/w', terminalId: 'term_1',
      })
    );
    assert.equal((payloads[0] as Record<string, unknown>).expectedItemUid, 'task-12');
    assert.equal((payloads[0] as Record<string, unknown>).expectedDispatchId, 'ctx_88');
    assert.equal(toast.hidden, false);
    assert.match(notices[0]!, /已更新/);
    timers.pop()?.();
    assert.equal(toast.hidden, true);
    for (const [reply, pattern] of [
      [{ ok: true, outcome: 'home' }, /主会话/],
      [{ ok: true, outcome: 'workspace' }, /工作区/],
      [undefined, /无法跳转/],
    ] as const) {
      nextReply = reply;
      await click(makeBtn({ focus: 'chat', resident: 'one', number: '12', itemUid: 'task-12' }));
      assert.match(notices.at(-1)!, pattern);
    }
    shouldThrow = true;
    await click(makeBtn({ focus: 'chat', resident: 'one', number: '12', itemUid: 'task-12' }));
    assert.doesNotMatch(notices.at(-1)!, /secret/);
    shouldThrow = false;
    nextReply = { ok: true, outcome: 'terminal' };
    toast.hidden = true;
    await click(makeBtn({ focus: 'chat', resident: 'one', number: '12', itemUid: 'task-12' }));
    assert.equal(toast.hidden, true);
  } finally {
    if (prevWin === undefined) delete g.window;
    else g.window = prevWin;
  }
});
