import type { BotArchetype, WestiePropKind } from '../protocol.ts';

export type UiLang = 'zh' | 'en';

const STORAGE_KEY = 'orcamily.uiLang';

export function detectInitialLang(): UiLang {
  if (typeof window !== 'undefined') {
    try {
      const params = new URLSearchParams(window.location.search);
      const q = params.get('lang')?.toLowerCase();
      if (q === 'en' || q === 'zh') return q;
    } catch {
      // ignore
    }
    try {
      const saved = window.localStorage?.getItem(STORAGE_KEY);
      if (saved === 'en' || saved === 'zh') return saved;
    } catch {
      // ignore sandboxed storage
    }
  }
  if (typeof navigator !== 'undefined' && navigator.language) {
    return /^zh\b/i.test(navigator.language) ? 'zh' : 'en';
  }
  return 'en';
}

export function savePreferredLang(lang: UiLang): void {
  try {
    window.localStorage?.setItem(STORAGE_KEY, lang);
  } catch {
    // ignore
  }
}

const copy = {
  menu: ['岛屿菜单', 'Island menu'],
  overview: ['俯瞰', 'Overview'],
  lens: ['透镜', 'Lens'],
  lineage: ['脉络', 'Lineage'],
  reset: ['复位视角', 'Reset view'],
  lensHint: ['按能力找岛民', 'Find residents by skill'],
  lineageHint: ['看交接、提及和往事', 'Handoffs, mentions and history'],
  noLens: ['还没有分工标签', 'No skill tags yet'],
  noLineage: ['还没有记录', 'No island stories yet'],
  allTags: ['全部标签', 'All tags'],
  trail: ['踏脚石小径', 'Stepping stones'],
  date: ['选择月份', 'Choose month'],
  earlier: ['上一年', 'Previous year'],
  later: ['下一年', 'Next year'],
  recent: ['最近有记录的月份', 'Latest active month'],
  undated: ['日期不详', 'Undated'],
  quiet: ['这个月没有记录', 'No entries this month'],
  transfer: ['交接', 'Pass'],
  reference: ['提及', 'Text'],
  journal: ['往事', 'Log'],
  types: ['事件类型', 'Story type'],
  choose: ['选择当天的记录', 'Choose a story for this day'],
  replay: ['重温交接', 'Replay handoff'],
  received: ['交接路径', 'Handoff route'],
  textOnly: ['仅文字提及', 'Text mention only'],
  seeMore: ['展开全文', 'Read more'],
  seeLess: ['收起正文', 'Show less'],
  clipped: ['仅采集到部分内容', 'Only part of this text is available'],
  all: ['全部', 'All'],
  inbox: ['待处理', 'Waiting'],
  noMail: ['没有待处理的事', 'Nothing waiting for you'],
  reason: ['需要你决定', 'Your decision'],
  checkItem: ['复制查看命令', 'Copy view command'],
  itemPlace: ['在 Orca 事项中查看', 'View in Orca Items'],
  openWorker: ['在 Orca 工作区查看', 'View in Orca workspace'],
  unknownReason: ['未附具体问题', 'No question attached'],
  noUpdates: ['上次确认的状态', 'Last known status'],
  free: ['在院子里歇脚', 'Resting in the courtyard'],
  latest: ['最近足迹', 'Latest activity'],
  skills: ['拿手本领', 'Skills'],
  moreSkills: ['展开全部本领', 'Show all skills'],
  allHistory: ['返回当天记录', 'Back to entries'],
  returnResident: ['返回手册', 'Back to resident'],
  members: ['相关岛民', 'Matching residents'],
  nightMode: ['夜晚', 'Night'],
  itemDetail: ['事项说明', 'Task details'],
  only: ['只看', 'Only '],
  clear: ['清除岛民筛选', 'Clear resident filter'],
  noEvents: ['没有匹配的记录', 'No matching records'],
  noHandoffs: ['没有交接记录', 'No handoffs'],
  unmapped: ['地图上找不到对应院落', 'Cottage unavailable on the map'],
  roles: ['分工', ' roles'],
  roleHint: ['看分工', 'View roles'],
  eventHint: ['看经过', 'View details'],
  split: ['共同点与完整分工', 'Shared work and roles'],
  details: ['经过与出处', 'Details and sources'],
  previous: ['上一条', 'Previous'],
  next: ['下一条', 'Next'],
  back: ['返回', 'Back'],
  residentDetails: ['岛民详情', 'Resident details'],
  close: ['关闭', 'Close'],
  closeDetails: ['关闭详情', 'Close details'],
  expand: ['展开面板', 'Expand panel'],
  collapse: ['收起面板', 'Collapse panel'],
  refresh: ['刷新岛况', 'Refresh island'],
  guide: ['小岛指南', 'Island guide'],
  closeGuide: ['关闭指南', 'Close guide'],
  roster: ['岛民名册', 'Residents'],
  search: ['查找岛民', 'Find a resident'],
  noMatch: ['没找到这位岛民', 'No matching resident'],
  audio: ['小岛声音', 'Island sound'],
  mute: ['关闭声音', 'Mute sound'],
  play: ['开启声音', 'Turn sound on'],
  audioFailed: ['声音未开启', 'Sound could not start'],
  day: ['切换到白天', 'Switch to day'],
  night: ['切换到夜晚', 'Switch to night'],
  demo: ['示例岛', 'Demo island'],
  custom: ['自定义', 'Custom'],
  auto: ['自动发现', 'Auto-detected'],
  explore: ['看看示例岛', 'Explore demo island'],
  mine: ['回我的岛', 'My island'],
  return: ['回我的岛', 'Back to my island'],
  loading: ['正在读取小岛…', 'Loading island…'],
  pending: ['正在上岛…', 'Loading…'],
  empty: ['暂无岛民', 'No residents yet'],
  create: ['在 Orca 创建 Bot 后刷新。', 'Create a bot in Orca, then refresh.'],
  first: ['点小屋，看看岛民在忙什么。', 'Pick a cottage to see what’s happening.'],
  visit: ['去看看', 'Visit'],
  intro: ['点一座小屋看看。', 'Pick a cottage to explore.'],
  how: [
    '用透镜按能力找岛民，用脉络查看交接。',
    'Use Lens to find skills and Lineage to explore handoffs.',
  ],
  starter: [
    '在 SOUL.md 写明职责，有助于匹配院落。',
    'Describe the role in SOUL.md to help match a cottage.',
  ],
  setup: ['复制配置提示词', 'Copy setup prompt'],
  setupOk: ['已复制，可粘贴到 Orca', 'Copied. Paste into Orca.'],
  work: ['手头', 'Work'],
  territory: ['足迹', 'Activity'],
  provenance: ['记录', 'History'],
  greet: ['门牌', 'Doorplate'],
  greetHint: ['门牌，查看近况与复制命令', 'Doorplate, status and copy actions'],
  working: ['忙碌中', 'Working'],
  attention: ['需关注', 'Needs attention'],
  scheduled: ['有定时任务', 'Scheduled'],
  idle: ['空闲', 'Idle'],
  paused: ['已暂停接单', 'Paused'],
  resume: ['可在 Orca 恢复', 'Resume in Orca'],
  unavailable: ['状态未知', 'Status unknown'],
  partial: ['状态不全', 'Partial status'],
  signal: ['暂时读不到工作状态', 'Work status unavailable'],
  config: ['配置提示', 'Configuration notes'],
  configHint: ['配置有提示 · 查看', 'Check configuration'],
  last: ['全岛上次确认', 'Island last confirmed'],
  noTasks: ['眼下没有任务', 'No tasks right now'],
  unread: ['暂未读到任务', 'Tasks unavailable'],
  open: ['在办', 'Open tasks'],
  running: ['运行中', 'In progress'],
  schedules: ['定时任务', 'Schedules'],
  waiting: ['等待中', 'Waiting'],
  blocked: ['受阻', 'Blocked'],
  permission: ['等待授权', 'Awaiting permission'],
  clean: ['无改动', 'No changes'],
  notes: ['最近笔记', 'Recent notes'],
  noActivity: ['还没有仓库动态或笔记', 'No repository activity or notes yet'],
  noRepos: ['暂无仓库动态', 'No repository activity yet'],
  noHistory: ['还没有记录', 'No history yet'],
  milestone: ['里程碑', 'Milestone'],
  decision: ['决定', 'Decision'],
  branchOff: ['拆出', 'Split'],
  merge: ['合流', 'Merge'],
  handoff: ['交接', 'Handoff'],
  mention: ['提及', 'Mention'],
  mentions: ['提到', 'mentions'],
  predecessor: ['前身', 'Predecessor'],
  before: ['之前', 'Before'],
  why: ['缘由', 'Why'],
  after: ['结果', 'Outcome'],
  source: ['出处', 'Source'],
  noBefore: ['未记录之前的情况', 'No prior state recorded'],
  noWhy: ['未说明原因', 'No reason recorded'],
  noAfter: ['未记录结果', 'No outcome recorded'],
  noSource: ['未附出处', 'No source attached'],
  quoted: ['原文', 'Quoted'],
  curated: ['整理', 'Curated'],
  inferred: ['推断', 'Inferred'],
  unknown: ['待核对', 'Unverified'],
  unmarked: ['来源未标注', 'Source unspecified'],
  lineOnly: ['仅定位到行', 'Line only'],
  cited: ['查看所引行', 'View cited line'],
  matched: ['已核对', 'Verified'],
  indexed: ['仅索引', 'Index only'],
  excerpt: ['查看原文', 'View excerpt'],
  moved: ['原文位置已变', 'Excerpt moved'],
  missing: ['未找到原文', 'Excerpt not found'],
  raw: ['查看原记录', 'View record'],
  connections: ['看相关脉络', 'View connections'],
  viewMentions: ['看相关提及', 'View mentions'],
  personal: ['看个人记录', 'View history'],
  handoffCopy: ['复制派活命令模板', 'Copy handoff template'],
  folderCopy: ['复制岛民目录', 'Copy bot path'],
  repoCopy: ['复制 cd 命令', 'Copy cd command'],
  subject: ['协作事项', 'Collaboration'],
  body: ['请协助处理：', 'Please help with:'],
  copy: ['复制', 'Copy'],
  copied: ['已复制', 'Copied'],
  failed: ['复制失败', 'Copy failed'],
  errorLoad: ['小岛加载失败', 'Couldn’t load the island'],
  errorRefresh: ['刷新失败，保留上次画面', 'Refresh failed. Showing the previous view.'],
  errorSwitch: ['切换失败，保留当前小岛', 'Couldn’t switch islands. Your view is unchanged.'],
  retry: ['重试', 'Retry'],
  cancel: ['取消', 'Cancel'],
  cause: ['原因未知', 'Unknown cause'],
  prompt: [
    '请阅读 Orcamily 插件目录中的 GUIDE.zh-CN.md，严格按第 1-4 步只读扫描我的 ~/.orca/bots，先在对话里给出流派分类草稿与职责重叠建议，经我确认后再生成 ~/.orca/orcamily.json。硬性红线：严禁覆盖或修改任何 SOUL.md、MEMORY.md、AGENTS.md、CLAUDE.md 或 bot.json。',
    'Read GUIDE.md in the Orcamily plugin repo and follow Steps 1-4 to inspect my ~/.orca/bots read-only, classify archetypes, present a draft table for my approval, and generate ~/.orca/orcamily.json safely. Strict guardrail: NEVER overwrite or edit SOUL.md, MEMORY.md, AGENTS.md, CLAUDE.md, or bot.json.',
  ],
};
export type Key = keyof typeof copy;
export function strings(lang: UiLang) {
  const zh = lang === 'zh';
  const t = (key: Key) => copy[key][zh ? 0 : 1];
  const number = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  return {
    t,
    zh,
    lang,
    residents: (n: number) => (n ? (zh ? `${n} 位岛民` : number(n, 'resident')) : t('empty')),
    busy: (a: number, w: number) =>
      a
        ? zh
          ? `${a} 待处理`
          : `${a} need${a === 1 ? 's' : ''} attention`
        : w
          ? zh
            ? `${w} 忙碌`
            : `${w} working`
          : '',
    more: (n: number) => (zh ? `再看 ${n} 条` : `Show ${n} more`),
    changes: (n: number) => (n ? (zh ? `${n} 项改动` : number(n, 'change')) : t('clean')),
    records: (n: number) => (zh ? `${n} 条记录` : number(n, 'record')),
    pair: (n: number) => (zh ? `两者之间共 ${n} 条` : `${number(n, 'record')} for this pair`),
    target: (name: string, history: boolean) =>
      history
        ? zh
          ? `看 ${name} 的记录`
          : `View ${name}’s history`
        : zh
          ? `查看 ${name}`
          : `View ${name}`,
    time: (ms?: number | null) =>
      ms && Number.isFinite(new Date(ms).getTime())
        ? new Date(ms).toLocaleString(zh ? 'zh-CN' : 'en', { dateStyle: 'medium', timeStyle: 'short' })
        : '',
    greeting: (place: string, state: string) => {
      switch (state) {
        case 'paused':
          return zh ? `在${place}，已暂停接单。` : `At ${place}. Auto-dispatch paused.`;
        case 'working':
          return zh ? `正在${place}忙着呢。` : `Busy at ${place}.`;
        case 'attention':
          return zh ? `在${place}，有事需要你看看。` : `Something needs attention at ${place}.`;
        case 'scheduled':
          return zh ? `${place}有定时任务。` : `Tasks are scheduled at ${place}.`;
        case 'idle':
          return zh ? `在${place}歇一会儿。` : `Taking a break at ${place}.`;
        default:
          return t('signal');
      }
    },
  };
}
export type Strings = ReturnType<typeof strings>;

