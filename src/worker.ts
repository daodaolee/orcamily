import { spawn } from 'node:child_process';
import type { JsonValue, OrcaWorkerApi } from 'orca/worker';
import { READABLE_LIMIT, redactSecrets, type IslandSnapshot } from './protocol.ts';
import {
  collectIslandSnapshot,
  sanitizeDigest,
  type DiskProvenanceDigest,
  type HostLiveInputs,
} from './worker/collector.ts';
import { PARSER_VERSION, sanitizeSnapshot, toStrictJson } from './worker/provenance.ts';

const DIGEST_STORAGE_KEY = 'orcamily.diskDigest.v3';
const SNAPSHOT_TTL_MS = 4000;

type RequestedMode = 'live' | 'demo';

let memoryDigest: DiskProvenanceDigest | null = null;
const lastSnapshotByMode: Record<RequestedMode, IslandSnapshot | null> = {
  live: null,
  demo: null,
};
const lastSnapshotAtByMode: Record<RequestedMode, number> = {
  live: 0,
  demo: 0,
};
const inFlightByMode: Record<RequestedMode, Promise<IslandSnapshot> | null> = {
  live: null,
  demo: null,
};
const inFlightForcedByMode: Record<RequestedMode, Promise<IslandSnapshot> | null> = {
  live: null,
  demo: null,
};
let focusedWorkspaceId: string | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

function runClipboardCommand(cmd: string, args: string[], text: string): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(ok);
      }
    };
    const child = spawn(cmd, args, {
      shell: false,
      stdio: ['pipe', 'ignore', 'ignore'],
      env: {
        ...process.env,
        LC_CTYPE: 'UTF-8',
        LANG: process.env.LANG || 'en_US.UTF-8',
      },
    });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(false);
    }, 1500);
    child.on('error', () => finish(false));
    child.on('close', (code) => finish(code === 0));
    child.stdin.on('error', () => finish(false));
    child.stdin.end(text, 'utf8');
  });
}

async function writeSystemClipboardText(text: string): Promise<boolean> {
  if (process.platform === 'darwin') {
    return runClipboardCommand('pbcopy', [], text);
  }
  if (process.platform === 'win32') {
    return runClipboardCommand('clip', [], text);
  }
  if (process.platform === 'linux') {
    return (
      (await runClipboardCommand('wl-copy', [], text)) ||
      (await runClipboardCommand('xclip', ['-selection', 'clipboard'], text))
    );
  }
  return false;
}

async function readHostInputs(orca: OrcaWorkerApi): Promise<HostLiveInputs> {
  const failedCalls: string[] = [];

  const [wsRes, agRes, autoRes] = await Promise.all([
    orca.host.call('workspace.list', { includeStatus: true }).catch(() => {
      failedCalls.push('workspace.list');
      return null;
    }),
    orca.host.call('agents.list').catch(() => {
      failedCalls.push('agents.list');
      return null;
    }),
    orca.host.call('automation.list').catch(() => {
      failedCalls.push('automation.list');
      return null;
    }),
  ]);

  const noPayloadReturned = !wsRes && !agRes && !autoRes;
  if (noPayloadReturned && failedCalls.length === 3) {
    return { failedCalls };
  }

  return {
    workspaces: wsRes?.workspaces,
    focusedWorkspaceId,
    focusedAgents: agRes?.agents,
    automations: autoRes?.automations,
    failedCalls: failedCalls.length > 0 ? failedCalls : undefined,
  };
}

