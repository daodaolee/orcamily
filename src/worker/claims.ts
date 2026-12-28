import type { BotConfig } from '../protocol.ts';
import type { RawLineageHandoff } from './provenance.ts';

export function normalizeApostrophes(text: string): string {
  return text.replace(/[\u2018\u2019\u02BC\u2032\uFF07]/g, "'");
}

const inventory =
  /\bbot\s+list\b|\broster\b|list of (?:active )?bots|(?:active )?bots\s*[:：]|名单|名册|清单|花名册|[共计]\s*\d+\s*(?:个|位|名)/i;
const rosterHead =
  /^[^：:]{0,28}(?:\bbot\s+list\b|\broster\b|list of (?:active )?bots|(?:active )?bots|名单|名册|清单|花名册)\s*[:：]/i;
const action =
  /提到|提及|联动|询问|转交|发给|移交|同步|交接|并入|合并|接管|承接|拆出|协同|配合|共享|召回|抄送|通知|联系|(?<!申)请|让|叫|更新|维护|整理|确认|核对|直接去问|问\s*bot:|\b(?:ask\w*|mention\w*|contact\w*|handoff|hand\s*off|collaborat\w*|sync\w*|updat\w*|maintain\w*|confirm\w*|verif\w*)\b/i;

function filterSentenceClauses(sentence: string): string[] {
  const parts = sentence.split(
    /[；;]+|而是|但是|但(?=笔记|提到|提及)|[，,](?=[^，,；;\n]{0,20}(?:提到|提及|询问|转交|发给|移交|联动|同步|抄送|(?<!申)请|让|叫|更新|维护|整理|确认|核对|\b(?:ask\w*|mention\w*|contact\w*|updat\w*|confirm\w*)\b))/i
  );
  const kept: string[] = [];
  let inRoster = false;
  for (const raw of parts) {
    const part = raw.trim();
    if (!part) continue;
    const startsRoster = rosterHead.test(part) || (inventory.test(part) && !action.test(part));
    if (startsRoster) {
      inRoster = true;
      continue;
    }
    if (inRoster) {
      if (!action.test(part)) continue;
      inRoster = false;
    }
    if ((part.match(/[（(]\s*bot(?:-[\w-]+)?\s*[)）]/gi)?.length ?? 0) >= 2) continue;
    const entries = part.match(/(?:\bbot:|bots\/)/gi)?.length ?? 0;
    if (entries < 2 || action.test(part)) kept.push(part);
  }
  return kept;
}

// A roster and a real reference may share a line or sentence; keep list scope across semicolons until a sentence break or action verb.
export function referenceClauses(text: string): string {
  return normalizeApostrophes(text)
    .split(/[。！!？?\n]+|\.\s+/)
    .flatMap((s) => filterSentenceClauses(s))
    .join('；');
}

const delivery =
  /移交|转交|交付|交接|派单|派活|流转|移入|并入|合并|迁入|拆出|交给|发给|发送给|递交|送达|转给|\b(?:handed (?:off|over|it to)|sent|delivered|routed|dispatched|passed|merged|migrated|split off|transferred)\b/i;
const receipt =
  /签收|接收了|收到|接管|接手|\b(?:received|acknowledged receipt|took over)\b/i;
const negatedVerb =
  /不(?:再|予|曾|会|能|可|得|宜|必|用|须|是|允许|同意|批准|打算|准备|计划|拟|向|给|对|从|由|把|将)?\s*(?:正式\s*)?(?:移交|转交|交付|交接|派单|派活|流转|移入|并入|合并|迁入|拆出|交给|发给|发送|递交|送达|转给|签收|接收|收到|接管|接手)/;
const futureJiang =
  /(?<!已)将(?:\s*(?:于|在|会|要|再|先|尽快|陆续|分批|择期|按期|正式))?\s*(?:移交|转交|交付|交接|派单|派活|流转|移入|并入|合并|迁入|拆出|交给|发给|发送给|递交|送达|转给|签收|接收|收到|接管|接手|向|给|由|从|把)/;
