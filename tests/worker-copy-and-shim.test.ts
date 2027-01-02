import type { OrcaWorkerApi } from 'orca/worker';
import { assert, mockHost, mountWorker, test } from 'orca/testing';
import { READABLE_LIMIT } from '../src/protocol.ts';
import * as workerMain from '../src/worker.ts';

async function withNonTestClipboardEnv<T>(
  writer: (text: string) => Promise<boolean>,
  run: () => Promise<T>
): Promise<T> {
  const prevNodeTest = process.env.NODE_TEST_CONTEXT;
  const prevOrcaTest = process.env.ORCA_PLUGIN_TEST;
  delete process.env.NODE_TEST_CONTEXT;
  delete process.env.ORCA_PLUGIN_TEST;
  workerMain.setClipboardWriterForTesting(writer);
  try {
    return await run();
  } finally {
    if (prevNodeTest !== undefined) process.env.NODE_TEST_CONTEXT = prevNodeTest;
    if (prevOrcaTest !== undefined) process.env.ORCA_PLUGIN_TEST = prevOrcaTest;
    workerMain.setClipboardWriterForTesting(null);
  }
}

test('island.copy rejects oversized (> READABLE_LIMIT * 2) payloads without invoking clipboard writer', async () => {
  const worker = await mountWorker(workerMain);
  const copied: string[] = [];
  try {
    await withNonTestClipboardEnv(
      async (text) => {
        copied.push(text);
        return true;
      },
      async () => {
        const over = await worker.request('island.copy', {
          text: 'a'.repeat(READABLE_LIMIT * 2 + 1),
        });
        assert.deepEqual(over, { ok: false });
        assert.equal(copied.length, 0);

        const atBoundary = await worker.request('island.copy', {
          text: 'b'.repeat(READABLE_LIMIT * 2),
        });
        assert.deepEqual(atBoundary, { ok: true });
        assert.equal(copied.length, 1);
      }
    );
  } finally {
    await worker.deactivate();
  }
});

test('island.copy scrubs secret-only inputs and propagates failing clipboard subprocess result', async () => {
  const worker = await mountWorker(workerMain);
  const copied: string[] = [];
  try {
    await withNonTestClipboardEnv(
      async (text) => {
        copied.push(text);
        return true;
      },
      async () => {
        const skRes = await worker.request('island.copy', {
          text: 'sk-test-1234567890EXAMPLEtoken',
        });
        assert.deepEqual(skRes, { ok: true });
        assert.deepEqual(copied, ['sk-[REDACTED]']);

        const envRes = await worker.request('island.copy', {
          text: 'OPENAI_API_KEY=secret1234567890EXAMPLE',
        });
        assert.deepEqual(envRes, { ok: true });
        assert.equal(copied[1], 'OPENAI_API_KEY=[REDACTED]');
      }
    );

    await withNonTestClipboardEnv(
      async () => false,
      async () => {
        const failed = await worker.request('island.copy', { text: 'orca bot list --json' });
        assert.deepEqual(failed, { ok: false });
      }
    );
  } finally {
    await worker.deactivate();
  }
});

test('orca/testing mockHost and mountWorker enforce capabilities, storage round-trip, and posts', async () => {
  const host = mockHost({ capabilities: ['storage:own'] });
  const probeMod = {
    default(orca: OrcaWorkerApi) {
      orca.panels.handle('island.copy', async (input) => {
        await orca.host.call('workspace.list').catch(() => null);
        await (orca.host.call as (m: string) => Promise<unknown>)('unknown.call').catch(() => null);
        await orca.storage.set('saved', { text: input.text });
        orca.panels.post('island.focus', {});
        return { ok: (await orca.storage.get('saved')) !== null };
      });
    },
  };

  const worker = await mountWorker(probeMod, { host });
  try {
    const res = await worker.request('island.copy', { text: 'ping' });
    assert.deepEqual(res, { ok: true });
    assert.deepEqual(host.data().storage.saved, { text: 'ping' });
    assert.equal(worker.posts.length, 1);
    assert.equal(worker.posts[0]?.event, 'island.focus');

    const codes = worker.refusals.map((r) => `${r.method}:${r.code}`);
    assert.ok(codes.includes('workspace.list:capability_denied'), 'missing workspace:read refused');
    assert.ok(codes.includes('unknown.call:unknown_method'), 'unlisted host method refused');

    await assert.rejects(() =>
      (worker.request as (c: string) => Promise<unknown>)('unregistered.channel')
    );
  } finally {
    await worker.deactivate();
  }
});

test('orca/testing records invalid_params refusals for NaN storage values, bad keys, and bad params', async () => {
  const host = mockHost();
  const probeMod = {
    default(orca: OrcaWorkerApi) {
      orca.panels.handle('island.copy', async () => {
        await orca.storage.set('badJson', { n: Number.NaN } as unknown as number).catch(() => null);
        await (orca.storage.get as (k: unknown) => Promise<unknown>)(undefined).catch(() => null);
        await (orca.host.call as (m: string, p: unknown) => Promise<unknown>)(
          'statusBar.update',
          { id: 123 }
        ).catch(() => null);
        return { ok: true };
      });
    },
  };

  const worker = await mountWorker(probeMod, { host });
  try {
    await worker.request('island.copy', { text: 'check' });
    assert.equal(Object.hasOwn(host.data().storage, 'undefined'), false);
    assert.equal(Object.hasOwn(host.data().storage, 'badJson'), false);
    const codes = worker.refusals.map((r) => `${r.method}:${r.code}`);
    assert.ok(codes.includes('storage.set:invalid_params'), 'NaN storage value refused');
    assert.ok(codes.includes('storage.get:invalid_params'), 'undefined storage key refused');
    assert.ok(codes.includes('statusBar.update:invalid_params'), 'non-string statusBar id refused');
  } finally {
    await worker.deactivate();
  }
});