const demoNames = new Map([
  ['demo-general', ['总控向导', 'Atlas']],
  ['demo-engineering', ['工程工坊', 'Forge']],
  ['demo-content', ['内容书亭', 'Quill']],
  ['demo-media', ['音画影棚', 'Reel']],
  ['demo-ops', ['运维灯塔', 'Beacon']],
]);

// Only the bundled fixture uses bilingual fields. Preserve arbitrary live text verbatim.
export function displaySnapshot(s: import('../protocol.ts').IslandSnapshot, lang: UiLang) {
  if (s.sourceMode !== 'demo') return s;
  const ix = lang === 'zh' ? 0 : 1;
  const local = (v: string) => v.split(/ · | \/ /)[1 - ix] || v;
  return {
    ...s,
    tags: s.tags.map((t) => ({ ...t, label: local(t.label), shortDesc: local(t.shortDesc) })),
    bots: s.bots.map((b) => {
      const c = b.config;
      const name = demoNames.get(c.id)?.[ix];
      if (!name) return b;
      return {
        ...b,
        config: {
          ...c,
          name,
          districtLabel: local(c.districtLabel),
          courtyardName: local(c.courtyardName),
          propLabel: local(c.propLabel),
        },
        soulTagline: local(b.soulTagline),
        automations: b.automations.map((a) => ({
          ...a,
          name: local(a.name),
          scheduleLabel: ix && a.scheduleLabel === '每日 02:00' ? 'Daily 02:00' : a.scheduleLabel,
        })),
        provenance: b.provenance.map((p) => ({ ...p, title: local(p.title) })),
      };
    }),
    boundaryCards: s.boundaryCards.map((c) => ({
      ...c,
      title: '',
      conclusion: local(c.conclusion),
      sharedAspect: local(c.sharedAspect),
      splits: c.splits.map((p) => ({ ...p, focus: local(p.focus) })),
    })),
    bridges: s.bridges.map((b) => ({ ...b, title: local(b.title) })),
  };
}

