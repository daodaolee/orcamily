import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  redactSecrets,
  READABLE_LIMIT,
  type ActiveWorkspaceRef,
  type BotConfig,
  type CausalField,
  type EvidenceRef,
  type HistoricalPredecessorRef,
  type IslandSnapshot,
  type LineageBridge,
  type ProvenanceKind,
  type ProvenanceNode,
  type RetiredPredecessorConfig,
  type SourceExcerpt,
} from '../protocol.ts';

export { redactSecrets };

export const PARSER_VERSION = 'v2.5.2';
export const DEFAULT_MAX_READ_BYTES = 196_608; // 192 KiB cap per file

export interface RawLineageHandoff {
  id: string;
  kind: ProvenanceKind;
  bridgeType: 'verified-handoff' | 'mention';
  date: string;
  fromBotId: string;
  toBotId: string;
  fromHistoricalLabel?: string;
  historicalPredecessor?: HistoricalPredecessorRef;
  supersedes?: string;
  causalSource?: 'quoted' | 'curated' | 'inferred';
  title: string;
  summary: string;
  before: string;
  why: string;
  after: string;
  evidence: EvidenceRef[];
  rawRef: string;
}

export interface MemoryFactLine {
  lineNo: number;
  date: string;
  text: string;
  rawLine?: string;
  fromAnotherAgent: boolean;
}

export type CrossBotMentionRelation = 'handoff' | 'collab' | 'negated' | 'plain';

export interface CrossBotMention {
  targetBotId: string;
  date: string;
  lineNo: number;
  snippet: string;
  rawLine: string;
  relation: 'handoff' | 'collab';
}

interface CompiledPredecessorSpec {
  id: string;
  label: string;
  anchorBotId: string;
  nameSource: string;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Compiles user-supplied retired predecessor configs into boundary-safe regex matchers.
 * Short ASCII tokens (<= 2 chars) require explicit quotes so paths or generic prose words
 * never false-trigger historical predecessor attribution.
 */
function compileRetiredPredecessorSpecs(
  configs: RetiredPredecessorConfig[] = []
): CompiledPredecessorSpec[] {
  const specs: CompiledPredecessorSpec[] = [];
  for (const cfg of configs) {
    if (!cfg.id || !cfg.label || !cfg.anchorBotId) continue;
    const rawTokens = Array.from(
      new Set([cfg.id, ...(cfg.aliases ?? [])].map((t) => t.trim()).filter(Boolean))
    );
    const parts: string[] = [];
    for (const tok of rawTokens) {
      const esc = escapeRegExp(tok);
      if (/^[a-z0-9_-]+$/i.test(tok)) {
        if (tok.length <= 2) {
          parts.push(`[「\`'"]${esc}[」\`'"]`);
        } else {
          parts.push(`(?:^|[^a-z0-9_-])${esc}(?=$|[^a-z0-9_-])`);
        }
      } else {
        parts.push(esc);
      }
    }
    if (parts.length === 0) continue;
    specs.push({
      id: cfg.id,
      label: cfg.label,
      anchorBotId: cfg.anchorBotId,
      nameSource: `(?:${parts.join('|')})`,
    });
  }
  return specs;
}

function isExplicitPredecessorMigrationClause(
  clause: string,
  spec: CompiledPredecessorSpec
): boolean {
  const n = spec.nameSource;
  const grammaticalPatterns = [
    new RegExp(
      `(?:并入|迁入|合并|取代|替代|接管|承接)\\s*(?:原\\s*)?(?:Bot\\s*)?[「\`'"]*${n}`,
      'i'
    ),
    new RegExp(
      `(?:将|把|从|自)\\s*(?:原\\s*)?[「\`'"]*${n}[^，。；\\n]{0,42}?(?:迁入|并入|合并|移交|拆出|收口至|归拢至)`,
      'i'
    ),
    new RegExp(`原\\s*(?:Bot\\s*)?[「\`'"]*${n}`, 'i'),
    new RegExp(
      `${n}(?:\\s*[（(][^）)]{1,16}[）)])?\\s*(?:待主人|已|于[^，。；\\n]{1,16})?(?:彻底)?(?:归档|删除|清理|停用|并入|迁入|移交)`,
      'i'
    ),
    new RegExp(
      `(?:merged\\s+from|migrated\\s+from|superseded|replaced|retired|former)\\s+(?:bot\\s+)?[「\`'"]*${n}`,
      'i'
    ),
    new RegExp(`${n}\\s+(?:was\\s+)?(?:retired|archived|merged\\s+into|deprecated)`, 'i'),
  ];
  return grammaticalPatterns.some((re) => re.test(clause));
}

const FORBIDDEN_FILE_PATTERNS = [
  /(?:^|\/)\.ssh(?:\/|$)/i,
  /(?:^|\/)\.config\/ai-keys(?:\/|$)/i,
  /(?:^|\/)\.env(?:\.[^/]+)?$/i,
  /(?:^|\/)keys\.env$/i,
  /\.(?:pem|key|p12|pfx)$/i,
];

function isSensitivePath(p: string): boolean {
  return FORBIDDEN_FILE_PATTERNS.some((re) => re.test(p));
}

/**
 * Strips filesystem paths, URLs, and inline backticked file/directory paths before running
 * identity or predecessor heuristics so local paths never pollute attribution.
 */
export function stripPathsUrlsAndCodePaths(input: string): string {
  if (!input) return '';
  return (
    input
      // Markdown links: keep label only if label itself is not a path/URL
      .replace(/\[([^\]]+)\]\((?:https?:\/\/|\/|~\/)[^)]+\)/g, '$1 ')
      // Full URLs
      .replace(/https?:\/\/[^\s)>\]`"']+/gi, ' ')
      // Inline backticked tokens containing path slashes or common file extensions
      .replace(
        /`[^`\r\n]*(?:\/|\\|\.(?:md|json|yaml|yml|py|ts|tsx|js|mjs|html|png|jpg|webp|sh|env))\b[^`\r\n]*`/gi,
        ' '
      )
      // Absolute or home-relative Unix/Windows paths
      .replace(
        /(?:\/Users\/|\/home\/|\/Volumes\/|\/Applications\/|\/opt\/|\/tmp\/|\/var\/|\/etc\/|~\/|[A-Za-z]:\\)[^\s)>\]`"']*/g,
        ' '
      )
  );
}

export function stripMarkdownInline(input: string): string {
  return input
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function truncateCodePoints(input: string, maxChars: number): string {
  const chars = Array.from(input.trim());
  if (chars.length <= maxChars) return chars.join('');
  return `${chars.slice(0, Math.max(1, maxChars - 1)).join('')}…`;
}

export function compactSummary(input: string, maxChars = 40): string {
  const clean = stripMarkdownInline(redactSecrets(input));
  const firstClause = clean.split(/[；。！？]/)[0]?.trim() || clean;
  return truncateCodePoints(firstClause, maxChars);
}

// Keep the read boundary independent of the short, UI-only previews.
export function clampRawRef(input: string, maxChars = READABLE_LIMIT): string {
  const redacted = redactSecrets(input)
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return truncateCodePoints(redacted, maxChars);
}

export function extractSoulTagline(soulMarkdown: string, limit = 56): string {
  const lines = redactSecrets(soulMarkdown).split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('>') || line.startsWith('---')) {
      continue;
    }
    const cleaned = stripMarkdownInline(line.replace(/^[-*]\s*/, ''));
    if (cleaned.length >= 8) {
      return truncateCodePoints(cleaned, limit);
    }
  }
  return 'Island resident · 驻岛西高地';
}

/**
 * Dynamically resolves canonical allowed read-only root directories from `homeDir`,
 * `~/.orca/bots`, `~/.orca/orcamily-avatars`, configured bot dirs/bound repos,
 * and caller-supplied extra roots (e.g. configured `allowedRoots`, `milestonesPath` dir,
 * active host workspaces, or test fixtures). Zero hardcoded personal paths!
 */
export async function resolveAllowedReadRoots(
  bots: BotConfig[],
  extraAllowedRoots: string[] = [],
  homeDir = os.homedir()
): Promise<string[]> {
  const candidates = new Set<string>([
    path.join(homeDir, '.orca', 'bots'),
    path.join(homeDir, '.orca', 'orcamily-avatars'),
    ...extraAllowedRoots.filter(Boolean),
  ]);
  for (const bot of bots) {
    if (bot.botDir) candidates.add(bot.botDir);
    for (const repo of bot.boundRepos) {
      if (repo) candidates.add(repo);
    }
  }

  const resolved: string[] = [];
  for (const dir of candidates) {
    const expanded = dir.startsWith('~/') ? path.join(homeDir, dir.slice(2)) : dir;
    const norm = await fs.realpath(expanded).catch(() => path.resolve(expanded));
    resolved.push(norm.replace(/\/+$/, ''));
  }
  return Array.from(new Set(resolved));
}

