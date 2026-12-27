import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import demoExampleJson from '../../config/orcamily.example.json' with { type: 'json' };
import { needsAttention, READABLE_LIMIT } from '../protocol.ts';
import type {
  ActiveWorkspaceRef,
  BotArchetype,
  BotConfig,
  BotRuntimeSnapshot,
  BoundaryCardConfig,
  BuildingArchetype,
  DistrictId,
  IslandSnapshot,
  IslandSourceMode,
  LineageBridge,
  LiveAutomationInfo,
  LiveWorkItem,
  MemoryNoteSummary,
  ProbeSourceMode,
  ProvenanceNode,
  RepoCommitSummary,
  RepoTerritoryStatus,
  ResidentState,
  RetiredPredecessorConfig,
  SignalQuality,
  TagMeta,
  WestiePropKind,
} from '../protocol.ts';
import {
  buildLineageAndBridges,
  DEFAULT_MAX_READ_BYTES,
  extractSoulTagline,
  isPathWithinAllowedRoots,
  parseArchiveMarkdown,
  parseJournalMarkdown,
  parseMemoryMarkdown,
  parseMilestonesMarkdown,
  PARSER_VERSION,
  readBoundedSafeFile,
  redactSecrets,
  resolveAllowedReadRoots,
  sanitizeLineageBridge,
  sanitizeProvenanceNode,
  sanitizeSnapshot,
  stripMarkdownInline,
  toStrictJson,
  truncateCodePoints,
  verifyEvidenceExcerpts,
  type RawLineageHandoff,
} from './provenance.ts';

import {
  validateOrcamilyConfig,
  type ConfigValidationResult,
  type DemoBotRuntimeFixture,
  type DemoHandoffFixture,
  type OrcamilyBotEntryConfig,
  type OrcamilyFileConfig,
} from './configSchema.ts';
export {
  validateOrcamilyConfig,
  type ConfigValidationResult,
  type DemoBotRuntimeFixture,
  type DemoHandoffFixture,
  type OrcamilyBotEntryConfig,
  type OrcamilyFileConfig,
};

const execFileAsync = promisify(execFile);

const MAX_AVATAR_BYTES = 262_144; // 256 KiB cap for safe inline data URI avatars

export interface DiskProvenanceDigest {
  fingerprint: string;
  totalMilestones: number;
  unassignedMilestoneCount?: number;
  truncatedFiles?: string[];
  soulByBot: Record<string, string>;
  provenanceByBot: Record<string, ProvenanceNode[]>;
  notesByBot: Record<string, MemoryNoteSummary[]>;
  bridges: LineageBridge[];
  timelineDates: string[];
}

export interface HostLiveWorkspaceInput {
  id: string;
  name: string;
  path: string;
  branch: string | null;
  project?: string | null;
  projectId?: string | null;
  status?: {
    state: 'working' | 'permission' | 'done' | 'active' | 'inactive';
    terminalCount: number;
    lastActivityAt: number | null;
  };
}

export interface HostLiveAgentInput {
  terminalId: string | null;
  title: string | null;
  agent: string | null;
  state: 'working' | 'blocked' | 'waiting' | 'done';
  workspaceId?: string | null;
  task?: { title: string } | null;
}

export interface HostLiveAutomationInput {
  id: string;
  name: string;
  prompt: string;
  botId?: string | null;
  workspaceId: string | null;
  projectId?: string | null;
  schedule: string | null;
  enabled: boolean;
  nextRunAt: number | null;
  lastRunAt: number | null;
}

export interface HostLiveInputs {
  workspaces?: HostLiveWorkspaceInput[];
  focusedWorkspaceId?: string | null;
  focusedAgents?: HostLiveAgentInput[];
  automations?: HostLiveAutomationInput[];
  failedCalls?: string[];
}

export type CliExecRunner = (
  cmd: string,
  args: string[],
  options: { timeout: number }
) => Promise<{ stdout: string; stderr?: string }>;

export interface DigestBuildOptions {
  parserVersion?: string;
  homeDir?: string;
  milestonesPath?: string | null;
  indexPath?: string | null;
  botsOverride?: BotConfig[];
  lineageOverride?: RawLineageHandoff[];
  retiredPredecessors?: RetiredPredecessorConfig[];
  extraAllowedRoots?: string[];
}

export interface CollectorOptions {
  mode?: 'live' | 'demo';
  homeDir?: string;
  configPath?: string;
  lineagePath?: string;
  botsRootDir?: string;
  demoConfigOverride?: OrcamilyFileConfig;
  cachedDigest?: DiskProvenanceDigest | null;
  onSaveDigest?: (digest: DiskProvenanceDigest) => Promise<void>;
  hostInputs?: HostLiveInputs;
  previousSnapshot?: IslandSnapshot | null;
  forceRefresh?: boolean;
  enableCliProbe?: boolean;
  enableGitProbe?: boolean;
  cliRunner?: CliExecRunner;
  digestOptions?: DigestBuildOptions;
}

export const DEFAULT_ARCHETYPE_TAGS: TagMeta[] = [
  {
    id: 'Engineering · 工程研发',
    label: 'Engineering · 工程研发',
    dayColor: '#235B4B',
    nightColor: '#79C496',
    shortDesc: 'Architecture, coding, automated tests, and build pipelines',
  },
  {
    id: 'Content · 内容创作',
    label: 'Content · 内容创作',
    dayColor: '#A84D2A',
    nightColor: '#E59866',
    shortDesc: 'Technical writing, docs, newsletters, and brand copy',
  },
  {
    id: 'Media · 音画工坊',
    label: 'Media · 音画工坊',
    dayColor: '#2E5678',
    nightColor: '#8FA9C4',
    shortDesc: 'Audio/video transcription, editing pipelines, and visual assets',
  },
  {
    id: 'Ops & Infra · 运维基建',
    label: 'Ops & Infra · 运维基建',
    dayColor: '#3B626E',
    nightColor: '#7BC2C9',
    shortDesc: 'Deployments, servers, security guardrails, and scheduled checks',
  },
  {
    id: 'General & Hub · 综合协同',
    label: 'General & Hub · 综合协同',
    dayColor: '#5E5473',
    nightColor: '#B8A9D9',
    shortDesc: 'Triage, research notes, cross-bot handoffs, and daily coordination',
  },
];

interface ArchetypeVisualSpec {
  tagId: string;
  accentHex: string;
  courtyardPrefix: string;
  buildings: BuildingArchetype[];
  props: Array<{ kind: WestiePropKind; label: string }>;
  preferredDistrict: DistrictId;
}

const ARCHETYPE_VISUALS: Record<BotArchetype, ArchetypeVisualSpec> = {
  engineering: {
    tagId: 'Engineering · 工程研发',
    accentHex: '#235B4B',
    courtyardPrefix: 'Engineering Workshop · 工程工坊',
    buildings: ['precision-workshop', 'observatory-spire'],
    props: [
      { kind: 'yellow-hardhat', label: 'Safety Hardhat · 安全帽' },
      { kind: 'bowlcut-chain', label: 'Builder Emblem · 研发徽章' },
    ],
    preferredDistrict: 'ridge',
  },
  content: {
    tagId: 'Content · 内容创作',
    accentHex: '#A84D2A',
    courtyardPrefix: 'Writing Pavilion · 书信凉亭',
    buildings: ['letter-pavilion', 'printshop', 'glass-pavilion'],
    props: [
      { kind: 'black-pen', label: 'Ink Pen · 书信钢笔' },
      { kind: 'wechat-ball', label: 'Editorial Orb · 编校徽球' },
      { kind: 'narrow-shades', label: 'Studio Shades · 极简墨镜' },
    ],
    preferredDistrict: 'harbor',
  },
  media: {
    tagId: 'Media · 音画工坊',
    accentHex: '#2E5678',
    courtyardPrefix: 'Media Soundstage · 音画影棚',
    buildings: ['soundstage', 'glass-pavilion'],
    props: [
      { kind: 'orange-headphones', label: 'Studio Headphones · 监听耳机' },
      { kind: 'narrow-shades', label: 'Director Shades · 导演墨镜' },
    ],
    preferredDistrict: 'harbor',
  },
  ops: {
    tagId: 'Ops & Infra · 运维基建',
    accentHex: '#3B626E',
    courtyardPrefix: 'Ops Lighthouse · 运维灯塔',
    buildings: ['twin-lighthouse', 'precision-workshop'],
    props: [
      { kind: 'blue-beanie', label: 'Watch Beanie · 值守冷帽' },
      { kind: 'yellow-hardhat', label: 'Infra Hardhat · 基建安全帽' },
    ],
    preferredDistrict: 'bay',
  },
  general: {
    tagId: 'General & Hub · 综合协同',
    accentHex: '#5E5473',
    courtyardPrefix: 'Beacon Plaza · 灯塔驿站',
    buildings: ['beacon-plaza', 'granary-library', 'warm-paw-cabin'],
    props: [
      { kind: 'glasses', label: 'Round Glasses · 圆框眼镜' },
      { kind: 'baguette', label: 'Field Bread · 探索法棍' },
      { kind: 'collar-ring', label: 'Companion Collar · 伙伴项圈' },
    ],
    preferredDistrict: 'central',
  },
};

const ARCHETYPE_KEYWORDS: Record<Exclude<BotArchetype, 'general'>, string[]> = {
  engineering: [
    'code',
    'coding',
    'repo',
    'repository',
    'git',
    'tdd',
    'api',
    'backend',
    'frontend',
    'typescript',
    'javascript',
    'python',
    'rust',
    'golang',
    'compiler',
    'build',
    'test',
    'pytest',
    'vitest',
    'debug',
    'refactor',
    'architecture',
    'sdk',
    'cli',
    'tauri',
    'fastapi',
    'react',
    'monorepo',
    '工程',
    '研发',
    '代码',
    '架构',
    '编程',
    '仓库',
    '全栈',
    '桌面端',
    '编译',
    '测试',
    '后端',
    '前端',
    '开发',
  ],
  media: [
    'video',
    'audio',
    'ffmpeg',
    'whisper',
    'subtitle',
    'transcript',
    'podcast',
    'youtube',
    'tiktok',
    'render',
    'cinema',
    'storyboard',
    'blender',
    '3d',
    'image',
    'photo',
    'photography',
    'animation',
    'remotion',
    '音视频',
    '视频',
    '音频',
    '剪辑',
    '转写',
    '片场',
    '影棚',
    '摄影',
    '生图',
    '动画',
    '分镜',
    '字幕',
    '播客',
  ],
  content: [
    'write',
    'writer',
    'writing',
    'blog',
    'article',
    'newsletter',
    'copywriting',
    'editorial',
    'publish',
    'social',
    'twitter',
    'wechat',
    'docs',
    'documentation',
    'brand',
    'design system',
    '写作',
    '文案',
    '推文',
    '公域',
    '内容',
    '品牌',
    '排版',
    '社媒',
    '专栏',
    '编辑',
    '成稿',
    '审校',
    '文章',
  ],
  ops: [
    'server',
    'cloud',
    'vps',
    'docker',
    'kubernetes',
    'k8s',
    'deploy',
    'deployment',
    'nginx',
    'caddy',
    'proxy',
    'monitor',
    'monitoring',
    'devops',
    'infra',
    'infrastructure',
    'security',
    'firewall',
    'backup',
    'tailscale',
    'cron',
    'quota',
    'ledger',
    'linux',
    '运维',
    '云端',
    '服务器',
    '容器',
    '部署',
    '网关',
    '安全',
    '号池',
    '额度',
    '监控',
    '基建',
    '巡检',
    '备份',
  ],
};

function expandHomePath(p: string, homeDir: string): string {
  if (!p) return p;
  if (p === '~') return homeDir;
  if (p.startsWith('~/')) return path.join(homeDir, p.slice(2));
  return p;
}

function resolveHomeDir(options?: { homeDir?: string }): string {
  if (options?.homeDir) return path.resolve(options.homeDir);
  if (process.env.ORCAMILY_HOME) return path.resolve(process.env.ORCAMILY_HOME);
  return os.homedir();
}

function computeWeightedTextUnits(text: string): number {
  let units = 0;
  for (const ch of text) {
    if (/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(ch)) {
      units += 2.5;
    } else if (!/\s/.test(ch)) {
      units += 1;
    }
  }
  return units;
}

