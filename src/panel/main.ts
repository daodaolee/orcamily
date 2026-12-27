import { redactSecrets, type CapabilityTag, type IslandSnapshot } from '../protocol.ts';
import { createIslandAudio, type IslandAudioController } from './audio.ts';
import { createIslandHud, type DrawerTabId } from './hud.ts';
import { detectInitialLang, strings, savePreferredLang, type UiLang } from './i18n.ts';
import { loadIslandGlbAssets } from './scene/assets.ts';
import { createIslandScene, type IslandSceneController, type IslandViewMode } from './scene/islandScene.ts';
import type { IslandThemeMode } from './scene/palette.ts';

export type RequestedSourceMode = 'live' | 'demo';
type HudController = ReturnType<typeof createIslandHud>;

declare global {
  interface Window {
    orcamilyDebug?: {
      advance: (sec: number) => void;
      setMode: (mode: IslandViewMode) => void;
      setSourceMode: (mode: RequestedSourceMode) => Promise<void>;
      setLang: (lang: UiLang) => void;
      setOnboardingOpen: (open: boolean) => void;
      selectBot: (botId: string | null, tab?: DrawerTabId) => void;
      expandProvenance: (index: number) => void;
      setTheme: (theme: IslandThemeMode) => void;
      setLens: (tag: CapabilityTag | null) => void;
      selectBoundary: (cardId: string) => void;
      selectBridge: (bridgeId: string) => void;
      setDate: (date: string | null) => void;
      setCamera: (pos: [number, number, number], target: [number, number, number]) => void;
      setHudVisible: (visible: boolean) => void;
      setWestieLineup: (enabled: boolean) => void;
      stats: () => Record<string, unknown>;
    };
  }
}

function detectInitialTheme(params: URLSearchParams): IslandThemeMode {
  const forced = params.get('theme');
  if (forced === 'night' || forced === 'dark') return 'night';
  if (forced === 'day' || forced === 'light') return 'day';
  if (document.documentElement.classList.contains('dark')) return 'night';
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'night' : 'day';
}

async function fetchSnapshot(
  forceRefresh = false,
  mode: RequestedSourceMode = 'live',
  lang?: UiLang
): Promise<IslandSnapshot> {
  const orcaApi = (window as unknown as { orca?: typeof orca }).orca;
  if (orcaApi?.plugin?.request) {
    return (await orcaApi.plugin.request('island.snapshot', { forceRefresh, mode, lang })) as IslandSnapshot;
  }
  const qs = new URLSearchParams();
  if (forceRefresh) qs.set('force', '1');
  if (mode === 'demo') qs.set('mode', 'demo');
  const res = await fetch(`../../api/snapshot${qs.size ? `?${qs.toString()}` : ''}`);
  if (!res.ok) throw new Error(`Snapshot HTTP ${res.status}`);
  return (await res.json()) as IslandSnapshot;
}

function createFailureBanner(getLang: () => UiLang, getCommitted: () => RequestedSourceMode | null) {
  const banner = document.createElement('div');
  banner.id = 'snapshot-error-banner';
  banner.hidden = true;
  const info = document.createElement('details');
  const message = document.createElement('summary');
  const reason = document.createElement('div');
  info.append(message, reason);
  const retry = document.createElement('button');
  const cancel = document.createElement('button');
  banner.append(info, retry, cancel);
  const state = { failure: null as { target: RequestedSourceMode; reason: string } | null };

  const render = () => {
    banner.hidden = !state.failure;
    if (!state.failure) return;
    const committed = getCommitted();
    const { t } = strings(getLang());
    const title = t(!committed ? 'errorLoad' : committed === state.failure.target ? 'errorRefresh' : 'errorSwitch');
    if (message.textContent !== title) message.textContent = title;
    reason.textContent = state.failure.reason || t('cause');
    retry.textContent = t('retry');
    cancel.hidden = !committed && state.failure.target !== 'demo';
    cancel.textContent = t(committed ? 'cancel' : 'mine');
  };
  return { banner, retry, cancel, state, render };
}

interface LoaderState {
  committed: RequestedSourceMode | null;
  pending: RequestedSourceMode | null;
  revision: number;
  queued: boolean | null;
  lastError: number;
}

