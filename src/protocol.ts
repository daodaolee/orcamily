export type CapabilityTag = string;

export type BotArchetype = 'engineering' | 'content' | 'media' | 'ops' | 'general';

export type IslandSourceMode = 'demo' | 'auto' | 'custom';

export type ProbeSourceMode = 'live-cli+disk' | 'host-api+disk' | 'disk-only' | 'demo-fixture';

export type DistrictId = 'central' | 'harbor' | 'ridge' | 'bay';

export type ResidentState = 'working' | 'attention' | 'scheduled' | 'idle';

export type ProvenanceKind = 'milestone' | 'handoff' | 'decision' | 'merge';

export type WestiePropKind =
  | 'glasses'
  | 'collar-ring'
  | 'narrow-shades'
  | 'wechat-ball'
  | 'black-pen'
  | 'orange-headphones'
  | 'bowlcut-chain'
  | 'yellow-hardhat'
  | 'blue-beanie'
  | 'baguette';

export type BuildingArchetype =
  | 'beacon-plaza'
  | 'warm-paw-cabin'
  | 'glass-pavilion'
  | 'printshop'
  | 'letter-pavilion'
  | 'soundstage'
  | 'observatory-spire'
  | 'precision-workshop'
  | 'twin-lighthouse'
  | 'granary-library';

export interface RetiredPredecessorConfig {
  id: string;
  label: string;
  anchorBotId: string;
  aliases?: string[];
}

export interface SourceExcerpt {
  clipped?: boolean;
  /** Original reference, preserved when verification relocates the excerpt. */
  citedLine?: number;
  filePath: string;
  startLine: number;
  endLine: number;
  excerpt: string;
  verification: 'matched' | 'moved' | 'missing' | 'lineOnly';
}

export interface CausalField {
  clipped?: boolean;
  text: string;
  source: 'quoted' | 'curated' | 'inferred' | 'unknown';
  evidenceIds: string[];
}

export type SignalQuality = 'confirmed' | 'partial' | 'unavailable';

export interface HistoricalPredecessorRef {
  id: string;
  label: string;
  anchorBotId: string;
}

export interface ActiveWorkspaceRef {
  path: string;
  branch: string;
  label: string;
}

export interface EvidenceRef {
  label: string;
  kind: 'file' | 'item' | 'commit' | 'predecessor';
  copyText: string;
  anchorText?: string;
}

export interface ProvenanceNode {
  id: string;
  kind: ProvenanceKind;
  date: string;
  botIds: string[];
  title: string;
  summary: string;
  before: string;
  why: string;
  after: string;
  supersedes?: string;
  fromBot?: string;
  toBot?: string;
  evidence: EvidenceRef[];
  rawRef: string;
  beforeMeta?: CausalField;
  whyMeta?: CausalField;
  afterMeta?: CausalField;
  excerpts?: SourceExcerpt[];
  historicalPredecessor?: HistoricalPredecessorRef;
  eventGroupKey?: string;
}

export interface LineageBridge {
  id: string;
  kind: 'verified-handoff' | 'mention';
  storyKind?: ProvenanceKind | 'split';
  date: string;
  fromBotId: string;
  toBotId: string;
  fromHistoricalLabel?: string;
  title: string;
  summary: string;
  provenanceNodeId?: string;
  before: string;
  why: string;
  after: string;
  evidence: EvidenceRef[];
  rawRef: string;
  beforeMeta?: CausalField;
  whyMeta?: CausalField;
  afterMeta?: CausalField;
  excerpts?: SourceExcerpt[];
  historicalPredecessor?: HistoricalPredecessorRef;
  eventGroupKey?: string;
  relation?: 'handoff' | 'collab' | 'mention';
}

// A textual reference or an individual record never implies a directed transfer.
export function isTransfer(b: LineageBridge) {
  return b.kind === 'verified-handoff' && b.storyKind !== 'milestone' && b.storyKind !== 'decision';
}

export interface BoundarySplitRow {
  botId: string;
  botName: string;
  focus: string;
}

export interface BoundaryCardConfig {
  id: string;
  tag: CapabilityTag;
  botIds: string[];
  title: string;
  sharedAspect: string;
  splits: BoundarySplitRow[];
  conclusion: string;
}