/**
 * Zero-cost local bilingual heuristic classifier mapping a bot's SOUL.md, MEMORY.md,
 * bound repos, and automations into one of 5 archetypes (`engineering`, `content`, `media`,
 * `ops`, `general`) and detecting bare starter bots (`isBareStarter: true`).
 */
export function classifyBotArchetype(input: {
  id: string;
  name: string;
  soulMd: string;
  memoryMd: string;
  boundRepos: string[];
  hasAutomations: boolean;
}): {
  archetype: BotArchetype;
  isBareStarter: boolean;
  matchedKeywords: string[];
} {
  const cleanSoul = stripMarkdownInline(input.soulMd).replace(/^#+\s*/gm, '').trim();
  const cleanMemory = stripMarkdownInline(input.memoryMd).replace(/^#+\s*/gm, '').trim();

  const soulUnits = computeWeightedTextUnits(cleanSoul);
  const memoryUnits = computeWeightedTextUnits(cleanMemory);

  const corpus = `${input.id} ${input.name} ${input.soulMd} ${input.memoryMd}`.toLowerCase();
  const scores: Record<Exclude<BotArchetype, 'general'>, number> = {
    engineering: input.boundRepos.length > 0 ? 3 : 0,
    content: 0,
    media: 0,
    ops: input.hasAutomations ? 2 : 0,
  };
  const matchedByArch: Record<Exclude<BotArchetype, 'general'>, string[]> = {
    engineering: [],
    content: [],
    media: [],
    ops: [],
  };

  for (const arch of ['engineering', 'media', 'content', 'ops'] as const) {
    for (const kw of ARCHETYPE_KEYWORDS[arch]) {
      const isAscii = /^[a-z0-9 _-]+$/i.test(kw);
      let hit = false;
      if (isAscii) {
        const esc = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        hit = new RegExp(`(?:^|[^a-z0-9_])${esc}(?=$|[^a-z0-9_])`, 'i').test(corpus);
      } else {
        hit = corpus.includes(kw);
      }
      if (hit) {
        scores[arch] += kw.length >= 4 || !isAscii ? 2 : 1;
        matchedByArch[arch].push(kw);
      }
    }
  }

  const ranked = (['engineering', 'media', 'content', 'ops'] as const)
    .map((arch) => ({ arch, score: scores[arch] }))
    .sort((a, b) => b.score - a.score);

  const top = ranked[0]!;
  const isBareStarter =
    soulUnits < 32 &&
    memoryUnits < 32 &&
    input.boundRepos.length === 0 &&
    !input.hasAutomations &&
    top.score < 2;

  if (isBareStarter) {
    return {
      archetype: 'general',
      isBareStarter: true,
      matchedKeywords: [],
    };
  }

  if (top.score >= 2) {
    const allMatched = Array.from(
      new Set([
        ...matchedByArch.engineering,
        ...matchedByArch.media,
        ...matchedByArch.content,
        ...matchedByArch.ops,
      ])
    );
    return {
      archetype: top.arch,
      isBareStarter: false,
      matchedKeywords: allMatched,
    };
  }

  return {
    archetype: 'general',
    isBareStarter: false,
    matchedKeywords: [],
  };
}

export interface CourtyardSlot {
  position: [number, number, number];
  facingAngle: number;
  district: DistrictId;
  districtLabel: string;
}

function districtForPosition(x: number, z: number, isCenter: boolean): {
  district: DistrictId;
  districtLabel: string;
  elevationY: number;
} {
  if (isCenter) {
    return {
      district: 'central',
      districtLabel: 'Central Plaza · 中央广场',
      elevationY: 1.62,
    };
  }
  if (z < -3.6) {
    return {
      district: 'ridge',
      districtLabel: 'North Ridge · 工程高地',
      elevationY: 2.38,
    };
  }
  if (x >= 0) {
    return {
      district: 'harbor',
      districtLabel: 'Creator Harbor · 创作港口',
      elevationY: 0.72,
    };
  }
  return {
    district: 'bay',
    districtLabel: 'Supply Bay · 供给湾区',
    elevationY: 0.84,
  };
}

/**
 * Dynamically computes collision-free courtyard placements for 0..N bots (1..24+ supported):
 * - Slot 0 sits at the central plaza `[0, 1.62, 0.4]`.
 * - Slots 1..9 fill a single inner ring (`R = 7.4`, chord spacing >= 5.0m for <=10 bots).
 * - Slots 10..23 fill a phase-shifted outer ring (`R = 12.6`, radial gap 5.2m, chord >= 5.6m).
 * - Slots 24+ expand cleanly onto additional concentric terrace rings (`R = 17.8 + ring * 5.2`).
 */
export function computeCourtyardSlots(count: number): CourtyardSlot[] {
  if (count <= 0) return [];
  const slots: CourtyardSlot[] = [];

  // Slot 0: central beacon plaza
  slots.push({
    position: [0.0, 1.62, 0.4],
    facingAngle: 0.25,
    district: 'central',
    districtLabel: 'Central Plaza · 中央广场',
  });

  if (count === 1) return slots;

  const remaining = count - 1;
  const innerCount = Math.min(remaining, 9);
  const innerRadius = 7.4;

  for (let i = 0; i < innerCount; i++) {
    // Start at south-east and sweep evenly around the island
    const angle = -Math.PI / 2 + (i / innerCount) * Math.PI * 2;
    const x = Number((Math.cos(angle) * innerRadius).toFixed(2));
    const z = Number((Math.sin(angle) * innerRadius).toFixed(2));
    const info = districtForPosition(x, z, false);
    // Face south/southeast toward the overview camera so front doors and Westies are never hidden behind roofs
    const facingAngle =
      z < -1.5
        ? Number(Math.atan2(-x * 0.35, -z).toFixed(2))
        : Number(Math.atan2(x * 0.25 + 0.8, Math.abs(z) * 0.45 + 2.6).toFixed(2));
    slots.push({
      position: [x, info.elevationY, z],
      facingAngle,
      district: info.district,
      districtLabel: info.districtLabel,
    });
  }

  let placed = 1 + innerCount;
  let ringIdx = 0;
  while (placed < count) {
    const left = count - placed;
    const capacity = ringIdx === 0 ? 14 : 18 + ringIdx * 4;
    const ringCount = Math.min(left, capacity);
    const radius = 12.6 + ringIdx * 5.2;
    const phaseOffset = Math.PI / Math.max(ringCount, 1);

    for (let i = 0; i < ringCount; i++) {
      const angle = -Math.PI / 2 + phaseOffset + (i / ringCount) * Math.PI * 2;
      const x = Number((Math.cos(angle) * radius).toFixed(2));
      const z = Number((Math.sin(angle) * radius).toFixed(2));
      const info = districtForPosition(x, z, false);
      const facingAngle =
        z < -1.5
          ? Number(Math.atan2(-x * 0.35, -z).toFixed(2))
          : Number(Math.atan2(x * 0.25 + 0.8, Math.abs(z) * 0.45 + 2.6).toFixed(2));
      slots.push({
        position: [x, info.elevationY, z],
        facingAngle,
        district: info.district,
        districtLabel: info.districtLabel,
      });
    }
    placed += ringCount;
    ringIdx++;
  }

  return slots;
}

/**
 * Generates a compact zero-network archetype-tinted Low-poly Westie SVG data URI avatar
 * for bots without a local image file.
 */
export function buildFallbackAvatarSvgDataUri(_name: string, archetype: BotArchetype): string {
  const accent = ARCHETYPE_VISUALS[archetype]?.accentHex ?? '#5E5473';
  const ringMap: Record<BotArchetype, string> = {
    engineering: '#79C496',
    content: '#F0B67F',
    media: '#EE6A3E',
    ops: '#83CCD3',
    general: '#E0BE7D',
  };
  const ring = ringMap[archetype] ?? '#E0BE7D';
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">` +
    `<rect width="64" height="64" rx="16" fill="${accent}"/>` +
    `<polygon points="0,0 64,0 64,26 0,42" fill="#FFFFFF" opacity="0.11"/>` +
    `<polygon points="17,27 21,11 30,22" fill="#FBF9F4"/>` +
    `<polygon points="20.5,24 22.3,15.2 27.5,22" fill="#F1D9CB"/>` +
    `<polygon points="47,27 43,11 34,22" fill="#F4EFE4"/>` +
    `<polygon points="43.5,24 41.7,15.2 36.5,22" fill="#F1D9CB"/>` +
    `<polygon points="20,23 32,19 44,23 49,33 45,45 32,50 19,45 15,33" fill="#FDFBF6"/>` +
    `<polygon points="32,19 44,23 49,33 45,45 32,50" fill="#EAE3D5" opacity="0.5"/>` +
    `<polygon points="22,47 32,50 42,47 45,57 19,57" fill="#FAF7F0"/>` +
    `<path d="M22 49.5 Q32 53.5 42 49.5" fill="none" stroke="${ring}" stroke-width="2.5" stroke-linecap="round"/>` +
    `<circle cx="25" cy="34.5" r="2.7" fill="#1B1D20"/><circle cx="24.2" cy="33.7" r="0.95" fill="#FFFFFF"/>` +
    `<circle cx="39" cy="34.5" r="2.7" fill="#1B1D20"/><circle cx="38.2" cy="33.7" r="0.95" fill="#FFFFFF"/>` +
    `<polygon points="29,39.2 35,39.2 32,42.8" fill="#181A1D"/>` +
    `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function detectImageMime(filePath: string): string | null {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return null;
}

/**
 * Safely reads an optional local avatar image (from explicit configured path or
 * `avatar.{png,jpg,jpeg,webp}` inside `botDir`) within `canonicalRoots` and returns:
 * - `avatarDataUri`: safe `data:image/...;base64,...` URI or `null` if none exists/valid
 * - `avatar`: `avatarDataUri` when found, otherwise a crisp inline SVG data URI fallback
 * Zero hardcoded repository personal avatar paths are ever returned.
 */
export async function resolveBotAvatar(
  botDir: string,
  configuredAvatar: string | null | undefined,
  canonicalRoots: string[],
  botName: string,
  archetype: BotArchetype,
  homeDir: string
): Promise<{ avatar: string; avatarDataUri: string | null }> {
  const fallback = buildFallbackAvatarSvgDataUri(botName, archetype);
  const candidates: string[] = [];

  if (configuredAvatar && typeof configuredAvatar === 'string') {
    const trimmed = configuredAvatar.trim();
    if (trimmed.startsWith('data:image/')) {
      return { avatar: trimmed, avatarDataUri: trimmed };
    }
    if (trimmed.startsWith('/') || trimmed.startsWith('~/')) {
      candidates.push(expandHomePath(trimmed, homeDir));
    }
  }

  if (botDir) {
    for (const fname of ['avatar.png', 'avatar.jpg', 'avatar.jpeg', 'avatar.webp']) {
      candidates.push(path.join(botDir, fname));
    }
  }

  for (const candidate of candidates) {
    const mime = detectImageMime(candidate);
    if (!mime) continue;
    try {
      const realPath = await fs.realpath(candidate);
      if (!isPathWithinAllowedRoots(realPath, canonicalRoots)) continue;
      const st = await fs.stat(realPath);
      if (!st.isFile() || st.size === 0 || st.size > MAX_AVATAR_BYTES) continue;
      const buf = await fs.readFile(realPath);
      const dataUri = `data:${mime};base64,${buf.toString('base64')}`;
      return { avatar: dataUri, avatarDataUri: dataUri };
    } catch {
      // try next candidate
    }
  }

  return { avatar: fallback, avatarDataUri: null };
}

/**
 * Auto-detects lightweight suggested boundary cards for pairs of bots that share a bound
 * workspace/repo root or share the same specialized archetype with strong keyword overlap.
 * Used ONLY in `auto` mode when no custom boundary cards are configured.
 */
export function suggestAutoBoundaryCards(
  items: Array<{ config: BotConfig; keywords: string[]; soulTagline: string }>
): BoundaryCardConfig[] {
  const candidates: Array<{ score: number; card: BoundaryCardConfig }> = [];

  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i]!;
      const b = items[j]!;

      const sharedRepos = a.config.boundRepos.filter((ra) =>
        b.config.boundRepos.some((rb) => isSameOrSubpath(ra, rb) || isSameOrSubpath(rb, ra))
      );

      const kwSetB = new Set(b.keywords);
      const sharedKeywords = a.keywords.filter((k) => kwSetB.has(k));
      const sameSpecializedArchetype =
        Boolean(a.config.archetype) &&
        a.config.archetype === b.config.archetype &&
        a.config.archetype !== 'general';

      const score =
        sharedRepos.length * 10 + (sameSpecializedArchetype ? 3 : 0) + sharedKeywords.length;

      if (sharedRepos.length === 0 && !(sameSpecializedArchetype && sharedKeywords.length >= 3)) {
        continue;
      }

      const tag = a.config.tags[0] ?? DEFAULT_ARCHETYPE_TAGS[4]!.id;
      const sharedAspect =
        sharedRepos.length > 0
          ? `Shared workspace/repo (${sharedRepos.map((r) => path.basename(r)).join(', ')}) · 共享代码仓领地`
          : `Strong domain overlap (${sharedKeywords.slice(0, 4).join(', ')}) · 领域关键词高度重叠`;

      candidates.push({
        score,
        card: {
          id: `auto-boundary-${a.config.id}-${b.config.id}`,
          tag,
          botIds: [a.config.id, b.config.id],
          title: `${a.config.name} × ${b.config.name}`,
          sharedAspect,
          splits: [
            {
              botId: a.config.id,
              botName: a.config.name,
              focus: a.soulTagline,
            },
            {
              botId: b.config.id,
              botName: b.config.name,
              focus: b.soulTagline,
            },
          ],
          conclusion:
            'Auto-suggested overlap · Define explicit splits in ~/.orca/orcamily.json to lock boundaries.',
        },
      });
    }
  }

  return candidates
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map((c) => c.card);
}

/**
 * Builds the Tier 3 Demo island snapshot from `config/orcamily.example.json` (or override),
 * showcasing all 5 archetypes with zero disk/CLI/git probes and zero personal strings.
 */
export function buildDemoIslandSnapshot(
  demoConfig: OrcamilyFileConfig = demoExampleJson as unknown as OrcamilyFileConfig
): IslandSnapshot {
  const rawBots = demoConfig.bots ?? [];
  const tags: TagMeta[] =
    demoConfig.tags && demoConfig.tags.length > 0 ? demoConfig.tags : DEFAULT_ARCHETYPE_TAGS;
  const boundaryCards: BoundaryCardConfig[] = demoConfig.boundaryCards ?? [];
  const slots = computeCourtyardSlots(rawBots.length);

  const normalizedBots: BotConfig[] = rawBots.map((entry, idx) => {
    const archetype: BotArchetype = entry.archetype ?? 'general';
    const vis = ARCHETYPE_VISUALS[archetype];
    const slot = slots[idx]!;
    const propPick = vis.props[idx % vis.props.length]!;
    return {
      id: entry.id,
      orcaBotId: entry.orcaBotId ?? `demo-${entry.id}`,
      name: entry.name,
      courtyardName: entry.courtyardName ?? vis.courtyardPrefix,
      district: entry.district ?? slot.district,
      districtLabel: entry.districtLabel ?? slot.districtLabel,
      position: entry.position ?? slot.position,
      facingAngle: entry.facingAngle ?? slot.facingAngle,
      tags: entry.tags && entry.tags.length > 0 ? entry.tags : [vis.tagId],
      archetype,
      isBareStarter: Boolean(entry.isBareStarter),
      avatar: buildFallbackAvatarSvgDataUri(entry.name, archetype),
      avatarDataUri: null,
      prop: entry.prop ?? propPick.kind,
      propLabel: entry.propLabel ?? propPick.label,
      building: entry.building ?? vis.buildings[idx % vis.buildings.length]!,
      botDir: '',
      boundRepos: [],
      aliases: entry.aliases ?? [entry.name, entry.id],
    };
  });

  const botsById = new Map(normalizedBots.map((b) => [b.id, b]));
  const rawHandoffs: RawLineageHandoff[] = (demoConfig.demoRuntime?.handoffs ?? []).map((h) => ({
    id: h.id,
    kind: 'handoff',
    bridgeType: 'verified-handoff',
    date: h.date,
    fromBotId: h.fromBotId,
    toBotId: h.toBotId,
    causalSource: 'curated',
    title: h.title,
    summary: h.summary,
    before: h.before,
    why: h.why,
    after: h.after,
    evidence: [],
    rawRef: h.summary,
  }));

  const { lineageNodes, bridges } = buildLineageAndBridges(rawHandoffs, [], botsById);
  const provByBot = new Map<string, ProvenanceNode[]>();
  for (const b of normalizedBots) provByBot.set(b.id, []);
  for (const n of lineageNodes) {
    for (const bid of n.botIds) {
      provByBot.get(bid)?.push(n);
    }
  }

  const nowTs = Date.now();
  const fixtureStates = demoConfig.demoRuntime?.botStates ?? {};
  let workingBotCount = 0;
  let attentionBotCount = 0;
  let scheduledBotCount = 0;

  const botSnapshots: BotRuntimeSnapshot[] = normalizedBots.map((bot) => {
    const fix = fixtureStates[bot.id];
    const state: ResidentState = fix?.state ?? 'idle';
    const stateLabel =
      fix?.stateLabel ??
      (state === 'working'
        ? '手头忙活中'
        : state === 'attention'
          ? '等主人拍板'
          : state === 'scheduled'
            ? '巡航待命中'
            : '风平浪静');

    if (state === 'working') workingBotCount++;
    else if (state === 'attention') attentionBotCount++;
    else if (state === 'scheduled') scheduledBotCount++;

    const activeItems: LiveWorkItem[] = fix?.activeItemTitle
      ? [
          {
            number: 1,
            title: fix.activeItemTitle,
            status: state === 'attention' ? 'waiting' : 'in_progress',
            updatedAt: nowTs,
            workerState: state === 'attention' ? 'waiting' : 'working',
            workerTitle: fix.activeItemTitle,
            workerAgent: 'orca-demo',
          },
        ]
      : [];

    const runningWorkers: BotRuntimeSnapshot['runningWorkers'] = fix?.activeItemTitle
      ? [
          {
            title: fix.activeItemTitle,
            agent: 'orca-demo',
            state: state === 'attention' ? 'waiting' : 'working',
          },
        ]
      : [];

    const automations: LiveAutomationInfo[] = fix?.automationName
      ? [
          {
            id: `demo-auto-${bot.id}`,
            name: fix.automationName,
            scheduleLabel: fix.automationSchedule ?? '每日 02:00',
            enabled: true,
            lastRunAt: nowTs - 3_600_000,
            nextRunAt: nowTs + 43_200_000,
          },
        ]
      : [];

    return {
      config: bot,
      soulTagline: fix?.soulTagline ?? 'Demo island resident · 示例小岛岛民',
      state,
      stateLabel,
      paused: false,
      chatCount: fix?.chatCount ?? 2,
      activeItems,
      runningWorkers,
      automations,
      activeWorkspaces: [],
      repos: [],
      recentNotes: [],
      provenance: provByBot.get(bot.id) ?? [],
      signalQuality: 'confirmed',
    };
  });

  const timelineDates = Array.from(new Set(bridges.map((b) => b.date))).sort((a, b) =>
    a.localeCompare(b)
  );

  return sanitizeSnapshot({
    generatedAt: nowTs,
    lastConfirmedAt: nowTs,
    sourceMode: 'demo',
    probeMode: 'demo-fixture',
    islandName: demoConfig.islandName ?? 'Orcamily Demo Island · 示例小岛',
    signalQuality: 'confirmed',
    activeBotCount: botSnapshots.length,
    workingBotCount,
    attentionBotCount,
    scheduledBotCount,
    totalMilestones: lineageNodes.length,
    unassignedCount: 0,
    activeWorkspaces: [],
    tags,
    boundaryCards,
    bots: botSnapshots,
    bridges,
    timelineDates,
  });
}

async function safeStatMeta(filePath: string): Promise<{ size: number; mtimeMs: number }> {
  try {
    const st = await fs.stat(filePath);
    if (!st.isFile()) return { size: 0, mtimeMs: 0 };
    return { size: st.size, mtimeMs: Math.floor(st.mtimeMs) };
  } catch {
    return { size: 0, mtimeMs: 0 };
  }
}

async function listBotMarkdownFiles(
  dirPath: string,
  baseDir: string,
  canonicalRoots: string[],
  depth = 0
): Promise<Array<{ fullPath: string; relPath: string; mtimeMs: number; sizeBytes: number }>> {
  if (depth > 2) return [];
  const results: Array<{ fullPath: string; relPath: string; mtimeMs: number; sizeBytes: number }> =
    [];
  try {
    const realDir = await fs.realpath(dirPath);
    if (!isPathWithinAllowedRoots(realDir, canonicalRoots)) return [];
    const entries = await fs.readdir(realDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dirPath, entry.name);
      const realEntry = await fs.realpath(full).catch(() => null);
      if (!realEntry || !isPathWithinAllowedRoots(realEntry, canonicalRoots)) continue;
      const st = await fs.stat(realEntry).catch(() => null);
      if (!st) continue;

      if (st.isDirectory()) {
        const sub = await listBotMarkdownFiles(full, baseDir, canonicalRoots, depth + 1);
        results.push(...sub);
      } else if (st.isFile() && /\.(md|yaml|json|ipynb)$/i.test(entry.name)) {
        results.push({
          fullPath: full,
          relPath: path.relative(baseDir, full).split(path.sep).join('/'),
          mtimeMs: Math.floor(st.mtimeMs),
          sizeBytes: st.size,
        });
      }
    }
  } catch {
    // ignore missing memory dir
  }
  results.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return results;
}

export function formatScheduleLabel(rawSchedule: string | null | undefined): string {
  if (!rawSchedule) return '按需触发';
  const s = rawSchedule.trim();

  const cronMatch = s.match(/^(\d{1,2})\s+(\d{1,2})\s+(\*|\d+)\s+(\*|\d+)\s+(\*|[0-7,]+)$/);
  if (cronMatch) {
    const [, min = '0', hour = '0', dom = '*', , dow = '*'] = cronMatch;
    const hhmm = `${hour.padStart(2, '0')}:${min.padStart(2, '0')}`;
    const dowNames: Record<string, string> = {
      '0': '日',
      '7': '日',
      '1': '一',
      '2': '二',
      '3': '三',
      '4': '四',
      '5': '五',
      '6': '六',
    };
    if (dow !== '*' && dowNames[dow]) {
      return `每周${dowNames[dow]} ${hhmm}`;
    }
    if (dom !== '*') {
      return `每月 ${dom} 日 ${hhmm}`;
    }
    return `每日 ${hhmm}`;
  }

  const byHour = s.match(/BYHOUR=(\d+)/i)?.[1];
  const byMin = s.match(/BYMINUTE=(\d+)/i)?.[1] ?? '00';
  const pad = (n: string) => n.padStart(2, '0');

  if (/FREQ=DAILY/i.test(s) && byHour) {
    return `每日 ${pad(byHour)}:${pad(byMin)}`;
  }
  if (/FREQ=HOURLY/i.test(s)) {
    return `每小时 :${pad(byMin)}`;
  }
  if (/FREQ=WEEKLY/i.test(s)) {
    const day = s.match(/BYDAY=([A-Z,]+)/i)?.[1] ?? '';
    return `每周 ${day} ${byHour ? `${pad(byHour)}:${pad(byMin)}` : ''}`.trim();
  }
  return truncateCodePoints(s, 26);
}

function sha256Short(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex').slice(0, 24);
}

function sourcePriority(id: string): number {
  if (id.startsWith('lineage-')) return 0;
  if (id.startsWith('ms-')) return 1;
  if (id.startsWith('arc-')) return 2;
  if (id.startsWith('mem-')) return 3;
  return 4;
}

function extractFileLineKeys(node: ProvenanceNode): string[] {
  return node.evidence
    .filter((e) => e.kind === 'file' && /:\d+$/.test(e.copyText))
    .map((e) => e.copyText);
}

function extractItemKeys(node: ProvenanceNode): string[] {
  return node.evidence
    .filter((e) => e.kind === 'item')
    .map((e) => e.copyText.toLowerCase());
}

/**
 * Aggregates duplicate representations of the same event (e.g. verified lineage handoff +
 * milestones entry + journal Item lines) into a single canonical ProvenanceNode while
 * merging their unique evidence refs and excerpts, then sorts newest-first.
 */
export function aggregateBotProvenanceEvents(rawList: ProvenanceNode[]): ProvenanceNode[] {
  const byPriority = [...rawList].sort((a, b) => {
    const pa = sourcePriority(a.id);
    const pb = sourcePriority(b.id);
    if (pa !== pb) return pa - pb;
    return b.date.localeCompare(a.date);
  });

  const canonical: ProvenanceNode[] = [];

  for (const candidate of byPriority) {
    const candFiles = new Set(extractFileLineKeys(candidate));
    const candItems = new Set(extractItemKeys(candidate));
    const candTitleNorm = candidate.title.replace(/\s+/g, '').slice(0, 12);

    const existing = canonical.find((canon) => {
      if (canon.id === candidate.id) return true;
      for (const fk of extractFileLineKeys(canon)) {
        if (candFiles.has(fk)) return true;
      }
      if (candItems.size > 0) {
        const canonItems = extractItemKeys(canon);
        const sharesItem = canonItems.some((ik) => candItems.has(ik));
        if (
          sharesItem &&
          (canon.date === candidate.date ||
            canon.id.startsWith('lineage-') ||
            candidate.id.startsWith('lineage-'))
        ) {
          return true;
        }
      }
      if (
        canon.date === candidate.date &&
        candTitleNorm.length >= 6 &&
        canon.title.replace(/\s+/g, '').slice(0, 12) === candTitleNorm
      ) {
        return true;
      }
      return false;
    });

    if (!existing) {
      canonical.push({
        ...candidate,
        evidence: [...candidate.evidence],
        excerpts: candidate.excerpts ? [...candidate.excerpts] : undefined,
      });
      continue;
    }

    const seenEv = new Set(existing.evidence.map((e) => `${e.kind}:${e.copyText}`));
    for (const ev of candidate.evidence) {
      const k = `${ev.kind}:${ev.copyText}`;
      if (!seenEv.has(k)) {
        seenEv.add(k);
        existing.evidence.push(ev);
      }
    }

    if (candidate.excerpts?.length) {
      const nextExcerpts = existing.excerpts ? [...existing.excerpts] : [];
      const seenEx = new Set(nextExcerpts.map((ex) => `${ex.filePath}:${ex.citedLine ?? ex.startLine}`));
      for (const ex of candidate.excerpts) {
        const k = `${ex.filePath}:${ex.citedLine ?? ex.startLine}`;
        if (!seenEx.has(k)) {
          seenEx.add(k);
          nextExcerpts.push(ex);
        }
      }
      existing.excerpts = nextExcerpts;
    }

    if (!existing.before && candidate.before) {
      existing.before = candidate.before;
      existing.beforeMeta = candidate.beforeMeta;
    }
    if (!existing.why && candidate.why) {
      existing.why = candidate.why;
      existing.whyMeta = candidate.whyMeta;
    }
    if (!existing.supersedes && candidate.supersedes) {
      existing.supersedes = candidate.supersedes;
    }
    if (!existing.historicalPredecessor && candidate.historicalPredecessor) {
      existing.historicalPredecessor = candidate.historicalPredecessor;
    }
  }

  canonical.sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return sourcePriority(a.id) - sourcePriority(b.id);
  });

  return canonical;
}

export function sanitizeDigest(digest: DiskProvenanceDigest): DiskProvenanceDigest {
  const soulByBot: Record<string, string> = {};
  for (const [k, v] of Object.entries(digest.soulByBot)) {
    soulByBot[k] = redactSecrets(v);
  }
  const provenanceByBot: Record<string, ProvenanceNode[]> = {};
  for (const [k, list] of Object.entries(digest.provenanceByBot)) {
    provenanceByBot[k] = list.map((n) => sanitizeProvenanceNode(n));
  }
  const notesByBot: Record<string, MemoryNoteSummary[]> = {};
  for (const [k, list] of Object.entries(digest.notesByBot)) {
    notesByBot[k] = list.map((n) => ({
      ...n,
      relativePath: redactSecrets(n.relativePath),
    }));
  }
  return toStrictJson({
    ...digest,
    truncatedFiles: digest.truncatedFiles?.map((f) => redactSecrets(f)),
    soulByBot,
    provenanceByBot,
    notesByBot,
    bridges: digest.bridges.map((b) => sanitizeLineageBridge(b)),
  });
}

export async function buildOrReuseDiskDigest(
  bots: BotConfig[],
  cached?: DiskProvenanceDigest | null,
  options: DigestBuildOptions = {}
): Promise<{ digest: DiskProvenanceDigest; changed: boolean }> {
  const homeDir = resolveHomeDir(options);
  const parserVersion = options.parserVersion ?? PARSER_VERSION;
  const milestonesPath = options.milestonesPath ? expandHomePath(options.milestonesPath, homeDir) : null;
  const indexPath = options.indexPath ? expandHomePath(options.indexPath, homeDir) : null;
  const rawHandoffs = options.lineageOverride ?? [];
  const retiredPredecessors = options.retiredPredecessors ?? [];

  const extraRoots = [...(options.extraAllowedRoots ?? [])];
  if (milestonesPath) extraRoots.push(path.dirname(milestonesPath));
  if (indexPath) extraRoots.push(path.dirname(indexPath));

  const canonicalRoots = await resolveAllowedReadRoots(bots, extraRoots, homeDir);

  const fpParts: string[] = [];
  fpParts.push(`ver:${parserVersion}`);
  fpParts.push(`msPath:${milestonesPath ?? ''}`);
  fpParts.push(`idxPath:${indexPath ?? ''}`);
  fpParts.push(`lineage:${sha256Short(JSON.stringify(rawHandoffs))}`);
  fpParts.push(`preds:${sha256Short(JSON.stringify(retiredPredecessors))}`);
  fpParts.push(
    `config:${sha256Short(
      JSON.stringify(
        bots.map((b) => ({
          id: b.id,
          name: b.name,
          botDir: b.botDir,
          boundRepos: b.boundRepos,
          aliases: b.aliases,
          tags: b.tags,
        }))
      )
    )}`
  );

  const sortedBots = [...bots].sort((a, b) => a.id.localeCompare(b.id));
  const [msStat, idxStat, botStatResults] = await Promise.all([
    milestonesPath ? safeStatMeta(milestonesPath) : Promise.resolve({ size: 0, mtimeMs: 0 }),
    indexPath ? safeStatMeta(indexPath) : Promise.resolve({ size: 0, mtimeMs: 0 }),
    Promise.all(
      sortedBots.map(async (bot) => {
        if (!bot.botDir) {
          return {
            botId: bot.id,
            soulStat: { size: 0, mtimeMs: 0 },
            memStat: { size: 0, mtimeMs: 0 },
            memDirFiles: [],
          };
        }
        const [soulStat, memStat, memDirFiles] = await Promise.all([
          safeStatMeta(path.join(bot.botDir, 'SOUL.md')),
          safeStatMeta(path.join(bot.botDir, 'MEMORY.md')),
          listBotMarkdownFiles(path.join(bot.botDir, 'memory'), bot.botDir, canonicalRoots),
        ]);
        return { botId: bot.id, soulStat, memStat, memDirFiles };
      })
    ),
  ]);
  fpParts.push(`ms:${msStat.size}:${msStat.mtimeMs}`);
  fpParts.push(`idx:${idxStat.size}:${idxStat.mtimeMs}`);

  const memoryFileListingByBot = new Map<
    string,
    Array<{ fullPath: string; relPath: string; mtimeMs: number; sizeBytes: number }>
  >();

  for (const { botId, soulStat, memStat, memDirFiles } of botStatResults) {
    memoryFileListingByBot.set(botId, memDirFiles);

    const filesDescriptor = memDirFiles
      .map((f) => `${f.relPath}:${f.sizeBytes}:${f.mtimeMs}`)
      .join(',');
    fpParts.push(
      `bot:${botId}:soul=${soulStat.size}@${soulStat.mtimeMs}:mem=${memStat.size}@${memStat.mtimeMs}:files=[${filesDescriptor}]`
    );
  }

  const fingerprint = `${parserVersion}|${sha256Short(fpParts.join('|'))}`;
  if (cached && cached.fingerprint === fingerprint) {
    return { digest: cached, changed: false };
  }

  const truncatedFiles: string[] = [];
  const readSafeText = async (fp: string): Promise<string> => {
    const res = await readBoundedSafeFile(fp, canonicalRoots, DEFAULT_MAX_READ_BYTES);
    if (!res) return '';
    if (res.truncated) {
      truncatedFiles.push(fp);
    }
    return res.content;
  };

  const botsById = new Map(bots.map((b) => [b.id, b]));

  let unassignedMilestoneCount = 0;
  const soulByBot: Record<string, string> = {};
  const notesByBot: Record<string, MemoryNoteSummary[]> = {};
  const perBotBucket = new Map<string, ProvenanceNode[]>();
  for (const bot of bots) {
    perBotBucket.set(bot.id, []);
  }

  const [milestonesMd, perBotReads] = await Promise.all([
    milestonesPath ? readSafeText(milestonesPath) : Promise.resolve(''),
    Promise.all(
      bots.map(async (bot) => {
        if (!bot.botDir) {
          return {
            bot,
            memPath: '',
            files: [],
            soulMd: '',
            memMd: '',
            fileContents: [],
          };
        }
        const memPath = path.join(bot.botDir, 'MEMORY.md');
        const files = memoryFileListingByBot.get(bot.id) ?? [];
        const [soulMd, memMd, fileContents] = await Promise.all([
          readSafeText(path.join(bot.botDir, 'SOUL.md')),
          readSafeText(memPath),
          Promise.all(
            files.map(async (f) => {
              const base = path.basename(f.fullPath);
              if (/^archive.*\.md$/i.test(base)) {
                return { kind: 'archive' as const, file: f, text: await readSafeText(f.fullPath) };
              }
              if (f.relPath.includes('journal/') && base.endsWith('.md')) {
                return { kind: 'journal' as const, file: f, text: await readSafeText(f.fullPath) };
              }
              return null;
            })
          ),
        ]);
        return { bot, memPath, files, soulMd, memMd, fileContents };
      })
    ),
  ]);

  const milestoneNodes =
    milestonesMd && milestonesPath
      ? parseMilestonesMarkdown(
          milestonesMd,
          milestonesPath,
          bots,
          retiredPredecessors,
          canonicalRoots
        )
      : [];

  for (const node of milestoneNodes) {
    if (node.botIds.length === 0) {
      unassignedMilestoneCount++;
      continue;
    }
    for (const bid of node.botIds) {
      perBotBucket.get(bid)?.push(node);
    }
  }

  const autoMentions: Array<{
    fromBotId: string;
    toBotId: string;
    date: string;
    filePath: string;
    lineNo: number;
    snippet: string;
    rawLine: string;
    relation: 'handoff' | 'collab';
  }> = [];

  for (const { bot, memPath, files, soulMd, memMd, fileContents } of perBotReads) {
    soulByBot[bot.id] = bot.isBareStarter
      ? 'Starter cabin · Add a SOUL.md to unlock a tailored courtyard · 新手小屋，写下 SOUL.md 解锁专属工坊'
      : extractSoulTagline(soulMd, READABLE_LIMIT);

    const { facts, decisionNodes, mentions } = memMd
      ? parseMemoryMarkdown(memMd, memPath, bot.id, bots, retiredPredecessors, canonicalRoots)
      : { facts: [], decisionNodes: [], mentions: [] };

    perBotBucket.get(bot.id)?.push(...decisionNodes);
    for (const m of mentions) {
      autoMentions.push({
        fromBotId: bot.id,
        toBotId: m.targetBotId,
        date: m.date,
        filePath: memPath,
        lineNo: m.lineNo,
        snippet: m.snippet,
        rawLine: m.rawLine,
        relation: m.relation,
      });
    }

    for (const entry of fileContents) {
      if (!entry) continue;
      if (entry.kind === 'archive') {
        const arcNodes = parseArchiveMarkdown(entry.text, entry.file.fullPath, bot.id, facts);
        perBotBucket.get(bot.id)?.push(...arcNodes);
      } else {
        const jrnNodes = parseJournalMarkdown(entry.text, entry.file.fullPath, bot.id);
        perBotBucket.get(bot.id)?.push(...jrnNodes);
      }
    }

    const sortedNotes = [...files]
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, 5)
      .map((f) => ({
        relativePath: redactSecrets(f.relPath),
        updatedDate: new Date(f.mtimeMs).toISOString().slice(0, 10),
        sizeBytes: f.sizeBytes,
      }));
    notesByBot[bot.id] = sortedNotes;
  }

  const { lineageNodes, bridges } = buildLineageAndBridges(rawHandoffs, autoMentions, botsById);

  const excerptLinesCache = new Map<string, string[] | null>();
  for (let i = 0; i < lineageNodes.length; i++) {
    const ln = lineageNodes[i]!;
    const excerpts = await verifyEvidenceExcerpts(
      ln.evidence,
      ln.rawRef,
      canonicalRoots,
      excerptLinesCache
    );
    ln.excerpts = excerpts;
    const matchingBridge = bridges.find((b) => b.provenanceNodeId === ln.id);
    if (matchingBridge) {
      matchingBridge.excerpts = excerpts;
    }
  }

  for (const ln of lineageNodes) {
    for (const bid of ln.botIds) {
      perBotBucket.get(bid)?.unshift(ln);
    }
  }

  const provenanceByBot: Record<string, ProvenanceNode[]> = {};
  const allDates = new Set<string>();

  for (const b of bridges) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(b.date)) allDates.add(b.date);
  }

  for (const bot of bots) {
    const rawList = perBotBucket.get(bot.id) ?? [];
    const aggregated = aggregateBotProvenanceEvents(rawList);
    for (const item of aggregated) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(item.date)) {
        allDates.add(item.date);
      }
    }
    provenanceByBot[bot.id] = aggregated;
  }

  const timelineDates = Array.from(allDates).sort((a, b) => a.localeCompare(b));

  const cleanDigest = sanitizeDigest({
    fingerprint,
    totalMilestones: milestoneNodes.length,
    unassignedMilestoneCount,
    truncatedFiles: truncatedFiles.length > 0 ? truncatedFiles : undefined,
    soulByBot,
    provenanceByBot,
    notesByBot,
    bridges,
    timelineDates,
  });

  return {
    changed: true,
    digest: cleanDigest,
  };
}

function normalizePathClean(p: string): string {
  return path.resolve(p).replace(/\/+$/, '');
}

export function isSameOrSubpath(targetPath: string, rootPath: string): boolean {
  if (!targetPath || !rootPath) return false;
  const normTarget = normalizePathClean(targetPath);
  const normRoot = normalizePathClean(rootPath);
  return normTarget === normRoot || normTarget.startsWith(`${normRoot}${path.sep}`);
}

function computeBotWorkspaceRoots(bot: BotConfig): string[] {
  const roots = new Set<string>();
  if (bot.botDir) {
    roots.add(normalizePathClean(bot.botDir));
  }
  for (const repoPath of bot.boundRepos) {
    if (!repoPath) continue;
    const normRepo = normalizePathClean(repoPath);
    roots.add(normRepo);

    // If boundRepo is an Orca worktree like `<home>/orca/workspaces/<slug>/<branch>`,
    // allow sibling worktrees under `<home>/orca/workspaces/<slug>`,
    // NEVER matching `<home>/orca/workspaces/<slug>-other`!
    const parts = normRepo.split(path.sep);
    const wsIdx = parts.lastIndexOf('workspaces');
    if (wsIdx > 0 && parts[wsIdx - 1] === 'orca' && wsIdx + 1 < parts.length) {
      const projectWorktreesRoot = parts.slice(0, wsIdx + 2).join(path.sep);
      if (projectWorktreesRoot) roots.add(projectWorktreesRoot);
    } else if (parts.includes('project')) {
      const projIdx = parts.lastIndexOf('project');
      const slug = parts[projIdx + 1];
      const homeRoot = parts.slice(0, projIdx).join(path.sep);
      if (slug && homeRoot) {
        roots.add(path.join(homeRoot, 'orca', 'workspaces', slug));
      }
    }
  }
  return Array.from(roots);
}

/**
 * Matches a host workspace to an active bot strictly via normalized directory boundaries
 * (eliminating prefix/substring collisions such as `proj-notes` matching `proj`).
 */
export function matchWorkspaceToBotId(
  ws: Pick<HostLiveWorkspaceInput, 'path'>,
  bots: BotConfig[]
): string | null {
  if (!ws.path) return null;
  for (const bot of bots) {
    const roots = computeBotWorkspaceRoots(bot);
    if (roots.some((root) => isSameOrSubpath(ws.path, root))) {
      return bot.id;
    }
  }
  return null;
}

const GIT_PROBE_TTL_MS = 10_000;
const cachedGitProbes = new Map<string, { at: number; value: RepoTerritoryStatus | null }>();

export function clearGitProbeCache(): void {
  cachedGitProbes.clear();
}

async function probeGitRepo(
  repoPath: string,
  forceRefresh = false
): Promise<RepoTerritoryStatus | null> {
  const now = Date.now();
  if (!forceRefresh) {
    const cached = cachedGitProbes.get(repoPath);
    if (cached && now - cached.at < GIT_PROBE_TTL_MS) {
      return cached.value;
    }
  }

  try {
    await fs.access(repoPath);
  } catch {
    cachedGitProbes.set(repoPath, { at: now, value: null });
    return null;
  }

  try {
    const [branchRes, statusRes, logRes] = await Promise.all([
      execFileAsync('git', ['-C', repoPath, 'rev-parse', '--abbrev-ref', 'HEAD'], {
        timeout: 1800,
      }),
      execFileAsync('git', ['-C', repoPath, 'status', '--porcelain'], {
        timeout: 1800,
      }),
      execFileAsync('git', ['-C', repoPath, 'log', '-n', '5', '--format=%h|%cs|%s'], {
        timeout: 1800,
      }),
    ]);

    const branch = redactSecrets(branchRes.stdout.trim() || 'HEAD');
    const dirtyLines = statusRes.stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const commits: RepoCommitSummary[] = logRes.stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => {
        const [sha = '', date = '', ...rest] = line.split('|');
        return {
          sha: sha.trim(),
          date: date.trim(),
          subject: truncateCodePoints(redactSecrets(rest.join('|').trim()), READABLE_LIMIT),
        };
      });

    const result: RepoTerritoryStatus = {
      repoName: redactSecrets(path.basename(repoPath)),
      repoPath: redactSecrets(repoPath),
      branch,
      dirtyCount: dirtyLines.length,
      commits,
    };
    cachedGitProbes.set(repoPath, { at: now, value: result });
    return result;
  } catch {
    cachedGitProbes.set(repoPath, { at: now, value: null });
    return null;
  }
}

export interface CliLiveBundle {
  ok: boolean;
  partialErrors: string[];
  failedBotItemQueries: Set<string>;
  botsMeta: Map<string, { paused: boolean; chatCount: number }>;
  itemsByBotName: Map<string, LiveWorkItem[]>;
  automationsByBotOrId: Array<{
    id: string;
    name: string;
    botId?: string;
    workspaceId?: string;
    prompt: string;
    rrule: string | null;
    enabled: boolean;
    lastRunAt: number | null;
    nextRunAt: number | null;
  }>;
}

let cachedCliBundle: { at: number; data: CliLiveBundle } | null = null;

export function clearCliLiveCache(): void {
  cachedCliBundle = null;
}

function resolveOrcaExecutable(): string {
  if (process.env.ORCA_CLI_COMMAND) return process.env.ORCA_CLI_COMMAND;
  return '/Applications/Orca.app/Contents/Resources/bin/orca';
}

const defaultCliRunner: CliExecRunner = async (cmd, args, opts) => {
  return execFileAsync(cmd, args, opts);
};

async function probeOrcaCliLive(
  bots: BotConfig[],
  forceRefresh = false,
  runner: CliExecRunner = defaultCliRunner
): Promise<CliLiveBundle> {
  const now = Date.now();
  const usingCustomRunner = runner !== defaultCliRunner;
  if (!forceRefresh && !usingCustomRunner && cachedCliBundle && now - cachedCliBundle.at < 10_000) {
    return cachedCliBundle.data;
  }

  const orcaBin = resolveOrcaExecutable();
  const botsMeta = new Map<string, { paused: boolean; chatCount: number }>();
  const itemsByBotName = new Map<string, LiveWorkItem[]>();
  const automationsByBotOrId: CliLiveBundle['automationsByBotOrId'] = [];
  const partialErrors: string[] = [];
  const failedBotItemQueries = new Set<string>();

  try {
    const [botListRes, autoRes] = await Promise.all([
      runner(orcaBin, ['bot', 'list', '--json'], { timeout: 3500 }),
      runner(orcaBin, ['automations', 'list', '--json'], { timeout: 3500 }).catch(() => {
        partialErrors.push('定时巡航列表（orca automations list）读取超时或失败');
        return null;
      }),
    ]);

    const botListJson = JSON.parse(botListRes.stdout);
    if (botListJson?.ok && Array.isArray(botListJson.result?.bots)) {
      for (const b of botListJson.result.bots) {
        botsMeta.set(String(b.id), {
          paused: Boolean(b.paused),
          chatCount: Number(b.chats?.count ?? 0),
        });
      }
    }

    if (autoRes?.stdout) {
      try {
        const autoJson = JSON.parse(autoRes.stdout);
        const specs = autoJson?.result?.automations ?? autoJson?.result?.specs;
        if (Array.isArray(specs)) {
          for (const sp of specs) {
            automationsByBotOrId.push({
              id: String(sp.id ?? ''),
              name: redactSecrets(String(sp.name ?? '定时任务')),
              botId: sp.bot?.botId
                ? String(sp.bot.botId)
                : sp.botId
                  ? String(sp.botId)
                  : undefined,
              workspaceId: sp.workspaceId ? String(sp.workspaceId) : undefined,
              prompt: redactSecrets(String(sp.prompt ?? '')),
              rrule: sp.rrule ? String(sp.rrule) : sp.schedule ? String(sp.schedule) : null,
              enabled: Boolean(sp.enabled),
              lastRunAt: typeof sp.lastRunAt === 'number' ? sp.lastRunAt : null,
              nextRunAt: typeof sp.nextRunAt === 'number' ? sp.nextRunAt : null,
            });
          }
        }
      } catch {
        partialErrors.push('定时巡航 JSON 解析失败');
      }
    }

    await Promise.all(
      bots.map(async (bot) => {
        try {
          const itemRes = await runner(
            orcaBin,
            ['bot', 'item', 'list', '--bot', bot.name, '--limit', '100', '--json'],
            { timeout: 3000 }
          );
          const itemJson = JSON.parse(itemRes.stdout);
          const rawItems = itemJson?.result?.items;
          if (!Array.isArray(rawItems)) throw new Error('Missing item list');
          if (itemJson.result.nextCursor || itemJson.result.cursor || itemJson.result.hasMore) {
            partialErrors.push(`${bot.name} · Partial item list / 事项未读全`);
          }

          const parsedItems: LiveWorkItem[] = rawItems
            .filter((it: Record<string, unknown>) => {
              const st = String(it.status ?? 'open').toLowerCase();
              return st !== 'closed' && st !== 'done' && st !== 'cancelled' && st !== 'archived';
            })
            .map((it: Record<string, unknown>) => {
              const links = Array.isArray(it.links)
                ? (it.links as Array<Record<string, unknown>>)
                : [];
              const activeLink =
                links.find((l) => needsAttention(String(l.state))) ??
                links.find((l) => l.state === 'working') ??
                links[0];
              // Keep only the user's question, never links, chat logs, attachments or tokens.
              const q = it.question as { text?: unknown; gist?: unknown; decisions?: unknown } | string | null;
              const readText = (v: unknown) => typeof v === 'string' && v.trim()
                ? truncateCodePoints(redactSecrets(v), READABLE_LIMIT) : undefined;
              const choices = typeof q === 'object' && Array.isArray(q?.decisions)
                ? q.decisions.map(choice => readText(choice?.question)).filter(Boolean) : [];
              return {
                number: Number(it.number ?? 0),
                decision: readText(choices.join('\n')),
                question: typeof q === 'string' ? readText(q) : readText(q?.text) ?? readText(q?.gist),
                description: readText(it.description),
                title: truncateCodePoints(redactSecrets(String(it.title ?? '')), READABLE_LIMIT),
                status: String(it.status ?? 'open'),
                updatedAt: Number(it.updatedAt ?? now),
                workerState: activeLink?.state ? String(activeLink.state) : undefined,
                workerTitle: activeLink?.title
                  ? truncateCodePoints(redactSecrets(String(activeLink.title)), READABLE_LIMIT)
                  : undefined,
                workerAgent: activeLink?.agent ? redactSecrets(String(activeLink.agent)) : undefined,
              };
            });
          itemsByBotName.set(bot.name, parsedItems);
        } catch {
          failedBotItemQueries.add(bot.id);
          partialErrors.push(`${bot.name} 事项列表探测未响应`);
        }
      })
    );

    const bundle: CliLiveBundle = {
      ok: true,
      partialErrors,
      failedBotItemQueries,
      botsMeta,
      itemsByBotName,
      automationsByBotOrId,
    };
    if (!usingCustomRunner) {
      cachedCliBundle = { at: now, data: bundle };
    }
    return bundle;
  } catch {
    return {
      ok: false,
      partialErrors: ['Orca CLI 实时状态采集不可用'],
      failedBotItemQueries,
      botsMeta,
      itemsByBotName,
      automationsByBotOrId,
    };
  }
}

export interface DeriveResidentStateOptions {
  paused?: boolean;
  signalQuality?: SignalQuality;
}

export function deriveResidentState(
  activeItems: LiveWorkItem[],
  runningWorkers: BotRuntimeSnapshot['runningWorkers'],
  automations: LiveAutomationInfo[],
  options: DeriveResidentStateOptions = {}
): { state: ResidentState; stateLabel: string } {
  const paused = Boolean(options.paused);
  const signalQuality = options.signalQuality ?? 'confirmed';

  const hasAttentionItem = activeItems.some((it) => needsAttention(it.status) || needsAttention(it.workerState));
  const hasAttentionWorker = runningWorkers.some((w) => needsAttention(w.state));
  if (hasAttentionItem || hasAttentionWorker) {
    return {
      state: 'attention',
      stateLabel: paused ? '已暂停 · 等拍板' : '等主人拍板',
    };
  }

  const hasWorkingItem = activeItems.some(
    (it) => /in[-_]progress|working/i.test(it.status) || it.workerState === 'working'
  );
  const hasWorkingAgent = runningWorkers.some((w) => w.state === 'working');
  if (hasWorkingItem || hasWorkingAgent) {
    return {
      state: 'working',
      stateLabel: paused ? '收尾忙活中（已暂停）' : '手头忙活中',
    };
  }

  if (paused) {
    return { state: 'idle', stateLabel: '已暂停接活' };
  }

  if (automations.some((a) => a.enabled)) {
    return { state: 'scheduled', stateLabel: '巡航待命中' };
  }

  if (signalQuality === 'unavailable') {
    return { state: 'idle', stateLabel: '实时信号暂不可用' };
  }

  return { state: 'idle', stateLabel: '风平浪静' };
}

function formatClockTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

interface ResolvedConfigBundle {
  sourceMode: IslandSourceMode;
  islandName: string;
  bots: BotConfig[];
  tags: TagMeta[];
  boundaryCards: BoundaryCardConfig[];
  lineageHandoffs: RawLineageHandoff[];
  milestonesPath: string | null;
  indexPath: string | null;
  retiredPredecessors: RetiredPredecessorConfig[];
  extraAllowedRoots: string[];
  configWarnings: string[];
}

async function readConfinedTextFile(
  filePath: string,
  canonicalRoots: string[],
  label: string,
  configWarnings: string[]
): Promise<string | null> {
  try {
    await fs.lstat(filePath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    configWarnings.push(
      `Unable to access ${label} ${redactSecrets(filePath)}: ${redactSecrets(String(err))}`
    );
    return null;
  }
  const res = await readBoundedSafeFile(filePath, canonicalRoots, DEFAULT_MAX_READ_BYTES);
  if (!res) {
    configWarnings.push(
      `Refused to read unconfined or non-regular ${label} ${redactSecrets(filePath)}`
    );
    return null;
  }
  if (res.truncated) {
    configWarnings.push(
      `Ignored ${label} ${redactSecrets(filePath)}: size ${res.sizeBytes} exceeds 192 KiB limit`
    );
    return null;
  }
  return res.content;
}

async function readOptionalLineageFile(
  lineageFilePath: string,
  canonicalRoots: string[],
  configWarnings: string[]
): Promise<RawLineageHandoff[]> {
  const raw = await readConfinedTextFile(lineageFilePath, canonicalRoots, 'lineage file', configWarnings);
  if (raw === null) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed as RawLineageHandoff[];
    if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { handoffs?: unknown }).handoffs)) {
      return (parsed as { handoffs: RawLineageHandoff[] }).handoffs;
    }
    configWarnings.push(
      `Invalid lineage file format at ${redactSecrets(lineageFilePath)}; expected array or { handoffs: [] }`
    );
    return [];
  } catch (err) {
    configWarnings.push(
      `Failed to parse lineage file ${redactSecrets(lineageFilePath)}: ${redactSecrets(String(err))}`
    );
    return [];
  }
}

async function discoverBotsFromDisk(
  botsRootDir: string,
  homeDir: string,
  hostInputs?: HostLiveInputs
): Promise<{
  bots: BotConfig[];
  boundaryCards: BoundaryCardConfig[];
}> {
  let entries: Array<{ name: string; isDirectory: () => boolean }>;
  try {
    entries = await fs.readdir(botsRootDir, { withFileTypes: true });
  } catch {
    return { bots: [], boundaryCards: [] };
  }

  const candidateDirs = entries
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b));

  if (candidateDirs.length === 0) {
    return { bots: [], boundaryCards: [] };
  }

  const canonicalRoots = await resolveAllowedReadRoots([], [botsRootDir], homeDir);
  const hostWorkspaces = hostInputs?.workspaces ?? [];
  const hostAutomations = hostInputs?.automations ?? [];

  interface DiscoveredRaw {
    id: string;
    orcaBotId: string;
    name: string;
    botDir: string;
    soulMd: string;
    memoryMd: string;
    boundRepos: string[];
    archetype: BotArchetype;
    isBareStarter: boolean;
    keywords: string[];
    soulTagline: string;
  }

  const discovered: DiscoveredRaw[] = [];

  for (const dirName of candidateDirs) {
    const botDir = path.join(botsRootDir, dirName);
    const [botJsonRes, soulRes, memRes, agentsStat] = await Promise.all([
      readBoundedSafeFile(path.join(botDir, 'bot.json'), canonicalRoots, 32_768),
      readBoundedSafeFile(path.join(botDir, 'SOUL.md'), canonicalRoots, 32_768),
      readBoundedSafeFile(path.join(botDir, 'MEMORY.md'), canonicalRoots, 65_536),
      safeStatMeta(path.join(botDir, 'AGENTS.md')),
    ]);

    // Only treat directory as an Orca bot if it has at least one recognizable bot file
    const hasMarker =
      Boolean(botJsonRes) || Boolean(soulRes) || Boolean(memRes) || agentsStat.size > 0;
    if (!hasMarker) continue;

    let orcaBotId = dirName;
    let displayName = dirName;
    const boundRepos = new Set<string>();

    if (botJsonRes?.content) {
      try {
        const parsed = JSON.parse(botJsonRes.content) as Record<string, unknown>;
        if (typeof parsed.id === 'string' && parsed.id.trim()) {
          orcaBotId = parsed.id.trim();
        }
        if (typeof parsed.name === 'string' && parsed.name.trim()) {
          displayName = parsed.name.trim();
        }
        if (Array.isArray(parsed.boundRepos)) {
          for (const r of parsed.boundRepos) {
            if (typeof r === 'string' && r.trim()) {
              boundRepos.add(expandHomePath(r.trim(), homeDir));
            }
          }
        }
      } catch {
        // ignore malformed bot.json
      }
    }

    // Match host workspaces that belong to this bot directory or share its slug
    for (const ws of hostWorkspaces) {
      if (!ws.path) continue;
      if (isSameOrSubpath(ws.path, botDir)) {
        continue;
      }
      const wsBase = path.basename(ws.path).toLowerCase();
      if (wsBase === dirName.toLowerCase() && dirName !== 'bot') {
        boundRepos.add(ws.path);
      }
    }

    const hasAutomations = hostAutomations.some(
      (a) =>
        a.enabled &&
        (a.botId === orcaBotId ||
          a.botId === dirName ||
          (a.workspaceId !== null &&
            hostWorkspaces.some((w) => w.id === a.workspaceId && isSameOrSubpath(w.path, botDir))))
    );

    const soulMd = soulRes?.content ?? '';
    const memoryMd = memRes?.content ?? '';
    const classified = classifyBotArchetype({
      id: dirName,
      name: displayName,
      soulMd,
      memoryMd,
      boundRepos: Array.from(boundRepos),
      hasAutomations,
    });

    discovered.push({
      id: dirName,
      orcaBotId,
      name: displayName,
      botDir,
      soulMd,
      memoryMd,
      boundRepos: Array.from(boundRepos),
      archetype: classified.archetype,
      isBareStarter: classified.isBareStarter,
      keywords: classified.matchedKeywords,
      soulTagline: classified.isBareStarter
        ? 'Starter cabin · Add a SOUL.md to unlock a tailored courtyard · 新手小屋，写下 SOUL.md 解锁专属工坊'
        : extractSoulTagline(soulMd),
    });
  }

  // Place a non-bare general hub (or first bot) in slot 0 (central plaza)
  const hubIdx = discovered.findIndex((d) => d.archetype === 'general' && !d.isBareStarter);
  if (hubIdx > 0) {
    const [hub] = discovered.splice(hubIdx, 1);
    discovered.unshift(hub!);
  }

  const slots = computeCourtyardSlots(discovered.length);
  const archCounter: Record<BotArchetype, number> = {
    engineering: 0,
    content: 0,
    media: 0,
    ops: 0,
    general: 0,
  };

  const bots: BotConfig[] = [];
  const metaForBoundary: Array<{ config: BotConfig; keywords: string[]; soulTagline: string }> = [];

  for (let i = 0; i < discovered.length; i++) {
    const d = discovered[i]!;
    const slot = slots[i]!;
    const vis = ARCHETYPE_VISUALS[d.archetype];
    const variantIdx = archCounter[d.archetype]++;

    const building: BuildingArchetype = d.isBareStarter
      ? 'warm-paw-cabin'
      : vis.buildings[variantIdx % vis.buildings.length]!;
    const propPick = vis.props[variantIdx % vis.props.length]!;
    const courtyardName = d.isBareStarter
      ? 'Starter Cabin · 新手小屋'
      : vis.courtyardPrefix;

    const avatarInfo = await resolveBotAvatar(
      d.botDir,
      null,
      canonicalRoots,
      d.name,
      d.archetype,
      homeDir
    );

    const botCfg: BotConfig = {
      id: d.id,
      orcaBotId: d.orcaBotId,
      name: d.name,
      courtyardName,
      district: slot.district,
      districtLabel: slot.districtLabel,
      position: slot.position,
      facingAngle: slot.facingAngle,
      tags: [vis.tagId],
      archetype: d.archetype,
      isBareStarter: d.isBareStarter,
      avatar: avatarInfo.avatar,
      avatarDataUri: avatarInfo.avatarDataUri,
      prop: propPick.kind,
      propLabel: propPick.label,
      building,
      botDir: d.botDir,
      boundRepos: d.boundRepos,
      aliases: Array.from(new Set([d.name, d.id])),
    };

    bots.push(botCfg);
    metaForBoundary.push({
      config: botCfg,
      keywords: d.keywords,
      soulTagline: d.soulTagline,
    });
  }

  const boundaryCards = suggestAutoBoundaryCards(metaForBoundary);
  return { bots, boundaryCards };
}

/**
 * Resolves the active island configuration across 3 tiers:
 * - Tier 1 (`custom`): `~/.orca/orcamily.json` (+ optional `orcamily-lineage.json`).
 *   Validates strictly; on invalid JSON or schema error, logs diagnostic warnings and
 *   falls back cleanly to Tier 2 (`auto`).
 * - Tier 2 (`auto`): zero-config discovery scanning `~/.orca/bots` + host inputs.
 * - Tier 3 (`demo`): handled upfront in `collectIslandSnapshot` when `mode === 'demo'`.
 */
async function resolveLiveConfig(options: CollectorOptions): Promise<ResolvedConfigBundle> {
  const homeDir = resolveHomeDir(options);
  const configPath = options.configPath
    ? expandHomePath(options.configPath, homeDir)
    : path.join(homeDir, '.orca', 'orcamily.json');
  const botsRootDir = options.botsRootDir
    ? expandHomePath(options.botsRootDir, homeDir)
    : path.join(homeDir, '.orca', 'bots');
  const defaultLineagePath = options.lineagePath
    ? expandHomePath(options.lineagePath, homeDir)
    : path.join(homeDir, '.orca', 'orcamily-lineage.json');

  const configWarnings: string[] = [];

  // Allow unit tests to inject explicit botsOverride cleanly without touching ~/.orca/
  if (options.digestOptions?.botsOverride) {
    return {
      sourceMode: 'custom',
      islandName: 'Orcamily',
      bots: options.digestOptions.botsOverride,
      tags: DEFAULT_ARCHETYPE_TAGS,
      boundaryCards: [],
      lineageHandoffs: options.digestOptions.lineageOverride ?? [],
      milestonesPath: options.digestOptions.milestonesPath ?? null,
      indexPath: options.digestOptions.indexPath ?? null,
      retiredPredecessors: options.digestOptions.retiredPredecessors ?? [],
      extraAllowedRoots: options.digestOptions.extraAllowedRoots ?? [],
      configWarnings,
    };
  }

  const configRoots = Array.from(
    new Set(
      await Promise.all(
        [path.join(homeDir, '.orca'), path.dirname(configPath)].map((dir) =>
          fs.realpath(dir).then(
            (r) => r.replace(/\/+$/, ''),
            () => path.resolve(dir).replace(/\/+$/, '')
          )
        )
      )
    )
  );
  const rawConfigText = await readConfinedTextFile(
    configPath,
    configRoots,
    'config',
    configWarnings
  );

  if (rawConfigText !== null) {
    let parsed: unknown;
    let jsonOk = false;
    try {
      parsed = JSON.parse(rawConfigText);
      jsonOk = true;
    } catch (err) {
      configWarnings.push(
        `Invalid JSON in ${redactSecrets(configPath)}: ${redactSecrets(String(err))}; falling back to auto discovery.`
      );
    }

    if (jsonOk) {
      const validation = validateOrcamilyConfig(parsed);
      if (!validation.ok || !validation.config) {
        configWarnings.push(
          `Schema validation failed for ${redactSecrets(configPath)} (${validation.errors.slice(0, 3).join('; ')}); falling back to auto discovery.`
        );
      } else {
        const cfg = validation.config;
        const rawBots = cfg.bots ?? [];
        const slots = computeCourtyardSlots(rawBots.length);

        const extraRoots = (cfg.allowedRoots ?? []).map((r) => expandHomePath(r, homeDir));
        const milestonesPath =
          options.digestOptions?.milestonesPath !== undefined
            ? options.digestOptions.milestonesPath
            : cfg.milestonesPath
              ? expandHomePath(cfg.milestonesPath, homeDir)
              : null;
        const indexPath =
          options.digestOptions?.indexPath !== undefined
            ? options.digestOptions.indexPath
            : cfg.indexPath
              ? expandHomePath(cfg.indexPath, homeDir)
              : null;
        if (milestonesPath) extraRoots.push(path.dirname(milestonesPath));
        if (indexPath) extraRoots.push(path.dirname(indexPath));
        if (options.hostInputs?.workspaces) {
          for (const ws of options.hostInputs.workspaces) {
            if (ws.path) extraRoots.push(ws.path);
          }
        }

        const provisionalBots: BotConfig[] = rawBots.map((entry, idx) => {
          const archetype: BotArchetype = entry.archetype ?? 'general';
          const vis = ARCHETYPE_VISUALS[archetype];
          const slot = slots[idx]!;
          const propPick = vis.props[idx % vis.props.length]!;
          const botDir = entry.botDir
            ? expandHomePath(entry.botDir, homeDir)
            : path.join(botsRootDir, entry.id);
          const boundRepos = (entry.boundRepos ?? []).map((r) => expandHomePath(r, homeDir));
          return {
            id: entry.id,
            orcaBotId: entry.orcaBotId ?? entry.id,
            name: entry.name,
            courtyardName: entry.courtyardName ?? vis.courtyardPrefix,
            district: entry.district ?? slot.district,
            districtLabel: entry.districtLabel ?? slot.districtLabel,
            position: entry.position ?? slot.position,
            facingAngle: entry.facingAngle ?? slot.facingAngle,
            tags: entry.tags && entry.tags.length > 0 ? entry.tags : [vis.tagId],
            archetype,
            isBareStarter: Boolean(entry.isBareStarter),
            avatar: '',
            avatarDataUri: null,
            prop: entry.prop ?? propPick.kind,
            propLabel: entry.propLabel ?? propPick.label,
            building: entry.building ?? vis.buildings[idx % vis.buildings.length]!,
            botDir,
            boundRepos,
            aliases: entry.aliases ?? [entry.name, entry.id],
          };
        });

        const canonicalRoots = await resolveAllowedReadRoots(
          provisionalBots,
          extraRoots,
          homeDir
        );

        const hydratedBots = await Promise.all(
          provisionalBots.map(async (b, idx) => {
            const rawAvatar = rawBots[idx]?.avatar;
            const avatarInfo = await resolveBotAvatar(
              b.botDir,
              rawAvatar,
              canonicalRoots,
              b.name,
              b.archetype ?? 'general',
              homeDir
            );
            return {
              ...b,
              avatar: avatarInfo.avatar,
              avatarDataUri: avatarInfo.avatarDataUri,
            };
          })
        );

        const lineagePath =
          cfg.lineagePath === null
            ? null
            : cfg.lineagePath
              ? expandHomePath(cfg.lineagePath, homeDir)
              : defaultLineagePath;

        const lineageRoots = await resolveAllowedReadRoots(
          provisionalBots,
          [
            ...extraRoots,
            path.dirname(defaultLineagePath),
            ...(options.digestOptions?.extraAllowedRoots ?? []),
          ],
          homeDir
        );

        const lineageHandoffs =
          options.digestOptions?.lineageOverride ??
          (lineagePath
            ? await readOptionalLineageFile(lineagePath, lineageRoots, configWarnings)
            : []);

        return {
          sourceMode: 'custom',
          islandName: cfg.islandName ?? 'Orcamily',
          bots: hydratedBots,
          tags: cfg.tags && cfg.tags.length > 0 ? cfg.tags : DEFAULT_ARCHETYPE_TAGS,
          boundaryCards: cfg.boundaryCards ?? [],
          lineageHandoffs,
          milestonesPath,
          indexPath,
          retiredPredecessors:
            options.digestOptions?.retiredPredecessors ?? cfg.retiredPredecessors ?? [],
          extraAllowedRoots: extraRoots,
          configWarnings,
        };
      }
    }
  }

  // Tier 2: Zero-config auto discovery from ~/.orca/bots
  const discovered = await discoverBotsFromDisk(botsRootDir, homeDir, options.hostInputs);
  const hostWorkspaceRoots = (options.hostInputs?.workspaces ?? [])
    .map((w) => w.path)
    .filter(Boolean);

  return {
    sourceMode: 'auto',
    islandName: 'Orcamily',
    bots: discovered.bots,
    tags: DEFAULT_ARCHETYPE_TAGS,
    boundaryCards: discovered.boundaryCards,
    lineageHandoffs: options.digestOptions?.lineageOverride ?? [],
    milestonesPath: options.digestOptions?.milestonesPath ?? null,
    indexPath: options.digestOptions?.indexPath ?? null,
    retiredPredecessors: options.digestOptions?.retiredPredecessors ?? [],
    extraAllowedRoots: [botsRootDir, ...hostWorkspaceRoots, ...(options.digestOptions?.extraAllowedRoots ?? [])],
    configWarnings,
  };
}

export async function collectIslandSnapshot(
  options: CollectorOptions = {}
): Promise<IslandSnapshot> {
  // Tier 3: Demo mode (instant neutral bilingual 5-bot showcase)
  if (options.mode === 'demo') {
    return buildDemoIslandSnapshot(options.demoConfigOverride);
  }

  const homeDir = resolveHomeDir(options);
  const resolved = await resolveLiveConfig(options);
  const { bots, tags, boundaryCards, sourceMode, configWarnings } = resolved;

  const mergedDigestOpts: DigestBuildOptions = {
    ...options.digestOptions,
    homeDir,
    milestonesPath: resolved.milestonesPath,
    indexPath: resolved.indexPath,
    lineageOverride: resolved.lineageHandoffs,
    retiredPredecessors: resolved.retiredPredecessors,
    extraAllowedRoots: Array.from(
      new Set([...resolved.extraAllowedRoots, ...(options.digestOptions?.extraAllowedRoots ?? [])])
    ),
  };

  const { digest, changed } = await buildOrReuseDiskDigest(
    bots,
    options.cachedDigest,
    mergedDigestOpts
  );
  if (changed && options.onSaveDigest) {
    await options.onSaveDigest(digest).catch(() => undefined);
  }

  const enableGit = options.enableGitProbe !== false;
  const enableCli = options.enableCliProbe !== false;

  const [cliBundle, repoEntries] = await Promise.all([
    enableCli
      ? probeOrcaCliLive(bots, Boolean(options.forceRefresh), options.cliRunner)
      : Promise.resolve<CliLiveBundle>({
          ok: false,
          partialErrors: [],
          failedBotItemQueries: new Set(),
          botsMeta: new Map(),
          itemsByBotName: new Map(),
          automationsByBotOrId: [],
        }),
    enableGit
      ? Promise.all(
          bots.map(async (bot) => {
            const probed = await Promise.all(
              bot.boundRepos.map((candidate) =>
                probeGitRepo(candidate, Boolean(options.forceRefresh))
              )
            );
            const found: RepoTerritoryStatus[] = [];
            const seenNames = new Set<string>();
            for (const status of probed) {
              if (status && !seenNames.has(status.repoName)) {
                seenNames.add(status.repoName);
                found.push(status);
              }
            }
            return [bot.id, found] as const;
          })
        )
      : Promise.resolve(bots.map((bot) => [bot.id, [] as RepoTerritoryStatus[]] as const)),
  ]);

  const reposByBot = new Map<string, RepoTerritoryStatus[]>(repoEntries);
  const hostInputs = options.hostInputs;
  const hostFailedCalls = hostInputs?.failedCalls ?? [];
  const hasHostLivePayload = Boolean(
    hostInputs &&
      (Array.isArray(hostInputs.workspaces) ||
        Array.isArray(hostInputs.automations) ||
        Array.isArray(hostInputs.focusedAgents))
  );

  const globalWarnings: string[] = [...configWarnings];
  if (digest.truncatedFiles?.length) {
    globalWarnings.push(`有 ${digest.truncatedFiles.length} 份大体积档案按 192 KiB 整行边界截断读取`);
  }

  let overallQuality: SignalQuality;
  if (enableCli) {
    if (cliBundle.ok) {
      if (cliBundle.partialErrors.length > 0 || hostFailedCalls.length > 0) {
        overallQuality = 'partial';
        globalWarnings.push(...cliBundle.partialErrors);
        if (hostFailedCalls.length > 0) {
          globalWarnings.push(`宿主接口部分未响应（${hostFailedCalls.join(', ')}）`);
        }
      } else {
        overallQuality = 'confirmed';
      }
    } else if (hasHostLivePayload && hostFailedCalls.length < 3) {
      overallQuality = 'partial';
      globalWarnings.push('Orca CLI 探测暂不可用，当前仅依据宿主工作区与磁盘档案呈现');
      if (hostFailedCalls.length > 0) {
        globalWarnings.push(`宿主接口部分未响应（${hostFailedCalls.join(', ')}）`);
      }
    } else {
      overallQuality = 'unavailable';
      globalWarnings.push('实时工作信号采集失败');
    }
  } else if (hasHostLivePayload) {
    if (hostFailedCalls.length > 0) {
      overallQuality = 'partial';
      globalWarnings.push(`宿主接口部分未响应（${hostFailedCalls.join(', ')}）`);
    } else {
      overallQuality = 'confirmed';
    }
  } else {
    overallQuality = 'unavailable';
    globalWarnings.push('实时工作信号未启用或暂不可用，仅展示磁盘档案');
  }

  const probeMode: ProbeSourceMode = cliBundle.ok
    ? 'live-cli+disk'
    : hasHostLivePayload
      ? 'host-api+disk'
      : 'disk-only';

  const prevSnap = options.previousSnapshot;
  if (
    overallQuality === 'unavailable' &&
    prevSnap &&
    prevSnap.sourceMode === sourceMode &&
    prevSnap.signalQuality !== 'unavailable'
  ) {
    const confirmedTs = prevSnap.lastConfirmedAt ?? prevSnap.generatedAt;
    const fallbackWarn = `实时信号采集暂不可用，保留 ${formatClockTime(confirmedTs)} 的上次有效状态`;
    const mergedWarnings = [fallbackWarn, ...globalWarnings];

    const prevBotById = new Map(prevSnap.bots.map((b) => [b.config.id, b]));
    let workingBotCount = 0;
    let attentionBotCount = 0;
    let scheduledBotCount = 0;

    const preservedBots: BotRuntimeSnapshot[] = bots.map((bot) => {
      const prevBot = prevBotById.get(bot.id);
      const state = prevBot?.state ?? 'idle';
      if (state === 'working') workingBotCount++;
      else if (state === 'attention') attentionBotCount++;
      else if (state === 'scheduled') scheduledBotCount++;

      return {
        config: bot,
        soulTagline: digest.soulByBot[bot.id] ?? prevBot?.soulTagline ?? 'Island resident · 驻岛西高地',
        state,
        stateLabel: prevBot ? prevBot.stateLabel : '实时信号暂不可用',
        paused: prevBot?.paused ?? false,
        chatCount: prevBot?.chatCount ?? 0,
        activeItems: prevBot?.activeItems ?? [],
        runningWorkers: prevBot?.runningWorkers ?? [],
        automations: prevBot?.automations ?? [],
        activeWorkspaces: prevBot?.activeWorkspaces ?? [],
        repos: (reposByBot.get(bot.id)?.length ? reposByBot.get(bot.id) : prevBot?.repos) ?? [],
        recentNotes: digest.notesByBot[bot.id] ?? [],
        provenance: digest.provenanceByBot[bot.id] ?? [],
        signalQuality: 'partial',
        signalWarnings: [fallbackWarn],
      };
    });

    return sanitizeSnapshot({
      generatedAt: Date.now(),
      lastConfirmedAt: confirmedTs,
      sourceMode,
      probeMode: prevSnap.probeMode ?? probeMode,
      islandName: resolved.islandName,
      signalQuality: 'partial',
      signalWarnings: mergedWarnings,
      configWarnings: configWarnings.length > 0 ? configWarnings : undefined,
      activeBotCount: bots.length,
      workingBotCount,
      attentionBotCount,
      scheduledBotCount,
      totalMilestones: digest.totalMilestones,
      unassignedCount: prevSnap.unassignedCount ?? digest.unassignedMilestoneCount ?? 0,
      activeWorkspaces: prevSnap.activeWorkspaces ?? [],
      tags,
      boundaryCards,
      bots: preservedBots,
      bridges: digest.bridges,
      timelineDates: digest.timelineDates,
    });
  }

  const hostWorkspaces = hostInputs?.workspaces ?? [];
  const hostAutomations = hostInputs?.automations ?? [];
  const hostAgents = hostInputs?.focusedAgents ?? [];
  const focusedWorkspaceId = hostInputs?.focusedWorkspaceId ?? null;

  const workspaceById = new Map<string, HostLiveWorkspaceInput>();
  const workspaceToBotId = new Map<string, string>();
  const workspacesByBotId = new Map<string, HostLiveWorkspaceInput[]>();
  let unassignedLiveCount = 0;

  for (const ws of hostWorkspaces) {
    workspaceById.set(ws.id, ws);
    const matchedBotId = matchWorkspaceToBotId(ws, bots);
    if (matchedBotId) {
      workspaceToBotId.set(ws.id, matchedBotId);
      const list = workspacesByBotId.get(matchedBotId) ?? [];
      list.push(ws);
      workspacesByBotId.set(matchedBotId, list);
    } else if (ws.status?.state === 'working' || ws.status?.state === 'permission') {
      unassignedLiveCount++;
    }
  }

  const agentsByBotId = new Map<
    string,
    Array<{
      title: string;
      agent: string;
      workspaceName?: string;
      workspaceId?: string;
      state: string;
    }>
  >();

  const fallbackActiveWorkspaceId = (() => {
    if (focusedWorkspaceId) return focusedWorkspaceId;
    const busyWs = hostWorkspaces.filter(
      (w) => w.status?.state === 'working' || w.status?.state === 'permission'
    );
    return busyWs.length === 1 ? busyWs[0]!.id : null;
  })();

  for (const ag of hostAgents) {
    if (ag.state === 'done') continue;
    const wsId = ag.workspaceId ?? fallbackActiveWorkspaceId;
    const botId = wsId ? workspaceToBotId.get(wsId) ?? null : null;
    if (!botId) {
      unassignedLiveCount++;
      continue;
    }
    const ws = wsId ? workspaceById.get(wsId) : undefined;
    const list = agentsByBotId.get(botId) ?? [];
    list.push({
      title: redactSecrets(ag.task?.title || ag.title || ws?.name || '终端活跃任务'),
      agent: redactSecrets(ag.agent || 'orca-agent'),
      workspaceName: ws?.name ? redactSecrets(ws.name) : undefined,
      workspaceId: wsId ?? undefined,
      state: ag.state,
    });
    agentsByBotId.set(botId, list);
  }

  const botsByOrcaId = new Map(bots.map((b) => [b.orcaBotId, b.id]));
  const botsByShortId = new Map(bots.map((b) => [b.id, b.id]));
  const autosByBotId = new Map<string, LiveAutomationInfo[]>();
  const seenAutoIds = new Set<string>();

  const assignAutomation = (item: {
    id: string;
    name: string;
    botId?: string | null;
    workspaceId?: string | null;
    scheduleRaw: string | null;
    enabled: boolean;
    lastRunAt: number | null;
    nextRunAt: number | null;
  }) => {
    if (!item.id || seenAutoIds.has(item.id)) return;
    seenAutoIds.add(item.id);

    let targetBotId: string | null = null;
    if (item.botId) {
      targetBotId = botsByOrcaId.get(item.botId) ?? botsByShortId.get(item.botId) ?? null;
    } else if (item.workspaceId) {
      targetBotId = workspaceToBotId.get(item.workspaceId) ?? null;
    }

    if (!targetBotId) {
      unassignedLiveCount++;
      return;
    }

    const list = autosByBotId.get(targetBotId) ?? [];
    list.push({
      id: item.id,
      name: redactSecrets(item.name),
      scheduleLabel: formatScheduleLabel(item.scheduleRaw),
      enabled: item.enabled,
      lastRunAt: item.lastRunAt,
      nextRunAt: item.nextRunAt,
    });
    autosByBotId.set(targetBotId, list);
  };

  for (const sp of cliBundle.automationsByBotOrId) {
    assignAutomation({
      id: sp.id,
      name: sp.name,
      botId: sp.botId,
      workspaceId: sp.workspaceId,
      scheduleRaw: sp.rrule,
      enabled: sp.enabled,
      lastRunAt: sp.lastRunAt,
      nextRunAt: sp.nextRunAt,
    });
  }

  for (const ha of hostAutomations) {
    assignAutomation({
      id: ha.id,
      name: ha.name,
      botId: ha.botId,
      workspaceId: ha.workspaceId,
      scheduleRaw: ha.schedule,
      enabled: ha.enabled,
      lastRunAt: ha.lastRunAt,
      nextRunAt: ha.nextRunAt,
    });
  }

  let workingBotCount = 0;
  let attentionBotCount = 0;
  let scheduledBotCount = 0;
  const allActiveWorkspaces: ActiveWorkspaceRef[] = [];

  const botSnapshots: BotRuntimeSnapshot[] = bots.map((bot) => {
    const meta = cliBundle.botsMeta.get(bot.orcaBotId);
    const paused = meta?.paused ?? false;
    const allOpenItems = [...(cliBundle.itemsByBotName.get(bot.name) ?? [])];
    const botAutos = autosByBotId.get(bot.id) ?? [];
    const botWorkspaces = workspacesByBotId.get(bot.id) ?? [];
    const matchedAgents = agentsByBotId.get(bot.id) ?? [];

    const runningWorkers: BotRuntimeSnapshot['runningWorkers'] = [];
    const coveredWorkspaceIds = new Set<string>();

    for (const item of allOpenItems) {
      if (
        item.workerState === 'working' ||
        item.workerState === 'blocked' ||
        item.workerState === 'waiting'
      ) {
        runningWorkers.push({
          title: item.workerTitle || item.title,
          agent: item.workerAgent || 'orca-worker',
          state: item.workerState,
        });
      }
    }

    for (const ag of matchedAgents) {
      if (ag.workspaceId) coveredWorkspaceIds.add(ag.workspaceId);
      runningWorkers.push({
        title: ag.title,
        agent: ag.agent,
        workspaceName: ag.workspaceName,
        state: ag.state,
      });
    }

    const botActiveWorkspaces: ActiveWorkspaceRef[] = [];
    for (const ws of botWorkspaces) {
      const wsState = ws.status?.state;
      const isBusy = wsState === 'working' || wsState === 'permission';
      if (isBusy || wsState === 'active') {
        const wsRef: ActiveWorkspaceRef = {
          path: redactSecrets(ws.path),
          branch: redactSecrets(ws.branch || 'HEAD'),
          label: redactSecrets(ws.branch ? `${ws.name} (${ws.branch})` : ws.name),
        };
        botActiveWorkspaces.push(wsRef);
        allActiveWorkspaces.push(wsRef);
      }

      if (isBusy && !coveredWorkspaceIds.has(ws.id)) {
        runningWorkers.push({
          title: redactSecrets(`${ws.name}${ws.branch ? ` (${ws.branch})` : ''}`),
          agent: 'orca-workspace',
          workspaceName: redactSecrets(ws.name),
          state: wsState === 'permission' ? 'permission' : 'working',
        });
      }
    }

    const botFailedItemQuery = cliBundle.failedBotItemQueries.has(bot.id);
    const botSignalQuality: SignalQuality =
      overallQuality === 'unavailable'
        ? 'unavailable'
        : botFailedItemQuery || overallQuality === 'partial'
          ? 'partial'
          : 'confirmed';

    const botWarnings: string[] = [];
    if (botFailedItemQuery) {
      botWarnings.push('该岛民事项列表探测超时');
    } else if (overallQuality !== 'confirmed' && globalWarnings[0]) {
      botWarnings.push(globalWarnings[0]);
    }

    const { state, stateLabel } = deriveResidentState(allOpenItems, runningWorkers, botAutos, {
      paused,
      signalQuality: botSignalQuality,
    });
    if (state === 'working') workingBotCount++;
    else if (state === 'attention') attentionBotCount++;
    else if (state === 'scheduled') scheduledBotCount++;

    return {
      config: bot,
      soulTagline: digest.soulByBot[bot.id] ?? 'Island resident · 驻岛西高地',
      state,
      stateLabel,
      paused,
      chatCount: meta?.chatCount ?? 0,
      activeItems: allOpenItems,
      runningWorkers,
      automations: botAutos,
      activeWorkspaces: botActiveWorkspaces,
      repos: reposByBot.get(bot.id) ?? [],
      recentNotes: digest.notesByBot[bot.id] ?? [],
      provenance: digest.provenanceByBot[bot.id] ?? [],
      signalQuality: botSignalQuality,
      signalWarnings: botWarnings.length > 0 ? botWarnings : undefined,
    };
  });

  const nowTs = Date.now();
  const totalUnassigned = (digest.unassignedMilestoneCount ?? 0) + unassignedLiveCount;

  return sanitizeSnapshot({
    generatedAt: nowTs,
    lastConfirmedAt: overallQuality === 'confirmed' ? nowTs : prevSnap?.lastConfirmedAt,
    sourceMode,
    probeMode,
    islandName: resolved.islandName,
    signalQuality: overallQuality,
    signalWarnings: globalWarnings.length > 0 ? globalWarnings : undefined,
    configWarnings: configWarnings.length > 0 ? configWarnings : undefined,
    activeBotCount: bots.length,
    workingBotCount,
    attentionBotCount,
    scheduledBotCount,
    totalMilestones: digest.totalMilestones,
    unassignedCount: totalUnassigned,
    activeWorkspaces: allActiveWorkspaces,
    tags,
    boundaryCards,
    bots: botSnapshots,
    bridges: digest.bridges,
    timelineDates: digest.timelineDates,
  });
}
