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
  /未|没|并非|不是|不曾|不会|不能|不再|不予|不允许|无需|无须|不必|不用|毋须|切勿|暂不|永不|决不|绝不|并不|仍不|尚不|概不|否认|否定|拒绝|驳回|退回|撤回|否决|搁置|传闻|谣言|误传|辟谣|约定|约好|批准|同意|许可|获批|申请|放行(?!后)|授予|禁止|取消|失败|暂缓|待定|尚待|有待|等待|留待|^待|(?<!模|虚|比|草)拟(?=\s*(?:于|将|向|给|对|往|至|把|由|从|自|在|按|正式|尽快|择期|分批|陆续|先|再|移|转|交|派|流|并|合|迁|拆|发|递|送|签|接|收))|打算|企图|试图|计划(?!书|表|稿|案|册|文档|文件|材料|清单)|准备|预约|预定|预计|即将|将要|将于|明天|明日|下周|以后|将来|今后|可以|可按|允许|获准|授权(?!后)|是否|如果|如需|(?<!般|宛|恍|自|相|兰|杜)若(?!干|水)|[?？]|\b(?:not|never|no|nothing|cannot|will|shall|may|can|could|would|scheduled|planned|(?<!(?:the|a|an|this|that)\s)pending|approved|permitted|allowed|authorized|permission|tomorrow|if|yet\s+to|rumou?rs?|fail(?:ed|s|ing)?|cancell?(?:ed|ing|ation)?|cancels?|den(?:y|ies|ied|ying)|refus(?:e|es|ed|ing)|reject(?:s|ed|ing)?|declin(?:e|es|ed|ing)|intend(?:s|ed|ing)?\s+to|going\s+to|about\s+to|supposed\s+to|expected\s+to)\b|n't\b/i;
const completedDisposalVerb =
  /(?:移交|转交|交付|交接|派单|派活|流转|移入|并入|合并|迁入|拆出|交给|发给|发送给|发送|递交|送达|转给|签收|接收|收到|接管|接手)[^，,。；;\n]*(?:(?<!为|除)了(?!解)|完成|完毕|成功)/;
const explicitComplete =
  /已(?!确认(?:不|未|没|无需|无须|不必|不用|暂不))|完成|成功|完毕|(?<!为|除)了(?!解)|\b(?:handed|sent|delivered|routed|dispatched|passed|merged|migrated|split off|transferred|received|acknowledged|took)\b/i;
const formalBlockedPrefix =
  /未|没|不|莫|勿|毋|尚|待(?!审)|(?<!模|虚|比|草)拟|打算|企图|试图|准备|计划(?!书|表|稿|案|册|文档|文件|材料|清单)/;
const nonTransferMeta =
  /(?:一[并起]|同步|同时|共同)\s*生效|生效(?!后|的)|名单|名册|交付通知|交付日期|交付时间|交付排期|交付方案|交付标准|交付要求|签收通知/;
const claimSplitRe =
  /[，,。；;\n]|\.\s+|但|而是|并且|并(?=已|由|经|正式|尚未|没有|未|不)|\bbut\b/i;
const benignPolicyHeader =
  /(?<!未|没|不|非|莫|勿|毋|待)(?:解除(?:原)?(?:暂不|不|禁止|限制)?[^：:，,。；;\n]{0,16}?(?:限制|禁令|隔离)|放行|批准|同意|许可|获批|授予|允许|获准|授权)|\b(?:approved|permitted|allowed|authorized|permission|unblocked?|lifted)\b/gi;
const modifierBlockedVerb =
  /将|把|向|给|从|由|移交|转交|交付|交接|派单|派活|流转|移入|并入|合并|迁入|拆出|交给|发给|发送|递交|送达|转给|签收|接收|收到|接管|接手|确认|确定|核实|核准|允许|批准|同意|许可|获批|获准|授权|放行|授予|禁止|取消|拒绝|驳回|退回|撤回|否决|发现|看到|看见|见到|查到|查明|找到|听说|听到|听见|得知|知晓|获知|证实|证明|说明|表示|显示|表明|提及|提到|通知|告知|认为|觉得|怀疑|知道|记得|对方|任何|关于|有关/;