async function updateStatusBar(orca: OrcaWorkerApi, snapshot: IslandSnapshot): Promise<void> {
  if (!orca.host.has('statusBar.update')) return;

  const busyTotal = snapshot.workingBotCount + snapshot.attentionBotCount;
  const modeTag = snapshot.sourceMode === 'demo' ? ' [Demo]' : '';
  const degradedSuffix = snapshot.signalQuality === 'unavailable' ? ' · 离线'
    : snapshot.signalQuality === 'partial' ? ' · 状态不全' : '';
  const text =
    snapshot.attentionBotCount > 0
      ? `Orcamily${modeTag} · ${snapshot.activeBotCount} (${snapshot.attentionBotCount} 位岛民在等)${degradedSuffix}`
      : snapshot.workingBotCount > 0
        ? `Orcamily${modeTag} · ${snapshot.activeBotCount} (${snapshot.workingBotCount} 位忙碌)${degradedSuffix}`
        : `Orcamily${modeTag} · ${snapshot.activeBotCount}${degradedSuffix}`;

  const tone =
    snapshot.attentionBotCount > 0 ? 'warning' : busyTotal > 0 ? 'accent' : 'neutral';

  const qualityNote =
    snapshot.signalQuality === 'partial'
      ? '（部分信号缺省）'
      : snapshot.signalQuality === 'unavailable'
        ? '（实时信号暂不可用）'
        : '';

  await orca.host
    .call('statusBar.update', {
      id: 'orcamily-status',
      text,
      tone,
      tooltip: `Orcamily 小岛${modeTag}：${snapshot.activeBotCount} 位活跃岛民 · ${snapshot.workingBotCount} 忙活 · ${snapshot.scheduledBotCount} 巡航${qualityNote}`,
    })
    .catch(() => undefined);
}

