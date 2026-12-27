import { createSiteAudio } from './audio.ts';
import { createConfettiOverlay } from './confetti.ts';
import {
  DEMO_HANDOFFS,
  detectInitialLang,
  getResidentMeta,
  GUIDE_URLS,
  INSTALL_COMMAND,
  SITE_COPY,
  type SiteLang,
  type SiteTool,
} from './copy.ts';
import { createLandingScene, type LandingSceneController, type ProjectedStamp } from './scene.ts';
import type { IslandThemeMode } from '../src/panel/scene/palette.ts';

function setElHidden(el: Element, hidden: boolean) {
  el.toggleAttribute('hidden', hidden);
}

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required element #${id}`);
  return el as T;
}

const EMOTE_SVGS = [
  // Heart
  `<svg viewBox="0 0 24 24" fill="#d95848" aria-hidden="true"><path d="M12 20.4 4.7 13.4a4.9 4.9 0 0 1 6.9-7l.4.5.4-.5a4.9 4.9 0 0 1 6.9 7L12 20.4Z"/></svg>`,
  // Spark
  `<svg viewBox="0 0 24 24" fill="#e8a438" aria-hidden="true"><path d="m12 2.5 2.4 6.6L21 11.5l-6.6 2.4L12 20.5l-2.4-6.6L3 11.5l6.6-2.4L12 2.5Z"/></svg>`,
  // Musical note
  `<svg viewBox="0 0 24 24" fill="#236a58" aria-hidden="true"><path d="M10 17.5a2.8 2.8 0 1 1-2.8-2.8c.4 0 .8.1 1.2.2V6.4l9.2-2v9.9a2.8 2.8 0 1 1-1.6-2.5V6.6l-6 1.3v9.6Z"/></svg>`,
];

