import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { assert, hostError, mockHost, mountWorker, test } from 'orca/testing';
import { PARSER_VERSION } from './worker/provenance.ts';
import * as main from './worker.ts';

function assertStrictJsonValue(value: unknown, rootPath = '$'): void {
  const seen = new WeakSet<object>();
  let objectCount = 0;

  const walk = (v: unknown, p: string, depth: number): void => {
    assert.ok(depth <= 100, `${p} exceeded Orca structured-clone max depth (100)`);
    if (v === null) return;
    const t = typeof v;
    if (t === 'string' || t === 'boolean') return;
    if (t === 'number') {
      assert.ok(Number.isFinite(v), `${p} must be a finite JSON number, got ${String(v)}`);
      return;
    }
    assert.notEqual(t, 'undefined', `${p} must not contain explicit undefined property/value`);
    assert.equal(t, 'object', `${p} must be a valid JSON type, got ${t}`);

    const obj = v as object;
    assert.ok(!seen.has(obj), `${p} must not contain circular references`);
    seen.add(obj);
    objectCount += 1;
    assert.ok(objectCount <= 10_000, `${p} exceeded Orca maxObjects (10000)`);

    if (Array.isArray(obj)) {
      for (let i = 0; i < obj.length; i++) {
        walk(obj[i], `${p}[${i}]`, depth + 1);
      }
    } else {
      const proto = Object.getPrototypeOf(obj);
      assert.ok(
        proto === Object.prototype || proto === null,
        `${p} must be a plain object, got ${proto?.constructor?.name ?? String(proto)}`
      );
      for (const key of Object.keys(obj as Record<string, unknown>)) {
        walk((obj as Record<string, unknown>)[key], `${p}.${key}`, depth + 1);
      }
    }
    seen.delete(obj);
  };

  walk(value, rootPath, 0);
  assert.deepEqual(value, JSON.parse(JSON.stringify(value)));
}

async function createSyntheticHomeFixture(): Promise<{
  tmpHome: string;
  alphaRepoWorktree: string;
  alphaNotesDir: string;
  scoutBotDir: string;
}> {
  const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'orcamily-worker-test-'));
  const orcaDir = path.join(tmpHome, '.orca');
  const botsDir = path.join(orcaDir, 'bots');
  const wsDir = path.join(tmpHome, 'workspace');
  const alphaRepoWorktree = path.join(tmpHome, 'orca', 'workspaces', 'alpha', 'feat-core');
  const alphaNotesDir = path.join(tmpHome, 'project', 'alpha-notes');
  const scoutBotDir = path.join(botsDir, 'scout-bot');
  const engBotDir = path.join(botsDir, 'eng-bot');
  const writerBotDir = path.join(botsDir, 'writer-bot');

  await Promise.all([
    fs.mkdir(scoutBotDir, { recursive: true }),
    fs.mkdir(engBotDir, { recursive: true }),
    fs.mkdir(writerBotDir, { recursive: true }),
    fs.mkdir(wsDir, { recursive: true }),
    fs.mkdir(alphaRepoWorktree, { recursive: true }),
    fs.mkdir(alphaNotesDir, { recursive: true }),
  ]);

  await fs.writeFile(path.join(engBotDir, 'SOUL.md'), '# Engineering Bot\nBuilds core APIs and TDD suites.\n', 'utf8');
  await fs.writeFile(path.join(scoutBotDir, 'SOUL.md'), '# Scout Bot\nCollects structured research notes.\n', 'utf8');
  await fs.writeFile(path.join(writerBotDir, 'SOUL.md'), '# Writer Bot\nDrafts release notes and docs.\n', 'utf8');

  const milestonesPath = path.join(wsDir, 'MILESTONES.md');
  await fs.writeFile(
    milestonesPath,
    [
      '# Milestones',
      '### 2026-12-20 · [alpha / eng-bot] Core API v1 shipped',
      '- **Outcome**: Delivered modular worker with 100% strict JSON output.',
      '- **Decision / Boundary**: Keep personal config outside repo.',
      '',
    ].join('\n'),
    'utf8'
  );

  const customConfig = {
    schemaVersion: 1,
    islandName: 'Test Island',
    milestonesPath,
    indexPath: null,
    lineagePath: null,
    allowedRoots: [botsDir, wsDir, path.join(tmpHome, 'orca', 'workspaces')],
    bots: [
      { id: 'eng-bot', orcaBotId: 'uuid-eng-bot', name: 'Forge', archetype: 'engineering', botDir: engBotDir, boundRepos: [alphaRepoWorktree], aliases: ['Forge', 'alpha'] },
      { id: 'scout-bot', orcaBotId: 'uuid-scout-bot', name: 'Scout', archetype: 'general', botDir: scoutBotDir, boundRepos: [], aliases: ['Scout'] },
      { id: 'writer-bot', orcaBotId: 'uuid-writer-bot', name: 'Quill', archetype: 'content', botDir: writerBotDir, boundRepos: [], aliases: ['Quill'] },
    ],
  };

  await fs.writeFile(path.join(orcaDir, 'orcamily.json'), JSON.stringify(customConfig, null, 2), 'utf8');

  return { tmpHome, alphaRepoWorktree, alphaNotesDir, scoutBotDir };
}

