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

  export const assert: typeof import('node:assert/strict');
  export function test(name: string, fn: () => Promise<void> | void): void;
  export function hostError(code: string, message: string): Error;
  export function mockHost(options?: {
    storage?: Record<string, unknown>;
    results?: Record<string, unknown>;
  }): {
    respond: (method: string, fn: (...args: any[]) => any) => void;
    data: () => { storage: Record<string, unknown> };
  };
  export function mountWorker(
    mod: { default: (orca: any) => void; deactivate?: () => void },
    options?: { host?: any }
  ): Promise<{
    emit: (event: string, payload?: any) => Promise<void>;
    request: <K extends keyof PluginRequests & string>(
      channel: K,
      input?: PluginRequests[K]['input']
    ) => Promise<PluginRequests[K]['output']>;
    command: (id: string, ...args: any[]) => Promise<any>;
    refusals: unknown[];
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
