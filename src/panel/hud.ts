import { taskFocus } from './ui/taskFocus.ts';
import { stories, bookPage, type Section } from './ui/stories.ts';
import { art, skillArt } from './ui/relief.ts';
import { redactSecrets, type IslandSnapshot, type BotSnapshot } from '../protocol.ts';
import type { IslandAudioController } from './audio.ts';
import { strings, displaySnapshot, pickLangText, type Key, type UiLang } from './i18n.ts';
import { cardRenderers, eventBook, storyBody, storyTitle } from './ui/cards.ts';
import { dockModes } from './registry.ts';
import { chronicleTrack } from './ui/chronicle.ts';
import { ICONS as I } from './icons.ts';
import { navigation, residentState } from './hudModel.ts';
import { copyTextSafe } from './ui/paper.ts';
import {
  bindFastTapBounce, readOnboardingDismissed, markOnboardingDismissed,
  bindRovingGridKeys,
  handleTablistKeydown, readingPlace, resumeReading,
  label,
  replace,
  visible,
} from './ui/dom.ts';
import {
  activity,
  avatar,
  copyButton,
  inbox, jobs, letters, tagButton,
  doorplate,
  esc,
  stateLabel,
  work,
} from './views.ts';
import type { HoverPayload, IslandSceneController, IslandViewMode } from './scene/islandScene.ts';
import type { IslandThemeMode } from './scene/palette.ts';

const tabs = ['work', 'territory', 'provenance', 'greet'] as const;

export type DrawerTabId = (typeof tabs)[number];
type Panel = 'roster' | 'guide' | 'drawer' | 'card';

const PAGE = 14;