test('Orcamily worker serves custom & demo snapshots, enforces exact workspace/automation attribution, redacts secrets, and handles degraded signals with zero capability refusals', async () => {
  const fixture = await createSyntheticHomeFixture();
  const prevHome = process.env.ORCAMILY_HOME;
  process.env.ORCAMILY_HOME = fixture.tmpHome;
  let worker: Awaited<ReturnType<typeof mountWorker>> | null = null;

  try {
    const host = mockHost({
      storage: {
        // Stale old-version digest must be ignored when PARSER_VERSION changes
        'orcamily.diskDigest.v3': {
          fingerprint: 'v1.0.0|stalehash',
          totalMilestones: 99,
          soulByBot: {},
          provenanceByBot: {},
          notesByBot: {},
          bridges: [],
          timelineDates: [],
        },
      },
      results: {
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-alpha',
              kind: 'worktree',
              name: 'feat-core',
              path: fixture.alphaRepoWorktree,
              branch: 'feat/mvp-token=secretBranchTok12345',
              hostId: 'local',
              status: {
                state: 'working',
                unread: false,
                terminalCount: 1,
                lastActivityAt: 1798277000000,
              },
            },
            {
              id: 'ws-alpha-notes',
              kind: 'folder',
              name: 'alpha-notes',
              path: fixture.alphaNotesDir,
              branch: 'main',
              hostId: 'local',
              status: {
                state: 'working',
                unread: false,
                terminalCount: 1,
                lastActivityAt: 1798277000000,
              },
            },
            {
              id: 'folder:scout-bot',
              kind: 'folder',
              name: 'scout-bot',
              path: fixture.scoutBotDir,
              branch: null,
              hostId: 'local',
              status: {
                state: 'inactive',
                unread: false,
                terminalCount: 0,
                lastActivityAt: null,
              },
            },
          ],
          truncated: false,
        },
        'agents.list': {
          agents: [
            {
              terminalId: 'term-alpha',
              title: 'Alpha graph runner',
              agent: 'codex',
              state: 'working',
              stateStartedAt: 1798277000000,
              task: { title: 'Run eval suite' },
            },
          ],
        },
        'automation.list': {
          automations: [
            {
              id: 'auto-1',
              name: 'Scout daily digest',
              agent: 'antigravity',
              prompt: 'Collect daily notes',
              promptTruncated: false,
              projectId: null,
              hostId: 'local',
              workspaceId: 'folder:scout-bot',
              workspaceMode: 'existing',
              schedule: '0 2 * * *',
              timezone: 'UTC',
              enabled: true,
              nextRunAt: 1798300000000,
              lastRunAt: 1798210000000,
              createdByThisPlugin: false,
            },
            {
              id: 'auto-negated-mention',
              name: 'Temp dir cleanup',
              agent: 'antigravity',
              prompt: 'Do not contact Scout or Quill, only clean local temp files',
              promptTruncated: false,
              projectId: null,
              hostId: 'local',
              workspaceId: null,
              workspaceMode: 'existing',
              schedule: '0 4 * * *',
              timezone: 'UTC',
              enabled: true,
              nextRunAt: 1798300000000,
              lastRunAt: null,
              createdByThisPlugin: false,
            },
          ],
          truncated: false,
        },
      },
    });

    worker = await mountWorker(main, { host });

    await worker.emit('workspace.changed', {
      context: {
        workspaceId: 'ws-alpha',
        branch: 'feat/core',
        displayName: 'feat-core',
        terminals: [{ id: 'term-alpha', title: 'Alpha graph runner' }],
      },
    });

    const snap = await worker.request('island.snapshot', { forceRefresh: true });
    assertStrictJsonValue(snap, 'island.snapshot(confirmed)');

    assert.equal(snap.sourceMode, 'custom');
    assert.equal(snap.activeBotCount, 3);
    assert.equal(snap.bots.length, 3);
    assert.equal(snap.totalMilestones, 1);
    assert.equal(snap.signalQuality, 'confirmed');

    // Verify stale v1 fingerprint was invalidated and upgraded to current PARSER_VERSION
    const stored = host.data().storage['orcamily.diskDigest.v3'] as
      | { fingerprint?: string }
      | undefined;
    assert.ok(
      stored &&
        typeof stored.fingerprint === 'string' &&
        stored.fingerprint.startsWith(`${PARSER_VERSION}|`)
    );

    // Verify `ws-alpha` + `agents.list` mapped to `eng-bot` with real `codex` agent, and branch secret redacted
    const engBot = snap.bots.find((b) => b.config.id === 'eng-bot');
    assert.equal(engBot?.state, 'working');
    assert.equal(engBot?.runningWorkers[0]?.agent, 'codex');
    assert.ok(!JSON.stringify(engBot).includes('secretBranchTok12345'));

    // Verify bound workspaceId automation mapped to `scout-bot`, while prompt-only mention did NOT pollute `writer-bot`
    const scoutBot = snap.bots.find((b) => b.config.id === 'scout-bot');
    assert.equal(scoutBot?.state, 'scheduled');
    assert.equal(scoutBot?.automations.length, 1);

    const writerBot = snap.bots.find((b) => b.config.id === 'writer-bot');
    assert.equal(writerBot?.automations.length, 0);

    // Verify Demo mode request returns neutral 5-bot demo island without clobbering live state
    const navigation = await worker.request('island.navigate', { resident: 'absent', number: 1, target: 'chat' });
    assert.deepEqual(navigation, { ok: false, reason: 'unavailable' });
    const demoSnap = await worker.request('island.snapshot', { mode: 'demo' });
    assertStrictJsonValue(demoSnap, 'island.snapshot(demo)');
    assert.equal(demoSnap.sourceMode, 'demo');
    assert.equal(demoSnap.activeBotCount, 5);

    // Simulate partial & total host failures and confirm degraded signalQuality + preserved busy state
    host.respond('automation.list', () => {
      throw hostError('unavailable', 'Automation service busy');
    });
    const partialSnap = await worker.request('island.snapshot', { forceRefresh: true });
    assertStrictJsonValue(partialSnap, 'island.snapshot(partial)');
    assert.equal(partialSnap.signalQuality, 'partial');

    host.respond('workspace.list', () => {
      throw hostError('unavailable', 'Workspace service down');
    });
    host.respond('agents.list', () => {
      throw hostError('unavailable', 'Agent service down');
    });
    const degradedSnap = await worker.request('island.snapshot', { forceRefresh: true });
    assertStrictJsonValue(degradedSnap, 'island.snapshot(degraded)');
    assert.equal(degradedSnap.signalQuality, 'partial');
    assert.equal(
      degradedSnap.bots.find((b) => b.config.id === 'eng-bot')?.state,
      'working',
      'Total probe outage must preserve last known working state instead of wiping to idle'
    );

    const cmdReply = await worker.command('orcamily.open');
    assert.ok(typeof cmdReply === 'string' && cmdReply.includes('Orcamily'));

    // Passing lang: 'en' updates orcamily.open reply to English
    await worker.request('island.snapshot', { forceRefresh: false, lang: 'en' });
    const enCmdReply = await worker.command('orcamily.open');
    assert.ok(typeof enCmdReply === 'string' && !/[\u4e00-\u9fff]/.test(enCmdReply), `Expected English command reply, got: ${enCmdReply}`);

    // Non-test host lacking statusBar.update must invoke clipboard writer instead of faking ok: true
    const setClip = (main as unknown as Record<string, unknown>).setClipboardWriterForTesting as
      | ((fn: ((t: string) => Promise<boolean>) | null) => void)
      | undefined;
    assert.equal(typeof setClip, 'function', 'setClipboardWriterForTesting should be exported');
    const copiedTexts: string[] = [];
    setClip!(async (t) => { copiedTexts.push(t); return true; });
    const prevNodeTest = process.env.NODE_TEST_CONTEXT;
    const prevOrcaTest = process.env.ORCA_PLUGIN_TEST;
    delete process.env.NODE_TEST_CONTEXT;
    delete process.env.ORCA_PLUGIN_TEST;
    try {
      const realCopy = await worker.request('island.copy', { text: 'cd /tmp/work token=secretVal123456' });
      assert.deepEqual(realCopy, { ok: true });
      assert.equal(copiedTexts.length, 1);
      assert.ok(!copiedTexts[0]!.includes('secretVal123456'));
    } finally {
      if (prevNodeTest !== undefined) process.env.NODE_TEST_CONTEXT = prevNodeTest;
      if (prevOrcaTest !== undefined) process.env.ORCA_PLUGIN_TEST = prevOrcaTest;
      setClip!(null);
    }

    const copyOk = await worker.request('island.copy', { text: 'orca bot item show 42' });
    assertStrictJsonValue(copyOk, 'island.copy(valid)');
    assert.deepEqual(copyOk, { ok: true });

    const copyEmpty = await worker.request('island.copy', { text: '' });
    assertStrictJsonValue(copyEmpty, 'island.copy(empty)');
    assert.deepEqual(copyEmpty, { ok: false });

    await worker.emit('agent.status.changed', {
      workspaceId: 'ws-alpha',
      paneKey: 'pane-1',
      state: 'done',
      receivedAt: 1798277100000,
    });

    assert.deepEqual(worker.refusals, []);
  } finally {
    await worker?.deactivate();
    if (prevHome === undefined) delete process.env.ORCAMILY_HOME;
    else process.env.ORCAMILY_HOME = prevHome;
    await fs.rm(fixture.tmpHome, { recursive: true, force: true });
  }
});

