import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

export { afterEach, assert, beforeEach, describe, test };

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_SINGLE_KEY_BYTES = 256 * 1024;
const MAX_IPC_BYTES = 16 * 1024 * 1024;
const REFUSAL_CODES = new Set(['capability_denied', 'not_permitted', 'invalid_params', 'unknown_method']);

const METHOD_CAPABILITIES = {
  'workspace.list': 'workspace:read', 'workspace.readContext': 'workspace:read',
  'agents.list': 'agent:read', 'automation.list': 'automation:read',
  'storage.get': 'storage:own', 'storage.set': 'storage:own',
  'storage.delete': 'storage:own', 'storage.keys': 'storage:own',
  'settings.get': 'settings:own', 'settings.set': 'settings:own',
  'secrets.get': 'secrets:own', 'secrets.set': 'secrets:own',
  'secrets.delete': 'secrets:own', 'secrets.protection': 'secrets:own',
  'statusBar.update': null, 'notifications.show': null,
};

export function hostError(code, message = code, retryAfterMs) {
  const err = new Error(message);
  err.code = code;
  err.retryable = code === 'rate_limited' || code === 'unavailable' || code === 'timeout';
  if (retryAfterMs !== undefined) err.retryAfterMs = retryAfterMs;
  return err;
}

function assertPlainJsonTree(value, seen, budget) {
  if (budget.depth > 100) throw hostError('invalid_params', 'JSON depth exceeded 100');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw hostError('invalid_params', 'Non-finite JSON number');
    return;
  }
  if (typeof value !== 'object') {
    throw hostError('invalid_params', `Unsupported JSON value type: ${typeof value}`);
  }
  if (seen.has(value)) throw hostError('invalid_params', 'Circular JSON value');
  budget.objects += 1;
  if (budget.objects > 10_000) throw hostError('invalid_params', 'JSON maxObjects exceeded');
  seen.add(value);
  const next = { depth: budget.depth + 1, objects: budget.objects };
  if (Array.isArray(value)) {
    for (const item of value) assertPlainJsonTree(item, seen, next);
  } else {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw hostError('invalid_params', 'Non-plain object prototype');
    }
    for (const k of Object.keys(value)) assertPlainJsonTree(value[k], seen, next);
  }
  budget.objects = next.objects;
  seen.delete(value);
}

function cloneStrictJson(value, maxBytes = MAX_IPC_BYTES) {
  assertPlainJsonTree(value, new WeakSet(), { depth: 0, objects: 0 });
  const raw = JSON.stringify(value);
  if (Buffer.byteLength(raw, 'utf8') > maxBytes) {
    throw hostError('too_large', `JSON payload exceeds ${maxBytes} bytes`);
  }
  return JSON.parse(raw);
}

function loadManifestDefaults() {
  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'orca-plugin.json'), 'utf8'));
  return {
    capabilities: (manifest.capabilities ?? []).map((c) => c.kind),
    events: new Set((manifest.contributes?.events ?? []).map((e) => e.on)),
    commands: new Set((manifest.contributes?.commands ?? []).map((c) => c.id)),
    statusBarIds: new Set((manifest.contributes?.statusBarItems ?? []).map((s) => s.id)),
    defaultPanelId: manifest.contributes?.panels?.[0]?.id ?? 'default',
  };
}

function recordIfRefusal(refusals, method, err) {
  if (err && REFUSAL_CODES.has(err.code) && !refusals.some((r) => r.method === method && r.code === err.code)) {
    refusals.push({ method, code: err.code, message: err.message || err.code });
  }
}

