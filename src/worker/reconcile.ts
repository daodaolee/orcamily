import fs from 'node:fs/promises';
import path from 'node:path';

import type { BotConfig, RetiredPredecessorConfig } from '../protocol.ts';
import { predecessorClaimsBotSlug } from './predecessors.ts';
import { readBoundedSafeFile, resolveAllowedReadRoots } from './provenance.ts';

export {
  classifyBotArchetype,
  inferAutoBoundWorkspaces,
  pruneHubDelegatedWorkspaces,
  selectAutoHubIndex,
  type ReconcileWorkspaceInput,
} from './autoClassify.ts';

export interface DiskActiveBotInfo {
  dirName: string;
  botDir: string;
  realBotDir: string;
  orcaBotId: string;
  name: string;
}

const BOT_MARKER_FILES = ['bot.json', 'SOUL.md', 'MEMORY.md', 'AGENTS.md'] as const;

export async function readBotIdFromDir(botDir: string, canonicalRoots: string[]): Promise<string | null> {
  if (!botDir) return null;
  const res = await readBoundedSafeFile(path.join(botDir, 'bot.json'), canonicalRoots, 32_768);
  if (!res?.content) return null;
  try {
    const p = JSON.parse(res.content) as Record<string, unknown>;
    return typeof p.id === 'string' && p.id.trim() ? p.id.trim() : null;
  } catch {
    return null;
  }
}

async function hasAnyBotMarkerFile(botDir: string): Promise<boolean> {
  const stats = await Promise.all(
    BOT_MARKER_FILES.map((name) => fs.stat(path.join(botDir, name)).catch(() => null))
  );
  return stats.some((s) => Boolean(s?.isFile()));
}

export async function findMissingBotDirs(bots: BotConfig[]): Promise<Set<string>> {
  const missing = new Set<string>();
  await Promise.all(
    bots.map(async (b) => {
      if (!b.botDir) { missing.add(b.id); return; }
      const st = await fs.stat(b.botDir).catch(() => null);
      if (!st?.isDirectory() || !(await hasAnyBotMarkerFile(b.botDir))) missing.add(b.id);
    })
  );
  return missing;
}

export async function scanActiveDiskBots(botsRootDir: string, homeDir: string): Promise<DiskActiveBotInfo[]> {
  const entries = await fs.readdir(botsRootDir, { withFileTypes: true }).catch(() => []);
  const dirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort();
  if (dirs.length === 0) return [];
  const roots = await resolveAllowedReadRoots([], [botsRootDir], homeDir);
  const found: DiskActiveBotInfo[] = [];

  for (const dirName of dirs) {
    const botDir = path.join(botsRootDir, dirName);
    if (!(await hasAnyBotMarkerFile(botDir))) continue;
    const botJson = await readBoundedSafeFile(path.join(botDir, 'bot.json'), roots, 32_768);
    let orcaBotId = dirName;
    let name = dirName;
    if (botJson?.content) {
      try {
        const p = JSON.parse(botJson.content) as Record<string, unknown>;
        if (typeof p.id === 'string' && p.id.trim()) orcaBotId = p.id.trim();
        if (typeof p.name === 'string' && p.name.trim()) name = p.name.trim();
      } catch { /* ignore malformed bot.json */ }
    }
    const realBotDir = await fs.realpath(botDir).catch(() => path.resolve(botDir));
    found.push({ dirName, botDir, realBotDir: realBotDir.replace(/\/+$/, ''), orcaBotId, name });
  }
  return found;
}

