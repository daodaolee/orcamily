import type {
  BotConfig,
  HistoricalPredecessorRef,
  RetiredPredecessorConfig,
} from '../protocol.ts';

interface CompiledPredecessorSpec {
  id: string;
  label: string;
  anchorBotId: string;
  nameSource: string;
  distinctAliases: string[];
  rawSlugs: string[];
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractLabelSlugPrefix(label: string): string | null {
  const m = /^([a-z0-9_-]+)\s*[（(]/i.exec(label.trim());
  return m?.[1]?.trim() || null;
}

function extractParentheticalAlias(label: string): string | null {
  const m = /^[a-z0-9_-]+\s*[（(]([^）)]{2,32})[）)]$/i.exec(label.trim());
  return m?.[1]?.trim() || null;
}

export function predecessorClaimsBotSlug(cfg: RetiredPredecessorConfig, botId: string): boolean {
  const low = botId.trim().toLowerCase();
  if (!low) return false;
  const labelLow = cfg.label.trim().toLowerCase();
  return (
    cfg.id.trim().toLowerCase() === low ||
    labelLow.startsWith(`${low} (`) ||
    labelLow.startsWith(`${low}（`)
  );
}

function selectPredecessorTokens(
  cfg: RetiredPredecessorConfig,
  activeCollisions: Set<string>
): { tokens: string[]; distinctAliases: string[] } {
  const paren = extractParentheticalAlias(cfg.label);
  const distinct = Array.from(
    new Set([...(cfg.aliases ?? []), ...(paren ? [paren] : [])].map((t) => t.trim()).filter(Boolean))
  );
  const nonColliding = distinct.filter((t) => !activeCollisions.has(t.toLowerCase()));
  const idCollides = activeCollisions.has(cfg.id.trim().toLowerCase());
  const tokens = idCollides && nonColliding.length > 0
    ? nonColliding
    : Array.from(new Set([cfg.id.trim(), ...distinct].filter(Boolean)));
  return { tokens, distinctAliases: nonColliding };
}

/**
 * Compiles retired predecessor configs into boundary-safe regex matchers while omitting
 * directory IDs that were later reused by a newly created active bot.
 */
export function compileRetiredPredecessorSpecs(
  configs: RetiredPredecessorConfig[] = [],
  activeBots: BotConfig[] = []
): CompiledPredecessorSpec[] {
  const activeCollisions = new Set<string>();
  for (const b of activeBots) {
    activeCollisions.add(b.id.trim().toLowerCase());
    activeCollisions.add(b.name.trim().toLowerCase());
  }
  const specs: CompiledPredecessorSpec[] = [];
  for (const cfg of configs) {
    if (!cfg.id || !cfg.label || !cfg.anchorBotId) continue;
    const { tokens, distinctAliases } = selectPredecessorTokens(cfg, activeCollisions);
    const parts = tokens.map((tok) => {
      const esc = escapeRegExp(tok);
      if (!/^[a-z0-9_-]+$/i.test(tok)) return esc;
      return tok.length <= 2 ? `[「\`'"]${esc}[」\`'"]` : `(?:^|[^a-z0-9_-])${esc}(?=$|[^a-z0-9_-])`;
    });
    if (parts.length === 0) continue;
    const labelSlug = extractLabelSlugPrefix(cfg.label);
    const rawSlugs = Array.from(new Set([cfg.id.trim(), ...(labelSlug ? [labelSlug] : [])].filter(Boolean)));
    specs.push({
      id: cfg.id,
      label: cfg.label,
      anchorBotId: cfg.anchorBotId,
      nameSource: `(?:${parts.join('|')})`,
      distinctAliases,
      rawSlugs,
    });
  }
  return specs;
}

function isExplicitPredecessorMigrationClause(clause: string, spec: CompiledPredecessorSpec): boolean {
  const n = spec.nameSource;
  const idEsc = escapeRegExp(spec.id);
  const patterns = [
    new RegExp(`(?:并入|迁入|合并|取代|替代|接管|承接)\\s*(?:原\\s*)?(?:Bot\\s*)?[「\`'"]*${n}`, 'i'),
    new RegExp(`(?:将|把|从|自)\\s*(?:原\\s*)?[「\`'"]*${n}[^，。；\\n]{0,42}?(?:迁入|并入|合并|移交|拆出|收口至|归拢至)`, 'i'),
    new RegExp(`原\\s*(?:Bot\\s*)?[「\`'"]*${n}`, 'i'),
    new RegExp(`(?:原\\s*)?[「\`'"]*${idEsc}[」\`'"]*\\s*[（(][^）)]{0,24}?${n}`, 'i'),
    new RegExp(`${n}(?:[^）)\\n]{0,24}[）)]|\\s*[（(][^）)]{1,16}[）)])?\\s*(?:待主人|已|于[^，。；\\n]{1,16})?(?:彻底)?(?:归档|删除|清理|停用|并入|迁入|移交)`, 'i'),
    new RegExp(`(?:merged\\s+from|migrated\\s+from|superseded|replaced|retired|former)\\s+(?:bot\\s+)?[「\`'"]*${n}`, 'i'),
    new RegExp(`${n}\\s+(?:was\\s+)?(?:retired|archived|merged\\s+into|deprecated)`, 'i'),
  ];
  return patterns.some((re) => re.test(clause));
}

function isExplicitRawIdRetirementClause(rawClause: string, rawId: string): boolean {
  const idEsc = escapeRegExp(rawId.trim());
  if (!idEsc) return false;
  const patterns = [
    new RegExp(`原\\s*(?:Bot\\s*)?[「\`'"]*(?:bots\\/)?${idEsc}(?=$|[^a-z0-9_-])`, 'i'),
    new RegExp(`(?:将|把)\\s*原?\\s*[「\`'"]*bots\\/${idEsc}(?=$|[^a-z0-9_-])`, 'i'),
    new RegExp(`(?:former|retired)\\s+(?:bot\\s+)?[「\`'"]*(?:bots\\/)?${idEsc}(?=$|[^a-z0-9_-])`, 'i'),
    new RegExp(`[「\`'"]+(?:bots\\/)?${idEsc}[」\`'"]+[^，。；\\n]{0,20}?(?:彻底)?(?:归档|删除|清理|停用)`, 'i'),
  ];
  return patterns.some((re) => re.test(rawClause));
}

function scopeMatchesPredecessorAlias(cleanScope: string, spec: CompiledPredecessorSpec): boolean {
  if (!cleanScope) return false;
  const lowScope = cleanScope.toLowerCase();
  if (lowScope.includes(spec.label.trim().toLowerCase())) return true;
  const parts = cleanScope.split(/[/&、,，]+/).map((p) => p.trim().toLowerCase()).filter(Boolean);
  return spec.distinctAliases.some((alias) => {
    const aLow = alias.toLowerCase();
    return aLow.length >= 2 && parts.some((p) => p === aLow || p.includes(`(${aLow})`) || p.includes(`（${aLow}）`));
  });
}

function splitPredecessorClauses(cleanScope: string, bodyText: string): string[] {
  const bodyWithoutHeader = bodyText.replace(/^###\s+\d{4}-\d{2}-\d{2}\s*·\s*\[[^\]]+\]\s*/m, '');
  return `${cleanScope}。${bodyWithoutHeader}`
    .split(/[。；\n]+/)
    .map((c) => c.trim())
    .filter(Boolean);
}

export function detectHistoricalPredecessor(
  cleanScope: string,
  cleanBody: string,
  primaryBotIds: string[],
  retiredPredecessors: RetiredPredecessorConfig[] = [],
  activeBots: BotConfig[] = [],
  rawBody = ''
): HistoricalPredecessorRef | undefined {
  if (retiredPredecessors.length === 0) return undefined;
  const specs = compileRetiredPredecessorSpecs(retiredPredecessors, activeBots);
  if (specs.length === 0) return undefined;

  const clauses = splitPredecessorClauses(cleanScope, cleanBody);
  const rawClauses = rawBody ? splitPredecessorClauses('', rawBody) : [];

  for (const spec of specs) {
    const matched =
      scopeMatchesPredecessorAlias(cleanScope, spec) ||
      clauses.some((clause) => isExplicitPredecessorMigrationClause(clause, spec)) ||
      rawClauses.some((clause) => spec.rawSlugs.some((slug) => isExplicitRawIdRetirementClause(clause, slug)));
    if (matched) {
      const anchor = primaryBotIds.find((id) => !spec.rawSlugs.includes(id)) || spec.anchorBotId;
      return { id: spec.id, label: spec.label, anchorBotId: anchor };
    }
  }
  return undefined;
}

export function matchesScopePartToken(partLow: string, tok: string, _bot: BotConfig): boolean {
  const tLow = tok.toLowerCase();
  if (!tLow) return false;
  if (partLow === tLow) return true;
  if (/^bot(-\d+)?$/.test(tLow) || tLow.length < 2) return false;
  // Short (2-3 char) ASCII slugs/names (`ai`, `api`, `fde`) only match exact standalone scope segments.
  if (/^[a-z0-9_-]{2,3}$/.test(tLow)) return false;
  if (/^[a-z0-9_-]+$/i.test(tLow)) {
    const escaped = escapeRegExp(tLow);
    return new RegExp(`(?:^|[^a-z0-9_-])${escaped}(?:$|[^a-z0-9_-])`, 'i').test(partLow);
  }
  return partLow.includes(tLow);
}

function containsBoundedToken(haystackLow: string, token: string): boolean {
  const tLow = token.trim().toLowerCase();
  if (!tLow) return false;
  if (/^[a-z0-9_-]+$/i.test(tLow)) {
    const esc = escapeRegExp(tLow);
    return new RegExp(`(?:^|[^a-z0-9_-])${esc}(?=$|[^a-z0-9_-])`, 'i').test(haystackLow);
  }
  return haystackLow.includes(tLow);
}

/**
 * Returns true when a historical record mentions a retired predecessor that previously owned
 * `bot.id` (via its distinct non-colliding alias/migration) without naming the new `bot.name`.
 */
export function isReusedSlugClaimedByPredecessor(
  bot: BotConfig,
  cleanScope: string,
  cleanBody: string,
  predecessor: HistoricalPredecessorRef | undefined,
  retiredPredecessors: RetiredPredecessorConfig[] = []
): boolean {
  const dirSlug = bot.botDir ? bot.botDir.replace(/\/+$/, '').split(/[\\/]/).pop() ?? '' : '';
  const claiming = retiredPredecessors.filter(
    (cfg) => predecessorClaimsBotSlug(cfg, bot.id) || (dirSlug && predecessorClaimsBotSlug(cfg, dirSlug))
  );
  if (claiming.length === 0) return false;

  const combinedLow = `${cleanScope}\n${cleanBody}`.toLowerCase();
  const botIdLow = bot.id.toLowerCase();
  const strongTokens = [bot.name, ...bot.aliases]
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length >= 2 && t !== botIdLow);
  if (strongTokens.some((tok) => containsBoundedToken(combinedLow, tok))) return false;

  if (predecessor && claiming.some((c) => c.id === predecessor.id)) return true;
  const specs = compileRetiredPredecessorSpecs(claiming, [bot]);
  return specs.some((s) => s.distinctAliases.some((a) => containsBoundedToken(combinedLow, a)));
}
