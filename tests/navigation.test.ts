import test from 'node:test';
import assert from 'node:assert/strict';
import { focusTask, itemBinding } from '../src/worker/navigation.ts';
import { buildDemoIslandSnapshot } from '../src/worker/collector.ts';
import { letters, jobs, work } from '../src/panel/views.ts';
import { strings } from '../src/panel/i18n.ts';

const owner = { botId:'resident-1' };
const link = { kind:'dispatch', ref:'ctx_88', state:'working' };
const item = { uid:'task-12', number:12, owner, assignee:owner, chat:{ id:'second' }, links:[link] };
const request = { resident:'one', number:12, target:'chat' };
const home = { id:'home', home:true, closed:false };
function fixture() {
  const s = buildDemoIslandSnapshot();
  s.sourceMode = 'auto';
  const b = s.bots[0]!;
  b.config.id = 'one';
  b.config.orcaBotId = owner.botId;
  b.activeItems = [{ ...itemBinding(item), number:12, title:'Shell', status:'waiting', updatedAt:1 }];
  const calls:string[][] = [];
  async function run(input: unknown, ...replies: unknown[]) {
    return focusTask(s, input, async args => {
      calls.push(args);
      if (!replies.length) throw new Error('unavailable');
      return replies.shift();
    });
  }
  return { s,b,calls,run };
}

test('a task and its linked worker are reachable without commands', () => {
  const { b,s } = fixture();
  for (const html of [letters(b,jobs(b).waiting,strings('zh')),work(b,s,strings('en'))]) {
    assert.match(html,/data-focus="chat"/);
    assert.doesNotMatch(html,/orca bot item show/);
  }
  assert.match(work(b,s,strings('zh')), /data-focus="worker"/);
});

test('only the bound chat can report exact focus, including reopenable tabs',async () => {
  for (const closed of [true,false]) {
    const { run,calls } = fixture();
    const result = await run(request,{item},{chats:[home,{id:'second',closed}]},{chatId:'second',focused:true});
    assert.equal(result,'chat');
    assert.deepEqual(calls[2],['bot','chats','open','second','--bot',owner.botId,'--focus']);
  }
});

test('absent chat falls back only to confirmed Home, failures do not claim success',async () => {
  const { run } = fixture();
  const list = { chats:[home] };
  assert.equal(await run(request,{item:{...item,chat:null}},list,{chatId:'home',focused:true}),'home');
  assert.equal(await run(request,{item},list,{chatId:'home',focused:false}),'unavailable');
  assert.equal(await run(request,{item},list,{chatId:'wrong',focused:true}),'unavailable');
  assert.equal(await run(request,{item},{chats:[]}),'unavailable');
  assert.equal(await run(request),'unavailable');
});

test('reject injected targets, stale ownership, replacement items and demo', async () => {
  const { run,calls,s } = fixture();
  for (const value of [null,{}, {...request,number:'12'},{...request,number:77},{...request,target:'send'}]) {
    assert.equal(await run(value),'unavailable');
  }
  assert.equal(calls.length,0);
  for (const patch of [{uid:'new'}, {number:10}, {owner:null,assignee:null}]) {
    assert.equal(await run(request,{item:{...item,...patch}}),'unavailable');
  }
  s.sourceMode = 'demo';
  assert.equal(await run(request),'unavailable');
  assert.equal(calls.length,3);
});

test('reassignment searches stable ids and never borrows a title or unrelated home',async () => {
  const { run,calls } = fixture();
  const reassigned = {...item, owner:{botId:'another'}};
  assert.equal(await run(request,{item:reassigned},{chats:[home]},{chats:[item.chat]},{chatId:'second',focused:true}),'chat');
  assert.equal(calls.at(-1)![5],owner.botId);
});

const worker = { dispatchId:link.ref, agentTerminalHandle:'term_1', worktreeId:'repo::/demo' };
const dispatch = { id:link.ref, assigneeHandle:'term_1', hostScope:{kind:'local'} };
const projection = { outcome:'in_progress', liveness:{verdict:'live'} };
const info = { worker,dispatch,projection };
const terminal = { handle:'term_1', worktreeId:worker.worktreeId, connected:true, orphaned:false };
const workRequest = { ...request,target:'worker' };
test('only a matching live terminal can confirm navigation',async () => {
  const { run,calls } = fixture();
  for (const navigated of [true,false]) {
    const result = await run(workRequest,{item},info,{terminal},{focus:{navigated}});
    assert.equal(result,navigated?'terminal':'unavailable');
    assert.deepEqual(calls.at(-1),['terminal','switch','--terminal','term_1']);
  }
  assert.equal(await run(workRequest,{item},info,{terminal:{...terminal,worktreeId:'wrong'}}),'unavailable');
  assert.equal(await run(workRequest,{item:{...item,links:[]}}),'unavailable');
  assert.equal(await run(workRequest,{item},{...info,projection:null}),'unavailable');
});

test('a live structured worker can request only its own workspace',async () => {
  const { run,calls } = fixture();
  const id='structworker_1';
  const structured = { ...info,worker:{...worker,agentTerminalHandle:id},dispatch:{...dispatch,assigneeHandle:id} };
  const result = await run(workRequest,{item},structured,{activated:true,worktreeId:worker.worktreeId});
  assert.equal(result,'workspace');
  assert.deepEqual(calls.at(-1),['worktree','activate','--worktree','id:'+worker.worktreeId]);
  assert.equal(await run(workRequest,{item},structured,{activated:false}),'unavailable');
  assert.deepEqual(itemBinding({...item,links:[link,link]}),{uid:item.uid});
});