function isActiveBotCovered(
  candidate: { orcaBotId: string; dirName?: string; botDir?: string; realBotDir?: string },
  configuredBots: BotConfig[],
  configuredRealDirs: Set<string>
): boolean {
  const candIdLow = candidate.orcaBotId.toLowerCase();
  const candDirLow = candidate.dirName?.toLowerCase() ?? '';
  if (candidate.realBotDir && configuredRealDirs.has(candidate.realBotDir)) return true;
  if (candidate.botDir && configuredRealDirs.has(path.resolve(candidate.botDir).replace(/\/+$/, ''))) return true;
  return configuredBots.some((c) => {
    if (c.orcaBotId.toLowerCase() === candIdLow || c.id.toLowerCase() === candIdLow) return true;
    return Boolean(candDirLow && (c.id.toLowerCase() === candDirLow || path.basename(c.botDir).toLowerCase() === candDirLow));
  });
}

function formatBotLabels(list: Array<{ id: string; name?: string }>): string {
  return list.map((b) => (b.name && b.name !== b.id ? `${b.name} (${b.id})` : b.id)).join(', ');
}

export function reconcileCustomConfigDrift(params: {
  configuredBots: BotConfig[];
  configuredRealDirs?: Set<string>;
  missingDirBotIds: Set<string>;
  diskBots: DiskActiveBotInfo[];
  cliOk: boolean;
  cliBotsMeta: Map<string, { paused: boolean; chatCount: number; name?: string }>;
  retiredPredecessors?: RetiredPredecessorConfig[];
}): { missingConfiguredBotIds: Set<string>; archiveOnlyBotIds: Set<string>; driftWarnings: string[] } {
  const { configuredBots, missingDirBotIds, diskBots, cliOk, cliBotsMeta, retiredPredecessors = [] } = params;
  const realDirs = params.configuredRealDirs ?? new Set(configuredBots.map((c) => path.resolve(c.botDir).replace(/\/+$/, '')));
  const driftWarnings: string[] = [];
  const missingFromOrca = cliOk
    ? configuredBots.filter((b) => !cliBotsMeta.has(b.orcaBotId) && !cliBotsMeta.has(b.id))
    : [];
  const goneBoth = missingFromOrca.filter((b) => missingDirBotIds.has(b.id));
  const archiveOnly = missingFromOrca.filter((b) => !missingDirBotIds.has(b.id));
  if (goneBoth.length > 0) {
    driftWarnings.push(`Configured resident(s) missing from Orca and disk: ${formatBotLabels(goneBoth)}. Remove or retire them in ~/.orca/orcamily.json.`);
  }
  if (archiveOnly.length > 0) {
    driftWarnings.push(`Configured resident(s) missing from Orca (local archive folder only): ${formatBotLabels(archiveOnly)}. Remove or retire them in ~/.orca/orcamily.json.`);
  }

  const activeByKey = new Map<string, { orcaBotId: string; name: string; dirName?: string; botDir?: string; realBotDir?: string }>();
  const eligibleDisk = cliOk
    ? diskBots.filter((d) => cliBotsMeta.has(d.orcaBotId) || cliBotsMeta.has(d.dirName))
    : diskBots.filter((d) => !retiredPredecessors.some((r) => predecessorClaimsBotSlug(r, d.dirName)));
  for (const d of eligibleDisk) activeByKey.set(d.orcaBotId.toLowerCase(), d);
  if (cliOk) {
    for (const [id, meta] of cliBotsMeta.entries()) {
      if (!activeByKey.has(id.toLowerCase())) activeByKey.set(id.toLowerCase(), { orcaBotId: id, name: meta.name || id });
    }
  }
  const unconfigured = Array.from(activeByKey.values()).filter((a) => !isActiveBotCovered(a, configuredBots, realDirs));
  if (unconfigured.length > 0) {
    const labels = unconfigured.map((a) => (a.dirName && a.name !== a.dirName ? `${a.name} (${a.dirName})` : a.name)).join(', ');
    driftWarnings.push(`Active Orca bot(s) not listed in ~/.orca/orcamily.json: ${labels}. Add them to bots[] to display their courtyards.`);
  }
  return {
    missingConfiguredBotIds: new Set(missingFromOrca.map((b) => b.id)),
    archiveOnlyBotIds: new Set(archiveOnly.map((b) => b.id)),
    driftWarnings,
  };
}