async function copyTextReliable(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    area.style.pointerEvents = 'none';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function boot() {
  let lang: SiteLang = detectInitialLang();
  let theme: IslandThemeMode = 'day';
  let tool: SiteTool = 'explore';
  let selectedCourtyardId: string | null = null;
  let passOriginId: string | null = null;
  let copyResetTimer = 0;
  let webglFailed = false;

  const rootEl = document.documentElement;
  const posterBackdrop = byId<HTMLDivElement>('poster-backdrop');
  const posterImg = byId<HTMLImageElement>('poster-img');
  const canvasStage = byId<HTMLDivElement>('canvas-stage');
  const confettiCanvas = byId<HTMLCanvasElement>('confetti-canvas');
  const lensOverlay = byId<HTMLDivElement>('lens-overlay');
  const lensStampsEl = byId<HTMLDivElement>('lens-stamps');
  const lensRing = byId<HTMLDivElement>('lens-ring');
  const lensCaption = byId<HTMLDivElement>('lens-caption');
  const courtyardCard = byId<HTMLDivElement>('courtyard-card');
  const courtyardDot = byId<HTMLSpanElement>('courtyard-dot');
  const courtyardName = byId<HTMLElement>('courtyard-name');
  const courtyardRole = byId<HTMLSpanElement>('courtyard-role');
  const emoteLayer = byId<HTMLDivElement>('emote-layer');
  const fallbackNote = byId<HTMLDivElement>('fallback-note');

  const brandPluginTag = byId<HTMLSpanElement>('brand-plugin-tag');
  const brandOfflineText = byId<HTMLSpanElement>('brand-offline-text');
  const btnLang = byId<HTMLButtonElement>('btn-lang');
  const btnLangLabel = byId<HTMLSpanElement>('btn-lang-label');
  const btnTheme = byId<HTMLButtonElement>('btn-theme');
  const iconSun = byId<SVGElement>('icon-sun');
  const iconMoon = byId<SVGElement>('icon-moon');
  const btnSound = byId<HTMLButtonElement>('btn-sound');
  const iconSoundOff = byId<SVGElement>('icon-sound-off');
  const iconSoundOn = byId<SVGElement>('icon-sound-on');
  const btnPassModal = byId<HTMLButtonElement>('btn-pass-modal');

  const passStrip = byId<HTMLDivElement>('pass-strip');
  const passHintText = byId<HTMLSpanElement>('pass-hint-text');
  const btnLaunchNow = byId<HTMLButtonElement>('btn-launch-now');
  const btnLaunchLabel = byId<HTMLSpanElement>('btn-launch-label');

  const toolButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.tool-btn'));
  const labelExplore = byId<HTMLSpanElement>('label-explore');
  const labelPass = byId<HTMLSpanElement>('label-pass');
  const labelLens = byId<HTMLSpanElement>('label-lens');

  const installCmdEl = byId<HTMLElement>('install-cmd');
  const btnCopy = byId<HTMLButtonElement>('btn-copy');
  const iconCopy = byId<SVGElement>('icon-copy');
  const iconCheck = byId<SVGElement>('icon-check');
  const copyToast = byId<HTMLSpanElement>('copy-toast');
  const labelGithub = byId<HTMLSpanElement>('label-github');

  const boardingModal = byId<HTMLDivElement>('boarding-modal');
  const passModalTitle = byId<HTMLHeadingElement>('pass-modal-title');
  const passModalSub = byId<HTMLParagraphElement>('pass-modal-sub');
  const passScreenshot = byId<HTMLImageElement>('pass-screenshot');
  const passOfflineStamp = byId<HTMLSpanElement>('pass-offline-stamp');
  const passLinkGuide = byId<HTMLAnchorElement>('pass-link-guide');
  const passGuideLabel = byId<HTMLSpanElement>('pass-guide-label');
  const btnPassClose = byId<HTMLButtonElement>('btn-pass-close');
  const btnPassCloseX = byId<HTMLButtonElement>('btn-pass-close-x');

  installCmdEl.textContent = INSTALL_COMMAND;

  const audio = createSiteAudio();
  const confetti = createConfettiOverlay(confettiCanvas);
  let sceneCtrl: LandingSceneController | null = null;

  function renderCopy() {
    const t = SITE_COPY[lang];
    rootEl.lang = lang === 'zh' ? 'zh-CN' : 'en';
    document.title = t.pageTitle;
    brandPluginTag.textContent = t.pluginTag;
    brandOfflineText.textContent = t.offlineBadge;
    btnLangLabel.textContent = t.langToggle;
    btnLang.setAttribute('aria-label', t.langToggleAria);
    btnTheme.setAttribute('aria-label', theme === 'day' ? t.themeToNight : t.themeToDay);
    btnSound.setAttribute('aria-label', audio.isMuted() ? t.soundOn : t.soundOff);
    btnPassModal.setAttribute('aria-label', t.boardingPassBtn);
    btnPassModal.title = t.boardingPassBtn;

    labelExplore.textContent = t.toolExplore;
    labelPass.textContent = t.toolPass;
    labelLens.textContent = t.toolLens;
    btnLaunchLabel.textContent = t.passLaunchNow;
    lensCaption.textContent = t.lensCaption;
    btnCopy.setAttribute('aria-label', t.copyAria);
    copyToast.textContent = t.copiedToast;
    labelGithub.textContent = t.githubLabel;

    passModalTitle.textContent = t.passTitle;
    passModalSub.textContent = t.passSubtitle;
    passScreenshot.alt = t.passScreenshotAlt;
    passOfflineStamp.textContent = t.offlineBadge;
    passGuideLabel.textContent = t.passGuide;
    passLinkGuide.href = GUIDE_URLS[lang];
    btnPassClose.textContent = t.passClose;
    btnPassCloseX.setAttribute('aria-label', t.passClose);
    fallbackNote.textContent = t.webglFallbackNote;

    updatePassHint();
    if (selectedCourtyardId) {
      updateCourtyardCardContent(selectedCourtyardId);
    }
  }

  function updatePassHint() {
    const t = SITE_COPY[lang];
    if (passOriginId) {
      const meta = getResidentMeta(passOriginId);
      passHintText.textContent = t.passHintFrom(meta[lang].courtyard);
    } else {
      passHintText.textContent = t.passHintIdle;
    }
  }

  function updateCourtyardCardContent(botId: string) {
    const meta = getResidentMeta(botId);
    courtyardDot.style.background = theme === 'night' ? meta.roleColorNight : meta.roleColorDay;
    courtyardName.textContent = meta[lang].name;
    courtyardRole.textContent = meta[lang].role;
  }

  function applyTheme(next: IslandThemeMode, instant = false) {
    theme = next;
    rootEl.dataset.theme = next;
    setElHidden(iconSun, next === 'night');
    setElHidden(iconMoon, next === 'day');
    const shot = next === 'night' ? './assets/demo-night-overview.png' : './assets/demo-day-overview.png';
    passScreenshot.src = shot;
    if (webglFailed || !posterBackdrop.classList.contains('is-hidden')) {
      posterImg.src = shot;
    }
    audio.setTheme(next);
    sceneCtrl?.setTheme(next, instant);
    renderCopy();
  }

  function syncLensFrame(geom: { cx: number; cy: number; r: number }) {
    const d = Math.round(geom.r * 2);
    lensRing.style.left = `${geom.cx}px`;
    lensRing.style.top = `${geom.cy}px`;
    lensRing.style.width = `${d + 16}px`;
    lensRing.style.height = `${d + 16}px`;
    lensStampsEl.style.clipPath = `circle(${Math.max(4, Math.round(geom.r - 4))}px at ${geom.cx}px ${geom.cy}px)`;
    lensCaption.style.top = `${Math.round(geom.cy + geom.r + 14)}px`;
  }

  function applyTool(next: SiteTool) {
    tool = next;
    rootEl.dataset.tool = next;
    for (const btn of toolButtons) {
      const active = btn.dataset.tool === next;
      btn.setAttribute('aria-selected', String(active));
    }
    passStrip.hidden = next !== 'pass';
    lensOverlay.hidden = next !== 'lens';
    if (next === 'lens' && sceneCtrl) {
      syncLensFrame(sceneCtrl.getLensGeometry());
    }
    if (next !== 'explore') {
      selectedCourtyardId = null;
      courtyardCard.hidden = true;
    }
    sceneCtrl?.setTool(next);
  }

  // Reusable blueprint stamp pool inside Lens aperture with collision avoidance
  const stampPool = new Map<string, HTMLDivElement>();
  function renderLensStamps(stamps: ProjectedStamp[], geom: { cx: number; cy: number; r: number }) {
    if (tool !== 'lens') return;
    syncLensFrame(geom);
    const handoffMap = new Map(DEMO_HANDOFFS.map((h) => [h.id, h]));
    const placed: Array<{ x: number; y: number }> = [];
    const maxDist = Math.max(24, geom.r - 22);

    // Residents first, handoffs second so key role tags always win space on mobile
    const ordered = [...stamps].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'resident' ? -1 : 1));

    for (const s of ordered) {
      let el = stampPool.get(s.id);
      if (!el) {
        el = document.createElement('div');
        el.className = s.kind === 'handoff' ? 'lens-stamp is-handoff' : 'lens-stamp';
        lensStampsEl.appendChild(el);
        stampPool.set(s.id, el);
      }
      const dist = Math.hypot(s.x - geom.cx, s.y - geom.cy);
      const overlaps = placed.some((p) => Math.abs(p.x - s.x) < 102 && Math.abs(p.y - s.y) < 28);
      if (!s.visible || dist > maxDist || overlaps) {
        el.hidden = true;
        continue;
      }
      placed.push({ x: s.x, y: s.y });
      el.hidden = false;
      el.style.left = `${Math.round(s.x)}px`;
      el.style.top = `${Math.round(s.y)}px`;
      if (s.kind === 'resident') {
        const meta = getResidentMeta(s.id);
        el.textContent = `${meta[lang].name} ${meta[lang].tag}`;
      } else {
        const h = handoffMap.get(s.id);
        el.textContent = h ? h[lang] : '';
      }
    }
  }

  function spawnPetEmote(x: number, y: number, combo: number, isSpin: boolean) {
    if (isSpin) {
      emoteLayer.replaceChildren();
    }
    const el = document.createElement('div');
    el.className = isSpin ? 'pet-emote is-spin' : 'pet-emote';
    const fanOffset = isSpin ? 0 : (combo - 2.5) * 28;
    const verticalLift = isSpin ? 34 : (combo - 1) * 7;
    el.style.left = `${Math.round(x + fanOffset)}px`;
    el.style.top = `${Math.round(y - verticalLift)}px`;
    const svg = EMOTE_SVGS[(combo - 1) % EMOTE_SVGS.length];
    el.innerHTML = isSpin ? `${svg}<span>${SITE_COPY[lang].comboSpin}</span>` : svg;
    emoteLayer.appendChild(el);
    window.setTimeout(() => el.remove(), isSpin ? 1180 : 960);
  }

  function enterWebglFallback() {
    webglFailed = true;
    posterImg.src = theme === 'night' ? './assets/demo-night-overview.png' : './assets/demo-day-overview.png';
    posterBackdrop.classList.remove('is-hidden');
    posterBackdrop.classList.add('is-fallback');
    fallbackNote.hidden = false;
    applyTool('explore');
    for (const btn of toolButtons) {
      const isInteractive3d = btn.dataset.tool === 'pass' || btn.dataset.tool === 'lens';
      btn.disabled = isInteractive3d;
      btn.setAttribute('aria-disabled', String(isInteractive3d));
    }
    renderCopy();
  }

  function openBoardingModal() {
    audio.playWoodTap(490);
    boardingModal.hidden = false;
    btnPassCloseX.focus();
  }

  function closeBoardingModal() {
    if (boardingModal.hidden) return;
    audio.playWoodTap(360);
    boardingModal.hidden = true;
    btnPassModal.focus();
  }

  // Mount interactive 3D archipelago with graceful WebGL fallback
  try {
    sceneCtrl = createLandingScene(canvasStage, {
      onFirstFrameReady() {
        posterBackdrop.classList.add('is-hidden');
      },
      onDropImpact(index) {
        audio.playDropChime(index);
      },
      onPetWestie({ combo, isSpin, screenX, screenY }) {
        audio.playPetCombo(combo);
        spawnPetEmote(screenX, screenY, combo, isSpin);
        if (isSpin) {
          confetti.burst(screenX, screenY, { count: 24, night: theme === 'night', spread: 190 });
        }
      },
      onSelectCourtyard(ev) {
        if (!ev) {
          selectedCourtyardId = null;
          courtyardCard.hidden = true;
          return;
        }
        audio.playWoodTap(450);
        selectedCourtyardId = ev.botId;
        updateCourtyardCardContent(ev.botId);
        courtyardCard.style.left = `${Math.round(ev.screenX)}px`;
        courtyardCard.style.top = `${Math.round(ev.screenY)}px`;
        courtyardCard.hidden = false;
      },
      onCourtyardAnchorUpdate(ev) {
        if (!ev || !selectedCourtyardId) {
          courtyardCard.hidden = true;
          return;
        }
        courtyardCard.style.left = `${Math.round(ev.screenX)}px`;
        courtyardCard.style.top = `${Math.round(ev.screenY)}px`;
      },
      onBuoyToggleTheme() {
        const next: IslandThemeMode = theme === 'day' ? 'night' : 'day';
        audio.playBuoySplash(next === 'night');
        applyTheme(next);
      },
      onPassOriginChange(botId) {
        passOriginId = botId;
        if (botId) audio.playWoodTap(470);
        updatePassHint();
      },
      onGliderLaunch() {
        audio.playGliderLaunch();
      },
      onGliderLand({ screenX, screenY }) {
        audio.playGliderLand();
        confetti.burst(screenX, screenY, { count: 18, night: theme === 'night', spread: 160 });
      },
      onLensProjections(stamps, geom) {
        renderLensStamps(stamps, geom);
      },
      onContextLost() {
        enterWebglFallback();
      },
    });
  } catch {
    enterWebglFallback();
  }

  // Event wiring
  btnLang.addEventListener('click', () => {
    lang = lang === 'zh' ? 'en' : 'zh';
    audio.playWoodTap(460);
    renderCopy();
  });

  btnTheme.addEventListener('click', () => {
    const next: IslandThemeMode = theme === 'day' ? 'night' : 'day';
    audio.playBuoySplash(next === 'night');
    applyTheme(next);
  });

  btnSound.addEventListener('click', () => {
    const isMuted = audio.toggleMute();
    btnSound.classList.remove('sound-invite');
    btnSound.setAttribute('aria-pressed', String(!isMuted));
    setElHidden(iconSoundOff, !isMuted);
    setElHidden(iconSoundOn, isMuted);
    renderCopy();
  });

  btnPassModal.addEventListener('click', openBoardingModal);
  btnPassClose.addEventListener('click', closeBoardingModal);
  btnPassCloseX.addEventListener('click', closeBoardingModal);
  boardingModal.addEventListener('click', (ev) => {
    if (ev.target === boardingModal) closeBoardingModal();
  });

  for (const btn of toolButtons) {
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      const next = btn.dataset.tool as SiteTool;
      if (next === 'lens') audio.playLensClick(tool !== 'lens');
      else audio.playWoodTap(430);
      applyTool(next);
    });
  }

  btnLaunchNow.addEventListener('click', () => {
    sceneCtrl?.launchDemoGlider();
  });

  btnCopy.addEventListener('click', async () => {
    const ok = await copyTextReliable(INSTALL_COMMAND);
    window.clearTimeout(copyResetTimer);
    btnCopy.classList.remove('is-copied', 'is-copy-failed');

    if (ok) {
      audio.playCopyPing();
      const rect = btnCopy.getBoundingClientRect();
      confetti.burst(rect.left + rect.width * 0.5, rect.top + 4, {
        count: 26,
        night: theme === 'night',
        spread: 210,
      });
      btnCopy.classList.add('is-copied');
      setElHidden(iconCopy, true);
      setElHidden(iconCheck, false);
      copyToast.textContent = SITE_COPY[lang].copiedToast;
      copyToast.hidden = false;
    } else {
      // Honest failure fallback: select command text for manual Ctrl/Cmd+C without fake checkmark or confetti
      try {
        const range = document.createRange();
        range.selectNodeContents(installCmdEl);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      } catch {
        // ignore selection errors
      }
      btnCopy.classList.add('is-copy-failed');
      setElHidden(iconCopy, false);
      setElHidden(iconCheck, true);
      copyToast.textContent = SITE_COPY[lang].copyFailedToast;
      copyToast.hidden = false;
    }

    copyResetTimer = window.setTimeout(() => {
      btnCopy.classList.remove('is-copied', 'is-copy-failed');
      setElHidden(iconCopy, false);
      setElHidden(iconCheck, true);
      copyToast.hidden = true;
    }, 1800);
  });

  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Tab' && !boardingModal.hidden) {
      const focusables = Array.from(
        boardingModal.querySelectorAll<HTMLElement>('a[href], button:not([disabled])')
      );
      if (focusables.length > 0) {
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (ev.shiftKey && document.activeElement === first) {
          ev.preventDefault();
          last.focus();
        } else if (!ev.shiftKey && document.activeElement === last) {
          ev.preventDefault();
          first.focus();
        }
      }
      return;
    }
    if (ev.key === 'Escape') {
      if (!boardingModal.hidden) {
        closeBoardingModal();
      } else if (selectedCourtyardId) {
        sceneCtrl?.clearSelectedCourtyard();
      } else if (tool !== 'explore') {
        applyTool('explore');
      }
      return;
    }
    if (!boardingModal.hidden || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    if (ev.key === '1') applyTool('explore');
    else if (ev.key === '2' && !webglFailed) applyTool('pass');
    else if (ev.key === '3' && !webglFailed) applyTool('lens');
    else if (ev.key.toLowerCase() === 'd') applyTheme(theme === 'day' ? 'night' : 'day');
  });

  window.addEventListener('resize', () => {
    sceneCtrl?.resize();
    confetti.resize();
    if (tool === 'lens' && sceneCtrl) {
      syncLensFrame(sceneCtrl.getLensGeometry());
    }
  });

  // Expose read-only diagnostics & coordinate helpers for automated QA verification
  (window as unknown as Record<string, unknown>).__ORC_LANDING__ = {
    getMetrics: () => ({
      lang,
      theme,
      tool,
      webglFailed,
      ...(sceneCtrl?.getDebugMetrics() ?? {}),
    }),
    getCourtyardPoint: (id: string) => sceneCtrl?.getCourtyardScreenPoint(id) ?? null,
    getWestiePoint: (id: string) => sceneCtrl?.getWestieScreenPoint(id) ?? null,
    getBuoyPoint: () => sceneCtrl?.getBuoyScreenPoint() ?? null,
    launchDemoGlider: () => sceneCtrl?.launchDemoGlider(),
    setThemeInstant: (next: IslandThemeMode) => applyTheme(next, true),
  };

  applyTheme('day', true);
  applyTool('explore');
  renderCopy();
}

boot();
