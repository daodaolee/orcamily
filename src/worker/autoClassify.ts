import path from 'node:path';

import type { BotArchetype } from '../protocol.ts';
import { stripMarkdownInline } from './provenance.ts';

export interface ReconcileWorkspaceInput {
  id: string;
  name: string;
  path: string;
}

const ARCHETYPE_KEYWORDS: Record<Exclude<BotArchetype, 'general'>, string[]> = {
  engineering: [
    'code', 'coding', 'repo', 'repository', 'git', 'tdd', 'api', 'backend', 'frontend', 'typescript',
    'javascript', 'python', 'rust', 'golang', 'compiler', 'build', 'test', 'pytest', 'vitest', 'debug',
    'refactor', 'architecture', 'sdk', 'cli', 'tauri', 'fastapi', 'react', 'monorepo', '工程', '研发',
    '代码', '架构', '编程', '仓库', '全栈', '桌面端', '编译', '测试', '后端', '前端', '开发', '交付', '驻场',
  ],
  media: [
    'video', 'audio', 'ffmpeg', 'whisper', 'subtitle', 'transcript', 'podcast', 'youtube', 'tiktok',
    'render', 'cinema', 'storyboard', 'blender', '3d', 'image', 'photo', 'photography', 'animation',
    'remotion', '音视频', '视频', '音频', '剪辑', '转写', '片场', '影棚', '摄影', '生图', '动画', '分镜', '字幕', '播客',
  ],
  content: [
    'write', 'writer', 'writing', 'blog', 'article', 'newsletter', 'copywriting', 'editorial', 'publish',
    'social', 'twitter', 'wechat', 'docs', 'documentation', 'brand', 'design system', 'curriculum',
    'training', 'syllabus', 'handbook', '写作', '文案', '推文', '公域', '内容', '品牌', '排版', '社媒',
    '专栏', '编辑', '成稿', '审校', '文章', '课程', '培训', '教案', '讲义',
  ],
  ops: [
    'server', 'cloud', 'vps', 'docker', 'kubernetes', 'k8s', 'deploy', 'deployment', 'nginx', 'caddy',
    'proxy', 'monitor', 'monitoring', 'devops', 'infra', 'infrastructure', 'security', 'firewall',
    'backup', 'tailscale', 'cron', 'quota', 'ledger', 'linux', '运维', '云端', '服务器', '容器', '部署',
    '网关', '安全', '号池', '额度', '监控', '基建', '巡检', '备份',
  ],
};

const GENERAL_HUB_KEYWORDS = [
  'general', 'coordinator', 'advisor', 'concierge', 'triage', 'hub', 'all-round', 'cross-bot',
  '通用', '顾问', '助手', '总控', '分诊', '杂项', '综合', '跨 bot', '跨bot', '不绑定特定垂类',
];

const GENERIC_REPO_SLUGS = new Set([
  'main', 'master', 'src', 'app', 'bot', 'bots', 'docs', 'test', 'tests', 'workspace', 'project',
]);

const DELEGATED_REPO_CLAUSE_RE =
  /转交|移交|交由|归口|归属|不负责|不在本|不要在|切勿|勿在|禁止在|\b(?:hand\s*off|handed\s+to|route\s+to|delegate(?:d)?\s+to|owned\s+by|managed\s+by|do\s+not|not\s+handled)\b/i;

function computeWeightedTextUnits(text: string): number {
  let units = 0;
  for (const ch of text) {
    if (/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(ch)) units += 2.5;
    else if (!/\s/.test(ch)) units += 1;
  }
  return units;
}