export function isPathWithinAllowedRoots(realFilePath: string, canonicalRoots: string[]): boolean {
  const norm = realFilePath.replace(/\/+$/, '');
  if (isSensitivePath(norm)) return false;
  return canonicalRoots.some((root) => norm === root || norm.startsWith(`${root}${path.sep}`));
}

export interface SafeBoundedReadResult {
  content: string;
  truncated: boolean;
  realPath: string;
  sizeBytes: number;
}

/**
 * Safely reads a UTF-8 file after verifying via `realpath` + `stat` that:
 * 1. It resolves inside `canonicalRoots` (preventing symlink escape outside allowed roots).
 * 2. It is a regular file (not a directory, FIFO, socket, or secret keystore).
 * 3. If > `maxBytes` (default 192 KiB), cuts cleanly at the last complete newline boundary
 *    without slicing UTF-8 sequences or Markdown lines mid-line, and sets `truncated: true`.
 */
export async function readBoundedSafeFile(
  filePath: string,
  canonicalRoots: string[],
  maxBytes = DEFAULT_MAX_READ_BYTES
): Promise<SafeBoundedReadResult | null> {
  try {
    if (isSensitivePath(filePath)) return null;
    const realPath = await fs.realpath(filePath);
    if (!isPathWithinAllowedRoots(realPath, canonicalRoots)) {
      return null;
    }

    const st = await fs.stat(realPath);
    if (!st.isFile()) return null;

    if (st.size <= maxBytes) {
      const content = await fs.readFile(realPath, 'utf8');
      return {
        content,
        truncated: false,
        realPath,
        sizeBytes: st.size,
      };
    }

    const handle = await fs.open(realPath, 'r');
    try {
      const buf = Buffer.alloc(maxBytes);
      const { bytesRead } = await handle.read(buf, 0, maxBytes, 0);
      // Trim trailing incomplete UTF-8 multi-byte sequence if cut mid-codepoint
      let validEnd = bytesRead;
      while (validEnd > 0 && (buf[validEnd - 1]! & 0xc0) === 0x80) {
        validEnd--;
      }
      if (validEnd > 0 && buf[validEnd - 1]! >= 0xc0) {
        validEnd--;
      }
      const decoded = buf.subarray(0, validEnd).toString('utf8');
      const lastNewline = decoded.lastIndexOf('\n');
      const cleanBlock = lastNewline > 0 ? decoded.slice(0, lastNewline) : decoded;

      return {
        content: cleanBlock,
        truncated: true,
        realPath,
        sizeBytes: st.size,
      };
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

function detectHistoricalPredecessor(
  cleanScope: string,
  cleanBody: string,
  primaryBotIds: string[],
  retiredPredecessors: RetiredPredecessorConfig[] = []
): HistoricalPredecessorRef | undefined {
  if (retiredPredecessors.length === 0) return undefined;
  const specs = compileRetiredPredecessorSpecs(retiredPredecessors);
  if (specs.length === 0) return undefined;

  // Remove leading markdown header scope tag `[project / bot]` so title words don't cross-couple with scope name
  const bodyWithoutScopeHeader = cleanBody.replace(
    /^###\s+\d{4}-\d{2}-\d{2}\s*·\s*\[[^\]]+\]\s*/m,
    ''
  );
  const combined = `${cleanScope}。${bodyWithoutScopeHeader}`;
  const clauses = combined
    .split(/[。；\n]+/)
    .map((c) => c.trim())
    .filter(Boolean);

  for (const spec of specs) {
    const triggered = clauses.some((clause) => isExplicitPredecessorMigrationClause(clause, spec));
    if (triggered) {
      const anchor = primaryBotIds.find((id) => id !== spec.id) || spec.anchorBotId;
      return {
        id: spec.id,
        label: spec.label,
        anchorBotId: anchor,
      };
    }
  }
  return undefined;
}

/**
 * Separates primary resident identity resolution from historical predecessor detection.
 * - Strips file paths, URLs, and inline code paths first.
 * - Unrecognized scopes return `botIds: []` (unassigned) instead of guessing a default resident.
 */
export function resolveBotIdsFromScope(
  scopeTag: string,
  bodyText: string,
  bots: BotConfig[],
  retiredPredecessors: RetiredPredecessorConfig[] = []
): {
  botIds: string[];
  supersedes?: string;
  historicalPredecessor?: HistoricalPredecessorRef;
} {
  const matched = new Set<string>();
  const cleanScope = stripPathsUrlsAndCodePaths(scopeTag);
  const cleanBody = stripPathsUrlsAndCodePaths(bodyText);

  const scopeParts = cleanScope
    .split(/[/&、,，]+/)
    .map((s) => stripMarkdownInline(s).trim())
    .filter(Boolean);

  for (const bot of bots) {
    const tokens = [bot.id, bot.name, ...bot.aliases];
    for (const part of scopeParts) {
      const pLow = part.toLowerCase();
      if (
        tokens.some((tok) => {
          const tLow = tok.toLowerCase();
          if (!tLow) return false;
          if (pLow === tLow) return true;
          if (/^bot(-\d+)?$/.test(tLow) || tLow.length < 2) return false;
          // Word-boundary safe check for ASCII tokens so "proj" does not match "proj-notes"
          if (/^[a-z0-9_-]+$/i.test(tLow)) {
            const escaped = escapeRegExp(tLow);
            return new RegExp(`(?:^|[^a-z0-9_-])${escaped}(?:$|[^a-z0-9_-])`, 'i').test(pLow);
          }
          return pLow.includes(tLow);
        })
      ) {
        matched.add(bot.id);
      }
    }
  }

  // Extract exact `bots/<id>` directory references if explicitly written in prose (before path stripping)
  const exactBotDirIds = extractExactBotsDirIds(bodyText);

  if (matched.size === 0) {
    // Only check explicit quoted bot names or backticked exact bot IDs in non-path prose
    for (const bot of bots) {
      if (
        cleanBody.includes(`\`${bot.id}\``) ||
        cleanBody.includes(`「${bot.name}」`) ||
        cleanBody.includes(`bot:${bot.name}`) ||
        exactBotDirIds.has(bot.id.toLowerCase())
      ) {
        matched.add(bot.id);
      }
    }
  }

  const primaryList = Array.from(matched);
  const predecessor = detectHistoricalPredecessor(
    cleanScope,
    cleanBody,
    primaryList,
    retiredPredecessors
  );

  if (matched.size === 0 && predecessor && bots.some((b) => b.id === predecessor.anchorBotId)) {
    matched.add(predecessor.anchorBotId);
  }

  return {
    botIds: Array.from(matched),
    supersedes: predecessor?.label,
    historicalPredecessor: predecessor,
  };
}

/**
 * Extracts exact `bots/<id>` directory segments so `bots/bot-12` NEVER prefix-matches `bot`.
 */
export function extractExactBotsDirIds(text: string): Set<string> {
  const ids = new Set<string>();
  if (!text) return ids;
  const re = /(?:^|\/|\s|[`('"（【])bots\/([a-z0-9_-]+)(?=\/|$|[\s`)'"，。；：、）】\]])/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m[1]) ids.add(m[1].toLowerCase());
  }
  return ids;
}

/**
 * Classifies cross-bot references in a single line into `handoff` | `collab` | `negated` | `plain`.
 * Negated mentions (Chinese or English) return `'negated'` and NEVER generate collaboration bridges.
 */
export function classifyBotReferenceInText(
  rawText: string,
  targetBot: BotConfig
): CrossBotMentionRelation | null {
  // A directory listing is not a story about each pair. Filter per clause so a
  // separate sentence about a named resident still has its own evidence.
  rawText = rawText.split(/[。；;\n]+/).filter((part) => {
    const inventory = /(?:\bbot\s+list\b|\broster\b|list of (?:active )?bots|(?:active )?bots\s*[:：]|名单|名册|清单|花名册|[共计]\s*\d+\s*(?:个|位|名))/i;
    const ids = part.match(/[（(]\s*bot(?:-[\w-]+)?\s*[)）]/gi);
    const entries = part.match(/(?:\bbot:|bots\/)[^，,、\s]+/gi);
    return !(ids && ids.length >= 2) && !(entries && entries.length >= 3) &&
      !(inventory.test(part) && /[、，,|]|\bbot\s+list\b/i.test(part));
  }).join('；');
  const exactDirs = extractExactBotsDirIds(rawText);
  const cleanProse = stripPathsUrlsAndCodePaths(rawText);

  const nameEsc = escapeRegExp(targetBot.name);
  const idEsc = escapeRegExp(targetBot.id);
  const nameEnd = /^[a-z0-9_-]+$/i.test(targetBot.name) ? '(?![a-z0-9_-])' : '';
  const explicitTokenRe = new RegExp(
    `bot:${nameEsc}${nameEnd}|「${nameEsc}」|\`${nameEsc}\`|\\bbots\\/${idEsc}(?=\\/|$|[\\s\`)'"，。；：、）】\\]])`,
    'i'
  );
  const plainNameRe = /^[a-z0-9_-]+$/i.test(targetBot.name)
    ? new RegExp(`(?:^|[^a-z0-9_-])${nameEsc}(?=$|[^a-z0-9_-])`, 'i')
    : new RegExp(nameEsc);

  const hasExplicit = exactDirs.has(targetBot.id.toLowerCase()) || explicitTokenRe.test(rawText);
  const hasPlainName = targetBot.name.length >= 2 && plainNameRe.test(cleanProse);

  if (!hasExplicit && !hasPlainName) return null;

  const clauses = rawText
    .split(/[。；\n]+/)
    .map((c) => c.trim())
    .filter(Boolean);

  let sawHandoff = false;
  let sawCollab = false;
  let sawNegated = false;

  for (const clause of clauses) {
    const clauseDirs = extractExactBotsDirIds(clause);
    const clauseProse = stripPathsUrlsAndCodePaths(clause);
    const mentionsHere =
      clauseDirs.has(targetBot.id.toLowerCase()) ||
      explicitTokenRe.test(clause) ||
      (targetBot.name.length >= 2 && plainNameRe.test(clauseProse));
    if (!mentionsHere) continue;

    const subClauses = clause
      .split(/[，,]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    for (const sub of subClauses) {
      const subDirs = extractExactBotsDirIds(sub);
      const subProse = stripPathsUrlsAndCodePaths(sub);
      const subMentions =
        subDirs.has(targetBot.id.toLowerCase()) ||
        explicitTokenRe.test(sub) ||
        (targetBot.name.length >= 2 && plainNameRe.test(subProse));
      if (!subMentions) continue;

      const hasReleaseOverride =
        /解除原?暂不|明确放行|放行|恢复联动|re-?enable\s+collab|allow\s+sync/i.test(sub);
      const negationRe = new RegExp(
        `(?:暂不|不要|严禁|禁止|切勿|无需|不再|避免|不与|不在|不得|不曾提到|未提及|勿|do\\s+not\\s+(?:contact|link|sync|mention)|don't\\s+(?:contact|link|sync|mention)|never\\s+contact|not\\s+linked\\s+with)[^，。；\\n]{0,28}(?:${nameEsc}|${idEsc})|(?:${nameEsc}|${idEsc})[^，。；\\n]{0,16}(?:暂不联动|不联动|无关|不再联动|is\\s+unrelated)`,
        'i'
      );

      if (!hasReleaseOverride && negationRe.test(sub)) {
        sawNegated = true;
        continue;
      }

      if (/移交|交接|并入|合并|接管|承接|拆出|handoff|hand\s*off|merged?\s+into/i.test(sub)) {
        sawHandoff = true;
      } else if (
        explicitTokenRe.test(sub) || subDirs.has(targetBot.id.toLowerCase()) ||
        /提及|提到|\bmention(?:s|ed|ing)?\b|referred to|协同|联动|直接去问|调取|发掘|配合|同步|共享|召回|问\s*bot:|collaborate|sync\s+with|ask\s+bot:/i.test(
          sub
        )
      ) {
        sawCollab = true;
      }
    }
  }

  if (sawHandoff) return 'handoff';
  if (sawCollab) return 'collab';
  if (sawNegated) return 'negated';
  return 'plain';
}

function inferMilestoneKind(title: string, outcome: string, decision: string): ProvenanceKind {
  const joined = `${title} ${outcome}`;
  if (/合并|并入|\bmerge\b/i.test(joined)) return 'merge';
  if (/独立拆出|移交|交接|\bhandoff\b/i.test(joined)) return 'handoff';
  if (/止损|定名|定调|收口|确立单一事实源|\bdecision\b/i.test(`${title} ${decision}`)) {
    return 'decision';
  }
  return 'milestone';
}

/**
 * Extracts explicit prior state from milestone text WITHOUT fabricating fallback boilerplate.
 * Returns empty string + `source: 'unknown'` when no genuine prior state is stated.
 */
function extractMilestoneBefore(
  title: string,
  outcome: string,
  decision: string,
  evidenceIds: string[]
): CausalField {
  const combined = stripMarkdownInline(redactSecrets(`${title}；${outcome}；${decision}`));

  const patterns: RegExp[] = [
    /(?:彻底)?(?:移除|废除|弃用|取消|清理|舍弃|否定|消除)\s*([^；。]{4,68})/,
    /将\s*([^；。]{3,56}?)\s*(?:迁入|合并|并入|收口|升级为|重构为)/,
    /从\s*([^；。]{2,48}?)\s*(?:正式)?(?:独立)?(?:拆出|移交|精简收口)/,
    /已被\s*([^）)；。]{3,48})\s*取代/,
    /以\s*[^；。，]{2,32}\s*替代\s*([^；。，]{2,42})/,
    /(?:replaced|removed|deprecated|migrated\s+from)\s+([^;.]{4,68})/i,
  ];

  for (const re of patterns) {
    const m = combined.match(re);
    if (m && m[0]) {
      const text = truncateCodePoints(`旧态/前序：${m[0].trim()}`, 120);
      return { text, source: 'inferred', evidenceIds };
    }
  }

  return { text: '', source: 'unknown', evidenceIds: [] };
}

/**
 * Extracts explicit prior state from a MEMORY.md line.
 * Never triggers on single character `原` (avoiding false matches like "原型已经定版").
 */
export function extractMemoryBeforeField(cleanBody: string, evidenceIds: string[]): CausalField {
  const stripped = stripMarkdownInline(redactSecrets(cleanBody));
  const patterns: RegExp[] = [
    /(?:覆盖原|解除原|替代原|取代原|废除原|移除原)\s*([^，；。)]{2,56})/,
    /(?:覆盖|替代|取代|废止|淘汰)\s*(?:旧|原有|原先|此前)\s*([^，；。)]{2,56})/,
    /原(?:先|有|来|方案|规则|机制|限制|架构|入口|定名)(?:为|是|采用)?\s*([^，；。)]{2,56})/,
    /(?:彻底)?(?:废除|弃用|移除|禁用|停掉|淘汰)\s*([^，；。]{4,56})/,
    /(?:replaced|deprecated|removed|superseded)\s+(?:the\s+)?(?:old|previous|legacy)\s+([^,;.]{3,56})/i,
  ];

  for (const re of patterns) {
    const m = stripped.match(re);
    if (m && m[0]) {
      const text = truncateCodePoints(`旧约/前态：${m[0].trim()}`, 120);
      return { text, source: 'inferred', evidenceIds };
    }
  }

  return { text: '', source: 'unknown', evidenceIds: [] };
}