const ARCHETYPE_BADGE_PALETTE: Record<
  BotArchetype,
  { bg: string; facet: string; accent: string; earInner: string }
> = {
  engineering: { bg: '#235B4B', facet: '#2F725F', accent: '#79C496', earInner: '#F1D9CB' },
  content: { bg: '#A84D2A', facet: '#BE613C', accent: '#F0B67F', earInner: '#F2DACB' },
  media: { bg: '#2E5678', facet: '#3E6D93', accent: '#EE6A3E', earInner: '#F0D9CB' },
  ops: { bg: '#3B626E', facet: '#4C7A88', accent: '#83CCD3', earInner: '#EED8CA' },
  general: { bg: '#5E5473', facet: '#72678A', accent: '#E0BE7D', earInner: '#F1D9CC' },
};

function propSvgAccent(prop?: WestiePropKind): string {
  switch (prop) {
    case 'glasses':
      return `<circle cx="24.5" cy="34.5" r="4.6" fill="none" stroke="#1A1C1E" stroke-width="2.1"/><circle cx="39.5" cy="34.5" r="4.6" fill="none" stroke="#1A1C1E" stroke-width="2.1"/><line x1="29.2" y1="34.5" x2="34.8" y2="34.5" stroke="#1A1C1E" stroke-width="2"/>`;
    case 'narrow-shades':
      return `<rect x="19" y="31.8" width="26" height="5.2" rx="2.4" fill="#181A1E"/>`;
    case 'yellow-hardhat':
      return `<path d="M18 24.5 C20 15.5, 44 15.5, 46 24.5 Z" fill="#F0C02E"/><rect x="16" y="23.5" width="32" height="3.2" rx="1.6" fill="#D9A31E"/>`;
    case 'orange-headphones':
      return `<path d="M16 32 C16 17, 48 17, 48 32" fill="none" stroke="#EE542A" stroke-width="3.2" stroke-linecap="round"/><rect x="12.5" y="29" width="5.5" height="11" rx="2.5" fill="#EE542A"/><rect x="46" y="29" width="5.5" height="11" rx="2.5" fill="#EE542A"/>`;
    case 'blue-beanie':
      return `<path d="M16 25 C17 14, 38 12, 43 22 Z" fill="#4F7196"/><path d="M15 24 L43 21 L42 25 L16 28 Z" fill="#3D5B7C"/>`;
    case 'black-pen':
      return `<line x1="17" y1="45.5" x2="47" y2="43.5" stroke="#1D2024" stroke-width="2.8" stroke-linecap="round"/><line x1="38" y1="44.1" x2="42" y2="43.8" stroke="#D8B374" stroke-width="3"/>`;
    case 'wechat-ball':
      return `<circle cx="32" cy="46" r="4.6" fill="#28AC63"/><circle cx="30.5" cy="45.3" r="0.9" fill="#FFF"/><circle cx="33.5" cy="45.3" r="0.9" fill="#FFF"/>`;
    case 'baguette':
      return `<line x1="18" y1="46.5" x2="46" y2="41.5" stroke="#C88338" stroke-width="5.2" stroke-linecap="round"/><line x1="25" y1="45.2" x2="27.5" y2="44.8" stroke="#F4DEC0" stroke-width="1.6" stroke-linecap="round"/><line x1="35" y1="43.5" x2="37.5" y2="43.1" stroke="#F4DEC0" stroke-width="1.6" stroke-linecap="round"/>`;
    case 'bowlcut-chain':
      return `<path d="M21 51 Q32 56.5 43 51" fill="none" stroke="#DFB14B" stroke-width="3.2" stroke-linecap="round"/>`;
    case 'collar-ring':
      return `<path d="M21 50 Q32 54.5 43 50" fill="none" stroke="#239456" stroke-width="3.8" stroke-linecap="round"/><circle cx="32" cy="54.2" r="2.6" fill="none" stroke="#DCE3E8" stroke-width="1.6"/>`;
    default:
      return '';
  }
}

