import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { IslandSnapshot, LiveWorkItem } from '../protocol.ts';

type ReadCli = (args: string[]) => Promise<unknown>;
type Row = Record<string, unknown>;
function row(value: unknown): Row {
  return value && typeof value === 'object' ? value as Row : {};
}
const rows = (v: unknown): Row[] => Array.isArray(v) ? v.map(row) : [];
const id = (v: unknown) => typeof v === 'string' && /^[\w][\w.:-]{0,160}$/.test(v) ? v : '';

export function resolveOrcaExecutable() {
  return process.env.ORCA_CLI_COMMAND || '/Applications/Orca.app/Contents/Resources/bin/orca';
}

async function localCli(args: string[]) {
  const { stdout } = await promisify(execFile)(resolveOrcaExecutable(), [...args,'--environment','local','--json'],
    { timeout: 3800, maxBuffer: 2_097_152, shell: false });
  const reply = JSON.parse(stdout);
  if (reply.ok !== true) throw new Error('Unavailable');
  return reply.result;
}

// Keep the item identity and the sole current dispatch. Titles, previews and CLI
// handles are never navigation keys. Multiple active workers are ambiguous.
export function itemBinding(item: Row): Pick<LiveWorkItem, 'uid' | 'dispatch'> {
  const uid = id(item.uid);
  if (!uid) return {};
  const links = rows(item.links).filter(l => l.kind === 'dispatch' && !l.host &&
    ['working','waiting','blocked','permission'].includes(String(l.state)));
  const dispatch = links.length === 1 && id(links[0]!.ref);
  return dispatch && /^ctx_[\w-]+$/.test(dispatch) ? { uid, dispatch } : { uid };
}

async function chatRoute(run: ReadCli, item: Row, resident: string) {
  const wanted = id(row(item.chat).id);
  const bots = new Set([id(row(item.owner).botId), id(row(item.assignee).botId)]);
  let fallback = '';
  for (const bot of bots) {
    if (!bot) continue;
    const list = row(await run(['bot','chats','--bot',bot,'--all']));
    const chats = rows(list.chats);
    if (wanted && chats.some(c => c.id === wanted)) return showChat(run, bot, wanted, true);
    const homes = chats.filter(c => c.home === true && c.closed === false);
    if (bot === resident && homes.length === 1) fallback = id(homes[0]!.id);
  }
  return fallback ? showChat(run, resident, fallback, false) : 'unavailable';
}

async function showChat(run: ReadCli, bot: string, chat: string, exact: boolean) {
  const ack = row(await run(['bot','chats','open',chat,'--bot',bot,'--focus']));
  if (ack.focused !== true || ack.chatId !== chat) return 'unavailable';
  return exact ? 'chat' : 'home';
}

async function workerRoute(run: ReadCli, ref: string) {
  const info = row(await run(['orchestration','worker-show','--dispatch',ref,'--full']));
  const d = row(info.dispatch), w = row(info.worker), p = row(info.projection);
  const handle = id(w.agentTerminalHandle), workspace = w.worktreeId;
  if (d.id !== ref || w.dispatchId !== ref || d.assigneeHandle !== handle ||
      row(d.hostScope).kind !== 'local' || p.outcome !== 'in_progress' ||
      row(p.liveness).verdict !== 'live' || typeof workspace !== 'string' || !workspace) return 'unavailable';
  if (handle.startsWith('structworker_') && workspace.includes('::')) {
    // Structured workers have no terminal pane. Activation requests the workspace only.
    const ack = row(await run(['worktree','activate','--worktree','id:'+workspace]));
    return ack.activated === true && ack.worktreeId === workspace ? 'workspace' : 'unavailable';
  }
  if (!handle.startsWith('term_')) return 'unavailable';
  const t = row(row(await run(['terminal','show','--terminal',handle])).terminal);
  if (t.handle !== handle || t.worktreeId !== workspace || t.connected !== true || t.orphaned !== false) return 'unavailable';
  const result = row(await run(['terminal','switch','--terminal',handle]));
  return row(result.focus).navigated === true ? 'terminal' : 'unavailable';
}

export async function focusTask(snapshot: IslandSnapshot | null, input: unknown, run: ReadCli = localCli) {
  const { resident, number, target } = row(input);
  if (!snapshot || snapshot.sourceMode === 'demo' || typeof number !== 'number' ||
      !Number.isSafeInteger(number) || number < 1 || (target !== 'chat' && target !== 'worker')) return 'unavailable';
  const bot = snapshot.bots.find(b => b.config.id === resident);
  const botId = id(bot?.config.orcaBotId);
  const stored = bot?.activeItems.find(it => it.number === number);
  if (!botId || !stored?.uid) return 'unavailable';
  try {
    const item = row(row(await run(['bot','item','show',String(number)])).item);
    if (item.uid !== stored.uid || item.number !== number ||
        (row(item.owner).botId !== botId && row(item.assignee).botId !== botId)) return 'unavailable';
    if (target === 'chat') return await chatRoute(run, item, botId);
    if (!stored.dispatch || stored.dispatch !== itemBinding(item).dispatch) return 'unavailable';
    return await workerRoute(run, stored.dispatch);
  } catch {
    // CLI errors may contain private excerpts. No retry of an unconfirmed focus.
    return 'unavailable';
  }
}