export interface TagMeta {
  id: CapabilityTag;
  label: CapabilityTag;
  dayColor: string;
  nightColor: string;
  shortDesc: string;
}

export interface BotConfig {
  id: string;
  orcaBotId: string;
  name: string;
  courtyardName: string;
  district: DistrictId;
  districtLabel: string;
  position: [number, number, number];
  facingAngle: number;
  tags: CapabilityTag[];
  archetype?: BotArchetype;
  isBareStarter?: boolean;
  avatar: string;
  avatarDataUri?: string | null;
  prop: WestiePropKind;
  propLabel: string;
  building: BuildingArchetype;
  botDir: string;
  boundRepos: string[];
  aliases: string[];
}

/** Redact first, then bound each field. A clipped field ends in an ellipsis. */
export const READABLE_LIMIT = 8192;

export function needsAttention(state?: string) {
  return /^(?:needs[-_]you|blocked|waiting|permission)$/i.test(state ?? '');
}

export interface LiveWorkItem {
  uid?: string;
  dispatch?: string;
  decision?: string;
  question?: string;
  description?: string;
  number: number;
  title: string;
  status: string;
  updatedAt: number;
  workerState?: string;
  workerTitle?: string;
  workerAgent?: string;
}

export interface LiveAutomationInfo {
  id: string;
  name: string;
  scheduleLabel: string;
  enabled: boolean;
  lastRunAt: number | null;
  nextRunAt: number | null;
}

export interface RepoCommitSummary {
  sha: string;
  date: string;
  subject: string;
}

export interface RepoTerritoryStatus {
  repoName: string;
  repoPath: string;
  branch: string;
  dirtyCount: number;
  commits: RepoCommitSummary[];
}

export interface MemoryNoteSummary {
  relativePath: string;
  updatedDate: string;
  sizeBytes: number;
}

export interface BotRuntimeSnapshot {
  config: BotConfig;
  soulTagline: string;
  state: ResidentState;
  stateLabel: string;
  paused: boolean;
  chatCount: number;
  activeItems: LiveWorkItem[];
  runningWorkers: { title: string; agent: string; workspaceName?: string; state: string }[];
  automations: LiveAutomationInfo[];
  repos: RepoTerritoryStatus[];
  recentNotes: MemoryNoteSummary[];
  provenance: ProvenanceNode[];
  isMissing?: boolean;
  signalQuality?: SignalQuality;
  signalWarnings?: string[];
  activeWorkspaces?: ActiveWorkspaceRef[];
  unassignedCount?: number;
}

export type BotSnapshot = BotRuntimeSnapshot;

export interface IslandSnapshot {
  generatedAt: number;
  sourceMode: IslandSourceMode;
  probeMode?: ProbeSourceMode;
  islandName?: string;
  activeBotCount: number;
  workingBotCount: number;
  attentionBotCount: number;
  scheduledBotCount: number;
  totalMilestones: number;
  tags: TagMeta[];
  boundaryCards: BoundaryCardConfig[];
  bots: BotRuntimeSnapshot[];
  bridges: LineageBridge[];
  timelineDates: string[];
  signalQuality?: SignalQuality;
  signalWarnings?: string[];
  configWarnings?: string[];
  activeWorkspaces?: ActiveWorkspaceRef[];
  unassignedCount?: number;
  lastConfirmedAt?: number;
}

const NON_SECRET_LITERALS = new Set([
  'true',
  'false',
  'null',
  'undefined',
  'none',
  'empty',
  'redacted',
  '[redacted]',
]);

/**
 * Browser- & worker-safe unified secret redactor covering vendor token prefixes,
 * Bearer tokens, JSON quoted secret fields, vendor-prefixed env vars, and key=/token=/password=.
 */
