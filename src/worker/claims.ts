import type { BotConfig } from '../protocol.ts';
import type { RawLineageHandoff } from './provenance.ts';

const inventory = /\bbot\s+list\b|\broster\b|list of (?:active )?bots|(?:active )?bots\s*[:：]|名单|名册|清单|花名册|[共计]\s*\d+\s*(?:个|位|名)/i;
const action = /提到|提及|联动|询问|转交|发给|移交|同步|\b(?:ask|mention\w*|contact)\b/i;

// A roster and a real reference may share a line, even a sentence.
export function referenceClauses(text: string) {
  return text.split(/[。；;\n]+|\.\s+|而是|但是|但(?=笔记|提到|提及)|[，,](?=[^，,；;\n]{0,16}(?:提到|提及|询问|转交|\bask\b))/i)
    .filter(part => {
      if (inventory.test(part)) return false;
      if ((part.match(/[（(]\s*bot(?:-[\w-]+)?\s*[)）]/gi)?.length ?? 0) >= 2) return false;
      const entries = part.match(/(?:\bbot:|bots\/)/gi)?.length ?? 0;
      return entries < 2 || action.test(part);
    }).join('；');
}

const delivery = /移交|转交|交付|交接|派单|派活|流转|移入|并入|合并|迁入|拆出|交给|发给|发送给|递交|送达|转给|\b(?:handed (?:off|over|it to)|sent|delivered|routed|dispatched|passed|merged|migrated|split off|transferred)\b/i;
const receipt = /签收|接收了|收到|接管|接手|\b(?:received|acknowledged receipt|took over)\b/i;
const unreal = /未|没|并非|不是|不曾|不会|不能|不再|不予|不允许|否认|否定|拒绝|约定|约好|批准|同意|许可|获批|申请|放行(?!后)|授予|禁止|取消|失败|暂缓|待定|尚待|拟于|计划|准备|预约|预定|预计|将于|明天|明日|下周|以后|将来|今后|可以|可按|允许|获准|授权(?!后)|是否|如果|如需|[?？]|\b(?:not|never|no|cannot|will|shall|may|can|could|would|scheduled|planned|pending|approved|permitted|allowed|authorized|permission|tomorrow|if)\b|n't\b/i;
const complete = /已|正式|完成|成功|完毕|确认|确实|了|\b(?:handed|sent|delivered|routed|dispatched|passed|merged|migrated|split off|transferred|received|acknowledged|took)\b/i;

function matchesDirection(clause: string, verb: RegExpMatchArray, receiver: boolean,
  h: RawLineageHandoff, bots: Map<string, BotConfig>) {
  const before = clause.slice(0, verb.index);
  const after = clause.slice(verb.index! + verb[0].length);
  // The subject of a receipt is the recipient. Never reverse the stored endpoints.
  const target = receiver ? before : after;
  const source = receiver ? after : before;
  for (const bot of bots.values()) {
    if (!bot.name || bot.name.length < 2) continue;
    if (bot.id !== h.toBotId && target.includes(bot.name)) return false;
    if (bot.id !== h.fromBotId && source.includes(bot.name)) return false;
  }
  return true;
}

function executed(clause: string, h: RawLineageHandoff, bots: Map<string, BotConfig>) {
  if (unreal.test(clause) || /与\s*\d{4}-\d{2}-\d{2}|一并生效|名单|名册|交付通知|交付日期|交付时间|交付排期|交付方案|交付标准|交付要求|签收通知/.test(clause)) return false;
  const accepted = clause.match(receipt);
  const verb = accepted ?? clause.match(delivery);
  if (!verb || !complete.test(clause)) return false;
  return matchesDirection(clause, verb, !!accepted, h, bots);
}

export function isPermissionReleaseOnlyHandoff(h: RawLineageHandoff, bots = new Map<string, BotConfig>()) {
  if (h.bridgeType !== 'verified-handoff' || !['handoff','merge'].includes(h.kind)) return false;
  const parts = [h.summary, h.after].filter(Boolean);
  const claims = (parts.length ? parts : [h.title]).join('；').split(/[，,。；;\n]|\.\s+|但|而是|并且|并(?=已|正式|尚未|没有)|\bbut\b/i);
  if (claims.some(part => executed(part.trim(), h, bots))) return false;
  if (claims.some(part => unreal.test(part))) return true;
  // A recorded retirement may describe the resulting state in a separate field.
  const retired = h.historicalPredecessor && h.evidence?.some(e => e.kind === 'predecessor');
  const consolidated = /并入|合并|迁入|consolidated|merged/i.test(h.title + h.summary);
  const archived = /已归档|已撤销|已退役|归档完毕|archived|retired/i.test(h.after + h.summary);
  return !(retired && consolidated && (archived || h.kind === 'merge'));
}