const embeddedMatrixPrefix =
  /(?:不|非|未|没|无|勿|毋|莫|了|沿用|引用|参考|参照|收录|指向|采用|复用|套用|借用|使用|调用|查阅|查看|调阅|读取|检索|核查|核对|对比|比对|对照|汇总|统计|列举|包含|涵盖|涉及|关联|绑定|基于|依据|按照|根据|针对|关于|依托|借助|围绕)\s*/;
const nonPredicateSuffix =
  /(?:的|议案|提议|提案|方案|事项|问题|申请|请求|草案|争议|纠纷|意见|建议|通知|排期|标准|要求|日期|时间)/;
const completedDirectTransfer = new RegExp(
  `(?<!${embeddedMatrixPrefix.source})已(?:经)?\\s*(?:正式\\s*|实际\\s*|全部\\s*|统一\\s*|一并\\s*|同步\\s*)*(?:(?:向|给|对|往|至|从|自|由)\\s*[^，,。；;\\n不未没无勿毋莫]{1,16}?\\s*(?:正式\\s*|实际\\s*|全部\\s*|统一\\s*|一并\\s*|同步\\s*)*)?(?:移交|转交|交付|交接|派单|派活|流转|移入|并入|合并|迁入|拆出|交给|发给|发送给|递交|送达|转给|签收|接收了|收到|接管|接手)(?!\\s*${nonPredicateSuffix.source})`
);
const completedDisposalTransfer = new RegExp(
  `(?<!${embeddedMatrixPrefix.source})已(?:经)?\\s*(?:正式\\s*|实际\\s*|全部\\s*|统一\\s*|一并\\s*|同步\\s*)*(?:将|把)\\s*[^，,。；;\\n]{1,40}?(?<!不|非|未|没|无|勿|毋|莫|的|的 )(?:移交|转交|交付|交接|派单|派活|流转|移入|并入|合并|迁入|拆出|交给|发给|发送给|递交|送达|转给)(?!\\s*${nonPredicateSuffix.source})`
);
const itemModifierRe =
  /(?<!并|从|绝|决|终|永|毫|断|概)(?:尚未|仍未|还未|(?<!尚|仍|还)未|待)([^，,。；;\n的]{1,8})的(?=\s*(?:[、及和与或]\s*(?:尚未|仍未|还未|未|待)[^，,。；;\n的]{1,8}的\s*)*[^\s，,。；;\n。！!？?])/g;

function stripCompletedItemModifiers(clause: string): string {
  const colonIdx = clause.indexOf('：');
  const head = colonIdx > 0 ? clause.slice(0, colonIdx + 1) : '';
  const target = colonIdx > 0 ? clause.slice(colonIdx + 1) : clause;
  if (!completedDirectTransfer.test(target) && !completedDisposalTransfer.test(target)) {
    return clause;
  }
  return (
    head +
    target.replace(itemModifierRe, (full, body: string) =>
      modifierBlockedVerb.test(body) ? full : ''
    )
  );
}

function isBlockingTopicHeader(head: string): boolean {
  if (nonTransferMeta.test(head) || inventory.test(head)) return true;
  const cleaned = head.replace(benignPolicyHeader, ' ').trim();
  return Boolean(cleaned) && (/(?:^|[^暂])不(?!同(?!意))|[莫勿毋]/.test(cleaned) || isUnreal(cleaned));
}

function hasBlockingTopicPrefix(clause: string): boolean {
  const idx = clause.indexOf('：');
  return idx >= 2 && idx <= 30 && isBlockingTopicHeader(clause.slice(0, idx).trim());
}