function matchesKeyword(corpus: string, kw: string): boolean {
  if (/^[a-z0-9 _-]+$/i.test(kw)) {
    const esc = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|[^a-z0-9_])${esc}(?=$|[^a-z0-9_])`, 'i').test(corpus);
  }
  return corpus.includes(kw);
}

function scoreKeywordList(primaryText: string, memoryText: string, keywords: string[]) {
  let primaryScore = 0;
  let memoryScore = 0;
  const matched: string[] = [];
  for (const kw of keywords) {
    const baseWeight = kw.length >= 4 || !/^[a-z0-9 _-]+$/i.test(kw) ? 3 : 2;
    if (matchesKeyword(primaryText, kw)) {
      primaryScore += baseWeight;
      matched.push(kw);
    } else if (memoryText && matchesKeyword(memoryText, kw)) {
      memoryScore += 0.5;
      matched.push(kw);
    }
  }
  return { total: primaryScore + Math.min(2, memoryScore), primaryScore, matched };
}

export function classifyBotArchetype(input: {
  id: string;
  name: string;
  soulMd: string;
  memoryMd: string;
  boundRepos: string[];
  hasAutomations: boolean;
}): { archetype: BotArchetype; isBareStarter: boolean; matchedKeywords: string[] } {
  const cleanSoul = stripMarkdownInline(input.soulMd).replace(/^#+\s*/gm, '').trim();
  const cleanMemory = stripMarkdownInline(input.memoryMd).replace(/^#+\s*/gm, '').trim();
  const idToken = /^bot(?:-\d+)?$/i.test(input.id) ? '' : input.id;
  const primaryText = `${idToken} ${input.name} ${input.soulMd}`.toLowerCase();
  const memoryText = input.memoryMd.toLowerCase();

  const generalHits = scoreKeywordList(primaryText, '', GENERAL_HUB_KEYWORDS);
  const generalScore = generalHits.total + (input.id === 'bot' && generalHits.primaryScore > 0 ? 3 : 0);

  const archList = ['engineering', 'media', 'content', 'ops'] as const;
  const matchedAll: string[] = [];
  const ranked = archList
    .map((arch) => {
      const res = scoreKeywordList(primaryText, memoryText, ARCHETYPE_KEYWORDS[arch]);
      const bonus = arch === 'engineering' && input.boundRepos.length > 0 ? 3 : arch === 'ops' && input.hasAutomations ? 2 : 0;
      matchedAll.push(...res.matched);
      return { arch, score: res.total + bonus, primaryScore: res.primaryScore + bonus };
    })
    .sort((a, b) => b.score - a.score);

  const top = ranked[0]!;
  const isBareStarter =
    computeWeightedTextUnits(cleanSoul) < 32 &&
    computeWeightedTextUnits(cleanMemory) < 32 &&
    input.boundRepos.length === 0 &&
    !input.hasAutomations &&
    top.score < 2 &&
    generalScore < 2;

  if (isBareStarter) return { archetype: 'general', isBareStarter: true, matchedKeywords: [] };
  if (generalScore >= 3 && generalScore >= top.score) {
    return { archetype: 'general', isBareStarter: false, matchedKeywords: generalHits.matched };
  }
  if (top.score >= 2.5 || top.primaryScore >= 2) {
    return { archetype: top.arch, isBareStarter: false, matchedKeywords: Array.from(new Set(matchedAll)) };
  }
  return { archetype: 'general', isBareStarter: false, matchedKeywords: [] };
}

export function selectAutoHubIndex(
  discovered: Array<{ id: string; archetype: BotArchetype; isBareStarter: boolean; chatCount?: number }>
): number {
  const primaryBotIdx = discovered.findIndex((d) => d.id === 'bot' && !d.isBareStarter);
  if (primaryBotIdx >= 0) return primaryBotIdx;

  let bestGeneralIdx = -1;
  let bestGeneralChats = -1;
  for (let i = 0; i < discovered.length; i++) {
    const d = discovered[i]!;
    if (d.isBareStarter || d.archetype !== 'general') continue;
    const chats = d.chatCount ?? 0;
    if (chats > bestGeneralChats) {
      bestGeneralChats = chats;
      bestGeneralIdx = i;
    }
  }
  if (bestGeneralIdx >= 0) return bestGeneralIdx;

  const bareBotIdx = discovered.findIndex((d) => d.id === 'bot');
  return bareBotIdx >= 0 ? bareBotIdx : 0;
}

function extractWorkspaceRepoSlug(wsPath: string): string {
  const norm = path.resolve(wsPath).replace(/\/+$/, '');
  const parts = norm.split(path.sep);
  const wsIdx = parts.lastIndexOf('workspaces');
  if (wsIdx > 0 && parts[wsIdx - 1] === 'orca' && parts[wsIdx + 1]) return parts[wsIdx + 1]!;
  return path.basename(norm);
}

export function inferAutoBoundWorkspaces(
  dirName: string,
  botDir: string,
  soulMd: string,
  hostWorkspaces: ReconcileWorkspaceInput[]
): string[] {
  const normBotDir = path.resolve(botDir).replace(/\/+$/, '');
  const ownedClauses = soulMd
    .split(/[。；;\r\n]+/)
    .filter((clause) => clause.trim() && !DELEGATED_REPO_CLAUSE_RE.test(clause));
  const matched = new Set<string>();
  for (const ws of hostWorkspaces) {
    if (!ws.path) continue;
    const normWs = path.resolve(ws.path).replace(/\/+$/, '');
    if (normWs === normBotDir || normWs.startsWith(`${normBotDir}${path.sep}`)) continue;
    const slug = extractWorkspaceRepoSlug(normWs);
    const slugLow = slug.toLowerCase();
    if (slugLow === dirName.toLowerCase() && !/^bot(?:-\d+)?$/i.test(dirName)) {
      matched.add(ws.path);
      continue;
    }
    if (slug.length < 3 || GENERIC_REPO_SLUGS.has(slugLow) || !/^[a-z0-9][a-z0-9._-]*$/i.test(slug)) continue;
    const esc = slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\`${esc}\`|/${esc}(?=[/\`'\\s)|]|$)`, 'i');
    if (ownedClauses.some((c) => re.test(c))) matched.add(ws.path);
  }
  return Array.from(matched);
}

export function pruneHubDelegatedWorkspaces(
  items: Array<{ id: string; archetype: BotArchetype; boundRepos: string[]; explicitRepos: Set<string> }>
): void {
  const specialistClaims = new Set<string>();
  for (const d of items) {
    if (d.id !== 'bot' && d.archetype !== 'general') {
      for (const r of d.boundRepos) specialistClaims.add(r);
    }
  }
  for (const d of items) {
    if (d.id === 'bot' || d.archetype === 'general') {
      d.boundRepos = d.boundRepos.filter((r) => d.explicitRepos.has(r) || !specialistClaims.has(r));
    }
  }
}
