import type { BotConfig, ResidentState } from '../src/protocol.ts';

export type SiteLang = 'zh' | 'en';
export type SiteTool = 'explore' | 'pass' | 'lens';

export interface DemoResidentMeta {
  id: string;
  state: ResidentState;
  roleColorDay: string;
  roleColorNight: string;
  zh: { name: string; courtyard: string; role: string; tag: string };
  en: { name: string; courtyard: string; role: string; tag: string };
}

export interface DemoHandoffLink {
  id: string;
  fromId: string;
  toId: string;
  zh: string;
  en: string;
}

export const INSTALL_COMMAND = 'orca plugin install daodaolee/orcamily';
export const GITHUB_REPO_URL = 'https://github.com/daodaolee/orcamily';
export const GUIDE_URLS: Record<SiteLang, string> = {
  zh: 'https://github.com/daodaolee/orcamily/blob/main/GUIDE.zh-CN.md',
  en: 'https://github.com/daodaolee/orcamily/blob/main/GUIDE.md',
};

export const DEMO_RESIDENTS: readonly DemoResidentMeta[] = [
  {
    id: 'demo-general',
    state: 'idle',
    roleColorDay: '#5e5473',
    roleColorNight: '#c8b8eb',
    zh: { name: '总控', courtyard: '灯塔广场', role: '岛屿分诊中枢', tag: '协同中枢' },
    en: { name: 'Atlas', courtyard: 'Beacon Plaza', role: 'Island triage hub', tag: 'Triage Hub' },
  },
  {
    id: 'demo-engineering',
    state: 'working',
    roleColorDay: '#235b4b',
    roleColorNight: '#79d4a6',
    zh: { name: '工坊', courtyard: '观测工坊', role: '北崖研发测试', tag: '研发测试' },
    en: { name: 'Forge', courtyard: 'Observatory Spire', role: 'North ridge builder', tag: 'Engineering' },
  },
  {
    id: 'demo-content',
    state: 'attention',
    roleColorDay: '#a84d2a',
    roleColorNight: '#f2a472',
    zh: { name: '书亭', courtyard: '书信凉亭', role: '写作审校工坊', tag: '内容写作' },
    en: { name: 'Quill', courtyard: 'Letter Pavilion', role: 'Editorial pavilion', tag: 'Editorial' },
  },
  {
    id: 'demo-media',
    state: 'working',
    roleColorDay: '#2e5678',
    roleColorNight: '#8cc0ea',
    zh: { name: '影棚', courtyard: '港湾影棚', role: '音画转写剪辑', tag: '音画剪辑' },
    en: { name: 'Reel', courtyard: 'Harbor Soundstage', role: 'Audio & video cuts', tag: 'Media Studio' },
  },
  {
    id: 'demo-ops',
    state: 'scheduled',
    roleColorDay: '#3b626e',
    roleColorNight: '#7ed0d8',
    zh: { name: '灯塔', courtyard: '双子灯塔', role: '西湾夜间巡航', tag: '运维值守' },
    en: { name: 'Beacon', courtyard: 'Twin Lighthouse', role: 'West bay watchtower', tag: 'Infra Ops' },
  },
];

export const DEMO_HANDOFFS: readonly DemoHandoffLink[] = [
  {
    id: 'handoff-hub-eng',
    fromId: 'demo-general',
    toId: 'demo-engineering',
    zh: '立项交接研发',
    en: 'Spec to Code',
  },
  {
    id: 'handoff-content-media',
    fromId: 'demo-content',
    toId: 'demo-media',
    zh: '脚本交接成片',
    en: 'Script to Cut',
  },
  {
    id: 'handoff-eng-ops',
    fromId: 'demo-engineering',
    toId: 'demo-ops',
    zh: '构建交接值守',
    en: 'Build to Watch',
  },
];

export const DEMO_BOT_CONFIGS: readonly BotConfig[] = [
  {
    id: 'demo-general',
    orcaBotId: 'demo-bot-general',
    name: 'Atlas',
    courtyardName: 'Beacon Plaza',
    district: 'central',
    districtLabel: 'Central Plaza',
    position: [0.0, 1.62, 0.4],
    facingAngle: 0.25,
    tags: ['General'],
    archetype: 'general',
    avatar: null,
    prop: 'glasses',
    propLabel: 'Round Glasses',
    building: 'beacon-plaza',
    botDir: '',
    boundRepos: [],
  },
  {
    id: 'demo-engineering',
    orcaBotId: 'demo-bot-engineering',
    name: 'Forge',
    courtyardName: 'Observatory Spire',
    district: 'ridge',
    districtLabel: 'North Ridge',
    position: [-2.9, 2.82, -6.7],
    facingAngle: -0.18,
    tags: ['Engineering'],
    archetype: 'engineering',
    avatar: null,
    prop: 'yellow-hardhat',
    propLabel: 'Safety Hardhat',
    building: 'observatory-spire',
    botDir: '',
    boundRepos: [],
  },
  {
    id: 'demo-content',
    orcaBotId: 'demo-bot-content',
    name: 'Quill',
    courtyardName: 'Letter Pavilion',
    district: 'harbor',
    districtLabel: 'Creator Harbor',
    position: [5.2, 0.72, 4.7],
    facingAngle: 0.55,
    tags: ['Content'],
    archetype: 'content',
    avatar: null,
    prop: 'black-pen',
    propLabel: 'Ink Pen',
    building: 'letter-pavilion',
    botDir: '',
    boundRepos: [],
  },
  {
    id: 'demo-media',
    orcaBotId: 'demo-bot-media',
    name: 'Reel',
    courtyardName: 'Harbor Soundstage',
    district: 'harbor',
    districtLabel: 'Creator Harbor',
    position: [8.5, 0.62, 1.2],
    facingAngle: 0.92,
    tags: ['Media'],
    archetype: 'media',
    avatar: null,
    prop: 'orange-headphones',
    propLabel: 'Studio Headphones',
    building: 'soundstage',
    botDir: '',
    boundRepos: [],
  },
  {
    id: 'demo-ops',
    orcaBotId: 'demo-bot-ops',
    name: 'Beacon',
    courtyardName: 'Twin Lighthouse',
    district: 'bay',
    districtLabel: 'Supply Bay',
    position: [-8.3, 0.9, -1.7],
    facingAngle: 0.78,
    tags: ['Ops'],
    archetype: 'ops',
    avatar: null,
    prop: 'blue-beanie',
    propLabel: 'Watch Beanie',
    building: 'twin-lighthouse',
    botDir: '',
    boundRepos: [],
  },
];