export default function activate(orca: OrcaWorkerApi): void {
  const isMockHost =
    Boolean(process.env.NODE_TEST_CONTEXT) ||
    process.env.ORCA_PLUGIN_TEST === '1' ||
    !orca.host.has('statusBar.update');

  async function computeSnapshot(
    forceRefresh: boolean,
    mode: RequestedMode
  ): Promise<IslandSnapshot> {
    if (mode === 'demo') {
      const rawDemo = await collectIslandSnapshot({ mode: 'demo' });
      const snapshot = toStrictJson(sanitizeSnapshot(rawDemo));
      lastSnapshotByMode.demo = snapshot;
      lastSnapshotAtByMode.demo = Date.now();
      return snapshot;
    }

    if (!memoryDigest) {
      const stored = await orca.storage.get(DIGEST_STORAGE_KEY).catch(() => null);
      if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
        const candidate = stored as unknown as DiskProvenanceDigest;
        if (
          typeof candidate.fingerprint === 'string' &&
          candidate.fingerprint.startsWith(`${PARSER_VERSION}|`)
        ) {
          memoryDigest = sanitizeDigest(candidate);
        }
      }
    }

    const hostInputs = await readHostInputs(orca);
    const rawSnapshot = await collectIslandSnapshot({
      mode: 'live',
      cachedDigest: memoryDigest,
      onSaveDigest: async (digest) => {
        const cleanJson = sanitizeDigest(digest) as unknown as JsonValue;
        memoryDigest = cleanJson as unknown as DiskProvenanceDigest;
        await orca.storage.set(DIGEST_STORAGE_KEY, cleanJson);
      },
      hostInputs,
      previousSnapshot: lastSnapshotByMode.live,
      forceRefresh,
      enableCliProbe: !isMockHost && process.env.ORCAMILY_DISABLE_CLI !== '1',
      enableGitProbe: !isMockHost && process.env.ORCAMILY_DISABLE_GIT !== '1',
    });

    const snapshot = toStrictJson(sanitizeSnapshot(rawSnapshot));
    lastSnapshotByMode.live = snapshot;
    lastSnapshotAtByMode.live = Date.now();
    await updateStatusBar(orca, snapshot);
    return snapshot;
  }

  async function getSnapshot(
    forceRefresh = false,
    mode: RequestedMode = 'live'
  ): Promise<IslandSnapshot> {
    const now = Date.now();
    const cached = lastSnapshotByMode[mode];
    if (!forceRefresh && cached && now - lastSnapshotAtByMode[mode] < SNAPSHOT_TTL_MS) {
      return cached;
    }

    // Coalesce concurrent requests per mode so boot warm-up + panel first read don't duplicate probes
    if (!forceRefresh) {
      if (inFlightForcedByMode[mode]) return inFlightForcedByMode[mode]!;
      if (inFlightByMode[mode]) return inFlightByMode[mode]!;
      const run = computeSnapshot(false, mode).finally(() => {
        if (inFlightByMode[mode] === run) inFlightByMode[mode] = null;
      });
      inFlightByMode[mode] = run;
      return run;
    }

    if (inFlightForcedByMode[mode]) return inFlightForcedByMode[mode]!;
    const forcedRun = computeSnapshot(true, mode).finally(() => {
      if (inFlightForcedByMode[mode] === forcedRun) inFlightForcedByMode[mode] = null;
    });
    inFlightForcedByMode[mode] = forcedRun;
    return forcedRun;
  }

  orca.panels.handle('island.snapshot', async (input) => {
    const force = Boolean(input && typeof input === 'object' && input.forceRefresh);
    const mode: RequestedMode =
      input && typeof input === 'object' && input.mode === 'demo' ? 'demo' : 'live';
    return toStrictJson(await getSnapshot(force, mode));
  });

  orca.panels.handle('island.copy', async (input) => {
    const raw =
      input && typeof input === 'object' && typeof input.text === 'string' ? input.text : '';
    if (!raw || raw.length > READABLE_LIMIT * 2) {
      return { ok: false };
    }
    const clean = redactSecrets(raw);
    if (!clean) return { ok: false };
    if (isMockHost) return { ok: true };
    const ok = await writeSystemClipboardText(clean);
    return { ok };
  });

  orca.commands.register('orcamily.open', async () => {
    const snap = await getSnapshot(true, 'live');
    orca.panels.post('island.focus', {});
    return `Orcamily 小岛已刷新（${snap.activeBotCount} 位岛民 · ${snap.workingBotCount} 处忙活 · ${snap.totalMilestones} 座里程碑）— 请在右侧边栏点击 Orcamily 图标查看 3D 小岛。`;
  });

  const scheduleBroadcast = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      void getSnapshot(true, 'live')
        .then((snap) => {
          orca.panels.post(
            'island.updated',
            toStrictJson({
              generatedAt: snap.generatedAt,
              workingBotCount: snap.workingBotCount,
              attentionBotCount: snap.attentionBotCount,
            })
          );
        })
        .catch((err) => {
          orca.log(`Orcamily broadcast snapshot warning: ${String(err)}`);
        });
    }, 350);
  };

  orca.events.on('workspace.changed', (ev) => {
    focusedWorkspaceId = ev?.context?.workspaceId ?? null;
    scheduleBroadcast();
  });
  orca.events.on('agent.status.changed', (ev) => {
    if (ev?.workspaceListId || ev?.workspaceId) {
      focusedWorkspaceId = ev.workspaceListId ?? ev.workspaceId ?? focusedWorkspaceId;
    }
    scheduleBroadcast();
  });
  orca.events.on('workspace.created', scheduleBroadcast);
  orca.events.on('workspace.removed', scheduleBroadcast);

  // Warm status bar quietly on worker boot when running in real Orca desktop
  if (!isMockHost) {
    void getSnapshot(false, 'live').catch((err) => {
      orca.log(`Orcamily initial snapshot warning: ${String(err)}`);
    });
  }
}

export function deactivate(): void {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  memoryDigest = null;
  lastSnapshotByMode.live = null;
  lastSnapshotByMode.demo = null;
  lastSnapshotAtByMode.live = 0;
  lastSnapshotAtByMode.demo = 0;
  inFlightByMode.live = null;
  inFlightByMode.demo = null;
  inFlightForcedByMode.live = null;
  inFlightForcedByMode.demo = null;
  focusedWorkspaceId = null;
}
