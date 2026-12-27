import { isTransfer, type IslandSnapshot, type LineageBridge, type ProvenanceNode } from '../../protocol.ts';
import { validDay } from '../hudModel.ts';
import { bridgeKind, eventKind } from '../registry.ts';

export const sections = ['transfer', 'reference', 'journal'] as const;
export type Section = (typeof sections)[number];
export interface Story {
  id: string;
  section: Section;
  date: string;
  people: string[];
  entry: LineageBridge | ProvenanceNode;
  kind: ReturnType<typeof eventKind>;
}

export function stories(s: IslandSnapshot, person: string | null = null): Story[] {
  const found = new Map<string, Story>();
  const linked = new Set<string>();
  const residents = new Set(s.bots.map(b => b.config.id));
  for (const b of s.bridges) {
    if (b.provenanceNodeId) linked.add(b.provenanceNodeId);
    const people = [...new Set([b.fromBotId, b.toBotId, b.historicalPredecessor?.anchorBotId]
      .filter((id): id is string => !!id && residents.has(id)))];
    found.set(b.id, {
      id: b.id, date: b.date, entry: b, people, kind: bridgeKind(b, s),
      section: isTransfer(b) ? 'transfer' : b.kind === 'mention' ? 'reference' : 'journal',
    });
  }
  for (const b of s.bots) {
    for (const entry of b.provenance) {
      if (linked.has(entry.id)) continue;
      const id = 'record:' + entry.id;
      const prior = found.get(id);
      if (prior) {
        if (!prior.people.includes(b.config.id)) prior.people.push(b.config.id);
        continue;
      }
      found.set(id, {
        id, entry, section: 'journal', date: entry.date, kind: eventKind(entry.kind),
        people: [...new Set([b.config.id, ...entry.botIds.filter(key => residents.has(key))])],
      });
    }
  }
  return Array.from(found.values()).filter(e => !person || e.people.includes(person))
    .sort((a, b) => b.date.localeCompare(a.date) || sections.indexOf(a.section) - sections.indexOf(b.section));
}

export function bookPage(book: Story[], month?: string, day?: string | null, id?: string | null, section?: Section) {
  const dates = [...new Set(book.map(e => e.date).filter(validDay))].sort();
  const undated = book.some(e => !validDay(e.date));
  const active = book.find(e => e.id === id);
  const latest = book.find(e => e.section === 'transfer' && validDay(e.date));
  const initial = active ?? book.find(e => e.date === latest?.date && e.section === 'transfer' &&
    'fromBotId' in e.entry && !e.entry.historicalPredecessor && !e.entry.fromHistoricalLabel) ?? latest;
  const period = month ?? (initial ? validDay(initial.date) ? initial.date.slice(0, 7) : '' : dates.at(-1)?.slice(0, 7) ?? '');
  const days = dates.filter(d => d.startsWith(period + '-'));
  const date = [day, active?.date, initial?.date].find(d => d && days.includes(d)) ?? days.at(-1) ?? null;
  const today = book.filter(e => period ? e.date === date : !validDay(e.date));
  const selected = today.find(e => e.id === id) ?? today.find(e => e.section === section)
    ?? today.find(e => e === initial) ?? today[0];
  const entries = today.filter(e => e.section === selected?.section);
  return { period, date, days, dates, today, entries, current: selected as Story | undefined, undated };
}

export type Page = ReturnType<typeof bookPage>;

export function stonePositions(count: number, capacity: number) {
  const rows = Math.ceil(count / Math.max(1, capacity));
  const columns = rows ? Math.ceil(count / rows) : 0;
  return Array.from({ length: count }, (_, i) => {
    const row = Math.floor(i / columns);
    const reverse = row % 2 === 1;
    const turn = (i + 1) % columns === 0;
    return { row, col: reverse ? columns - 1 - i % columns : i % columns,
      link: i === count - 1 ? '' : turn ? 'down' : reverse ? 'left' : 'right' };
  });
}
