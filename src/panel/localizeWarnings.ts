import type { UiLang } from './i18n.ts';

const ZH_DOW_TO_EN: Record<string, string> = {
  日: 'Sun',
  一: 'Mon',
  二: 'Tue',
  三: 'Wed',
  四: 'Thu',
  五: 'Fri',
  六: 'Sat',
};

const EN_DOW_TO_ZH: Record<string, string> = {
  Sun: '日',
  Mon: '一',
  Tue: '二',
  Wed: '三',
  Thu: '四',
  Fri: '五',
  Sat: '六',
};

const EXACT_SIGNAL_ZH_TO_EN: Record<string, string> = {
  '定时巡航列表（orca automations list）读取超时或失败':
    'Timed out reading scheduled automations (orca automations list).',
  '定时巡航 JSON 解析失败': 'Failed to parse scheduled automations JSON.',
  'Orca CLI 实时状态采集不可用': 'Orca CLI live status probe is unavailable.',
  'Orca CLI 探测暂不可用，当前仅依据宿主工作区与磁盘档案呈现':
    'Orca CLI probe unavailable; showing host workspaces and disk files only.',
  '实时工作信号采集失败': 'Failed to collect live work signals.',
  '实时工作信号未启用或暂不可用，仅展示磁盘档案':
    'Live work signals disabled or unavailable; showing disk files only.',
  '该岛民事项列表探测超时': 'Timed out querying items for this resident.',
  '该配置岛民已不存在（Orca 与本地目录均未找到）':
    'Configured resident not found in Orca or local disk.',
  '该配置岛民已在 Orca 中移除（仅保留本地归档目录）':
    'Configured resident removed from Orca (local archive folder only).',
};

export function localizeScheduleLabel(label: string, lang: UiLang): string {
  if (!label) return label;
  if (lang === 'en') {
    if (label === '按需触发') return 'On demand';
    const daily = /^每日 (\d{2}:\d{2})$/.exec(label);
    if (daily) return `Daily ${daily[1]}`;
    const weeklyZh = /^每周([日一二三四五六]) (\d{2}:\d{2})$/.exec(label);
    if (weeklyZh) {
      const enDow = Object.hasOwn(ZH_DOW_TO_EN, weeklyZh[1]!) ? ZH_DOW_TO_EN[weeklyZh[1]!] : weeklyZh[1];
      return `Weekly ${enDow} ${weeklyZh[2]}`;
    }
    const weeklyRaw = /^每周 (.+)$/.exec(label);
    if (weeklyRaw) return `Weekly ${weeklyRaw[1]}`;
    const monthly = /^每月 (\d+) 日 (\d{2}:\d{2})$/.exec(label);
    if (monthly) return `Monthly day ${monthly[1]} ${monthly[2]}`;
    const hourly = /^每小时 :(\d{2})$/.exec(label);
    if (hourly) return `Hourly :${hourly[1]}`;
    return label;
  }
  if (label === 'On demand') return '按需触发';
  const dailyEn = /^Daily (\d{2}:\d{2})$/.exec(label);
  if (dailyEn) return `每日 ${dailyEn[1]}`;
  const weeklyEn = /^Weekly (Sun|Mon|Tue|Wed|Thu|Fri|Sat) (\d{2}:\d{2})$/.exec(label);
  if (weeklyEn) {
    const zhDow = Object.hasOwn(EN_DOW_TO_ZH, weeklyEn[1]!) ? EN_DOW_TO_ZH[weeklyEn[1]!] : weeklyEn[1];
    return `每周${zhDow} ${weeklyEn[2]}`;
  }
  return label;
}

export function localizeWorkerTitle(title: string, lang: UiLang): string {
  if (lang === 'en' && title === '终端活跃任务') return 'Active terminal task';
  if (lang === 'zh' && title === 'Active terminal task') return '终端活跃任务';
  return title;
}