export function createIslandHud(
  root: HTMLElement,
  scene: IslandSceneController,
  audio: IslandAudioController,
  refresh: () => void,
  toggleTheme: () => void,
  options: {
    initialLang: UiLang;
    onLanguageChange: (lang: UiLang) => void;
    onRequestSourceMode: (mode: 'live' | 'demo') => void;
  }
) {
  let ui = strings(options.initialLang);
  const t = (key: Key) => ui.t(key);
  let raw: IslandSnapshot | undefined;
  let s: IslandSnapshot;
  let rules = navigation();
  let pending = false;
  let mode: IslandViewMode = 'overview';
  let panel: Panel | null = null;
  let auto = false;
  type ReturnPanel = { panel: Panel; scroll: number; bot: string; job: string };
  let opener: HTMLElement | null = null;
  let parent: ReturnPanel | null = null;
  type Bookmark = {
    bot: string; tab: DrawerTabId; historyId: string; limit: number; historyTop: number;
    job: string; expanded: boolean; tag: string; parent: ReturnPanel | null; place: ReturnType<typeof readingPlace>; manual?: boolean;
    lens: string | null; boundary: string | null; story?: string; person: string | null;
  };
  let origin: Bookmark | null = null;
  let selected: BotSnapshot | undefined;
  let tab: DrawerTabId = 'work';
  let manual: boolean | undefined;
  let limit = PAGE;
  let historyId = '';
  let historyTop = 0;
  let expandedTags = false;
  let waitingOnly = false;
  let job = '';
  let mail: ReturnType<typeof inbox> | undefined;
  let choosing = false;
  let autoReading = false;
  let previewTag: string | null = null;
  let book: ReturnType<typeof stories> = [];
  let page = bookPage(book);
  const signatures = new WeakMap<HTMLElement, string>();
  let tag: string | null = null;
  let boundary: string | null = null;
  let person: string | null = null;
  let cleanupBar: (() => void) | void;
  let query = '';
  const byId = (id: string) => s?.bots.find((b) => b.config.id === id);
  const tagName = (id: string) => pickLangText(s.tags.find((m) => m.id === id)?.label ?? id, ui.lang);
  const cards = () => s.boundaryCards.filter((c) => c.tag === tag);
  const islandName = () =>
    rules.canReturn ? t('demo') : (s?.sourceMode === 'custom' && s.islandName?.trim()) || 'Orcamily';

  const layer = document.createElement('div');
  layer.className = 'hud-root';
  layer.innerHTML = `
    <header class="top-bar">
      <div class="brand"><button class="plate" id="btn-home-reset" aria-controls="island-menu"></button><span id="exit"></span></div>
      <div class="top-actions">
        <button id="btn-inbox" class="plate" aria-controls="roster-popover"></button><div class="plate pair"><button id="btn-theme-toggle"></button><button id="btn-audio"></button></div>
        <button id="btn-roster" class="plate" aria-controls="roster-popover">${art.book}</button></div>
    </header>
    <div id="postmarks"></div>
    <aside class="paper" id="island-menu" hidden></aside>
    <aside class="paper onboarding-card" id="onboarding-card" hidden></aside>
    <aside class="paper roster-popover" id="roster-popover" hidden></aside>
    <aside class="paper floating-card" id="floating-card" hidden></aside>
    <aside class="paper courtyard-drawer" id="courtyard-drawer" hidden>
      <div id="resident"></div><div role="tablist">${tabs.map((k) => `<button role="tab" id="tab-${k}" data-tab="${k}" aria-controls="pane-${k}"></button>`).join('')}</div>
      ${tabs.map((k) => `<div tabindex="0" role="tabpanel" id="pane-${k}" aria-labelledby="tab-${k}" hidden></div>`).join('')}
    </aside>
    <div class="bottom-dock" id="bottom-dock" hidden>
      <div id="lens-tag-bar" class="paper" hidden><div id="tags" role="group"></div></div>
      <button id="return-resident" class="plate" hidden></button>
      <button class="plate" id="person" hidden></button>
      <div id="lineage-timeline-bar" hidden></div>
      <div class="plate" id="mode-bar" hidden></div>
      <nav class="plate mode-compass"></nav>
    </div>
    <div class="plate hover-nametag" id="hover-nametag" hidden></div>
    <div role="status" class="sr"></div><div id="toast" class="plate" hidden></div>`;
  root.append(layer);
  const el = <T extends HTMLElement = HTMLElement>(q: string) => layer.querySelector<T>(q)!;
  const home = el('#btn-home-reset'),
    menu = el('#island-menu'),
    dock = el('#bottom-dock');
  const rosterKey = el('#btn-roster'),
    sound = el('#btn-audio'),
    theme = el('#btn-theme-toggle');
  const drawer = el('#courtyard-drawer'),
    card = el('#floating-card'),
    guide = el('#onboarding-card'),
    roster = el('#roster-popover');
  const panels = { drawer, card, guide, roster };
  const lens = el('#lens-tag-bar'),
    track = el('#tags'),
    line = el('#lineage-timeline-bar');
  const chronicle = chronicleTrack(line,
    day => updateLine(day.slice(0,7), day),
    month => updateLine(month),
    () => { if (panel && panel !== 'card') switchPanel(null); setMenu(false); });
  const mailKey = el('#btn-inbox'), pins = el('#postmarks'), returnKey = el('#return-resident');
  const personKey = el('#person'), hover = el('#hover-nametag');
  const announce = (value: string) => (el('[role=status]').textContent = value);
  const key = (action: string, title: string, icon: string) =>
    `<button ${action} aria-label="${esc(title)}" title="${esc(title)}">${icon}</button>`;
  const close = (title: Key = 'close') => key('data-close', t(title), I.close);
  const languages = () =>
    `<div class="languages"><button data-lang="zh" lang="zh-CN" aria-pressed="${ui.zh}">中</button><button data-lang="en" lang="en" aria-pressed="${!ui.zh}">EN</button></div>`;
  const refreshButton = () =>
    rules.canReturn ? '' : `<button id="btn-refresh">${I.refresh}${t('refresh')}</button>`;
  const guideButton = () => `<button id="btn-guide">${I.guide}${t('guide')}</button>`;
  function syncThemeUi(value: IslandThemeMode) {
    document.documentElement.dataset.islandTheme = value;
    theme.innerHTML = value === 'day' ? art.sun : art.moon;
    theme.setAttribute('aria-pressed', String(value === 'night'));
    label(theme, t(value === 'day' ? 'night' : 'day'));
    theme.setAttribute('aria-label', t('nightMode'));
    if (mode === 'lens') renderLens();
  }
  function syncAudio(failed = false) {
    const on = !audio.isMuted() && audio.getDiagnostics().contextState === 'running';
    sound.innerHTML = on ? art.sound : art.mute;
    sound.setAttribute('aria-pressed', String(on));
    sound.setAttribute('aria-label', t('audio'));
    sound.title = t(on ? 'mute' : 'play');
    if (failed) {
      const toast = el('#toast');
      announce((toast.textContent = t('audioFailed')));
      toast.hidden = false;
      setTimeout(() => (toast.hidden = true), 2600);
    }
  }
  audio.onStateChange(syncAudio);

  function renderBar() {
    document.documentElement.lang = ui.zh ? 'zh-CN' : 'en';
    home.setAttribute('aria-expanded', String(!menu.hidden));
    rosterKey.setAttribute('aria-expanded', String(panel === 'roster' && !waitingOnly));
    mailKey.setAttribute('aria-expanded', String(panel === 'roster' && waitingOnly));
    const warning = !!s?.configWarnings?.length;
    const hint = !s ? t('loading') : warning ? t('configHint') : '';
    const badge = mail?.badge ?? '…';
    home.innerHTML = `${art.tower}<b>${esc(islandName())}</b>${warning ? I.attention : ''}${I.down}`;
    label(home, [t('menu'), islandName(), hint].filter(Boolean).join(' · '));
    mailKey.innerHTML = `${art.post}<b class="count">${badge}</b>`;
    mailKey.dataset.mail = !mail || mail.uncertain ? 'unknown' : mail.total ? 'letters' : 'empty';
    label(mailKey, [t('inbox'), badge, mail?.uncertain ? t(s.signalQuality === 'partial' ? 'partial' : 'unavailable') : ''].filter(Boolean).join(' · '));
    label(rosterKey, s ? `${t('roster')} (${s.activeBotCount})` : t('roster'));
    el('#exit').innerHTML = rules.canReturn
      ? `<button class="plate" data-source="live" aria-label="${t('return')}">${t('mine')}</button>`
      : '';
    const modes = dockModes(rules);
    const compass = el('.mode-compass');
    const html = modes
      .map((def) => {
        const hint = t(!def.enabled && def.unavailable ? def.unavailable : def.hint);
        return `<button class="mode-btn" data-mode="${esc(def.id)}" aria-disabled="${!def.enabled}"
        aria-pressed="${def.id === mode}" title="${esc(hint)}" aria-description="${esc(hint)}">${def.showIcon && def.icon ? I[def.icon] : ''}<span>${t(def.labelKey)}</span></button>`;
      })
      .join('');
    if (signatures.get(compass) !== html) {
      replace(compass, html);
      signatures.set(compass, html);
    }
    const extension = el('#mode-bar');
    cleanupBar?.();
    extension.replaceChildren();
    const render = modes.find((def) => def.id === mode)?.renderBar;
    visible(extension, !!render && !!s);
    cleanupBar = s && render?.(extension, s, ui);
    drawer.querySelector('[role=tablist]')!.setAttribute('aria-label', t('residentDetails'));
    if (!menu.hidden) renderMenu();
    syncPending();
  }
  function syncPending() {
    layer.querySelectorAll<HTMLButtonElement>('[data-source],#btn-refresh').forEach((btn) => {
      btn.disabled = pending;
      if (btn.dataset.source)
        btn.textContent = t(pending ? 'pending' : btn.dataset.source === 'live' ? 'mine' : 'explore');
    });
  }
  function renderMenu() {
    const alerts = (items?: string[]) => (items ?? []).map((v) => `<p>${esc(v)}</p>`).join('');
    const last = ui.time(s.lastConfirmedAt);
    replace(
      menu,
      `<div class="row"><h2>${t(s.sourceMode)} · ${ui.residents(s.activeBotCount)}</h2>${key('data-menu-close', t('close'), I.close)}</div>
      ${s.signalQuality === 'partial' ? `<small>${t('partial')}</small>` : ''}
      ${s.signalQuality === 'unavailable' ? `<p>${t('signal')}</p>` : ''}
      ${last ? `<small>${t('last')} · ${last}</small>` : ''}
      ${alerts(s.signalWarnings?.filter(w => !s.configWarnings?.includes(w)))}${s.configWarnings?.length ? `<h3>${t('config')}</h3>${alerts(s.configWarnings)}` : ''}
      <footer>${refreshButton()}${guideButton()}${!rules.populated ? `<button data-mode-reset>${I.overview}${t('reset')}</button>` : ''}</footer>`
    );
    syncPending();
  }
  function renderGuide() {
    const empty = !rules.populated && rules.canExplore;
    const lead = rules.canReturn
      ? t('intro')
      : empty
        ? t('empty')
        : s.sourceMode === 'custom'
          ? ui.zh
            ? `已按配置载入 ${s.activeBotCount} 位岛民`
            : `Loaded ${ui.residents(s.activeBotCount)} from your configuration.`
          : t('first');
    replace(
      guide,
      `<div class="row"><h2>${t('guide')}</h2>${languages()}${close('closeGuide')}</div>
      <p>${lead}</p>${empty || !rules.canExplore ? `<p>${t(empty ? 'create' : 'how')}</p>` : ''}
      <footer>${
        rules.canExplore
          ? `${empty ? '' : `<button class="primary" data-bot="${esc(s.bots[0].config.id)}">${t('visit')}${I.right}</button>`}
        <button class="${empty ? 'primary' : ''}" data-source="demo">${t('explore')}</button>${empty ? refreshButton() : ''}`
          : ''
      }
        ${!rules.canReturn && !empty ? copyButton(t('setup'), t('prompt'), true) : ''}</footer>`
    );
    syncPending();
  }

  function paint(host: HTMLElement, html: string, fresh = false) {
    if (fresh || signatures.get(host) !== html) {
      if (fresh) { host.replaceChildren(); host.scrollTop = 0; }
      replace(host, html);
      signatures.set(host, html);
    }
  }

  function renderPins() {
    const rows = mode === 'overview' && !panel && menu.hidden && s?.signalQuality !== 'unavailable' ? mail?.rows.slice(0, 3) ?? [] : [];
    const nodes = new Map<string, HTMLElement>();
    paint(pins, rows.map(({ bot: b }) =>
      key(`data-bot="${esc(b.config.id)}" class="pin" hidden`, `${b.config.name} · ${t('inbox')}`, art.post)).join(''));
    pins.querySelectorAll<HTMLElement>('.pin').forEach(btn => nodes.set(btn.dataset.bot!, btn));
    scene.trackResidents(Array.from(nodes.keys()), points => {
      const placed: { x: number; y: number }[] = [];
      for (const [id, btn] of nodes) {
        const point = points.find(p => p.id === id);
        if (!point) { btn.hidden = true; continue; }
        const { x, y } = point;
        btn.hidden = x < 23 || x > innerWidth - 23 || y < 103 || y > innerHeight - 65 ||
          placed.some(p => Math.abs(p.x - x) < 42 && Math.abs(p.y - y) < 42);
        if (!btn.hidden) {
          btn.style.transform = `translate3d(${x - 20}px,${y - 46}px,0)`;
          placed.push(point);
        }
      }
    });
  }
  function renderRoster() {
    const searchable = s.bots.length > 12;
    const post = mail!;
    if (!roster.querySelector('.list') || !!roster.querySelector('input') !== searchable) {
      roster.innerHTML = `<div class="row"></div><div class="filters"></div>${searchable ? '<input type="search">' : ''}<div class="list"></div>`;
    }
    paint(el('#roster-popover .row'), `<h2>${t('roster')}</h2>${languages()}${close()}`);
    paint(el('#roster-popover .filters'), `
      <button data-filter="all" aria-pressed="${!waitingOnly}">${t('all')} · ${s.bots.length}</button>
      <button data-filter="waiting" aria-pressed="${waitingOnly}">${art.post}${t('inbox')} · ${post.badge}</button>`);
    const input = roster.querySelector('input');
    if (input) {
      input.placeholder = t('search');
      label(input, t('search'));
      if (input.value !== query) input.value = query;
    } else query = '';
    const matches = (b: BotSnapshot) =>
      [b.config.name, ...b.config.aliases].some(name => name.toLowerCase().includes(query.trim().toLowerCase()));
    const rows = waitingOnly
      ? post.rows.filter(r => matches(r.bot)).map(r => letters(r.bot, r.tasks, ui, rules.canReturn)).join('')
      : s.bots.filter(matches).map(b => `<button class="resident-row" data-bot="${esc(b.config.id)}">
        ${avatar(b)}<span>${esc(b.config.name)}</span>${stateLabel(b, s, ui)}${I.right}</button>`).join('');
    const warning = post.uncertain ? `<p class="notice">${t(s.signalQuality === 'partial' ? 'partial' : 'unavailable')}${s.lastConfirmedAt ? ' · ' + t('last') + ' ' + ui.time(s.lastConfirmedAt) : ''}</p>` : '';
    const empty = !rules.populated ? `<p>${t('empty')}</p><footer>${refreshButton()}${guideButton()}</footer>`
      : query ? `<p>${t('noMatch')}</p>` : post.uncertain ? refreshButton() : `<div class="rest">${art.sail}${t('noMail')}</div>`;
    paint(el('#roster-popover .list'), warning + (rows || empty));
    syncPending();
  }

  function renderHistory(b: BotSnapshot, pane: HTMLElement) {
    const log = stories(s, b.config.id);
    const story = log.find(e => e.id === historyId);
    if (story) {
      paint(pane, `<div class="history-head"><button data-overview aria-label="${t('allHistory')}">${I.left}${t('provenance')}</button>
        <time>${esc(story.date)}</time></div>
        ${story.section === 'reference' ? '' : `<h3>${esc(storyTitle(story, s, ui))}</h3>`}
        ${storyBody(story, s, ui, true, true)}`);
      return;
    }
    historyId = '';
    const rows = log.slice(0, limit).map((e, i) => `
      ${e.date !== log[i - 1]?.date ? `<h3><time>${esc(e.date) || t('undated')}</time></h3>` : ''}
      <button class="past" data-record="${esc(e.id)}">${I[e.kind.badgeIcon]}
        <span><small>${t(e.kind.labelKey)}</small>${esc(storyTitle(e, s, ui))}</span>${I.right}</button>`).join('');
    paint(pane, rows ? rows + (limit < log.length ? `<button data-more>${ui.more(Math.min(PAGE, log.length-limit))}</button>` : '')
      : `<div class="rest">${art.book}${t('noHistory')}</div>`);
  }
  function sizeDrawer() {
    if (!selected) return;
    const tall = manual ?? (tab === 'provenance' && !!historyId);
    drawer.dataset.size = tall ? 'tall' :
      tab === 'work' && !jobs(selected).waiting.length && jobs(selected).total < 2 ? 'compact' : 'regular';
    const expand = el('#btn-drawer-expand');
    label(expand, t(tall ? 'collapse' : 'expand'));
    expand.innerHTML = tall ? I.down : I.up;
    expand.setAttribute('aria-expanded', String(tall));
  }
  function renderDrawer() {
    const b = selected!;
    const c = b.config;
    const tags = rules.tags.filter(m => c.tags.includes(m.id));
    const place = c.courtyardName || c.districtLabel;
    const more = tags.length > 1 ? `<button data-tags aria-label="${t(expandedTags ? 'seeLess' : 'moreSkills')}" aria-expanded="${expandedTags}">${expandedTags ? I.up : '+' + (tags.length - 1)}</button>` : '';
    paint(el('#resident'), `<div class="row">${parent ? key('data-back', t('back'), I.left) : ''}${avatar(b)}
      <div class="identity"><h2>${esc(c.name)}</h2><small>${esc(place)}</small></div>
      ${stateLabel(b, s, ui)}<button id="btn-drawer-expand"></button>${close('closeDetails')}</div>
      ${tags.length ? `<div class="badges">${tagButton(tags[0])}${more}${expandedTags ? tags.slice(1).map(tagButton).join('') : ''}</div>` : ''}`);
    drawer.querySelectorAll<HTMLElement>('[role=tab]').forEach(btn => {
      const id = btn.dataset.tab as DrawerTabId;
      btn.tabIndex = tab === id ? 0 : -1;
      btn.setAttribute('aria-selected', String(tab === id));
      btn.textContent = t(id);
      if (id === 'greet') btn.setAttribute('aria-label', t('greetHint'));
      visible(el(`#pane-${id}`), id === tab);
    });
    const pane = el(`#pane-${tab}`);
    if (tab === 'provenance') renderHistory(b, pane);
    else {
      let html = tab === 'work' ? work(b, s, ui, job) : tab === 'territory' ? activity(b, ui) : doorplate(b, s, ui);
      if (tab === 'work' && c.isBareStarter) html += `<small>${t('starter')}</small>`;
      paint(pane, html);
    }
    sizeDrawer();
  }

  function renderLens() {
    label(track, t('skills'));
    const item = (id: string, icon: string, name: string, size: number, hint: string) => `
      <button data-lens-tag="${esc(id)}" title="${esc(hint)}">
        ${icon}<span>${esc(name)}</span><b>${size}</b></button>`;
    const html = item('', art.compass, t('all'), s.bots.length, t('allTags')) + rules.tags.map(m =>
      item(m.id, skillArt(m), m.label, s.bots.filter(b => b.config.tags.includes(m.id)).length,
        [m.label, m.shortDesc].filter(Boolean).join(' · '))).join('');
    paint(track, html);
    track.querySelectorAll<HTMLButtonElement>('[data-lens-tag]').forEach(btn => {
      btn.setAttribute('aria-pressed', String((tag || '') === btn.dataset.lensTag));
    });
    if (origin) {
      returnKey.innerHTML = I.left + esc(byId(origin.bot)?.config.name ?? '') + ' · ' + t('returnResident');
    }
    returnKey.hidden = !origin;
  }
  function previewLens(id: string | null) {
    if (mode !== 'lens' || previewTag === id || panel === 'drawer' || (tag && id !== null)) return;
    previewTag = id;
    scene.setBoundary(id === null ? boundary : null);
    scene.setLensTag(id === null ? tag : id || null);
  }
  function renderLine() {
    chronicle.render(page, ui);
    personKey.hidden = !person;
    personKey.innerHTML = person ? `<span>${t('only')}${esc(byId(person)?.config.name ?? person)}</span>${I.close}` : '';
    label(personKey, t('clear') + ' ' + (personKey.textContent || ''));
  }
  function setReading(open: boolean) {
    const expand = card.querySelector<HTMLButtonElement>('[data-read-page]');
    if (!expand) return;
    card.classList.toggle('reading', open);
    label(expand, t(open ? 'collapse' : 'expand'));
    expand.setAttribute('aria-expanded', String(open));
    expand.innerHTML = open ? I.up : I.down;
  }
  function renderCard() {
    card.dataset.book = mode;
    if (mode !== 'lineage') card.classList.remove('reading');
    if (mode === 'lineage') {
      const id = page.current?.id ?? '';
      const mapped = scene.stats().primaryActiveBridgeId === id;
      const fresh = card.dataset.id !== id || card.dataset.choosing !== String(choosing);
      if (fresh) {
        autoReading = false;
        card.classList.remove('reading');
      }
      card.dataset.choosing = String(choosing);
      card.dataset.id = id;
      paint(card, eventBook(page, s, ui, mapped, choosing), fresh);
      if (card.classList.contains('reading')) setReading(true);
      return;
    }
    if (!tag) return;
    const c = cards().find(e => e.id === boundary);
    const members = s.bots.filter(b => b.config.tags.includes(tag!));
    const info = c ? cardRenderers.lens(c, byId, tagName, ui) : undefined;
    const names = members.map(b => `<button data-bot="${esc(b.config.id)}">${avatar(b)}
      <bdi>${esc(b.config.name)}</bdi></button>`).join('');
    const switches = cards().length < 2 ? '' : `<div class="variants">${cards().map(v =>
      `<button data-boundary="${esc(v.id)}" aria-pressed="${v === c}">${esc(v.title || v.sharedAspect)}</button>`).join('')}</div>`;
    const id = tag + '/' + (boundary ?? '');
    const summary = rules.tags.find(m => m.id === tag)?.shortDesc;
    const heading = info?.heading || esc(tagName(tag));
    const full = '<p class="full-name" hidden>' + heading + '</p>';
    paint(card, `<div class="row"><h2>${heading}</h2>${close()}</div>
      <div class="paper-scroll" tabindex="0">${names ? `<div class="members" role="group" aria-label="${t('members')}">${names}</div>` : ''}
      ${full}${switches}${info?.body ?? (summary ? `<p>${esc(summary)}</p>` : '')}</div>`, card.dataset.id !== id);
    card.dataset.id = id;
  }
  function fitTitle() {
    const title = card.querySelector('h2');
    const full = card.querySelector<HTMLElement>('.full-name');
    if (title && full) full.hidden = title.scrollWidth <= title.clientWidth;
  }

  function layout() {
    if (panel === 'card' && mode === 'lens') fitTitle();
    const narrow = root.clientWidth < 620;
    const covers = panel === 'drawer' || panel === 'card' || panel === 'roster';
    const inset = covers && !narrow ? panels[panel!].offsetWidth + 24 : 0;
    layer.style.setProperty('--inset', inset + 'px');
    visible(dock, rules.populated && !(panel === 'drawer' && (narrow || root.clientWidth - inset < 352)));
    layer.dataset.person = String(!!person);
  }
  function setMenu(open: boolean, restoreFocus = true) {
    if (open && !s) return;
    if (open && panel) switchPanel(null, true, false);
    if (open) chronicle.close(false);
    const restore = restoreFocus && !open && menu.contains(document.activeElement);
    visible(menu, open);
    home.setAttribute('aria-expanded', String(open));
    if (open) {
      renderMenu();
      menu.querySelector('button')?.focus();
    } else if (restore) home.focus();
    renderPins();
  }
  const scrollPane = () => panel === 'roster' ? el('#roster-popover .list') :
    panel === 'card' ? el('#floating-card .paper-scroll') || card : panel ? panels[panel] : layer;
  function renderPanel() {
    if (panel === 'drawer') renderDrawer();
    if (panel === 'guide') renderGuide();
    if (panel === 'roster') renderRoster();
    if (panel === 'card') renderCard();
    layout();
    renderPins();
    syncPending();
  }
  function switchPanel(next: Panel | null, fit = true, focus = true) {
    chronicle.close(false);
    const prev = panel;
    const changed = prev !== next;
    if (changed && prev === 'guide') {
      if (rules.canExplore) markOnboardingDismissed();
      guide.replaceChildren();
    }
    if (changed && next && !parent) {
      opener = !menu.hidden ? home : (document.activeElement as HTMLElement);
      if (opener === document.body) opener = null;
    }
    if (next && next !== 'card' && previewTag !== null) previewLens(null);
    if (next !== 'drawer') {
      selected = undefined;
      parent = null;
    }
    if (next !== 'guide') auto = false;
    if (!menu.hidden) setMenu(false);
    if (next !== 'card' && prev === 'card' && next !== 'drawer') choosing = false;
    panel = next;
    layer.dataset.panel = next || '';
    hover.hidden = true;
    for (const k of Object.keys(panels) as Panel[]) visible(panels[k], next === k);
    rosterKey.setAttribute('aria-expanded', String(next === 'roster' && !waitingOnly));
    mailKey.setAttribute('aria-expanded', String(next === 'roster' && waitingOnly));
    renderPanel();
    if (fit && (prev === 'drawer' || next === 'drawer' || (changed && (prev === 'card' || next === 'card' || prev === 'roster' || next === 'roster')))) {
      scene.focusBot(selected?.config.id ?? null);
    }
    if (!focus) return;
    if (next === 'drawer') el(`#tab-${tab}`).focus({ preventScroll: true });
    else if (next) panels[next].querySelector<HTMLElement>('[aria-selected=true],input,button:enabled')?.focus({ preventScroll: true });
    else if (prev) {
      const fallback = rules.populated ? el(`[data-mode="${mode}"]`) : home;
      (opener?.isConnected && opener.offsetWidth && !opener.closest('[inert]') ? opener : fallback).focus({ preventScroll: true });
    }
  }
  let lastDay: { period: string; date: string | null; id?: string } | undefined;
  function setMode(next: IslandViewMode, focusPerson: string | null = null) {
    if (!dockModes(rules).some(def => def.id === next && def.enabled)) return;
    chronicle.close(false);
    if (mode === 'lineage' && next === 'lens') lastDay = { period: page.period, date: page.date, id: page.current?.id };
    person = tag = boundary = previewTag = origin = null;
    choosing = false;
    book = [];
    page = bookPage(book);
    scene.setBoundary(null);
    returnKey.hidden = personKey.hidden = true;
    mode = next;
    scene.setMode(mode);
    if (mode === 'lens') scene.setLensTag(null);
    visible(lens, mode === 'lens');
    visible(line, mode === 'lineage');
    if (mode === 'lineage') {
      person = focusPerson;
      book = stories(s, person);
      const back = focusPerson ? undefined : lastDay;
      updateLine(back?.period, back?.date, back?.id, false);
    }
    switchPanel(mode === 'lineage' && page.current ? 'card' : null, false, false);
    if (mode === 'lens') renderLens();
    renderBar();
    if (next === 'overview') scene.resetOverview();
    else scene.focusBot(null);
    if (!dock.hidden && (document.activeElement === document.body || document.activeElement?.closest('[inert]'))) {
      el(`[data-mode="${mode}"]`).focus({ preventScroll: true });
    }
  }
  function setLensTag(next: string | null, id?: string) {
    if (!rules.hasLens || (next && !rules.tags.some(m => m.id === next))) return;
    if (mode !== 'lens') setMode('lens');
    previewTag = null;
    tag = next;
    boundary = id ?? cards()[0]?.id ?? null;
    scene.setBoundary(boundary);
    scene.setLensTag(tag);
    switchPanel(tag ? 'card' : null, true, false);
    renderLens();
    track.querySelector<HTMLElement>('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
  }
  function openBoundaryCard(id: string) {
    const c = s?.boundaryCards.find(c => c.id === id);
    if (c) setLensTag(c.tag, c.id);
  }
  function updateLine(month?: string, date?: string | null, id?: string | null, open = true, section?: Section) {
    if (mode !== 'lineage') return;
    const previous = page.current?.id;
    page = bookPage(book, month, date, id, section);
    if (open || page.entries.length < 2) choosing = false;
    const event = page.current;
    scene.setSelectedBridge(event?.section === 'transfer' ? event.id : null, {
      person, date: page.date, suppressLineage: event?.section !== 'transfer', residents: event?.people,
    });
    renderLine();
    if (open) {
      switchPanel(event ? 'card' : null, true, false);
      if (event && previous !== event.id) announce(event.date + ' · ' + redactSecrets(storyTitle(event, s, ui)));
    }
  }
  function openBridgeCard(id: string) {
    const b = s?.bridges.find(b => b.id === id || b.provenanceNodeId === id);
    if (!b) return;
    if (mode !== 'lineage' || !book.some(e => e.id === b.id)) setMode('lineage');
    updateLine(undefined, null, b.id);
    if (page.current?.section === 'transfer') scene.replayTransfer();
  }
  function selectBot(id: string | null, nextTab: DrawerTabId = 'work', targetJob = '') {
    if (!id) return switchPanel(null);
    const b = byId(id);
    if (!b) return;
    if (panel && panel !== 'drawer') parent = { panel, scroll: scrollPane().scrollTop, bot: id, job: targetJob };
    if (selected !== b) {
      manual = undefined;
      limit = PAGE;
      historyId = '';
      expandedTags = false;
      drawer.querySelectorAll<HTMLElement>('[role=tabpanel]').forEach(p => {
        p.scrollTop = 0;
        p.replaceChildren();
        signatures.delete(p);
      });
    }
    job = targetJob;
    selected = b;
    tab = nextTab;
    switchPanel('drawer');
    if (job) drawer.querySelector<HTMLElement>('[data-task]')?.focus({ preventScroll: true });
  }
  function showHistory(id: string) {
    const pane = el('#pane-provenance');
    historyTop = pane.scrollTop;
    historyId = id;
    tab = 'provenance';
    manual = undefined;
    pane.replaceChildren();
    renderDrawer();
    pane.scrollTop = 0;
    pane.querySelector<HTMLElement>('[data-overview]')?.focus({ preventScroll: true });
  }
  function expandProvenanceAt(index: number) {
    const n = selected?.provenance[index];
    if (!selected || !n) return;
    const story = stories(s, selected.config.id).find(e => e.entry.id === n.id ||
      ('provenanceNodeId' in e.entry && e.entry.provenanceNodeId === n.id));
    if (story) showHistory(story.id);
  }
  function historyBack() {
    const id = historyId;
    historyId = '';
    manual = undefined;
    renderDrawer();
    const pane = el('#pane-provenance');
    pane.scrollTop = historyTop;
    pane.querySelector<HTMLElement>(`[data-record="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  }
  function returnToParent() {
    const saved = parent;
    if (!saved) return;
    const originalOpener = opener;
    switchPanel(saved.panel);
    opener = originalOpener;
    scrollPane().scrollTop = saved.scroll;
    const control = saved.job ? `[data-job="${CSS.escape(saved.job)}"]` : '';
    panels[saved.panel].querySelector<HTMLElement>(`[data-bot="${CSS.escape(saved.bot)}"]${control}`)?.focus({ preventScroll: true });
  }
  function returnResident() {
    const saved = origin;
    if (!saved) return;
    if (saved.parent?.panel === 'card' && saved.lens) {
      setMode('lens');
      setLensTag(saved.lens, saved.boundary ?? undefined);
    } else if (saved.parent?.panel === 'card' && saved.story) {
      setMode('lineage', saved.person && byId(saved.person) ? saved.person : null);
      updateLine(undefined, null, saved.story);
    } else setMode('overview');
    const back = saved.parent?.panel === 'roster' || panel === 'card' ? saved.parent : null;
    parent = back;
    selectBot(saved.bot, saved.tab, saved.job);
    // Preserve the original list position even after rebuilding a lens or story.
    parent = back;
    historyId = saved.historyId;
    limit = saved.limit;
    historyTop = saved.historyTop;
    expandedTags = saved.expanded;
    manual = saved.manual;
    renderDrawer();
    if (historyId === saved.historyId) resumeReading(el(`#pane-${tab}`), saved.place);
    drawer.querySelector<HTMLElement>(`[data-tag="${CSS.escape(saved.tag)}"]`)?.focus({ preventScroll: true });
  }
  function clearSelection() {
    if (chronicle.close()) return;
    if (!menu.hidden) setMenu(false);
    else if (panel === 'drawer' && tab === 'provenance' && historyId) historyBack();
    else if (panel === 'drawer' && parent) returnToParent();
    else if (panel === 'card' && choosing) { choosing = false; renderCard(); el('[data-index]')?.focus(); }
    else if (panel === 'card' && card.classList.contains('reading')) el('[data-read-page]').click();
    else if (panel) switchPanel(null);
    else if (origin) returnResident();
    else if (mode === 'lens' && tag) setLensTag(null);
    else if (mode === 'lineage' && person) setMode('lineage');
    else if (mode !== 'overview') setMode('overview');
  }

  function setSnapshot(snapshot: IslandSnapshot) {
    const first = !raw;
    const changed = !first && raw!.sourceMode !== snapshot.sourceMode;
    raw = snapshot;
    s = displaySnapshot(snapshot, ui.lang);
    mail = inbox(s);
    rules = navigation(s, first, readOnboardingDismissed());
    hover.hidden = true;
    if (changed) {
      lastDay = undefined;
      query = historyId = job = '';
      waitingOnly = expandedTags = false;
      tab = 'work';
      manual = undefined;
      for (const item of [el('#resident'), track, card, roster, guide, menu, ...Array.from(drawer.querySelectorAll<HTMLElement>('[role=tabpanel]'))]) {
        item.replaceChildren();
        signatures.delete(item);
      }
      setMode('overview');
      return;
    }
    if (!dockModes(rules).some(def => def.id === mode && def.enabled)) setMode('overview');
    if (selected) {
      selected = byId(selected.config.id);
      if (!selected) switchPanel(null);
    }
    if (auto && (!rules.canExplore || s.configWarnings?.length)) switchPanel(null);
    if (mode === 'lens') {
      if (origin && !byId(origin.bot)) origin = null;
      if (!rules.tags.some(m => m.id === tag)) tag = null;
      previewTag = null;
      boundary = cards().find(c => c.id === boundary)?.id ?? cards()[0]?.id ?? null;
      scene.setBoundary(boundary);
      scene.setLensTag(tag);
      if (!tag && panel === 'card') switchPanel(null);
      if (!tag && parent?.panel === 'card') parent = null;
      renderLens();
    } else if (mode === 'lineage') {
      if (person && !byId(person)) person = null;
      book = stories(s, person);
      updateLine(page.period, page.date, page.current?.id, false);
      if (!page.current && panel === 'card') switchPanel(null);
      if (!page.current && parent?.panel === 'card') parent = null;
    }
    if (rules.autoGuide) {
      auto = true;
      switchPanel('guide', false, false);
    }
    renderBar();
    renderPanel();
  }
  function setLang(lang: UiLang) {
    ui = strings(lang);
    options.onLanguageChange(lang);
    if (raw) setSnapshot(raw);
    else renderBar();
    syncThemeUi(scene.getTheme());
    syncAudio();
  }
  let hoverKey = '',
    w = 0,
    h = 0;
  function setHover(hit: HoverPayload | null) {
    if (!hit || !s || panel === 'drawer' || panel === 'roster') {
      hover.hidden = true;
      return;
    }
    const k = hit.kind + hit.id;
    if (hover.hidden || hoverKey !== k) {
      const b = hit.kind === 'bot' && byId(hit.id);
      const title = b
        ? b.config.name
        : hit.kind === 'bridge'
          ? page.current?.entry.title
          : s.boundaryCards.find((c) => c.id === hit.id)?.title || (tag && tagName(tag));
      const sub = b
        ? b.paused
          ? t('paused')
          : t(residentState(b, s.signalQuality))
        : t(hit.kind === 'bridge' ? 'eventHint' : 'roleHint');
      hover.textContent = redactSecrets(`${title || hit.label} · ${sub}`);
      hover.hidden = false;
      hoverKey = k;
      w = hover.offsetWidth;
      h = hover.offsetHeight;
    }
    const flip = (p: number, size: number, max: number, min: number) =>
      Math.max(min, Math.min(max - size - 8, p + size + 20 > max ? p - size - 12 : p + 12));
    hover.style.transform = `translate(${flip(hit.clientX, w, innerWidth, 8)}px,${flip(hit.clientY, h, innerHeight, 60)}px)`;
  }
  // Keyboard focus and long press expose the exact redacted clipboard payload.
  let previewTimer = 0;
  function preview(btn: Element, open: boolean) {
    const text = btn.nextElementSibling as HTMLElement | null;
    if (text && btn.getAttribute('data-copy-state') !== 'failed') text.hidden = !open;
  }
  layer.addEventListener('focusin', (event) => {
    const btn = (event.target as Element).closest('[data-copy]:focus-visible');
    if (btn) preview(btn, true);
  });
  layer.addEventListener('focusout', (event) => {
    const btn = (event.target as Element).closest('[data-copy]');
    if (btn) preview(btn, false);
  });
  let downAt = 0;
  layer.addEventListener('pointerdown', (event) => {
    const target = event.target as Element;
    downAt = target.closest('button,summary') ? performance.now() : 0;
    const btn = target.closest('[data-copy]');
    if (btn) previewTimer = window.setTimeout(() => preview(btn, true), 500);
  });
  for (const name of ['pointerup', 'pointercancel', 'pointerleave']) {
    layer.addEventListener(name, (event) => {
      clearTimeout(previewTimer);
      if (name === 'pointercancel' || !(event.target as Element | null)?.closest?.('button,summary')) downAt = 0;
    });
  }
  const focusTask = taskFocus(el('#toast'), announce, t);
  const copying = new WeakMap<HTMLElement, number>();
  async function copy(btn: HTMLElement) {
    const attempt = (copying.get(btn) || 0) + 1;
    copying.set(btn, attempt);
    const ok = await copyTextSafe(btn.dataset.copy!);
    if (copying.get(btn) !== attempt || !btn.isConnected) return;
    btn.dataset.copyState = ok ? 'copied' : 'failed';
    const message = t(ok ? (btn.classList.contains('setup') ? 'setupOk' : 'copied') : 'failed');
    btn.querySelector('.feedback')!.innerHTML = btn.closest('.slip')
      ? ok
        ? I.check
        : I.attention
      : (ok ? I.check : I.attention) + message;
    (btn.nextElementSibling as HTMLElement).hidden = ok;
    announce(message);
    if (!ok) {
      btn.title = t('retry');
      return;
    }
    btn.title = btn.dataset.copy!;
    audio.playCopyPing();
    setTimeout(() => {
      if (copying.get(btn) === attempt) delete btn.dataset.copyState;
    }, 1500);
  }
  layer.addEventListener('click', ev => {
    const btn = (ev.target as HTMLElement).closest('button');
    if (!btn || btn.getAttribute('aria-disabled') === 'true') return;
    const d = btn.dataset;
    if (d.focus && !rules.canReturn) void focusTask(btn);
    if (d.copy) return void copy(btn);
    if (btn === sound) {
      audio.toggleMute();
      syncAudio();
      return;
    }
    if (d.bot) {
      selectBot(d.bot, 'work', d.job);
      audio.playSelectChime();
      return;
    }
    if (d.tab) {
      tab = d.tab as DrawerTabId;
      manual = undefined;
      renderDrawer();
      audio.playTabTick();
      return;
    }
    audio.playWoodTap();
    if ('read' in d) {
      const show = btn.getAttribute('aria-expanded') !== 'true';
      const parts = btn.parentElement!.children;
      (parts[0] as HTMLElement).hidden = show;
      (parts[1] as HTMLElement).hidden = !show;
      btn.setAttribute('aria-expanded', String(show));
      btn.innerHTML = t(show ? 'seeLess' : 'seeMore') + (show ? I.up : I.down);
      if (btn.closest('.beats') && card.contains(btn) && root.clientWidth < 620) {
        if (show && !card.classList.contains('reading')) {
          autoReading = true;
          setReading(true);
        } else if (!show && autoReading && !card.querySelector('.beats [aria-expanded=true],details[open]')) {
          autoReading = false;
          setReading(false);
        }
      }
      if (!show || btn.closest('.beats')) btn.scrollIntoView({ block: 'nearest' });
    } else if (d.lang) setLang(d.lang as UiLang);
    else if (btn === home) setMenu(menu.hidden);
    else if ('menuClose' in d) setMenu(false);
    else if (btn === theme) toggleTheme();
    else if ((btn === rosterKey || btn === mailKey) && s) {
      const waiting = btn === mailKey;
      if (panel === 'roster' && waitingOnly === waiting) return switchPanel(null);
      query = '';
      waitingOnly = waiting;
      switchPanel('roster');
      opener = btn;
      scrollPane().scrollTop = 0;
    } else if (d.filter) {
      waitingOnly = d.filter === 'waiting';
      renderRoster();
      scrollPane().scrollTop = 0;
      mailKey.setAttribute('aria-expanded', String(waitingOnly));
      rosterKey.setAttribute('aria-expanded', String(!waitingOnly));
    } else if (btn.id === 'btn-guide') {
      auto = false;
      switchPanel('guide');
    } else if (btn.id === 'btn-refresh' && !pending && !rules.canReturn) {
      setMenu(false);
      refresh();
    } else if (d.source && !pending) {
      if (d.source === 'demo' && rules.canExplore) {
        markOnboardingDismissed();
        options.onRequestSourceMode('demo');
      }
      if (d.source === 'live' && rules.canReturn) options.onRequestSourceMode('live');
    } else if ('close' in d) switchPanel(null);
    else if ('back' in d) returnToParent();
    else if (d.mode || 'modeReset' in d) setMode((d.mode || 'overview') as IslandViewMode);
    else if (btn.id === 'btn-drawer-expand') {
      manual = drawer.dataset.size !== 'tall';
      sizeDrawer();
    } else if ('more' in d) {
      const before = limit;
      limit += PAGE;
      renderDrawer();
      drawer.querySelectorAll<HTMLElement>('[data-record]')[before]?.focus();
    } else if (d.record) showHistory(d.record);
    else if ('history' in d) expandProvenanceAt(Number(d.history));
    else if ('overview' in d) historyBack();
    else if ('tags' in d && selected) {
      expandedTags = !expandedTags;
      renderDrawer();
      el('[data-tags]').focus({ preventScroll: true });
    } else if (d.tag && selected) {
      const from = {
        bot: selected.config.id, tab, job, historyId, limit, historyTop, expanded: expandedTags,
        tag: d.tag, parent, place: readingPlace(el(`#pane-${tab}`)), manual,
        lens: tag, boundary, story: page.current?.id, person,
      };
      setMode('lens');
      origin = from;
      setLensTag(d.tag);
      track.querySelector<HTMLElement>('[aria-pressed=true]')?.focus();
    } else if ('lensTag' in d) {
      setLensTag(tag === d.lensTag ? null : d.lensTag || null);
    } else if (d.boundary) openBoundaryCard(d.boundary);
    else if (btn === returnKey) returnResident();
    else if (btn === personKey) {
      person = null;
      book = stories(s);
      updateLine(page.period, page.date, page.current?.id);
      el('.calendar').focus();
    } else if ('jump' in d && selected) setMode('lineage', selected.config.id);
    else if (d.section) {
      updateLine(page.period, page.date, null, true, d.section as Section);
      el('#mark-' + d.section).focus({ preventScroll: true });
    } else if ('index' in d) {
      choosing = !choosing;
      renderCard();
      el('[data-index]').focus({ preventScroll: true });
    } else if ('readPage' in d) {
      autoReading = false;
      setReading(!card.classList.contains('reading'));
    } else if (d.event) {
      updateLine(page.period, page.date, d.event);
      el('[data-index]')?.focus({ preventScroll: true });
    } else if ('replay' in d) {
      scene.replayTransfer();
      announce(t('received') + ' · ' + (page.current?.people.map(id => byId(id)?.config.name).join(' → ') || ''));
      btn.classList.remove('sent');
      requestAnimationFrame(() => btn.classList.add('sent'));
    }
  });
  bindFastTapBounce(layer, () => {
    const prev = downAt;
    downAt = 0;
    return prev;
  });
  layer.addEventListener(
    'error',
    (ev) => {
      const img = ev.target;
      if (img instanceof HTMLImageElement && img.dataset.fallback) {
        img.src = img.dataset.fallback;
        delete img.dataset.fallback;
      }
    },
    true
  );
  drawer.addEventListener(
    'toggle',
    () => {
      if (panel === 'drawer') sizeDrawer();
    },
    true
  );
  roster.addEventListener('input', (e) => {
    query = (e.target as HTMLInputElement).value;
    renderRoster();
  });
  const lensId = (target: EventTarget | null) => target instanceof Element
    ? target.closest<HTMLButtonElement>('[data-lens-tag]')?.dataset.lensTag ?? null : null;
  track.addEventListener('pointerover', e => {
    if (e.pointerType === 'mouse') previewLens(lensId(e.target));
  });
  track.addEventListener('pointerleave', () => previewLens(null));
  track.addEventListener('focusin', e => {
    if ((e.target as Element).matches(':focus-visible')) previewLens(lensId(e.target));
  });
  track.addEventListener('focusout', e => {
    if (!track.contains(e.relatedTarget as Node)) previewLens(null);
  });
  bindRovingGridKeys(track);
  bindRovingGridKeys(el('.mode-compass'));
  document.addEventListener('pointerdown', (ev) => {
    const tNode = ev.target as Node | null;
    if (!menu.hidden && tNode && !menu.contains(tNode) && !home.contains(tNode)) setMenu(false, false);
  }, true);
  const refit = new ResizeObserver(() => {
    if (panel === 'roster' || (mode !== 'overview' && panel !== 'drawer')) scene.focusBot(null);
  });
  refit.observe(roster);
  refit.observe(card);
  refit.observe(dock);
  window.addEventListener('keydown', (ev) => {
    if (layer.hidden || chronicle.open) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      clearSelection();
      return;
    }
    handleTablistKeydown(ev);
  });
  window.addEventListener('resize', layout);
  renderBar();
  syncAudio();
  return {
    setSnapshot,
    setHover,
    selectBot,
    expandProvenanceAt,
    setMode,
    setLang,
    clearSelection,
    setOnboardingOpen(open: boolean) {
      if (s && (open || panel === 'guide')) switchPanel(open ? 'guide' : null);
    },
    setPending(value: boolean) {
      pending = value;
      syncPending();
    },
    setLensTag,
    openBoundaryCard,
    openBridgeCard,
    syncThemeUi,
    setSelectedDate: (date: string | null) => updateLine(date?.slice(0,7), date),
    getState: () => ({
      mode,
      lang: ui.lang,
      onboardingOpen: panel === 'guide',
      sourceMode: s?.sourceMode ?? null,
      selectedBotId: selected?.config.id ?? null,
      drawerTab: tab,
      activeLensTag: tag,
      selectedDate: page.date, selectedMonth: page.period, storyType: page.current?.section,
      selectedBridgeId: page.current?.section === "transfer" ? page.current.id : null,
      waitingOnly, waitingCount: mail?.total, historyId, previewTag,
      lineageFocusBotId: person,
      drawerSize: drawer.dataset.size,
      panel,
    }),
  };
}