const unreal =
  /未|没|并非|不是|不曾|不会|不能|不再|不予|不允许|无需|无须|不必|不用|毋须|切勿|暂不|永不|决不|绝不|并不|仍不|尚不|概不|否认|否定|拒绝|约定|约好|批准|同意|许可|获批|申请|放行(?!后)|授予|禁止|取消|失败|暂缓|待定|尚待|有待|等待|留待|^待|(?<!模|虚|比|草)拟(?=\s*(?:于|将|向|给|对|往|至|把|由|从|自|在|按|正式|尽快|择期|分批|陆续|先|再|移|转|交|派|流|并|合|迁|拆|发|递|送|签|接|收))|打算|企图|试图|计划(?!书|表|稿|案|册|文档|文件|材料|清单)|准备|预约|预定|预计|即将|将要|将于|明天|明日|下周|以后|将来|今后|可以|可按|允许|获准|授权(?!后)|是否|如果|如需|[?？]|\b(?:not|never|no|cannot|will|shall|may|can|could|would|scheduled|planned|(?<!(?:the|a|an|this|that)\s)pending|approved|permitted|allowed|authorized|permission|tomorrow|if|yet\s+to|fail(?:ed|s|ing)?|cancell?(?:ed|ing|ation)?|cancels?|den(?:y|ies|ied|ying)|refus(?:e|es|ed|ing)|reject(?:s|ed|ing)?|declin(?:e|es|ed|ing)|intend(?:s|ed|ing)?\s+to|going\s+to|about\s+to|supposed\s+to|expected\s+to)\b|n't\b/i;
const completedDisposalVerb =
  /(?:移交|转交|交付|交接|派单|派活|流转|移入|并入|合并|迁入|拆出|交给|发给|发送给|发送|递交|送达|转给|签收|接收|收到|接管|接手)[^，,。；;\n]*(?:(?<!为|除)了(?!解)|完成|完毕|成功)/;
const explicitComplete =
  /已(?!确认(?:不|未|没|无需|无须|不必|不用|暂不))|完成|成功|完毕|(?<!为|除)了(?!解)|\b(?:handed|sent|delivered|routed|dispatched|passed|merged|migrated|split off|transferred|received|acknowledged|took)\b/i;
const formalBlockedPrefix =
  /未|没|不|莫|勿|毋|尚|待(?!审)|(?<!模|虚|比|草)拟|打算|企图|试图|准备|计划(?!书|表|稿|案|册|文档|文件|材料|清单)/;
const nonTransferMeta =
  /与\s*\d{4}-\d{2}-\d{2}|一并生效|名单|名册|交付通知|交付日期|交付时间|交付排期|交付方案|交付标准|交付要求|签收通知/;

function hasUncompletedJiang(clause: string): boolean {
  if (!/(?<!已|已经|老|麻|名|猛|主|大|少|中|上|准)将/.test(clause) || /已[^将]*将/.test(clause)) return false;
  return !completedDisposalVerb.test(clause);
}

// Bare "正式" never proves execution when any future, intent, pending, negation, or uncompleted "将" precedes it in the clause.
export function hasCompletion(clause: string): boolean {
  if (explicitComplete.test(clause)) return true;
  const idx = clause.indexOf('正式');
  if (idx < 0) return false;
  const prefix = clause.slice(0, idx);
  if (formalBlockedPrefix.test(prefix)) return false;
  return !(/将/.test(prefix) && !/已[^将]*将/.test(prefix));
}

function isUnreal(clause: string): boolean {
  return unreal.test(clause) || negatedVerb.test(clause) || futureJiang.test(clause) || hasUncompletedJiang(clause);
}

function escapeRe(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsBotName(zone: string, name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed) return false;
  if (/^[A-Za-z0-9_-]+$/.test(trimmed)) {
    return new RegExp(`(?:^|[^A-Za-z0-9_-])${escapeRe(trimmed)}(?=$|[^A-Za-z0-9_-])`, 'i').test(zone);
  }
  return zone.includes(trimmed);
}

function botNamesPattern(bots: Map<string, BotConfig>): string {
  const names = [...bots.values()]
    .flatMap((b) => [b.name, ...(b.aliases ?? [])])
    .map((n) => n?.trim())
    .filter((n): n is string => Boolean(n))
    .sort((a, b) => b.length - a.length);
  return names.map(escapeRe).join('|');
}

function pullPrepositionTargets(text: string, re: RegExp, bucket: string[]): string {
  return text.replace(re, (_full, who: string) => {
    bucket.push(who);
    return ' ';
  });
}

