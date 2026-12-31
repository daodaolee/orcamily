import type { JsonValue } from 'orca/worker';
import { redactSecrets } from '../protocol.ts';
import type { CausalField, LineageBridge, ProvenanceNode, SourceExcerpt } from '../protocol.ts';
import { sanitizeDigest, type DiskProvenanceDigest } from './collector.ts';
import { toStrictJson, truncateCodePoints } from './provenance.ts';

export const DIGEST_STORAGE_KEY = 'orcamily.diskDigest.v3';
export const MAX_INLINE_DIGEST_BYTES = 180 * 1024; // 180 KiB (< 256 KiB Orca single-key limit)
export const MAX_SHARD_CHUNK_BYTES = 150 * 1024; // 150 KiB wire UTF-8 per shard key
const MAX_SHARDS = 16; // <= 2.4 MiB (< 5 MiB Orca total plugin limit)

export interface DigestStoragePort {
  get: (key: string) => Promise<JsonValue | null>;
  set: (key: string, value: JsonValue) => Promise<void>;
  delete?: (key: string) => Promise<void>;
  keys?: () => Promise<string[]>;
}

interface CompactCausalMeta { s: CausalField['source']; e: string[]; c?: boolean; t?: string }

type CompactCausalRecord<T> = Omit<T, 'beforeMeta' | 'whyMeta' | 'afterMeta' | 'rawRef'> & {
  rawRef?: string; bm?: CompactCausalMeta | null; wm?: CompactCausalMeta | null; am?: CompactCausalMeta | null;
};

type CompactNode = CompactCausalRecord<ProvenanceNode>;
type CompactBridge = CompactCausalRecord<LineageBridge>;

interface PackedDigestPayload {
  format: 'orcamily.digest.packed.v1';
  fingerprint: string;
  totalMilestones: number;
  unassignedMilestoneCount?: number;
  truncatedFiles?: string[];
  soulByBot: DiskProvenanceDigest['soulByBot'];
  notesByBot: DiskProvenanceDigest['notesByBot'];
  timelineDates: string[];
  nodes: CompactNode[];
  botNodeIndices: Record<string, number[]>;
  bridges: CompactBridge[];
}

function packCausalMeta(meta: CausalField | undefined, fieldValue: string): CompactCausalMeta | null | undefined {
  if (!meta) return null;
  if (meta.source === 'unknown' && !meta.text && meta.evidenceIds.length === 0 && meta.clipped === undefined) {
    return undefined;
  }
  return {
    s: meta.source,
    e: meta.evidenceIds,
    ...(meta.clipped !== undefined ? { c: meta.clipped } : {}),
    ...(meta.text !== fieldValue ? { t: meta.text } : {}),
  };
}

function unpackCausalMeta(compact: CompactCausalMeta | null | undefined, fieldValue: string): CausalField | undefined {
  if (compact === null) return undefined;
  if (!compact) return { text: '', source: 'unknown', evidenceIds: [] };
  return {
    text: compact.t !== undefined ? compact.t : fieldValue,
    source: compact.s,
    evidenceIds: compact.e ?? [],
    ...(compact.c !== undefined ? { clipped: compact.c } : {}),
  };
}

function packRecord<T extends ProvenanceNode | LineageBridge>(rec: T): CompactCausalRecord<T> {
  const { beforeMeta, whyMeta, afterMeta, rawRef, ...rest } = rec;
  const omitRaw = Boolean(rec.excerpts?.length && rec.excerpts[0]?.excerpt === rawRef);
  return {
    ...(rest as Omit<T, 'beforeMeta' | 'whyMeta' | 'afterMeta' | 'rawRef'>),
    ...(omitRaw ? {} : { rawRef }),
    bm: packCausalMeta(beforeMeta, rec.before),
    wm: packCausalMeta(whyMeta, rec.why),
    am: packCausalMeta(afterMeta, rec.after),
  };
}

function unpackRecord<T extends ProvenanceNode | LineageBridge>(rec: CompactCausalRecord<T>): T {
  const { bm, wm, am, rawRef, ...rest } = rec;
  const typed = rest as unknown as T;
  return {
    ...typed,
    rawRef: rawRef ?? typed.excerpts?.[0]?.excerpt ?? '',
    beforeMeta: unpackCausalMeta(bm, typed.before),
    whyMeta: unpackCausalMeta(wm, typed.why),
    afterMeta: unpackCausalMeta(am, typed.after),
  };
}

function wireEscapedBytes(cp: string): number {
  const code = cp.charCodeAt(0);
  if (code >= 0x20 && code < 0x7f && code !== 0x22 && code !== 0x5c) return 1;
  return Buffer.byteLength(JSON.stringify(cp), 'utf8') - 2;
}