function splitTopicSentence(sentence: string): string[] {
  const m = sentence.trim().match(/^([^：:，,。；;！!？?\n]{2,30})(?:：|:\s+)(.+)$/);
  if (!m) return sentence.split(claimSplitRe);
  const head = m[1]!.trim();
  const body = m[2]!.trim();
  if (!isBlockingTopicHeader(head)) return body.split(claimSplitRe);
  const [scoped, ...contrast] = body.split(/但|而是|\bbut\b/i);
  const headClaims = (scoped ?? '')
    .split(claimSplitRe)
    .filter(Boolean)
    .map((c) => `${head}：${c.trim()}`);
  return [...headClaims, ...contrast.flatMap((c) => c.split(claimSplitRe))];
}

function splitClaims(text: string): string[] {
  return text
    .split(/[。；;\n]+|\.\s+/)
    .flatMap((s) => (s.trim() ? splitTopicSentence(s) : []))
    .map((c) => c.trim())
    .filter(Boolean);
}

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
  if (hasBlockingTopicPrefix(clause)) return true;
  const scoped = stripCompletedItemModifiers(clause);
  return unreal.test(scoped) || negatedVerb.test(scoped) || futureJiang.test(scoped) || hasUncompletedJiang(scoped);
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
  const scoped = stripCompletedItemModifiers(clause);
  if (!scoped || isUnreal(scoped) || nonTransferMeta.test(scoped)) return false;
  if (currentNegated && /^(?:此前|上次|早先|先前|往期|过去|之前)/.test(scoped)) return false;
  const accepted = scoped.match(receipt);
  const verb = accepted ?? scoped.match(delivery);
  if (!verb || !hasCompletion(scoped)) return false;
  return matchesDirection(scoped, verb, !!accepted, h, bots);
}

export function classifyMemoryDecisionKind(
  text: string,
  hasHistoricalPredecessor = false
): 'merge' | 'handoff' | 'decision' {
  const normalized = normalizeApostrophes(text);
  const claims = splitClaims(normalized);
  const currentNegated = claims.some((c) => /(?:本次|此次|这次|本轮|当前|目前)/.test(c) && isUnreal(c));
  let sawHandoff = false;
  for (const raw of claims) {
    const scoped = stripCompletedItemModifiers(raw);
    if (!scoped || isUnreal(scoped) || nonTransferMeta.test(scoped)) continue;
    if (currentNegated && /^(?:此前|上次|早先|先前|往期|过去|之前)/.test(scoped)) continue;
    if (!(receipt.test(scoped) || delivery.test(scoped)) || !hasCompletion(scoped)) continue;
    if (/并入|合并|迁入|\bmerged?\b/i.test(scoped)) return 'merge';
    sawHandoff = true;
  }
  if (sawHandoff) return 'handoff';
  if (
    hasHistoricalPredecessor &&
    !claims.some((part) => isUnreal(part)) &&
    /并入|合并|迁入|\b(?:consolidated|merged)\b/i.test(normalized) &&
    /已归档|已撤销|已退役|归档完毕|\b(?:archived|retired)\b/i.test(normalized)
  ) {
    return 'merge';
  }
  return 'decision';
}

export function isPermissionReleaseOnlyHandoff(h: RawLineageHandoff, bots = new Map<string, BotConfig>()) {
  if (h.bridgeType !== 'verified-handoff' || !['handoff', 'merge'].includes(h.kind)) return false;
  const parts = [h.summary, h.after].filter(Boolean).map(normalizeApostrophes);
  const text = (parts.length ? parts : [normalizeApostrophes(h.title)]).join('；');
  const claims = splitClaims(text);
  const currentNegated = claims.some((c) => /(?:本次|此次|这次|本轮|当前|目前)/.test(c) && isUnreal(c));
  if (claims.some((part) => executed(part, h, bots, currentNegated))) return false;
  if (claims.some((part) => isUnreal(part))) return true;
  // A recorded retirement may describe the resulting state in a separate field.
  const retired = h.historicalPredecessor && h.evidence?.some((e) => e.kind === 'predecessor');
  const consolidated = /并入|合并|迁入|consolidated|merged/i.test(h.title + h.summary);
  const archived = /已归档|已撤销|已退役|归档完毕|archived|retired/i.test(h.after + h.summary);
  return !(retired && consolidated && (archived || h.kind === 'merge'));
}
