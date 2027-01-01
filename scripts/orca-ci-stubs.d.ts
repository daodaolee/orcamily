/**
 * Minimal ambient type stubs for bare-checkout CI typechecking when host-generated
 * `.orca/types/` is not present on disk. Never loaded when `.orca/types/` exists.
 */
declare module 'orca' {
  export interface PluginRequests {
    [channel: string]: { input: unknown; output: unknown };
  }
  export interface PluginPanelEvents {
    [event: string]: unknown;
  }
}

declare module 'orca/worker' {
  import type { PluginPanelEvents, PluginRequests } from 'orca';

  export type JsonPrimitive = string | number | boolean | null;
  export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

  export interface OrcaWorkerApi {
    log: (message: string) => void;
    storage: {
      get: (key: string) => Promise<JsonValue | null>;
      set: (key: string, value: JsonValue) => Promise<void>;
      delete?: (key: string) => Promise<void>;
    };
    host: {
      has: (method: string) => boolean;
      call: (method: string, params?: Record<string, unknown>) => Promise<any>;
    };
    panels: {
      handle: <K extends keyof PluginRequests & string>(
        channel: K,
        handler: (input: PluginRequests[K]['input']) => Promise<PluginRequests[K]['output']> | PluginRequests[K]['output']
      ) => void;
      post: <K extends keyof PluginPanelEvents & string>(
        event: K,
        payload: PluginPanelEvents[K]
      ) => void;
    };
    commands: {
      register: (id: string, handler: (...args: any[]) => Promise<any> | any) => void;
    };
    events: {
      on: (event: string, handler: (payload: any) => void) => void;
    };
  }
}

declare module 'orca/testing' {
  import type { PluginRequests } from 'orca';

  export type MockHostRefusal = { method: string; code: string; message: string };

  export const assert: typeof import('node:assert/strict');
  export function test(name: string, fn: () => Promise<void> | void): void;
  export function describe(name: string, fn: () => Promise<void> | void): void;
  export function beforeEach(fn: () => Promise<void> | void): void;
  export function afterEach(fn: () => Promise<void> | void): void;
  export function hostError(code: string, message?: string, retryAfterMs?: number): Error & {
    code: string;
    retryable: boolean;
    retryAfterMs?: number;
  };
  export function mockHost(options?: {
    capabilities?: readonly string[];
    storage?: Record<string, any>;
    settings?: Record<string, any>;
    secrets?: Record<string, string>;
    results?: Record<string, unknown>;
  }): {
    readonly calls: readonly { method: string; params: unknown }[];
    readonly refusals: readonly MockHostRefusal[];
    callsOf: (method: string) => unknown[];
    respond: (method: string, result: unknown) => void;
    data: () => {
      storage: Record<string, unknown>;
      settings: Record<string, unknown>;
      secrets: Record<string, unknown>;
    };
  };
  export function mountWorker(
    mod: { default?: (orca: any) => unknown; deactivate?: () => unknown },
    options?: {
      host?: any;
      events?: readonly string[];
      commands?: readonly string[];
    }
  ): Promise<{
    readonly host: any;
    readonly logs: readonly string[];
    readonly posts: readonly { event: string; payload?: unknown; panel?: string }[];
    emit: (event: string, payload?: any) => Promise<void>;
    request: <K extends keyof PluginRequests & string>(
      channel: K,
      input?: PluginRequests[K]['input']
    ) => Promise<PluginRequests[K]['output']>;
    command: (id: string, args?: unknown) => Promise<any>;
    refusals: readonly MockHostRefusal[];
    deactivate: () => Promise<void>;
  }>;
}

declare var orca: {
  on?: (
    event: 'theme',
    handler: (payload: { colorScheme: 'light' | 'dark' }) => void
  ) => void;
  plugin?: {
    request?: <K extends keyof import('orca').PluginRequests & string>(
      channel: K,
      input?: import('orca').PluginRequests[K]['input']
    ) => Promise<import('orca').PluginRequests[K]['output']>;
    on?: <K extends keyof import('orca').PluginPanelEvents & string>(
      event: K,
      handler: (payload: import('orca').PluginPanelEvents[K]) => void
    ) => void;
  };
};