/**
 * Generates a crisp, archetype-tinted Low-poly Westie SVG badge data URI
 * so bots without a local photo always display a charming figurine portrait (zero broken images).
 */
export function buildWestieAvatarSvgDataUri(
  archetype: BotArchetype = 'general',
  prop?: WestiePropKind
): string {
  const pal = ARCHETYPE_BADGE_PALETTE[archetype] ?? ARCHETYPE_BADGE_PALETTE.general;
  const propMarkup = propSvgAccent(prop);
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">`,
    `<rect width="64" height="64" rx="16" fill="${pal.bg}"/>`,
    `<polygon points="0,0 64,0 64,26 0,42" fill="${pal.facet}" opacity="0.58"/>`,
    `<circle cx="32" cy="56" r="20" fill="${pal.accent}" opacity="0.22"/>`,
    // Pointed Low-poly Westie Ears
    `<polygon points="17,27 21,11 30,22" fill="#FBF9F4"/>`,
    `<polygon points="20.5,24 22.3,15.2 27.5,22" fill="${pal.earInner}"/>`,
    `<polygon points="47,27 43,11 34,22" fill="#F4EFE4"/>`,
    `<polygon points="43.5,24 41.7,15.2 36.5,22" fill="${pal.earInner}"/>`,
    // Fluffy Chrysanthemum Faceted Head
    `<polygon points="20,23 32,19 44,23 49,33 45,45 32,50 19,45 15,33" fill="#FDFBF6"/>`,
    `<polygon points="32,19 44,23 49,33 45,45 32,50" fill="#F2EDE1" opacity="0.55"/>`,
    // Neck / Collar tuft
    `<polygon points="22,47 32,50 42,47 45,57 19,57" fill="#FAF7F0"/>`,
    `<path d="M22 49.5 Q32 53.5 42 49.5" fill="none" stroke="${pal.accent}" stroke-width="2.4" stroke-linecap="round"/>`,
    // Dark glossy eyes + white catchlights
    `<circle cx="25" cy="34.5" r="2.7" fill="#1B1D20"/>`,
    `<circle cx="24.2" cy="33.7" r="0.95" fill="#FFFFFF"/>`,
    `<circle cx="39" cy="34.5" r="2.7" fill="#1B1D20"/>`,
    `<circle cx="38.2" cy="33.7" r="0.95" fill="#FFFFFF"/>`,
    // Faceted button nose & tiny cozy muzzle curve
    `<polygon points="29,39.2 35,39.2 32,42.8" fill="#181A1D"/>`,
    `<path d="M29.4 44.2 Q32 46 34.6 44.2" fill="none" stroke="#8C8378" stroke-width="1.3" stroke-linecap="round"/>`,
    propMarkup,
    `</svg>`,
  ].join('');
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