function createStorageOps(state, recordAndThrow, refusals, granted, listeners) {
  const requireCap = (method) => {
    if (!granted.has('storage:own')) recordAndThrow(method, 'capability_denied', `${method} requires storage:own`);
  };
  const requireKey = (method, key) => {
    requireCap(method);
    if (typeof key !== 'string' || !key || key.length > 256) {
      recordAndThrow(method, 'invalid_params', `${method} requires a non-empty key <= 256 chars`);
    }
  };
  return {
    get(key) {
      requireKey('storage.get', key);
      return Object.hasOwn(state.storage, key) ? cloneStrictJson(state.storage[key]) : null;
    },
    set(key, value) {
      requireKey('storage.set', key);
      try {
        state.storage[key] = cloneStrictJson(value, MAX_SINGLE_KEY_BYTES);
      } catch (err) {
        recordIfRefusal(refusals, 'storage.set', err);
        throw err;
      }
      for (const fn of listeners) fn({ key, value: cloneStrictJson(state.storage[key]) });
      return { ok: true };
    },
    delete(key) {
      requireKey('storage.delete', key);
      delete state.storage[key];
      for (const fn of listeners) fn({ key, value: null });
      return { ok: true };
    },
    keys() {
      requireCap('storage.keys');
      return Object.keys(state.storage);
    },
  };
}

function runBuiltinHostMethod(method, params, storageOps, manifest) {
  if (method === 'workspace.readContext') return null;
  if (method === 'workspace.list') return { workspaces: [], truncated: false };
  if (method === 'agents.list') return { agents: [] };
  if (method === 'automation.list') return { automations: [], truncated: false };
  if (method === 'notifications.show') return { delivered: true };
  if (method === 'storage.get') return { value: storageOps.get(params?.key) };
  if (method === 'storage.set') return storageOps.set(params?.key, params?.value);
  if (method === 'storage.delete') return storageOps.delete(params?.key);
  if (method === 'storage.keys') return { keys: storageOps.keys() };
  if (method === 'statusBar.update') {
    if (typeof params?.id !== 'string' || !params.id || !manifest.statusBarIds.has(params.id)) {
      throw hostError('invalid_params', `Invalid statusBarItem id: ${String(params?.id)}`);
    }
    return { ok: true };
  }
  return null;
}

function createHostCaller(ctx) {
  const { calls, refusals, responders, granted, has, recordAndThrow, storageOps, manifest } = ctx;
  return async function call(method, params) {
    calls.push({ method, params });
    if (!has(method)) recordAndThrow(method, 'unknown_method', `Unknown host method: ${method}`);
    const reqCap = METHOD_CAPABILITIES[method];
    if (reqCap && !granted.has(reqCap)) {
      recordAndThrow(method, 'capability_denied', `${method} requires ${reqCap}`);
    }
    try {
      const cleanParams = params === undefined ? undefined : cloneStrictJson(params);
      calls[calls.length - 1] = { method, params: cleanParams };
      const raw = Object.hasOwn(responders, method)
        ? typeof responders[method] === 'function' ? await responders[method](cleanParams) : responders[method]
        : runBuiltinHostMethod(method, cleanParams, storageOps, manifest);
      return raw === undefined ? null : cloneStrictJson(raw);
    } catch (err) {
      recordIfRefusal(refusals, method, err);
      throw err;
    }
  };
}

export function mockHost(options = {}) {
  const manifest = loadManifestDefaults();
  const granted = new Set(options.capabilities ?? manifest.capabilities);
  const state = {
    storage: cloneStrictJson(options.storage ?? {}), settings: cloneStrictJson(options.settings ?? {}), secrets: cloneStrictJson(options.secrets ?? {}),
  };
  const responders = { ...(options.results ?? {}) };
  const calls = [];
  const refusals = [];
  const storageListeners = new Set();
  const recordAndThrow = (method, code, message) => { refusals.push({ method, code, message }); throw hostError(code, message); };
  const storageOps = createStorageOps(state, recordAndThrow, refusals, granted, storageListeners);
  const has = (m) => Object.hasOwn(METHOD_CAPABILITIES, m) || Object.hasOwn(responders, m);
  const call = createHostCaller({ calls, refusals, responders, granted, has, recordAndThrow, storageOps, manifest });

  return {
    calls, refusals,
    callsOf: (m) => calls.filter((c) => c.method === m).map((c) => c.params),
    respond: (m, res) => { responders[m] = res; },
    data: () => ({ storage: cloneStrictJson(state.storage), settings: cloneStrictJson(state.settings), secrets: cloneStrictJson(state.secrets) }),
    _internals: { granted, has, call, storageOps, storageListeners, manifest, recordAndThrow },
  };
}