function createSnapshotController(ctx: {
  initialMode: RequestedSourceMode;
  scene: IslandSceneController;
  getHud: () => HudController;
  getLang: () => UiLang;
  ui: ReturnType<typeof createFailureBanner>;
}) {
  const st: LoaderState = { committed: null, pending: null, revision: 0, queued: null, lastError: 0 };
  const loadAndApply = async (force = false, user = false, override?: RequestedSourceMode) => {
    const target = override ?? st.committed ?? ctx.initialMode;
    if (!override && st.pending) { st.queued = !!st.queued || force; return; }
    if (!user && st.lastError && Date.now() - st.lastError < 3000) return;
    const token = ++st.revision;
    st.pending = target;
    ctx.ui.retry.disabled = ctx.ui.cancel.disabled = true;
    ctx.getHud().setPending(true);
    try {
      const snap = await fetchSnapshot(force, target, ctx.getLang());
      if (st.revision !== token) return;
      ctx.scene.applySnapshot(snap);
      ctx.getHud().setSnapshot(snap);
      st.committed = target;
      st.lastError = 0;
      if (ctx.ui.state.failure?.target === target || override) ctx.ui.state.failure = null;
      ctx.ui.render();
    } catch (err) {
      if (st.revision !== token) return;
      st.lastError = Date.now();
      const detail = redactSecrets(err instanceof Error ? err.message : String(err)).slice(0, 140);
      if (user || !ctx.ui.state.failure) {
        ctx.ui.state.failure = { target, reason: detail };
        ctx.ui.banner.setAttribute('role', user || !st.committed ? 'alert' : 'status');
        ctx.ui.render();
      }
    } finally {
      if (token === st.revision) finishTurn(st, target, ctx, loadAndApply);
    }
  };
  bindBannerButtons(ctx.ui, st, loadAndApply);
  return { loadAndApply, state: st, getRequested: () => st.pending ?? st.committed ?? ctx.initialMode };
}

function finishTurn(
  st: LoaderState,
  target: RequestedSourceMode,
  ctx: { getHud: () => HudController; ui: ReturnType<typeof createFailureBanner> },
  loadAndApply: (force?: boolean, user?: boolean, override?: RequestedSourceMode) => Promise<void>
) {
  st.pending = null;
  ctx.ui.retry.disabled = ctx.ui.cancel.disabled = false;
  ctx.getHud().setPending(false);
  const next = st.queued;
  st.queued = null;
  if (next !== null && st.committed === 'live' && (!st.lastError || target !== st.committed)) {
    void loadAndApply(next, true);
  }
}

function bindBannerButtons(
  ui: ReturnType<typeof createFailureBanner>,
  st: LoaderState,
  loadAndApply: (force?: boolean, user?: boolean, override?: RequestedSourceMode) => Promise<void>
) {
  ui.retry.onclick = () => { if (ui.state.failure) void loadAndApply(true, true, ui.state.failure.target); };
  ui.cancel.onclick = () => {
    ui.state.failure = null;
    ui.render();
    if (!st.committed) void loadAndApply(false, true, 'live');
  };
}

function wireOrcaHostEvents(deps: {
  initialMode: RequestedSourceMode;
  isThemeOverridden: () => boolean;
  applyTheme: (next: IslandThemeMode) => void;
  hud: HudController;
  loader: ReturnType<typeof createSnapshotController>;
}) {
  const orcaApi = (window as unknown as { orca?: typeof orca }).orca;
  orcaApi?.on?.('theme', ({ colorScheme }) => {
    if (!deps.isThemeOverridden()) deps.applyTheme(colorScheme === 'dark' ? 'night' : 'day');
  });
  if (!orcaApi?.plugin?.on) return;
  orcaApi.plugin.on('island.updated', () => {
    if ((deps.loader.state.committed ?? deps.initialMode) === 'live' || deps.loader.state.pending === 'live') {
      void deps.loader.loadAndApply(false);
    }
  });
  orcaApi.plugin.on('island.focus', ({ botId }) => {
    if (deps.loader.state.committed !== 'live' || deps.loader.state.pending === 'demo') return;
    if (botId) deps.hud.selectBot(botId);
    else deps.hud.setMode('overview');
  });
}