export function redactSecrets(input: string): string {
  if (!input) return '';
  return (
    input
      // Vendor token prefixes (OpenAI/Anthropic sk-*, GCP AQ.Ab8R*, Google AIza*, GitHub, Slack, GitLab, HF, JWT)
      .replace(/\bsk-[A-Za-z0-9_-]{10,}\b/g, 'sk-[REDACTED]')
      .replace(/\bAKIA[0-9A-Z]{16}\b/g, 'AKIA[REDACTED]')
      .replace(/\bAQ\.Ab8R[A-Za-z0-9_.-]{6,}\b/g, 'AQ.Ab8R...[REDACTED]')
      .replace(/\bAIza[A-Za-z0-9_-]{16,}\b/g, 'AIza[REDACTED]')
      .replace(/\bgh[pousr]_[A-Za-z0-9_]{12,}\b/g, 'gh_[REDACTED]')
      .replace(/\bgithub_pat_[A-Za-z0-9_]{12,}\b/g, 'github_pat_[REDACTED]')
      .replace(/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, 'xox-[REDACTED]')
      .replace(/\bglpat-[A-Za-z0-9_-]{12,}\b/g, 'glpat-[REDACTED]')
      .replace(/\bhf_[A-Za-z0-9]{16,}\b/g, 'hf_[REDACTED]')
      .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}\b/g, 'jwt.[REDACTED]')
      // Authorization: Bearer <token>
      .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{10,}/gi, 'Bearer [REDACTED]')
      // JSON quoted fields: "password": "...", "token": "...", "apiKey": "...", "access_token": "...", "secret": "..."
      .replace(
        /(["'])([A-Za-z0-9_.-]*?(?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key|secret|password|passwd|pwd|token))\1(\s*:\s*)(["'])([^"'\r\n]{4,})\4/gi,
        (_m, q1: string, field: string, sep: string, q2: string, val: string) => {
          if (NON_SECRET_LITERALS.has(val.trim().toLowerCase()) || val.includes('[REDACTED]')) {
            return `${q1}${field}${q1}${sep}${q2}${val}${q2}`;
          }
          return `${q1}${field}${q1}${sep}${q2}[REDACTED]${q2}`;
        }
      )
      // Vendor-prefixed or uppercase env assignments: OPENAI_API_KEY=..., GEMINI_API_KEY=..., ANTHROPIC_API_KEY=..., GOOGLE_API_KEY=...
      .replace(
        /\b([A-Z][A-Z0-9_]*_(?:API_KEY|KEY|TOKEN|SECRET|PASSWORD|PASSWD|ACCESS_TOKEN|AUTH_TOKEN|PRIVATE_KEY))\s*=\s*(['"]?)([^\s'",;|}`]{6,})\2/g,
        (_m, envName: string, _q: string, val: string) => {
          if (NON_SECRET_LITERALS.has(val.trim().toLowerCase()) || val.includes('[REDACTED]')) {
            return `${envName}=${val}`;
          }
          return `${envName}=[REDACTED]`;
        }
      )
      // Generic key=..., token=..., password=..., secret=..., api_key=..., access_token=...
      .replace(
        /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key|key|token|secret|password|passwd|pwd)\s*([:=])\s*(['"]?)([A-Za-z0-9._~+/=@!-]{6,})\3/gi,
        (full, k: string, sep: string, _q: string, val: string) => {
          if (NON_SECRET_LITERALS.has(val.trim().toLowerCase()) || val.includes('[REDACTED]')) {
            return full;
          }
          return `${k}${sep}[REDACTED]`;
        }
      )
  );
}

export type NavigateOutcome = 'chat' | 'home' | 'terminal' | 'workspace';
export type NavigateFailReason = 'unavailable' | 'missing-binding' | 'stale-binding';
export type NavigateResult = { ok: true; outcome: NavigateOutcome } | { ok: false; reason: NavigateFailReason };
export interface NavigateInput {
  resident: string; number: number; target: 'chat' | 'worker';
  expectedItemUid?: string; expectedDispatchId?: string; expectedChatId?: string;
  expectedSessionId?: string; expectedWorkspaceId?: string; expectedTerminalId?: string;
}

declare module 'orca' {
  interface PluginRequests {
    'island.snapshot': { input: { forceRefresh?: boolean; mode?: 'live' | 'demo'; lang?: 'zh' | 'en' }; output: IslandSnapshot };
    'island.navigate': { input: NavigateInput; output: NavigateResult };
    'island.copy': { input: { text: string }; output: { ok: boolean } };
  }
  interface PluginPanelEvents {
    'island.updated': { generatedAt: number; workingBotCount: number; attentionBotCount: number };
    'island.focus': { botId?: string };
  }
}