function buildWorkerStorageApi(internals) {
  const { storageOps, storageListeners } = internals;
  return {
    get: async (key) => storageOps.get(key),
    set: async (key, value) => { storageOps.set(key, value); },
    delete: async (key) => { storageOps.delete(key); },
    keys: async () => storageOps.keys(),
    onDidChange: (fn) => {
      storageListeners.add(fn);
      return { dispose: () => storageListeners.delete(fn) };
    },
  };
}

function buildOrcaWorkerApi(internals, maps, logs, posts, allowed) {
  return {
    api: { major: 1, minor: 11 },
    grantedCapabilities: [...internals.granted],
    log: (msg) => { logs.push(String(msg)); },
    host: { has: internals.has, call: internals.call },
    storage: buildWorkerStorageApi(internals),
    settings: {},
    secrets: {},
    panels: {
      handle: (name, fn) => {
        maps.panels.set(name, fn);
        return { dispose: () => maps.panels.delete(name) };
      },
      post: (event, payload, opts) => {
        const cloned = payload === undefined ? undefined : cloneStrictJson(payload, MAX_SINGLE_KEY_BYTES);
        posts.push(opts?.panel ? { event, payload: cloned, panel: opts.panel } : { event, payload: cloned });
      },
    },
    commands: {
      register: (id, fn) => {
        if (!allowed.commands.has(id)) {
          internals.recordAndThrow('commands.register', 'not_permitted', `Undeclared command: ${id}`);
        }
        maps.commands.set(id, fn);
        return { dispose: () => maps.commands.delete(id) };
      },
    },
    events: {
      on: (ev, fn) => {
        const list = maps.events.get(ev) ?? new Set();
        list.add(fn);
        maps.events.set(ev, list);
        return { dispose: () => list.delete(fn) };
      },
    },
    hooks: { on: () => ({ dispose: () => undefined }) },
  };
}

function createWorkerRequestRunner(maps, defaultPanelId) {
  return async function request(name, input, caller) {
    const fn = maps.panels.get(name);
    if (!fn) throw hostError('unknown_method', `Unhandled panel request: ${name}`);
    const panelId = caller?.panel ?? defaultPanelId;
    const ctx = {
      panel: { id: panelId, surface: 'panel', contributionId: panelId },
      signal: new AbortController().signal,
    };
    const out = await fn(input === undefined ? undefined : cloneStrictJson(input), ctx);
    return out === undefined ? undefined : cloneStrictJson(out);
  };
}

export async function mountWorker(mod, options = {}) {
  const host = options.host ?? mockHost();
  const internals = host._internals;
  const allowed = {
    events: options.events ? new Set(options.events) : internals.manifest.events,
    commands: options.commands ? new Set(options.commands) : internals.manifest.commands,
  };
  const maps = { panels: new Map(), commands: new Map(), events: new Map() };
  const logs = [];
  const posts = [];
  await mod.default?.(buildOrcaWorkerApi(internals, maps, logs, posts, allowed));

  return {
    host,
    logs,
    posts,
    get refusals() { return host.refusals; },
    async emit(event, payload) {
      if (!allowed.events.has(event)) return;
      const cloned = payload === undefined ? undefined : cloneStrictJson(payload);
      for (const fn of [...(maps.events.get(event) ?? [])]) await fn(cloned);
    },
    async command(commandId, args) {
      const fn = maps.commands.get(commandId);
      if (!fn) throw hostError('unknown_method', `Unhandled command: ${commandId}`);
      return await fn(args, { signal: new AbortController().signal });
    },
    request: createWorkerRequestRunner(maps, internals.manifest.defaultPanelId),
    hooks: { fire: async (_h, event) => ({ kind: 'continue', event }) },
    async deactivate() {
      await mod.deactivate?.();
      maps.panels.clear(); maps.commands.clear(); maps.events.clear();
    },
  };
}
