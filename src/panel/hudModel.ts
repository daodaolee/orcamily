import {
  redactSecrets,
  type BotSnapshot,
  type IslandSnapshot,
  type LineageBridge,
  type SignalQuality,
} from '../protocol.ts';

export function navigation(s?: IslandSnapshot, firstSuccess = false, dismissed = false) {
  const canExplore = s?.sourceMode === 'auto' && s.activeBotCount <= 1;
  const canReturn = s?.sourceMode === 'demo';
  const tags =
    s?.tags.filter(
      (t) =>
        s.bots.some((b) => b.config.tags.includes(t.id)) || s.boundaryCards.some((c) => c.tag === t.id)
    ) ?? [];
  const populated = !!s?.activeBotCount;
  return {
    canExplore,
    canReturn,
    populated,
    tags,
    autoGuide: firstSuccess && canExplore && !dismissed && !s?.configWarnings?.length,
    hasLens: populated && tags.length > 0,
    hasLineage: populated && !!s && (s.bridges.length > 0 || s.bots.some(b => b.provenance.length > 0)),
  };
}

export function residentState(bot: BotSnapshot, quality?: SignalQuality) {
  const signal = bot.signalQuality ?? quality;
  if (signal === 'unavailable') return 'unavailable';
  if (signal === 'partial' && bot.state === 'idle') return 'partial';
  if (bot.paused && bot.state === 'idle') return 'paused';
  return bot.state;
}

export function validDay(day: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().startsWith(day)
  );
}

export function lineage(
  bridges: LineageBridge[],
  person: string | null,
  include: boolean,
  day: string | null,
  selected: string | null
) {
  const related = bridges.filter(
    (b) =>
      !person ||
      person === b.fromBotId ||
      person === b.toBotId ||
      person === b.historicalPredecessor?.anchorBotId
  );
  const kinds = related.filter((b) => include || b.kind === 'verified-handoff');
  const dates = [...new Set(kinds.map((b) => b.date).filter(validDay))].sort();
  const date = day && dates.includes(day) ? day : null;
  const events = kinds
    .filter((b) => !date || b.date === date)
    .sort(
      (a, b) =>
        (validDay(b.date) ? b.date : '').localeCompare(validDay(a.date) ? a.date : '') ||
        Number(a.kind === 'mention') - Number(b.kind === 'mention') ||
        a.id.localeCompare(b.id)
    );
  const current = events.find((b) => b.id === selected) ?? events[0];
  return { dates, date, eligible: kinds, events, current, hasMentions: related.some((b) => b.kind === 'mention') };
}

export function quote(value: string) {
  return "'" + redactSecrets(value).replaceAll("'", "'\\''") + "'";
}

export function copyActions(bot: BotSnapshot, demo: boolean, subject: string, body: string) {
  if (demo) return [];
  const { name, botDir, boundRepos } = bot.config;
  const paths = [...new Set([...bot.repos.map((r) => r.repoPath), ...boundRepos].filter(Boolean))];
  const parts = paths.map((p) => p.split(/[\\/]/).filter(Boolean));
  const actions = [];
  if (name)
    actions.push({
      kind: 'handoff' as const,
      label: name,
      text: `orca orchestration send --to ${quote('bot:' + name)} --type handoff --subject ${quote(subject)} --body ${quote(body)}`,
    });
  if (botDir)
    actions.push({
      kind: 'folder' as const,
      label: botDir.replace(/^\/(?:Users|home)\/[^/]+(?=\/)/, '~'),
      text: redactSecrets(botDir),
    });
  return [
    ...actions,
    ...paths.map((path, i) => {
      const same = parts.some((p, j) => j !== i && p.at(-1) === parts[i].at(-1));
      return {
        kind: 'repo' as const,
        label: parts[i].slice(same ? -2 : -1).join('/') || path,
        text: `cd ${path.startsWith('-') ? '-- ' : ''}${quote(path)}`,
      };
    }),
  ];
}
