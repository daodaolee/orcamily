import { focusTask } from './worker/navigation.ts';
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
import {
  formatOpenCommandReply,
  formatStatusBarPayload,
  isAutomatedTestEnv,
  normalizeWorkerLang,
  type WorkerLang,
} from './worker/statusText.ts';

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
let activeUiLang: WorkerLang = 'zh';
let clipboardWriterOverride: ((text: string) => Promise<boolean>) | null = null;

export function setClipboardWriterForTesting(
  writer: ((text: string) => Promise<boolean>) | null
): void {
  clipboardWriterOverride = writer;
}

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
  await orca.host
    .call('statusBar.update', formatStatusBarPayload(snapshot, activeUiLang))
    .catch(() => undefined);
}

export default function activate(orca: OrcaWorkerApi): void {
  const isMockHost = isAutomatedTestEnv() || !orca.host.has('statusBar.update');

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
    const rec = input && typeof input === 'object' ? (input as Record<string, unknown>) : null;
    const force = Boolean(rec?.forceRefresh);
    const mode: RequestedMode = rec?.mode === 'demo' ? 'demo' : 'live';
    const nextLang = normalizeWorkerLang(rec?.lang, activeUiLang);
    const langChanged = nextLang !== activeUiLang;
    activeUiLang = nextLang;
    const snap = await getSnapshot(force, mode);
    if (langChanged && mode === 'live') await updateStatusBar(orca, snap);
    return toStrictJson(snap);
  });

  orca.panels.handle('island.navigate', async (input) => {
    if (isMockHost || process.env.ORCAMILY_DISABLE_CLI === '1') {
      return { ok: false, reason: 'unavailable' } as const;
    }
    return toStrictJson(await focusTask(lastSnapshotByMode.live, input));
  });

  orca.panels.handle('island.copy', async (input) => {
    const raw =
      input && typeof input === 'object' && typeof input.text === 'string' ? input.text : '';
    if (!raw || raw.length > READABLE_LIMIT * 2) {
      return { ok: false };
    }
    const clean = redactSecrets(raw);
    if (!clean) return { ok: false };
    if (isAutomatedTestEnv()) return { ok: true };
    const writer = clipboardWriterOverride ?? writeSystemClipboardText;
    const ok = await writer(clean);
    return { ok };
  });

  orca.commands.register('orcamily.open', async () => {
    const snap = await getSnapshot(true, 'live');
    orca.panels.post('island.focus', {});
    return formatOpenCommandReply(snap, activeUiLang);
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
  activeUiLang = 'zh';
  clipboardWriterOverride = null;
}
