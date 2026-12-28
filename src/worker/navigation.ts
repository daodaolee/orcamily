import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { IslandSnapshot, LiveWorkItem, NavigateFailReason, NavigateResult } from '../protocol.ts';

type ReadCli = (args: string[]) => Promise<unknown>;
type Row = Record<string, unknown>;
const row = (value: unknown): Row => (value && typeof value === 'object' ? (value as Row) : {});
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.map(row) : []);
const id = (v: unknown) => (typeof v === 'string' && /^[\w][\w.:-]{0,160}$/.test(v) ? v : '');
const wsId = (v: unknown) => (typeof v === 'string' && /^[^\r\n\0]{1,512}$/.test(v.trim()) ? v.trim() : '');
const fail = (reason: NavigateFailReason): NavigateResult => ({ ok: false, reason });

interface ExpectedBindings {
  uid: string;
  dispatch: string;
  chat: string;
  workspace: string;
  terminal: string;
}

export function resolveOrcaExecutable() {
  return process.env.ORCA_CLI_COMMAND || '/Applications/Orca.app/Contents/Resources/bin/orca';
}

async function localCli(args: string[]) {
  const { stdout } = await promisify(execFile)(
    resolveOrcaExecutable(),
    [...args, '--environment', 'local', '--json'],
    { timeout: 3800, maxBuffer: 2_097_152, shell: false }
  );
  const reply = JSON.parse(stdout);
  if (reply.ok !== true) throw new Error('Unavailable');
  return reply.result;
}

// Keep the item identity and the sole current dispatch. Titles, previews and CLI
// handles are never navigation keys. Multiple active workers are ambiguous.
export function itemBinding(item: Row): Pick<LiveWorkItem, 'uid' | 'dispatch'> {
  const uid = id(item.uid);
  if (!uid) return {};
  const links = rows(item.links).filter(
    (l) =>
      l.kind === 'dispatch' &&
      !l.host &&
      ['working', 'waiting', 'blocked', 'permission'].includes(String(l.state))
  );
  const dispatch = links.length === 1 && id(links[0]!.ref);
  return dispatch && /^ctx_[\w-]+$/.test(dispatch) ? { uid, dispatch } : { uid };
}

function parseBindings(raw: Row, target: 'chat' | 'worker'): ExpectedBindings | null {
  const uid = id(raw.expectedItemUid);
  if (!uid) return null;
  for (const key of ['expectedDispatchId', 'expectedChatId', 'expectedSessionId', 'expectedTerminalId']) {
    if (raw[key] !== undefined && !id(raw[key])) return null;
  }
  if (raw.expectedWorkspaceId !== undefined && !wsId(raw.expectedWorkspaceId)) return null;
  const dispatch = id(raw.expectedDispatchId);
  if (target === 'worker' && !/^ctx_[\w-]+$/.test(dispatch)) return null;
  const chat = id(raw.expectedChatId);
  const session = id(raw.expectedSessionId);
  if (chat && session && chat !== session) return null;
  return {
    uid,
    dispatch,
    chat: chat || session,
    workspace: wsId(raw.expectedWorkspaceId),
    terminal: id(raw.expectedTerminalId),
  };
}

async function showChat(run: ReadCli, bot: string, chat: string, exact: boolean): Promise<NavigateResult> {
  const ack = row(await run(['bot', 'chats', 'open', chat, '--bot', bot, '--focus']));
  if ((ack.botId && ack.botId !== bot) || ack.focused !== true || ack.chatId !== chat) {
    return fail('unavailable');
  }
  return { ok: true, outcome: exact ? 'chat' : 'home' };
}