function splitParticipantZones(before: string, after: string, receiver: boolean, pat: string) {
  const sourceParts: string[] = [];
  const targetParts: string[] = [];
  if (receiver) {
    const passive = before.match(new RegExp(`(?:^|[已现并])?由\\s*(${pat})\\s*(?:正式|全部|统一)?$`, 'i'));
    if (passive) {
      targetParts.push(passive[1]!);
      const prefix = pullPrepositionTargets(
        before.slice(0, passive.index),
        new RegExp(`(?:向|给|对|往|至)\\s*(${pat})`, 'gi'),
        targetParts
      );
      sourceParts.push(prefix, after);
    } else {
      const cleanBefore = pullPrepositionTargets(before, new RegExp(`(?:从|自)\\s*(${pat})`, 'gi'), sourceParts);
      targetParts.push(cleanBefore);
      sourceParts.push(after);
    }
    return { sourceZone: sourceParts.join(' '), targetZone: targetParts.join(' ') };
  }
  const cleanBefore = pullPrepositionTargets(before, new RegExp(`(?:向|给|对|往|至)\\s*(${pat})`, 'gi'), targetParts);
  const cleanAfter = pullPrepositionTargets(after, new RegExp(`\\bby\\s+(${pat})`, 'gi'), sourceParts);
  sourceParts.push(cleanBefore);
  targetParts.push(cleanAfter);
  return { sourceZone: sourceParts.join(' '), targetZone: targetParts.join(' ') };
}

function matchesDirection(
  clause: string,
  verb: RegExpMatchArray,
  receiver: boolean,
  h: RawLineageHandoff,
  bots: Map<string, BotConfig>
): boolean {
  const pat = botNamesPattern(bots);
  if (!pat) return true;
  const before = clause.slice(0, verb.index);
  const after = clause.slice(verb.index! + verb[0].length);
  const { sourceZone, targetZone } = splitParticipantZones(before, after, receiver, pat);
  for (const bot of bots.values()) {
    const names = [bot.name, ...(bot.aliases ?? [])].filter(Boolean);
    if (bot.id !== h.toBotId && names.some((n) => containsBotName(targetZone, n))) return false;
    if (bot.id !== h.fromBotId && names.some((n) => containsBotName(sourceZone, n))) return false;
  }
  return true;
}

function executed(clause: string, h: RawLineageHandoff, bots: Map<string, BotConfig>, currentNegated: boolean): boolean {
  if (!clause || isUnreal(clause) || nonTransferMeta.test(clause)) return false;
  if (currentNegated && /^(?:此前|上次|早先|先前|往期|过去|之前)/.test(clause)) return false;
  const accepted = clause.match(receipt);
  const verb = accepted ?? clause.match(delivery);
  if (!verb || !hasCompletion(clause)) return false;
  return matchesDirection(clause, verb, !!accepted, h, bots);
}

export function isPermissionReleaseOnlyHandoff(h: RawLineageHandoff, bots = new Map<string, BotConfig>()) {
  if (h.bridgeType !== 'verified-handoff' || !['handoff', 'merge'].includes(h.kind)) return false;
  const parts = [h.summary, h.after].filter(Boolean).map(normalizeApostrophes);
  const text = (parts.length ? parts : [normalizeApostrophes(h.title)]).join('；');
  const claims = text.split(/[，,。；;\n]|\.\s+|但|而是|并且|并(?=已|由|经|正式|尚未|没有|未|不)|\bbut\b/i);
  const currentNegated = claims.some((c) => /(?:本次|此次|这次|本轮|当前|目前)/.test(c) && isUnreal(c));
  if (claims.some((part) => executed(part.trim(), h, bots, currentNegated))) return false;
  if (claims.some((part) => isUnreal(part))) return true;
  // A recorded retirement may describe the resulting state in a separate field.
  const retired = h.historicalPredecessor && h.evidence?.some((e) => e.kind === 'predecessor');
  const consolidated = /并入|合并|迁入|consolidated|merged/i.test(h.title + h.summary);
  const archived = /已归档|已撤销|已退役|归档完毕|archived|retired/i.test(h.after + h.summary);
  return !(retired && consolidated && (archived || h.kind === 'merge'));
}