function installDebugHarness(deps: {
  scene: IslandSceneController;
  hud: HudController;
  audio: IslandAudioController;
  loader: ReturnType<typeof createSnapshotController>;
  getLang: () => UiLang;
  setLang: (lang: UiLang) => void;
  overrideTheme: (theme: IslandThemeMode) => void;
  setHudVisible: (visible: boolean) => void;
}) {
  const { scene, hud, audio, loader } = deps;
  window.orcamilyDebug = {
    advance: (sec) => scene.advance(sec),
    setMode: (mode) => hud.setMode(mode),
    setSourceMode: async (mode) => { await loader.loadAndApply(false, true, mode); },
    setLang: (lang) => { deps.setLang(lang); hud.setLang(lang); },
    setOnboardingOpen: (open) => hud.setOnboardingOpen(open),
    selectBot: (botId, tab) => hud.selectBot(botId, tab),
    expandProvenance: (index) => hud.expandProvenanceAt(index),
    setTheme: (theme) => deps.overrideTheme(theme),
    setLens: (tag) => hud.setLensTag(tag),
    selectBoundary: (cardId) => hud.openBoundaryCard(cardId),
    selectBridge: (bridgeId) => {
      if (hud.getState().mode !== 'lineage') hud.setMode('lineage');
      hud.openBridgeCard(bridgeId.startsWith('bridge-') ? bridgeId : `bridge-${bridgeId}`);
    },
    setDate: (date) => hud.setSelectedDate(date),
    setCamera: (pos, target) => scene.setCameraPose(pos, target),
    setHudVisible: deps.setHudVisible,
    setWestieLineup: (enabled) => scene.setWestieLineup(enabled),
    stats: () => ({
      ...scene.stats(), hud: hud.getState(), sourceModeRequested: loader.getRequested(),
      committed: loader.state.committed, pending: loader.state.pending,
      lang: deps.getLang(), audioMuted: audio.isMuted(), audio: audio.getDiagnostics(),
    }),
  };
}

function mountSceneForHud(stageEl: HTMLElement, getHud: () => HudController | null, manualMode: boolean, initialTheme: IslandThemeMode) {
  return createIslandScene(
    stageEl,
    {
      onHoverChange: (payload) => getHud()?.setHover(payload),
      onSelectBot: (botId) => getHud()?.selectBot(botId),
      onSelectBoundary: (cardId) => getHud()?.openBoundaryCard(cardId),
      onSelectBridge: (id) => getHud()?.openBridgeCard(id),
      onClearSelection: () => getHud()?.clearSelection(),
    },
    { manualMode, initialTheme }
  );
}

function syncWorkerLang(loader: ReturnType<typeof createSnapshotController>, lang: UiLang): void {
  const plugin = (window as unknown as { orca?: typeof orca }).orca?.plugin;
  if (plugin?.request && loader.state.committed) {
    void plugin.request('island.snapshot', { forceRefresh: false, mode: loader.getRequested(), lang }).catch(() => undefined);
  }
}

async function boot(): Promise<void> {
  const stageEl = document.getElementById('canvas-stage');
  const appEl = document.getElementById('app');
  if (!stageEl || !appEl) return;
  const params = new URLSearchParams(window.location.search);
  const manualMode = params.has('manual');
  const initialTheme = detectInitialTheme(params);
  const initialMode: RequestedSourceMode = params.get('mode') === 'demo' ? 'demo' : 'live';
  let currentLang: UiLang = detectInitialLang();
  let userOverrodeTheme = false;
  let hudRef: HudController | null = null;
  let loaderRef: ReturnType<typeof createSnapshotController> | null = null;
  const glbPromise = loadIslandGlbAssets();
  const audio = createIslandAudio();
  audio.setTheme(initialTheme);
  const scene = mountSceneForHud(stageEl, () => hudRef, manualMode, initialTheme);
  const ui = createFailureBanner(() => currentLang, () => loaderRef?.state.committed ?? null);
  const loader = (loaderRef = createSnapshotController({ initialMode, scene, getHud: () => hudRef!, getLang: () => currentLang, ui }));
  const applyTheme = (next: IslandThemeMode, immediate = false) => {
    scene.setTheme(next, immediate); audio.setTheme(next); hudRef?.syncThemeUi(next);
  };
  const hud = (hudRef = createIslandHud(
    appEl, scene, audio, () => { void loader.loadAndApply(true, true); },
    () => { userOverrodeTheme = true; applyTheme(scene.getTheme() === 'day' ? 'night' : 'day'); },
    { initialLang: currentLang, onLanguageChange: (l) => { currentLang = l; savePreferredLang(l); ui.render(); syncWorkerLang(loader, l); }, onRequestSourceMode: (m) => { void loader.loadAndApply(false, true, m); } }
  ));
  hud.syncThemeUi(initialTheme);
  appEl.append(ui.banner);
  const setHudVisible = (v: boolean) => { appEl.querySelector<HTMLElement>('.hud-root')!.hidden = !v; appEl.classList.toggle('hide-hud', !v); };
  setHudVisible(params.get('hud') !== '0');
  wireOrcaHostEvents({ initialMode, isThemeOverridden: () => userOverrodeTheme, applyTheme, hud, loader });
  installDebugHarness({ scene, hud, audio, loader, getLang: () => currentLang, setLang: (l) => { currentLang = l; }, overrideTheme: (t) => { userOverrodeTheme = true; applyTheme(t, true); }, setHudVisible });
  const [glbAssets] = await Promise.all([glbPromise, loader.loadAndApply(false, true)]);
  scene.setGlbAssets(glbAssets);
  if (manualMode) scene.advance(0.5);
}

void boot();