async function chatRoute(run: ReadCli, item: Row, resident: string, expectedChat: string): Promise<NavigateResult> {
  const wanted = id(row(item.chat).id);
  if (expectedChat && wanted !== expectedChat) return fail('stale-binding');
  const bots = new Set([id(row(item.owner).botId), id(row(item.assignee).botId)]);
  let fallback = '';
  for (const bot of bots) {
    if (!bot) continue;
    const list = row(await run(['bot', 'chats', '--bot', bot, '--all']));
    if (list.botId && list.botId !== bot) return fail('unavailable');
    const chats = rows(list.chats);
    if (wanted && chats.some((c) => c.id === wanted)) return showChat(run, bot, wanted, true);
    const homes = chats.filter((c) => c.home === true && c.closed === false);
    if (bot === resident && homes.length === 1) fallback = id(homes[0]!.id);
  }
  return fallback ? showChat(run, resident, fallback, false) : fail('unavailable');
}

async function workerRoute(run: ReadCli, ref: string, pin: ExpectedBindings): Promise<NavigateResult> {
  const info = row(await run(['orchestration', 'worker-show', '--dispatch', ref, '--full']));
  const d = row(info.dispatch), w = row(info.worker), p = row(info.projection);
  const handle = id(w.agentTerminalHandle), workspace = wsId(w.worktreeId);
  if (
    d.id !== ref || w.dispatchId !== ref || d.assigneeHandle !== handle ||
    row(d.hostScope).kind !== 'local' || p.outcome !== 'in_progress' ||
    row(p.liveness).verdict !== 'live' || !workspace
  ) return fail('unavailable');
  if ((pin.terminal && handle !== pin.terminal) || (pin.workspace && workspace !== pin.workspace)) {
    return fail('stale-binding');
  }
  if (handle.startsWith('structworker_') && workspace.includes('::')) {
    // Structured workers have no terminal pane. Activation requests the workspace only.
    const ack = row(await run(['worktree', 'activate', '--worktree', 'id:' + workspace]));
    return ack.activated === true && ack.worktreeId === workspace
      ? { ok: true, outcome: 'workspace' }
      : fail('unavailable');
  }
  if (!handle.startsWith('term_')) return fail('unavailable');
  const t = row(row(await run(['terminal', 'show', '--terminal', handle])).terminal);
  if (t.handle !== handle || t.worktreeId !== workspace || t.connected !== true || t.orphaned !== false) {
    return fail('unavailable');
  }
  const result = row(await run(['terminal', 'switch', '--terminal', handle]));
  return row(result.focus).navigated === true ? { ok: true, outcome: 'terminal' } : fail('unavailable');
}

export async function focusTask(
  snapshot: IslandSnapshot | null,
  input: unknown,
  run: ReadCli = localCli
): Promise<NavigateResult> {
  const raw = row(input);
  const { resident, number, target } = raw;
  if (
    !snapshot || snapshot.sourceMode === 'demo' || typeof number !== 'number' ||
    !Number.isSafeInteger(number) || number < 1 || (target !== 'chat' && target !== 'worker')
  ) return fail('unavailable');
  const bot = snapshot.bots.find((b) => b.config.id === resident);
  const botId = id(bot?.config.orcaBotId);
  const stored = bot?.activeItems.find((it) => it.number === number);
  if (!botId || !stored?.uid) return fail('unavailable');
  const pin = parseBindings(raw, target);
  if (!pin) return fail('missing-binding');
  if (stored.uid !== pin.uid || (pin.dispatch && stored.dispatch !== pin.dispatch)) {
    return fail('stale-binding');
  }
  try {
    const item = row(row(await run(['bot', 'item', 'show', String(number)])).item);
    if (item.number !== number || (row(item.owner).botId !== botId && row(item.assignee).botId !== botId)) {
      return fail('unavailable');
    }
    if (item.uid !== pin.uid) return fail('stale-binding');
    if (target === 'chat') return await chatRoute(run, item, botId, pin.chat);
    if (itemBinding(item).dispatch !== pin.dispatch) return fail('stale-binding');
    return await workerRoute(run, pin.dispatch, pin);
  } catch {
    // CLI errors may contain private excerpts. No retry of an unconfirmed focus.
    return fail('unavailable');
  }
}