test('island.snapshot coalesces concurrent requests and emits strictly JSON-roundtrippable output under cold failure and warm cache', async () => {
  const fixture = await createSyntheticHomeFixture();
  const prevHome = process.env.ORCAMILY_HOME;
  process.env.ORCAMILY_HOME = fixture.tmpHome;
  let worker: Awaited<ReturnType<typeof mountWorker>> | null = null;

  try {
    const host = mockHost({
      results: {
        'workspace.list': { workspaces: [], truncated: false },
        'agents.list': { agents: [] },
        'automation.list': { automations: [], truncated: false },
      },
    });

    worker = await mountWorker(main, { host });

    const [concurrentA, concurrentB] = await Promise.all([
      worker.request('island.snapshot', { forceRefresh: false }),
      worker.request('island.snapshot', { forceRefresh: false }),
    ]);

    assertStrictJsonValue(concurrentA, 'island.snapshot(concurrentA)');
    assertStrictJsonValue(concurrentB, 'island.snapshot(concurrentB)');
    assert.equal(concurrentA.generatedAt, concurrentB.generatedAt);

    const cachedSnap = await worker.request('island.snapshot', { forceRefresh: false });
    assertStrictJsonValue(cachedSnap, 'island.snapshot(cached)');
    assert.equal(cachedSnap.generatedAt, concurrentA.generatedAt);

    const storedDigest = host.data().storage['orcamily.diskDigest.v3'];
    assertStrictJsonValue(storedDigest, 'storage.diskDigest');

    assert.deepEqual(worker.refusals, []);
  } finally {
    await worker?.deactivate();
    if (prevHome === undefined) delete process.env.ORCAMILY_HOME;
    else process.env.ORCAMILY_HOME = prevHome;
    await fs.rm(fixture.tmpHome, { recursive: true, force: true });
  }
});