function splitJsonIntoSafeShards(jsonText: string, maxWireBytes: number): string[] {
  const shards: string[] = [];
  let chunk = '';
  let wireBytes = 2; // outer quotes added by host JSON.stringify(shard)
  for (const cp of jsonText) {
    const cpWire = wireEscapedBytes(cp);
    if (wireBytes + cpWire > maxWireBytes && chunk.length > 0) {
      shards.push(chunk);
      chunk = cp;
      wireBytes = 2 + cpWire;
    } else {
      chunk += cp;
      wireBytes += cpWire;
    }
  }
  if (chunk.length > 0) shards.push(chunk);
  return shards;
}

function exceedsShardBudget(payload: PackedDigestPayload): boolean {
  const json = JSON.stringify(payload);
  if (Buffer.byteLength(json, 'utf8') <= MAX_SHARDS * Math.floor(MAX_SHARD_CHUNK_BYTES / 2)) return false;
  return splitJsonIntoSafeShards(json, MAX_SHARD_CHUNK_BYTES).length > MAX_SHARDS;
}

function dropRecordExcerpts(rec: { rawRef?: string; excerpts?: SourceExcerpt[] }): void {
  if (!rec.rawRef && rec.excerpts?.[0]?.excerpt) {
    rec.rawRef = truncateCodePoints(rec.excerpts[0].excerpt, 280);
  }
  delete rec.excerpts;
}

function trimDigestOverflow(payload: PackedDigestPayload): PackedDigestPayload {
  if (!exceedsShardBudget(payload)) return payload;
  for (let i = payload.nodes.length - 1; i >= 0; i--) {
    if (payload.nodes[i]!.id.startsWith('lineage-')) continue;
    dropRecordExcerpts(payload.nodes[i]!);
    if (!exceedsShardBudget(payload)) return payload;
  }
  for (let i = payload.bridges.length - 1; i >= 0; i--) {
    dropRecordExcerpts(payload.bridges[i]!);
    if (!exceedsShardBudget(payload)) return payload;
  }
  for (const botId of Object.keys(payload.notesByBot)) {
    payload.notesByBot[botId] = (payload.notesByBot[botId] ?? []).slice(0, 5);
  }
  return payload;
}

export function packDigestForStorage(digest: DiskProvenanceDigest): PackedDigestPayload {
  const clean = sanitizeDigest(digest);
  const nodes: CompactNode[] = [];
  const indexBySig = new Map<string, number>();
  const botNodeIndices: Record<string, number[]> = {};

  for (const [botId, list] of Object.entries(clean.provenanceByBot)) {
    botNodeIndices[botId] = list.map((node) => {
      const packed = toStrictJson(packRecord(node) as CompactNode);
      const sig = JSON.stringify(packed);
      const existing = indexBySig.get(sig);
      if (existing !== undefined) return existing;
      const idx = nodes.length;
      nodes.push(packed);
      indexBySig.set(sig, idx);
      return idx;
    });
  }

  return trimDigestOverflow(
    toStrictJson<PackedDigestPayload>({
      format: 'orcamily.digest.packed.v1',
      fingerprint: clean.fingerprint,
      totalMilestones: clean.totalMilestones,
      ...(clean.unassignedMilestoneCount !== undefined ? { unassignedMilestoneCount: clean.unassignedMilestoneCount } : {}),
      ...(clean.truncatedFiles?.length ? { truncatedFiles: clean.truncatedFiles } : {}),
      soulByBot: clean.soulByBot,
      notesByBot: clean.notesByBot,
      timelineDates: clean.timelineDates,
      nodes,
      botNodeIndices,
      bridges: clean.bridges.map((b) => packRecord(b) as CompactBridge),
    })
  );
}

export function unpackDigestFromStorage(raw: unknown): DiskProvenanceDigest | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.fingerprint !== 'string') return null;

  if (obj.format === 'orcamily.digest.packed.v1') {
    const packed = obj as unknown as PackedDigestPayload;
    if (!Array.isArray(packed.nodes) || !packed.botNodeIndices || !Array.isArray(packed.bridges)) return null;
    const unpackedNodes = packed.nodes.map((cn) => unpackRecord<ProvenanceNode>(cn));
    const provenanceByBot: Record<string, ProvenanceNode[]> = {};
    for (const [botId, indices] of Object.entries(packed.botNodeIndices)) {
      provenanceByBot[botId] = (indices ?? []).map((idx) => unpackedNodes[idx]).filter((n): n is ProvenanceNode => Boolean(n));
    }
    return sanitizeDigest({
      fingerprint: packed.fingerprint,
      totalMilestones: Number(packed.totalMilestones ?? 0),
      unassignedMilestoneCount: packed.unassignedMilestoneCount,
      truncatedFiles: packed.truncatedFiles,
      soulByBot: packed.soulByBot ?? {},
      provenanceByBot,
      notesByBot: packed.notesByBot ?? {},
      bridges: packed.bridges.map((b) => unpackRecord<LineageBridge>(b)),
      timelineDates: packed.timelineDates ?? [],
    });
  }

  if (obj.provenanceByBot && typeof obj.provenanceByBot === 'object') {
    return sanitizeDigest(obj as unknown as DiskProvenanceDigest);
  }
  return null;
}