export function localizeSignalWarning(msg: string, lang: UiLang): string {
  const partialItems = /^(.+) · Partial item list \/ 事项未读全$/.exec(msg);
  if (partialItems) {
    return lang === 'zh' ? `${partialItems[1]} · 事项未读全` : `${partialItems[1]} · Partial item list`;
  }
  if (lang === 'zh') return localizeConfigWarning(msg, 'zh');

  if (Object.hasOwn(EXACT_SIGNAL_ZH_TO_EN, msg)) return EXACT_SIGNAL_ZH_TO_EN[msg]!;
  const itemTimeout = /^(.+) 事项列表探测未响应$/.exec(msg);
  if (itemTimeout) return `${itemTimeout[1]} item query did not respond.`;
  const trunc = /^有 (\d+) 份大体积档案按 192 KiB 整行边界截断读取$/.exec(msg);
  if (trunc) return `Truncated ${trunc[1]} large file(s) at the 192 KiB line boundary.`;
  const hostCalls = /^宿主接口部分未响应（(.+)）$/.exec(msg);
  if (hostCalls) return `Host API partially unresponsive (${hostCalls[1]}).`;
  const preserved = /^实时信号采集暂不可用，保留 (\d{2}:\d{2}:\d{2}) 的上次有效状态$/.exec(msg);
  if (preserved) return `Live signal probe unavailable; keeping last confirmed state from ${preserved[1]}.`;
  return msg;
}

function zhConfigTargetLabel(rawLabel: string): string {
  return rawLabel === 'lineage file' ? '脉络文件' : '配置文件';
}

export function localizeConfigWarning(msg: string, lang: UiLang): string {
  if (lang === 'en') return msg;
  if (msg.startsWith('Migrated legacy building archetype alias to "observatory-spire"')) {
    return '已将 orcamily.json 中的旧版建筑别名自动兼容映射为 "observatory-spire"，后续可按需更新配置。';
  }
  const invalidJson = /^Invalid JSON in (.+?): (.+); falling back to auto discovery\.$/.exec(msg);
  if (invalidJson) return `配置文件 JSON 语法无效（${invalidJson[1]}）：${invalidJson[2]}；已回退至自动发现。`;
  const schemaErr = /^Schema validation failed for (.+?) \((.+)\); falling back to auto discovery\.$/.exec(msg);
  if (schemaErr) return `配置文件 Schema 校验未通过（${schemaErr[1]}：${schemaErr[2]}）；已回退至自动发现。`;
  const refused = /^Refused to read unconfined or non-regular (config|lineage file) (.+)$/.exec(msg);
  if (refused) return `已拒绝读取越界或非常规${zhConfigTargetLabel(refused[1]!)} ${refused[2]}`;
  const oversized = /^Ignored (config|lineage file) (.+): size (\d+) exceeds 192 KiB limit$/.exec(msg);
  if (oversized) return `已忽略${zhConfigTargetLabel(oversized[1]!)} ${oversized[2]}：体积 ${oversized[3]} B 超过 192 KiB 上限`;
  const unable = /^Unable to access (config|lineage file) (.+?): (.+)$/.exec(msg);
  if (unable) return `无法访问${zhConfigTargetLabel(unable[1]!)} ${unable[2]}：${unable[3]}`;
  const badLineage = /^Invalid lineage file format at (.+); expected array or \{ handoffs: \[\] \}$/.exec(msg);
  if (badLineage) return `脉络文件格式无效（${badLineage[1]}），应为数组或 { handoffs: [] }`;
  const parseLineage = /^Failed to parse lineage file (.+?): (.+)$/.exec(msg);
  if (parseLineage) return `解析脉络文件失败（${parseLineage[1]}）：${parseLineage[2]}`;
  const missingBots =
    /^Configured resident\(s\) missing from Orca and disk: (.+)\. Remove or retire them in ~\/\.orca\/orcamily\.json\.$/.exec(msg);
  if (missingBots) {
    return `配置文件中的岛民在 Orca 与本地目录中均不存在：${missingBots[1]}；请在 ~/.orca/orcamily.json 中移除或归入退役前身。`;
  }
  const archiveOnlyBots =
    /^Configured resident\(s\) missing from Orca \(local archive folder only\): (.+)\. Remove or retire them in ~\/\.orca\/orcamily\.json\.$/.exec(msg);
  if (archiveOnlyBots) {
    return `配置文件中的岛民已在 Orca 中移除（仅存本地归档目录）：${archiveOnlyBots[1]}；请在 ~/.orca/orcamily.json 中移除或归入退役前身。`;
  }
  const unconfiguredBots =
    /^Active Orca bot\(s\) not listed in ~\/\.orca\/orcamily\.json: (.+)\. Add them to bots\[\] to display their courtyards\.$/.exec(msg);
  if (unconfiguredBots) {
    return `发现未列入 ~/.orca/orcamily.json 的活跃 Bot：${unconfiguredBots[1]}；将其加入 bots[] 即可在岛上展示对应院落。`;
  }
  return msg;
}