export interface SiteStrings {
  pageTitle: string;
  pluginTag: string;
  offlineBadge: string;
  langToggle: string;
  langToggleAria: string;
  themeToNight: string;
  themeToDay: string;
  soundOn: string;
  soundOff: string;
  boardingPassBtn: string;
  toolExplore: string;
  toolPass: string;
  toolLens: string;
  passHintIdle: string;
  passHintFrom: (name: string) => string;
  passLaunchNow: string;
  lensCaption: string;
  copyAria: string;
  copiedToast: string;
  copyFailedToast: string;
  githubLabel: string;
  passTitle: string;
  passSubtitle: string;
  passScreenshotAlt: string;
  passGuide: string;
  passClose: string;
  buoyAria: string;
  webglFallbackNote: string;
  stateLabel: Record<ResidentState, string>;
  comboSpin: string;
}

export const SITE_COPY: Record<SiteLang, SiteStrings> = {
  zh: {
    pageTitle: 'Orcamily — Orca 本地开源 3D 群岛插件',
    pluginTag: 'Orca 本地开源插件',
    offlineBadge: '零联网',
    langToggle: 'EN',
    langToggleAria: '切换为英文',
    themeToNight: '切换至夜间模式',
    themeToDay: '切换至白昼模式',
    soundOn: '开启海岛音效',
    soundOff: '静音海岛音效',
    boardingPassBtn: '船票',
    toolExplore: '漫游',
    toolPass: '纸飞机',
    toolLens: '透镜',
    passHintIdle: '拖曳或点选两座院落放飞纸飞机',
    passHintFrom: (name) => `已选 ${name}，点选下一座院落放飞`,
    passLaunchNow: '放飞一架',
    lensCaption: '拖动小岛穿过黄铜透镜',
    copyAria: '复制安装命令',
    copiedToast: '已复制',
    copyFailedToast: '复制失败',
    githubLabel: 'GitHub',
    passTitle: 'Orcamily 登岛船票',
    passSubtitle: 'Orca 侧栏实景预览',
    passScreenshotAlt: 'Orca 侧栏中的 Orcamily 示例小岛实景截图',
    passGuide: '使用指南',
    passClose: '关闭',
    buoyAria: '轻点浮标切换昼夜',
    webglFallbackNote: '当前浏览器未启用 WebGL，已切换为静画海岛预览',
    stateLabel: {
      working: '忙活中',
      attention: '待拍板',
      scheduled: '巡航中',
      idle: '悠闲中',
    },
    comboSpin: '转圈圈！',
  },
  en: {
    pageTitle: 'Orcamily — Offline 3D Archipelago Plugin for Orca',
    pluginTag: 'Open-source Orca plugin',
    offlineBadge: 'Offline',
    langToggle: '中',
    langToggleAria: 'Switch to Chinese',
    themeToNight: 'Switch to night mode',
    themeToDay: 'Switch to day mode',
    soundOn: 'Enable island sound',
    soundOff: 'Mute island sound',
    boardingPassBtn: 'Pass',
    toolExplore: 'Explore',
    toolPass: 'Pass',
    toolLens: 'Lens',
    passHintIdle: 'Drag or tap two courtyards to launch a glider',
    passHintFrom: (name) => `From ${name} — tap any courtyard to send`,
    passLaunchNow: 'Fly one',
    lensCaption: 'Orbit the island beneath the brass lens',
    copyAria: 'Copy install command',
    copiedToast: 'Copied',
    copyFailedToast: 'Copy failed',
    githubLabel: 'GitHub',
    passTitle: 'Orcamily Boarding Pass',
    passSubtitle: 'Real Orca sidebar view',
    passScreenshotAlt: 'Orcamily demo island running inside Orca sidebar',
    passGuide: 'Guide',
    passClose: 'Close',
    buoyAria: 'Tap buoy to flip day and night',
    webglFallbackNote: 'WebGL is unavailable here — showing painted island preview',
    stateLabel: {
      working: 'Busy',
      attention: 'Waiting',
      scheduled: 'On watch',
      idle: 'Cozy',
    },
    comboSpin: 'Spin!',
  },
};

export function detectInitialLang(): SiteLang {
  try {
    const param = new URLSearchParams(window.location.search).get('lang');
    if (param === 'en' || param === 'zh') return param;
  } catch {
    // ignore URL parse errors
  }
  const nav = (navigator.language || 'en').toLowerCase();
  return nav.startsWith('zh') ? 'zh' : 'en';
}

export function getResidentMeta(id: string): DemoResidentMeta {
  return DEMO_RESIDENTS.find((r) => r.id === id) ?? DEMO_RESIDENTS[0];
}