function extractMemoryWhyField(cleanBody: string, evidenceIds: string[]): CausalField {
  const stripped = stripMarkdownInline(redactSecrets(cleanBody));
  const m = stripped.match(
    /(?:因|由于|为防|避免|痛点为|据此定调(?:取舍)?[：:]?|because\s+|to\s+prevent\s+)\s*([^；。.]{4,96})/i
  );
  if (m && m[0]) {
    return {
      text: truncateCodePoints(m[0].trim(), READABLE_LIMIT),
      source: 'inferred',
      evidenceIds,
    };
  }
  return { text: '', source: 'unknown', evidenceIds: [] };
}

export function extractEvidenceRefs(
  sourceFilePath: string,
  lineNo: number,
  rawBlock: string,
  supersedes?: string,
  allowedRoots: string[] = []
): EvidenceRef[] {
  const refs: EvidenceRef[] = [];
  const seen = new Set<string>();
  const pushRef = (ref: EvidenceRef) => {
    const cleanRef: EvidenceRef = {
      label: redactSecrets(ref.label),
      kind: ref.kind,
      copyText: redactSecrets(ref.copyText),
    };
    const key = `${cleanRef.kind}:${cleanRef.label}:${cleanRef.copyText}`;
    if (!seen.has(key)) {
      seen.add(key);
      refs.push(cleanRef);
    }
  };

  const shortFile = sourceFilePath.includes('/bots/')
    ? sourceFilePath.split('/bots/')[1] || path.basename(sourceFilePath)
    : path.basename(sourceFilePath);

  pushRef({
    label: `${shortFile}:${lineNo}`,
    kind: 'file',
    copyText: `${sourceFilePath}:${lineNo}`,
  });

  // Extract all Item #NNN, Items #A/#B/#C, or item:NNN references individually
  const singleItemRegex = /\b(?:Items?\s*#|item:)(\d{1,5})\b/gi;
  let itemMatch: RegExpExecArray | null;
  while ((itemMatch = singleItemRegex.exec(rawBlock)) !== null) {
    const num = itemMatch[1];
    pushRef({
      label: `Item #${num}`,
      kind: 'item',
      copyText: `Item #${num}`,
    });
    const tail = rawBlock.slice(singleItemRegex.lastIndex, singleItemRegex.lastIndex + 32);
    const chainedMatches = tail.matchAll(/^\s*(?:\/|、|,)\s*#(\d{1,5})\b/g);
    for (const cm of chainedMatches) {
      if (cm[1]) {
        pushRef({
          label: `Item #${cm[1]}`,
          kind: 'item',
          copyText: `Item #${cm[1]}`,
        });
      }
    }
    const slashChain = tail.match(/^(?:\s*\/\s*#\d{1,5})+/);
    if (slashChain) {
      for (const sub of slashChain[0].matchAll(/#(\d{1,5})/g)) {
        if (sub[1]) {
          pushRef({
            label: `Item #${sub[1]}`,
            kind: 'item',
            copyText: `Item #${sub[1]}`,
          });
        }
      }
    }
  }

  // Extract backticked 7-char git commit SHAs
  const shaRegex = /`([0-9a-f]{7})`/g;
  let shaMatch: RegExpExecArray | null;
  while ((shaMatch = shaRegex.exec(rawBlock)) !== null) {
    const sha = shaMatch[1];
    if (sha) {
      pushRef({
        label: sha,
        kind: 'commit',
        copyText: sha,
      });
    }
  }

  // Dynamically extract safe backticked local artifact paths inside allowedRoots (or sourceFilePath's dir)
  const effectiveRoots =
    allowedRoots.length > 0 ? allowedRoots : [path.dirname(path.resolve(sourceFilePath))];
  const backtickPathRe = /`(\/[^`\s]+)`/g;
  let pathMatch: RegExpExecArray | null;
  while ((pathMatch = backtickPathRe.exec(rawBlock)) !== null) {
    const p = pathMatch[1];
    if (
      p &&
      p !== sourceFilePath &&
      !isSensitivePath(p) &&
      isPathWithinAllowedRoots(p, effectiveRoots) &&
      refs.filter((r) => r.kind === 'file').length < 3
    ) {
      pushRef({
        label: path.basename(p),
        kind: 'file',
        copyText: p,
      });
    }
  }

  if (supersedes) {
    pushRef({
      label: `前身: ${supersedes}`,
      kind: 'predecessor',
      copyText: supersedes,
    });
  }

  return refs;
}

/**
 * Deterministically parses a configured Markdown milestones log into ProvenanceNode[]
 * with exact 1-indexed line numbers, redacted titles, non-fabricated causality, and unassigned support.
 */
export function parseMilestonesMarkdown(
  markdown: string,
  filePath: string,
  bots: BotConfig[],
  retiredPredecessors: RetiredPredecessorConfig[] = [],
  allowedRoots: string[] = []
): ProvenanceNode[] {
  const lines = markdown.split(/\r?\n/);
  const nodes: ProvenanceNode[] = [];

  interface PendingEntry {
    lineNo: number;
    date: string;
    scope: string;
    title: string;
    rawLines: string[];
    outcome: string;
    decision: string;
    artifacts: string;
  }

  let current: PendingEntry | null = null;

  const flushCurrent = () => {
    if (!current) return;
    const rawJoined = current.rawLines.join('\n');
    const { botIds, supersedes, historicalPredecessor } = resolveBotIdsFromScope(
      current.scope,
      rawJoined,
      bots,
      retiredPredecessors
    );
    const kind = inferMilestoneKind(current.title, current.outcome, current.decision);
    const evidence = extractEvidenceRefs(
      filePath,
      current.lineNo,
      rawJoined,
      supersedes,
      allowedRoots
    );
    const primaryEvIds = evidence[0] ? [evidence[0].label] : [];

    const redactedTitle = stripMarkdownInline(redactSecrets(current.title));
    const afterClean = truncateCodePoints(
      stripMarkdownInline(redactSecrets(current.outcome || current.title)),
      READABLE_LIMIT
    );

    const rawDecision = stripMarkdownInline(redactSecrets(current.decision));
    const hasRealDecision =
      rawDecision.length > 0 && !/^(?:按计划推进|无|暂无|none|n\/a)[。.]?$/i.test(rawDecision);
    const whyClean = hasRealDecision ? truncateCodePoints(rawDecision, READABLE_LIMIT) : '';
    const whyMeta: CausalField = hasRealDecision
      ? { text: whyClean, source: 'quoted', evidenceIds: primaryEvIds }
      : { text: '', source: 'unknown', evidenceIds: [] };

    const beforeMeta = extractMilestoneBefore(
      current.title,
      current.outcome,
      current.decision,
      primaryEvIds
    );
    const afterMeta: CausalField = {
      text: afterClean,
      source: 'quoted',
      evidenceIds: primaryEvIds,
    };

    nodes.push({
      id: `ms-${current.date}-L${current.lineNo}`,
      kind,
      date: current.date,
      botIds,
      title: redactedTitle,
      summary: compactSummary(current.outcome || current.title, 40),
      before: beforeMeta.text,
      why: whyClean,
      after: afterClean,
      beforeMeta,
      whyMeta,
      afterMeta,
      supersedes,
      historicalPredecessor,
      evidence,
      rawRef: clampRawRef(rawJoined),
      excerpts: [
        {
          filePath,
          startLine: current.lineNo,
          endLine: current.lineNo + current.rawLines.length - 1,
          excerpt: clampRawRef(rawJoined),
          verification: 'matched',
        },
      ],
    });
    current = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const line = lines[i] ?? '';

    const headerMatch = line.match(/^###\s+(\d{4}-\d{2}-\d{2})\s*·\s*\[([^\]]+)\]\s*(.+)$/);
    if (headerMatch) {
      flushCurrent();
      current = {
        lineNo,
        date: headerMatch[1]!,
        scope: headerMatch[2]!.trim(),
        title: headerMatch[3]!.trim(),
        rawLines: [line],
        outcome: '',
        decision: '',
        artifacts: '',
      };
      continue;
    }

    if (current) {
      if (/^##\s+/.test(line) || /^---\s*$/.test(line)) {
        flushCurrent();
        continue;
      }
      if (line.trim()) {
        current.rawLines.push(line);
      }
      const outcomeMatch = line.match(/^-\s*\*\*(?:核心成果|Outcome)\*\*[：:]\s*(.+)$/i);
      if (outcomeMatch) {
        current.outcome = outcomeMatch[1]!.trim();
        continue;
      }
      const decisionMatch = line.match(
        /^-\s*\*\*(?:关键决策\s*\/\s*边界|Decision(?:\s*\/\s*Boundary)?)\*\*[：:]\s*(.+)$/i
      );
      if (decisionMatch) {
        current.decision = decisionMatch[1]!.trim();
        continue;
      }
      const artifactMatch = line.match(
        /^-\s*\*\*(?:产物\s*\/\s*证据|Artifacts?(?:\s*\/\s*Evidence)?)\*\*[：:]\s*(.+)$/i
      );
      if (artifactMatch) {
        current.artifacts = artifactMatch[1]!.trim();
      }
    }
  }
  flushCurrent();

  return nodes;
}

/**
 * Parses MEMORY.md lines (`- YYYY-MM-DD ...`), extracting:
 * - all structured memory facts,
 * - all high-signal decision/handoff nodes,
 * - dated, non-roster references with redacted original lines.
 */
export function parseMemoryMarkdown(
  markdown: string,
  filePath: string,
  botId: string,
  bots: BotConfig[],
  retiredPredecessors: RetiredPredecessorConfig[] = [],
  allowedRoots: string[] = []
): {
  facts: MemoryFactLine[];
  decisionNodes: ProvenanceNode[];
  mentions: CrossBotMention[];
} {
  const lines = markdown.split(/\r?\n/);
  const facts: MemoryFactLine[] = [];
  const decisionNodes: ProvenanceNode[] = [];
  const mentions: CrossBotMention[] = [];

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const raw = (lines[i] ?? '').trim();
    const m = raw.match(/^-\s*(\d{4}-\d{2}-\d{2})\s*\|?\s*(.+)$/);
    if (!m) continue;

    const date = m[1]!;
    const bodyRaw = m[2]!;
    const fromAnotherAgent = /·\s*from:\s*another agent/i.test(bodyRaw);
    const strippedAgentSuffix = bodyRaw.replace(/\s*·\s*from:\s*another agent.*$/i, '').trim();
    const cleanBody = redactSecrets(strippedAgentSuffix);
    const fullRawRedacted = clampRawRef(raw);

    facts.push({
      lineNo,
      date,
      text: cleanBody,
      rawLine: fullRawRedacted,
      fromAnotherAgent,
    });

    // Detect non-negated cross-bot mentions using exact directory segment & negation semantics
    for (const other of bots) {
      if (other.id === botId) continue;
      const relation = classifyBotReferenceInText(strippedAgentSuffix, other);
      if (relation === 'handoff' || relation === 'collab') {
        mentions.push({
          targetBotId: other.id,
          date,
          lineNo,
          snippet: compactSummary(cleanBody, 48),
          rawLine: fullRawRedacted,
          relation,
        });
      }
    }

    // Promote high-signal governance/decision/handoff lines (Chinese + English)
    const isHighSignal =
      /拍板|并入|移交|接管|定版|定调|定案|硬隔离|收口|放行|解除原|\b(?:decided|handoff|handed off|merged|approved|deprecated)\b/i.test(
        cleanBody
      );
    if (isHighSignal) {
      const colonIdx = cleanBody.search(/[：:]/);
      const rawTitle =
        colonIdx > 1 && colonIdx <= 30
          ? cleanBody.slice(0, colonIdx)
          : truncateCodePoints(stripMarkdownInline(cleanBody), 26);

      const cleanProse = stripPathsUrlsAndCodePaths(cleanBody);
      const predecessor = detectHistoricalPredecessor('', cleanProse, [botId], retiredPredecessors);
      const clauses = cleanBody.split(/[；;]/);
      const primaryClause = clauses[0] || cleanBody;
      const tailClause = clauses.slice(1).join('；');
      const hasActiveTailTransfer =
        Boolean(tailClause) && !/与\s*\d{4}-\d{2}-\d{2}/.test(tailClause) && EXECUTED_TRANSFER_RE.test(tailClause);
      const kindClause =
        PERMISSION_RELEASE_RE.test(primaryClause) && !hasActiveTailTransfer
          ? primaryClause
          : cleanBody;
      const kind: ProvenanceKind = /并入|合并|\bmerged?\b/i.test(kindClause)
        ? 'merge'
        : EXECUTED_TRANSFER_RE.test(kindClause)
          ? 'handoff'
          : 'decision';

      const evidence = extractEvidenceRefs(
        filePath,
        lineNo,
        raw,
        predecessor?.label,
        allowedRoots
      );
      const primaryEvIds = evidence[0] ? [evidence[0].label] : [];
      const beforeMeta = extractMemoryBeforeField(cleanBody, primaryEvIds);
      const whyMeta = extractMemoryWhyField(cleanBody, primaryEvIds);
      const afterClean = truncateCodePoints(stripMarkdownInline(cleanBody), READABLE_LIMIT);
      const afterMeta: CausalField = {
        text: afterClean,
        source: 'quoted',
        evidenceIds: primaryEvIds,
      };

      decisionNodes.push({
        id: `mem-${botId}-${date}-L${lineNo}`,
        kind,
        date,
        botIds: [botId],
        title: truncateCodePoints(stripMarkdownInline(redactSecrets(rawTitle)), 28),
        summary: compactSummary(cleanBody, 40),
        before: beforeMeta.text,
        why: whyMeta.text,
        after: afterClean,
        beforeMeta,
        whyMeta,
        afterMeta,
        supersedes: predecessor?.label,
        historicalPredecessor: predecessor,
        evidence,
        rawRef: fullRawRedacted,
        excerpts: [
          {
            filePath,
            startLine: lineNo,
            endLine: lineNo,
            excerpt: fullRawRedacted,
            verification: 'matched',
          },
        ],
      });
    }
  }

  return { facts, decisionNodes, mentions };
}

function extractTopicTokens(text: string): {
  header: string;
  itemNums: Set<string>;
  tokens: string[];
} {
  const itemNums = new Set<string>();
  for (const m of text.matchAll(/\b(?:items?\s*#|item:)(\d{1,5})\b/gi)) {
    if (m[1]) itemNums.add(m[1]);
  }
  const colonSplit = text.split(/[：:|]/);
  const firstSeg = (colonSplit[0] ?? '').trim();
  const header =
    colonSplit.length > 1 && firstSeg.length >= 2 && firstSeg.length <= 28 ? firstSeg : '';

  const rawTokens = text.match(/[A-Za-z][A-Za-z0-9_-]{2,}|[\u4e00-\u9fa5]{2,6}/g) ?? [];
  const stopWords = new Set(['规则', '规范', '更新', '定案', '方案', '记录', '已经', '进行中']);
  const tokens = Array.from(
    new Set(rawTokens.map((t) => t.toLowerCase()).filter((t) => !stopWords.has(t)))
  );
  return { header, itemNums, tokens };
}

function scoreArchiveCandidate(
  archiveInfo: ReturnType<typeof extractTopicTokens>,
  oldContent: string,
  replacedDate: string,
  fact: MemoryFactLine
): number {
  // Never pair with a transitional rule older than `replacedDate`
  if (fact.date < replacedDate) return -1;

  const factClean = stripMarkdownInline(fact.text);
  const factInfo = extractTopicTokens(factClean);
  let topicScore = 0;

  // 1. Same explicit Item #NNN
  for (const num of archiveInfo.itemNums) {
    if (factInfo.itemNums.has(num)) {
      topicScore += 100;
    }
  }

  // 2. Topic header match before `:` / `：`
  if (archiveInfo.header && factInfo.header) {
    const aH = archiveInfo.header;
    const fH = factInfo.header;
    if (aH === fH) {
      topicScore += 80;
    } else if (fH.startsWith(aH) || aH.startsWith(fH)) {
      topicScore += 65;
    } else if (aH.length >= 4 && fH.includes(aH.slice(0, 4))) {
      topicScore += 45;
    }
  } else if (archiveInfo.header && factClean.includes(archiveInfo.header)) {
    topicScore += 50;
  } else {
    const prefix4 = oldContent.slice(0, 4).trim();
    if (prefix4.length >= 4 && factClean.includes(prefix4)) {
      topicScore += 40;
    }
  }

  // 3. Shared domain keyword overlap
  let shared = 0;
  for (const tok of archiveInfo.tokens) {
    if (factClean.toLowerCase().includes(tok)) shared++;
  }
  if (shared >= 2) {
    topicScore += Math.min(35, shared * 10);
  }

  if (topicScore < 40) return -1;

  // Date priority: exact `replacedDate` strongly preferred over later rules
  const dateBonus = fact.date === replacedDate ? 35 : 10;
  return topicScore + dateBonus;
}

/**
 * Parses archive*.md struck-through history (`~~old text~~ · replaced YYYY-MM-DD`).
 * - Strictly refuses transitional entries with `fact.date < replacedDate`.
 * - Preserves ambiguity / `unknown` when multiple same-day candidates tie.
 * - Never fabricates affirmative replacement claims when no current MEMORY rule matches.
 */
export function parseArchiveMarkdown(
  markdown: string,
  filePath: string,
  botId: string,
  currentFacts: MemoryFactLine[] = []
): ProvenanceNode[] {
  const lines = markdown.split(/\r?\n/);
  const nodes: ProvenanceNode[] = [];

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const raw = (lines[i] ?? '').trim();
    const m = raw.match(
      /^-\s*(\d{4}-\d{2}-\d{2})?\s*\|?\s*~~\|?\s*(.+?)~~\s*·\s*replaced\s*(\d{4}-\d{2}-\d{2})(?:\s*·\s*(.+))?$/
    );
    if (!m) continue;

    const origDate = m[1] || m[3]!;
    const oldContent = stripMarkdownInline(redactSecrets(m[2]!));
    const replacedDate = m[3]!;
    const trailingNote = m[4] ? stripMarkdownInline(redactSecrets(m[4])) : '';

    const archiveInfo = extractTopicTokens(oldContent);
    const scored = currentFacts
      .map((fact) => ({
        fact,
        score: scoreArchiveCandidate(archiveInfo, oldContent, replacedDate, fact),
      }))
      .filter((c) => c.score >= 50)
      .sort((a, b) => b.score - a.score);

    const evidence = extractEvidenceRefs(filePath, lineNo, raw);
    const primaryEvIds = evidence[0] ? [evidence[0].label] : [];
    const memShortFile = `${botId}/MEMORY.md`;

    let afterText = '';
    let afterMeta: CausalField;

    if (scored.length === 0) {
      afterText = '';
      afterMeta = {
        text: '',
        source: 'unknown',
        evidenceIds: primaryEvIds,
      };
    } else if (scored.length >= 2 && scored[0]!.score === scored[1]!.score) {
      const candidatesSummary = scored
        .slice(0, 2)
        .map(
          (c) => `[L${c.fact.lineNo}] ${truncateCodePoints(stripMarkdownInline(c.fact.text), 52)}`
        )
        .join('；');
      afterText = `同日存在 ${scored.length} 条候选现行规则待复核：${candidatesSummary}`;
      afterMeta = {
        text: afterText,
        source: 'unknown',
        evidenceIds: primaryEvIds,
      };
    } else {
      const winner = scored[0]!.fact;
      afterText = truncateCodePoints(stripMarkdownInline(winner.text), READABLE_LIMIT);
      const memEvLabel = `${memShortFile}:${winner.lineNo}`;
      const memPath = path.join(path.dirname(path.dirname(filePath)), 'MEMORY.md');
      evidence.push({
        label: memEvLabel,
        kind: 'file',
        copyText: `${memPath}:${winner.lineNo}`,
      });
      afterMeta = {
        text: afterText,
        source: 'quoted',
        evidenceIds: [...primaryEvIds, memEvLabel],
      };
    }

    const beforeText = truncateCodePoints(`（${origDate} 旧条）${oldContent}`, READABLE_LIMIT);
    const beforeMeta: CausalField = {
      text: beforeText,
      source: 'quoted',
      evidenceIds: primaryEvIds,
    };

    const whyText = trailingNote ? truncateCodePoints(trailingNote, READABLE_LIMIT) : '';
    const whyMeta: CausalField = trailingNote
      ? { text: whyText, source: 'quoted', evidenceIds: primaryEvIds }
      : { text: '', source: 'unknown', evidenceIds: [] };

    const titleBase =
      oldContent.indexOf('：') > 1 && oldContent.indexOf('：') <= 22
        ? `${oldContent.slice(0, oldContent.indexOf('：'))}（归档旧规）`
        : `${truncateCodePoints(oldContent, 18)}（归档旧规）`;

    const redactedRaw = clampRawRef(raw);

    nodes.push({
      id: `arc-${botId}-${replacedDate}-L${lineNo}`,
      kind: 'decision',
      date: replacedDate,
      botIds: [botId],
      title: truncateCodePoints(redactSecrets(titleBase), 28),
      summary: compactSummary(afterText || `归档旧条：${oldContent}`, 40),
      before: beforeText,
      why: whyText,
      after: afterText,
      beforeMeta,
      whyMeta,
      afterMeta,
      evidence,
      rawRef: redactedRaw,
      excerpts: [
        {
          filePath,
          startLine: lineNo,
          endLine: lineNo,
          excerpt: redactedRaw,
          verification: 'matched',
        },
      ],
    });
  }

  return nodes;
}

/**
 * Parses memory/journal/*.md (`- YYYY-MM-DD | item #n | status | summary`) for notable handoffs/merges
 * without fabricating `Before` or `Why` boilerplate.
 */
export function parseJournalMarkdown(
  markdown: string,
  filePath: string,
  botId: string
): ProvenanceNode[] {
  const lines = markdown.split(/\r?\n/);
  const nodes: ProvenanceNode[] = [];

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const raw = (lines[i] ?? '').trim();
    const m = raw.match(
      /^-\s*(\d{4}-\d{2}-\d{2})\s*\|\s*item\s*#(\d+)\s*\|\s*([^|]+)\|\s*(.+)$/i
    );
    if (!m) continue;

    const [, date = '', itemNum = '', , summaryRaw = ''] = m;
    const clean = stripMarkdownInline(redactSecrets(summaryRaw));
    if (!/合并|交接|拆出|迁入|收口|流水线|\b(?:merge|handoff|pipeline|migrate)\b/i.test(clean)) {
      continue;
    }

    const evidence = extractEvidenceRefs(filePath, lineNo, raw);
    const primaryEvIds = evidence[0] ? [evidence[0].label] : [];
    const afterClean = truncateCodePoints(clean, READABLE_LIMIT);
    const redactedRaw = clampRawRef(raw);

    nodes.push({
      id: `jrn-${botId}-item${itemNum}-L${lineNo}`,
      kind: /合并|\bmerge\b/i.test(clean) ? 'merge' : 'handoff',
      date,
      botIds: [botId],
      title: truncateCodePoints(clean, 28),
      summary: compactSummary(clean, 40),
      before: '',
      why: '',
      after: afterClean,
      beforeMeta: { text: '', source: 'unknown', evidenceIds: [] },
      whyMeta: { text: '', source: 'unknown', evidenceIds: [] },
      afterMeta: { text: afterClean, source: 'quoted', evidenceIds: primaryEvIds },
      evidence,
      rawRef: redactedRaw,
      excerpts: [
        {
          filePath,
          startLine: lineNo,
          endLine: lineNo,
          excerpt: redactedRaw,
          verification: 'matched',
        },
      ],
    });
  }

  return nodes;
}

function normalizeWhitespace(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/**
 * Verifies cited `file:line` evidence entries against actual disk files within allowed roots,
 * preserving reported line numbers even for moved or unverified text.
 */
export async function verifyEvidenceExcerpts(
  evidence: EvidenceRef[],
  rawRef: string,
  canonicalRoots: string[],
  fileLinesCache = new Map<string, string[] | null>()
): Promise<SourceExcerpt[]> {
  const excerpts: SourceExcerpt[] = [];
  const normRaw = normalizeWhitespace(redactSecrets(rawRef));
  const rawLines = rawRef.trim().split(/\r?\n/);
  const first = normalizeWhitespace(redactSecrets(rawLines[0] ?? ''));

  const getLines = async (fp: string): Promise<string[] | null> => {
    if (fileLinesCache.has(fp)) return fileLinesCache.get(fp) ?? null;
    const readRes = await readBoundedSafeFile(fp, canonicalRoots);
    const lines = readRes ? readRes.content.split(/\r?\n/) : null;
    fileLinesCache.set(fp, lines);
    return lines;
  };

  const fileCitations = evidence
    .filter((e) => e.kind === 'file')
    .map((e) => {
      const m = e.copyText.match(/^(.*):(\d+)$/);
      return m ? { ev: e, filePath: m[1]!, lineNo: Number(m[2]) } : null;
    })
    .filter((x): x is { ev: EvidenceRef; filePath: string; lineNo: number } => Boolean(x));

  for (const { filePath, lineNo, ev } of fileCitations) {
    const lines = await getLines(filePath);
    const path = redactSecrets(filePath);
    const cited = lineNo - 1;
    if (!lines) {
      excerpts.push({ filePath: path, citedLine: lineNo, startLine: lineNo, endLine: lineNo,
        excerpt: '', verification: 'missing' });
      continue;
    }

    // A different citation can have its own anchor. Finding the primary quote
    // elsewhere in a file does not verify this citation or its neighbours.
    const anchor = normalizeWhitespace(redactSecrets(ev.anchorText ?? ''));
    const key = anchor || first;
    const spanAt = (index: number) => {
      if (!key || !lines[index]) return 0;
      const line = normalizeWhitespace(redactSecrets(lines[index]));
      if (!line.includes(key)) return 0;
      if (normRaw && line.includes(first) && rawLines.length <= 8) {
        const block = lines.slice(index, index + rawLines.length).join('\n');
        if (normalizeWhitespace(redactSecrets(block)).includes(normRaw)) return rawLines.length;
      }
      return anchor ? 1 : 0;
    };
    let start = cited;
    let span = spanAt(cited);
    if (!span && (anchor || first.length >= 10)) {
      for (let i = 0; i < lines.length; i++) {
        const length = spanAt(i);
        if (!length) continue;
        if (span) { // Multiple candidates cannot prove where the quote moved.
          start = cited;
          span = 0;
          break;
        }
        start = i;
        span = length;
      }
    }
    const present = !!lines[start]?.trim();
    const endLine = start + (span || 1);
    excerpts.push({
      filePath: path, citedLine: lineNo, startLine: start + 1, endLine,
      excerpt: present ? clampRawRef(lines.slice(start, endLine).join('\n')) : '',
      verification: !present ? 'missing' : !span ? 'lineOnly' : start === cited ? 'matched' : 'moved',
    });
  }
  return excerpts;
}

const PERMISSION_RELEASE_RE =
  /(?:权限|策略|联动|禁令|限制|直连|查询|召回|调取|访问)[^，。；\n]{0,12}放行|放行[^，。；\n]{0,18}(?:权限|策略|直连|联动|查询|访问|提问|召回|调取|直接(?:去)?问|可向|直接向)|解除(?:原)?(?:暂不)?[^，。；\n]{0,16}(?:限制|禁令)|恢复联动|(?:如需|需[^，。；\n]{1,18}时)[^。；\n]{0,24}(?:直接(?:去)?问|可向|直接向)|\b(?:permission\s+release|policy\s+release|unblock(?:ed)?\s+(?:cross-bot|direct)|lifted?\s+(?:the\s+)?(?:collaboration\s+|sync\s+)?restriction|allow(?:ed|s)?\s+[^.;\n]{0,32}(?:ask\s+bot:|direct\s+recall|direct\s+queries)|authorized?\s+[^.;\n]{0,28}to\s+(?:ask|query|consult))\b/i;

const EXECUTED_TRANSFER_RE =
  /移交|转交|交付|交接|派单|派活|流转|移入|并入|合并|迁入|拆出|接管|接手|承接|\b(?:handed\s+off|handoff|hand\s+off|handed\s+it\s+to|delivered\s+to|routed\s+to|dispatched\s+to|passed\s+to|merged?\s+into|migrated?\s+to|split\s+off|transferred?\s+to|took\s+over)\b/i;

/**
 * Guards curated lineage entries declared with `kind: "handoff"` that actually describe
 * an authorization / policy-release rule (e.g. lifting a collaboration ban or allowing
 * on-demand queries) with zero executed asset/repo/task transfer, downgrading them to
 * `'decision'` so they never render a fake paper-plane handoff bridge.
 */
export function isPermissionReleaseOnlyHandoff(h: RawLineageHandoff): boolean {
  if (h.kind !== 'handoff' || h.bridgeType !== 'verified-handoff') return false;
  if (h.historicalPredecessor || h.fromHistoricalLabel || h.supersedes) return false;
  if ((h.evidence ?? []).some((e) => e.kind === 'predecessor' || e.kind === 'commit')) {
    return false;
  }
  const activeClaims = `${h.title}；${h.summary}；${h.after}`;
  return PERMISSION_RELEASE_RE.test(activeClaims) && !EXECUTED_TRANSFER_RE.test(activeClaims);
}

/**
 * Converts verified lineage entries + auto-detected MEMORY mentions into LineageBridge[]
 * and per-bot ProvenanceNode entries with honest `CausalField` source attribution,
 * `historicalPredecessor`, and `eventGroupKey`.
 */
export function buildLineageAndBridges(
  handoffs: RawLineageHandoff[],
  autoMentions: Array<{
    fromBotId: string;
    toBotId: string;
    date: string;
    filePath: string;
    lineNo: number;
    snippet: string;
    rawLine?: string;
    relation?: 'handoff' | 'collab';
  }>,
  botsById: Map<string, BotConfig>
): { lineageNodes: ProvenanceNode[]; bridges: LineageBridge[] } {
  const lineageNodes: ProvenanceNode[] = [];
  const bridges: LineageBridge[] = [];

  for (const h of handoffs) {
    const policyReleaseOnly = isPermissionReleaseOnlyHandoff(h);
    const effectiveKind: ProvenanceKind = policyReleaseOnly ? 'decision' : h.kind;
    const anchorIds = new Set<string>([h.fromBotId, h.toBotId]);
    if (h.historicalPredecessor?.anchorBotId) {
      anchorIds.add(h.historicalPredecessor.anchorBotId);
    }
    const involved = Array.from(anchorIds).filter((id) => botsById.has(id));

    const pred: HistoricalPredecessorRef | undefined =
      h.historicalPredecessor ??
      (!botsById.has(h.fromBotId) && h.fromHistoricalLabel
        ? {
            id: h.fromBotId,
            label: redactSecrets(h.fromHistoricalLabel),
            anchorBotId: h.toBotId,
          }
        : undefined);

    const endpointA = pred ? pred.id : h.fromBotId;
    const eventGroupKey = [endpointA, h.toBotId].sort().join('::');

    const cleanEvidence = (h.evidence ?? []).map((ev) => ({
      label: redactSecrets(ev.label),
      kind: ev.kind,
      copyText: redactSecrets(ev.copyText),
      ...(ev.anchorText ? { anchorText: redactSecrets(ev.anchorText) } : {}),
    }));
    const evIds = cleanEvidence.filter((e) => e.kind === 'file').map((e) => e.label);
    const causalSource = h.causalSource ?? 'curated';

    const beforeText = redactSecrets(h.before);
    const whyText = redactSecrets(h.why);
    const afterText = redactSecrets(h.after);
    const cleanTitle = redactSecrets(h.title);
    const cleanRaw = clampRawRef(h.rawRef);

    const beforeMeta: CausalField = beforeText
      ? { text: beforeText, source: causalSource, evidenceIds: evIds }
      : { text: '', source: 'unknown', evidenceIds: [] };
    const whyMeta: CausalField = whyText
      ? { text: whyText, source: causalSource, evidenceIds: evIds }
      : { text: '', source: 'unknown', evidenceIds: [] };
    const afterMeta: CausalField = afterText
      ? { text: afterText, source: causalSource, evidenceIds: evIds }
      : { text: '', source: 'unknown', evidenceIds: [] };

    const node: ProvenanceNode = {
      id: h.id,
      kind: effectiveKind,
      date: h.date,
      botIds: involved,
      title: cleanTitle,
      summary: compactSummary(h.summary, 40),
      before: beforeText,
      why: whyText,
      after: afterText,
      beforeMeta,
      whyMeta,
      afterMeta,
      supersedes: h.supersedes ? redactSecrets(h.supersedes) : undefined,
      fromBot: redactSecrets(
        h.fromHistoricalLabel || botsById.get(h.fromBotId)?.name || h.fromBotId
      ),
      toBot: redactSecrets(botsById.get(h.toBotId)?.name || h.toBotId),
      historicalPredecessor: pred,
      eventGroupKey,
      evidence: cleanEvidence,
      rawRef: cleanRaw,
    };
    lineageNodes.push(node);

    bridges.push({
      id: `bridge-${h.id}`,
      kind: h.bridgeType,
      storyKind:
        effectiveKind === 'handoff' && /拆出|\bsplit off\b/i.test(h.title)
          ? 'split'
          : effectiveKind,
      relation:
        h.bridgeType === 'mention' ? 'mention' : policyReleaseOnly ? 'collab' : 'handoff',
      date: h.date,
      fromBotId: h.fromBotId,
      toBotId: h.toBotId,
      fromHistoricalLabel: h.fromHistoricalLabel
        ? redactSecrets(h.fromHistoricalLabel)
        : undefined,
      historicalPredecessor: pred,
      eventGroupKey,
      title: cleanTitle,
      summary: compactSummary(h.summary, 40),
      provenanceNodeId: h.id,
      before: beforeText,
      why: whyText,
      after: afterText,
      beforeMeta,
      whyMeta,
      afterMeta,
      evidence: cleanEvidence,
      rawRef: cleanRaw,
    });
  }

  // Keep distinct citations, including later mentions of an existing handoff pair.
  const seenMentionSource = new Set<string>();
  for (const m of autoMentions) {
    if (!botsById.has(m.fromBotId) || !botsById.has(m.toBotId)) continue;
    const eventGroupKey = [m.fromBotId, m.toBotId].sort().join('::');
    const sourceKey = `${m.fromBotId}->${m.toBotId}::${m.date}::L${m.lineNo}`;
    if (seenMentionSource.has(sourceKey)) continue;
    seenMentionSource.add(sourceKey);

    const fromName = botsById.get(m.fromBotId)!.name;
    const toName = botsById.get(m.toBotId)!.name;
    const shortFile = `${m.fromBotId}/MEMORY.md:${m.lineNo}`;
    const fullRaw = clampRawRef(m.rawLine ?? m.snippet);
    const afterClean = truncateCodePoints(
      stripMarkdownInline(fullRaw.replace(/^-\s*\d{4}-\d{2}-\d{2}\s*\|?\s*/, '')),
      READABLE_LIMIT
    );

    const evidence: EvidenceRef[] = [
      {
        label: redactSecrets(shortFile),
        kind: 'file',
        copyText: redactSecrets(`${m.filePath}:${m.lineNo}`),
      },
    ];

    bridges.push({
      id: `bridge-mention-${sourceKey}`,
      kind: 'mention',
      relation: 'mention',
      date: m.date,
      fromBotId: m.fromBotId,
      toBotId: m.toBotId,
      eventGroupKey,
      title: redactSecrets(`${fromName} · ${toName}`),
      summary: compactSummary(m.rawLine ?? m.snippet, 40),
      before: '',
      why: '',
      after: afterClean,
      beforeMeta: { text: '', source: 'unknown', evidenceIds: [] },
      whyMeta: { text: '', source: 'unknown', evidenceIds: [] },
      afterMeta: { text: afterClean, source: 'quoted', evidenceIds: [shortFile] },
      evidence,
      rawRef: fullRaw,
      excerpts: [
        {
          filePath: redactSecrets(m.filePath),
          startLine: m.lineNo,
          endLine: m.lineNo,
          excerpt: fullRaw,
          verification: 'matched',
        },
      ],
    });
  }

  return { lineageNodes, bridges };
}

function sanitizeCausalMeta(meta?: CausalField): CausalField | undefined {
  if (!meta) return undefined;
  return {
    text: redactSecrets(meta.text),
    source: meta.source,
    evidenceIds: meta.evidenceIds.map((id) => redactSecrets(id)),
  };
}

function sanitizeExcerpts(excerpts?: SourceExcerpt[]): SourceExcerpt[] | undefined {
  if (!excerpts) return undefined;
  return excerpts.map((ex) => ({
    filePath: redactSecrets(ex.filePath),
    citedLine: ex.citedLine,
    startLine: ex.startLine,
    endLine: ex.endLine,
    excerpt: redactSecrets(ex.excerpt),
    verification: ex.verification,
  }));
}

function sanitizePredecessor(
  pred?: HistoricalPredecessorRef
): HistoricalPredecessorRef | undefined {
  if (!pred) return undefined;
  return {
    id: redactSecrets(pred.id),
    label: redactSecrets(pred.label),
    anchorBotId: redactSecrets(pred.anchorBotId),
  };
}

function sanitizeActiveWorkspaces(
  list?: ActiveWorkspaceRef[]
): ActiveWorkspaceRef[] | undefined {
  if (!list) return undefined;
  return list.map((ws) => ({
    path: redactSecrets(ws.path),
    branch: redactSecrets(ws.branch),
    label: redactSecrets(ws.label),
  }));
}

export function sanitizeProvenanceNode(node: ProvenanceNode): ProvenanceNode {
  return {
    ...node,
    title: redactSecrets(node.title),
    summary: redactSecrets(node.summary),
    before: redactSecrets(node.before),
    why: redactSecrets(node.why),
    after: redactSecrets(node.after),
    supersedes: node.supersedes ? redactSecrets(node.supersedes) : undefined,
    fromBot: node.fromBot ? redactSecrets(node.fromBot) : undefined,
    toBot: node.toBot ? redactSecrets(node.toBot) : undefined,
    rawRef: redactSecrets(node.rawRef),
    evidence: node.evidence.map((ev) => ({
      label: redactSecrets(ev.label),
      kind: ev.kind,
      copyText: redactSecrets(ev.copyText),
    })),
    beforeMeta: sanitizeCausalMeta(node.beforeMeta),
    whyMeta: sanitizeCausalMeta(node.whyMeta),
    afterMeta: sanitizeCausalMeta(node.afterMeta),
    excerpts: sanitizeExcerpts(node.excerpts),
    historicalPredecessor: sanitizePredecessor(node.historicalPredecessor),
  };
}

export function sanitizeLineageBridge(bridge: LineageBridge): LineageBridge {
  return {
    ...bridge,
    fromHistoricalLabel: bridge.fromHistoricalLabel
      ? redactSecrets(bridge.fromHistoricalLabel)
      : undefined,
    title: redactSecrets(bridge.title),
    summary: redactSecrets(bridge.summary),
    before: redactSecrets(bridge.before),
    why: redactSecrets(bridge.why),
    after: redactSecrets(bridge.after),
    rawRef: redactSecrets(bridge.rawRef),
    evidence: bridge.evidence.map((ev) => ({
      label: redactSecrets(ev.label),
      kind: ev.kind,
      copyText: redactSecrets(ev.copyText),
    })),
    beforeMeta: sanitizeCausalMeta(bridge.beforeMeta),
    whyMeta: sanitizeCausalMeta(bridge.whyMeta),
    afterMeta: sanitizeCausalMeta(bridge.afterMeta),
    excerpts: sanitizeExcerpts(bridge.excerpts),
    historicalPredecessor: sanitizePredecessor(bridge.historicalPredecessor),
  };
}

/**
 * Recursively normalizes any value into a strict JSON-safe plain value matching
 * Orca's host `z.json()` contract:
 * - Drops object properties whose value is `undefined`, `function`, or `symbol`
 * - Replaces non-finite numbers (`NaN`, `Infinity`, `-Infinity`) with `null`
 * - Converts `BigInt` to decimal string, `Date` to ISO string (or `null` if invalid),
 *   `Set` to array, `Map` to plain object, and class instances to plain `{}` objects
 * - Breaks circular references safely with `null`
 */
export function toStrictJson<T>(value: T): T {
  const seen = new WeakSet<object>();

  const convert = (input: unknown): unknown => {
    if (input === null) return null;
    if (typeof input === 'string' || typeof input === 'boolean') return input;
    if (typeof input === 'number') return Number.isFinite(input) ? input : null;
    if (typeof input === 'bigint') return input.toString();
    if (typeof input === 'undefined' || typeof input === 'function' || typeof input === 'symbol') {
      return undefined;
    }

    if (typeof input === 'object') {
      if (seen.has(input)) return null;
      seen.add(input);
      try {
        if (input instanceof Date) {
          return Number.isFinite(input.getTime()) ? input.toISOString() : null;
        }
        if (Array.isArray(input)) {
          const arr: unknown[] = [];
          for (let i = 0; i < input.length; i++) {
            const converted = convert(input[i]);
            arr.push(converted === undefined ? null : converted);
          }
          return arr;
        }
        if (input instanceof Set) {
          const arr: unknown[] = [];
          for (const item of input) {
            const converted = convert(item);
            arr.push(converted === undefined ? null : converted);
          }
          return arr;
        }
        if (input instanceof Map) {
          const obj: Record<string, unknown> = {};
          for (const [k, v] of input.entries()) {
            const converted = convert(v);
            if (converted !== undefined) {
              obj[String(k)] = converted;
            }
          }
          return obj;
        }

        const obj: Record<string, unknown> = {};
        for (const key of Object.keys(input as Record<string, unknown>)) {
          const converted = convert((input as Record<string, unknown>)[key]);
          if (converted !== undefined) {
            obj[key] = converted;
          }
        }
        return obj;
      } finally {
        seen.delete(input);
      }
    }

    return null;
  };

  const result = convert(value);
  return (result === undefined ? null : result) as T;
}

/**
 * Single authoritative exit sanitizer applied before persisting cache or sending snapshots to HUD.
 * Ensures every title, label, branch, workspace name, automation name, rawRef, and causal field is scrubbed,
 * and strips all non-JSON values (e.g. explicit `undefined` optional properties) for Orca's strict `z.json()` bridge.
 */
export function sanitizeSnapshot(snapshot: IslandSnapshot): IslandSnapshot {
  return toStrictJson({
    ...snapshot,
    islandName: snapshot.islandName ? redactSecrets(snapshot.islandName) : undefined,
    signalWarnings: snapshot.signalWarnings?.map((w) => redactSecrets(w)),
    configWarnings: snapshot.configWarnings?.map((w) => redactSecrets(w)),
    activeWorkspaces: sanitizeActiveWorkspaces(snapshot.activeWorkspaces),
    boundaryCards: snapshot.boundaryCards.map((c) => ({
      ...c,
      title: redactSecrets(c.title),
      sharedAspect: redactSecrets(c.sharedAspect),
      conclusion: redactSecrets(c.conclusion),
      splits: c.splits.map((sp) => ({
        ...sp,
        botName: redactSecrets(sp.botName),
        focus: redactSecrets(sp.focus),
      })),
    })),
    bridges: snapshot.bridges.map((b) => sanitizeLineageBridge(b)),
    bots: snapshot.bots.map((bot) => ({
      ...bot,
      soulTagline: redactSecrets(bot.soulTagline),
      stateLabel: redactSecrets(bot.stateLabel),
      signalWarnings: bot.signalWarnings?.map((w) => redactSecrets(w)),
      activeWorkspaces: sanitizeActiveWorkspaces(bot.activeWorkspaces),
      activeItems: bot.activeItems.map((it) => ({
        ...it,
        title: redactSecrets(it.title),
        status: redactSecrets(it.status),
        decision: it.decision ? redactSecrets(it.decision) : undefined,
        question: it.question ? redactSecrets(it.question) : undefined,
        description: it.description ? redactSecrets(it.description) : undefined,
        workerTitle: it.workerTitle ? redactSecrets(it.workerTitle) : undefined,
        workerAgent: it.workerAgent ? redactSecrets(it.workerAgent) : undefined,
      })),
      runningWorkers: bot.runningWorkers.map((rw) => ({
        ...rw,
        title: redactSecrets(rw.title),
        agent: redactSecrets(rw.agent),
        workspaceName: rw.workspaceName ? redactSecrets(rw.workspaceName) : undefined,
      })),
      automations: bot.automations.map((au) => ({
        ...au,
        name: redactSecrets(au.name),
        scheduleLabel: redactSecrets(au.scheduleLabel),
      })),
      repos: bot.repos.map((rp) => ({
        ...rp,
        repoName: redactSecrets(rp.repoName),
        repoPath: redactSecrets(rp.repoPath),
        branch: redactSecrets(rp.branch),
        commits: rp.commits.map((cm) => ({
          ...cm,
          sha: redactSecrets(cm.sha),
          subject: redactSecrets(cm.subject),
        })),
      })),
      recentNotes: bot.recentNotes.map((rn) => ({
        ...rn,
        relativePath: redactSecrets(rn.relativePath),
      })),
      provenance: bot.provenance.map((p) => sanitizeProvenanceNode(p)),
    })),
  });
}