async function cleanupStaleShardKeys(storage: DigestStoragePort, baseKey: string, keepCount: number) {
  if (!storage.delete) return;
  const prefix = `${baseKey}.part.`;
  if (storage.keys) {
    const allKeys = await storage.keys().catch(() => []);
    const stale = allKeys.filter((k) => k.startsWith(prefix) && Number(k.slice(prefix.length)) >= keepCount);
    await Promise.all(stale.map((k) => storage.delete!(k).catch(() => undefined)));
    return;
  }
  for (let i = keepCount; i < MAX_SHARDS; i++) {
    await storage.delete(`${prefix}${i}`).catch(() => undefined);
  }
}

export async function saveStoredDigest(storage: DigestStoragePort, baseKey: string, digest: DiskProvenanceDigest) {
  const packed = packDigestForStorage(digest);
  const packedJson = JSON.stringify(packed);
  const packedBytes = Buffer.byteLength(packedJson, 'utf8');
  if (packedBytes <= MAX_INLINE_DIGEST_BYTES) {
    await storage.set(baseKey, packed as unknown as JsonValue);
    await cleanupStaleShardKeys(storage, baseKey, 0);
    return { shardCount: 0, packedBytes };
  }
  const shards = splitJsonIntoSafeShards(packedJson, MAX_SHARD_CHUNK_BYTES);
  if (shards.length > MAX_SHARDS) throw new Error(`Digest requires ${shards.length} shards (> ${MAX_SHARDS} limit)`);
  for (let i = 0; i < shards.length; i++) await storage.set(`${baseKey}.part.${i}`, shards[i]!);
  await storage.set(baseKey, {
    format: 'orcamily.digest.sharded.v1', fingerprint: digest.fingerprint, totalMilestones: digest.totalMilestones, shardCount: shards.length,
  });
  await cleanupStaleShardKeys(storage, baseKey, shards.length);
  return { shardCount: shards.length, packedBytes };
}

export async function loadStoredDigest(storage: DigestStoragePort, baseKey: string, parserVersion: string) {
  const head = await storage.get(baseKey).catch(() => null);
  if (!head || typeof head !== 'object' || Array.isArray(head)) return null;
  const rec = head as Record<string, unknown>;
  if (typeof rec.fingerprint !== 'string' || !rec.fingerprint.startsWith(`${parserVersion}|`)) return null;
  if (rec.format === 'orcamily.digest.sharded.v1') {
    const count = Number(rec.shardCount ?? 0);
    if (!Number.isInteger(count) || count < 1 || count > MAX_SHARDS) return null;
    const parts = await Promise.all(
      Array.from({ length: count }, (_, i) => storage.get(`${baseKey}.part.${i}`).catch(() => null))
    );
    if (!parts.every((p): p is string => typeof p === 'string')) return null;
    try {
      const unpacked = unpackDigestFromStorage(JSON.parse(parts.join('')));
      return unpacked && unpacked.fingerprint === rec.fingerprint ? unpacked : null;
    } catch {
      return null;
    }
  }
  return unpackDigestFromStorage(head);
}

let digestSaveChain: Promise<void> = Promise.resolve();
let lastStorageWarnMsg = '';

export function resetDigestPersistenceState(): void {
  digestSaveChain = Promise.resolve();
  lastStorageWarnMsg = '';
}

export async function persistStoredDigestQueued(
  storage: DigestStoragePort,
  log: (msg: string) => void,
  digest: DiskProvenanceDigest
): Promise<void> {
  const writeTask = digestSaveChain.then(() => saveStoredDigest(storage, DIGEST_STORAGE_KEY, digest));
  digestSaveChain = writeTask.then(() => undefined, () => undefined);
  try {
    await writeTask;
    lastStorageWarnMsg = '';
  } catch (err) {
    const cleanErr = redactSecrets(String(err));
    if (cleanErr !== lastStorageWarnMsg) {
      lastStorageWarnMsg = cleanErr;
      log(`Orcamily digest storage warning: ${cleanErr}`);
    }
  }
}
