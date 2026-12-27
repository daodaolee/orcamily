/**
 * Zero-network Web Audio toybox soundscape for Orcamily's interactive landing island.
 * Muted by default until the user clicks the sound toggle.
 * Combines warm kalimba (Day) / lantern music-box (Night) + gentle surf bed + per-toy pentatonic SFX.
 */

export type AudioMood = 'day' | 'night';

export interface SiteAudioController {
  isMuted: () => boolean;
  toggleMute: () => boolean;
  setTheme: (mood: AudioMood) => void;
  playWoodTap: (pitchHz?: number) => void;
  playDropChime: (index: number) => void;
  playPetCombo: (combo: number) => void;
  playGliderLaunch: () => void;
  playGliderLand: () => void;
  playBuoySplash: (toNight: boolean) => void;
  playLensClick: (active: boolean) => void;
  playCopyPing: () => void;
  dispose: () => void;
}

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

const PENTATONIC = [
  midiToHz(65), // F4
  midiToHz(69), // A4
  midiToHz(72), // C5
  midiToHz(74), // D5
  midiToHz(77), // F5
  midiToHz(81), // A5
];

const DAY_MELODY: readonly (number | null)[] = [
  midiToHz(65), null, midiToHz(69), midiToHz(72), null, midiToHz(74), midiToHz(72), midiToHz(69),
  midiToHz(67), null, midiToHz(69), null, midiToHz(72), midiToHz(69), midiToHz(67), midiToHz(65),
];

const NIGHT_MELODY: readonly (number | null)[] = [
  midiToHz(69), null, midiToHz(72), null, midiToHz(76), null, midiToHz(74), null,
  midiToHz(65), null, midiToHz(69), null, midiToHz(72), null, midiToHz(69), null,
];

const BASS_CYCLE = [midiToHz(53), midiToHz(50), midiToHz(46), midiToHz(48)];

export function createSiteAudio(): SiteAudioController {
  let muted = true;
  let mood: AudioMood = 'day';
  let ctx: AudioContext | null = null;
  let masterGain: GainNode | null = null;
  let musicBus: GainNode | null = null;
  let uiBus: GainNode | null = null;
  let surfFilter: BiquadFilterNode | null = null;
  let surfBus: GainNode | null = null;
  let noiseSrc: AudioBufferSourceNode | null = null;
  let lfoOsc: OscillatorNode | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let stepIdx = 0;

  function ensureContext(): AudioContext | null {
    if (ctx) return ctx;
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;

    ctx = new Ctor();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 3;

    masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.0001, ctx.currentTime);
    masterGain.connect(comp);
    comp.connect(ctx.destination);

    musicBus = ctx.createGain();
    musicBus.gain.value = 0.72;
    musicBus.connect(masterGain);

    uiBus = ctx.createGain();
    uiBus.gain.value = 0.92;
    uiBus.connect(masterGain);

    // Seamless pink-noise gentle ocean surf loop
    const sr = ctx.sampleRate;
    const len = sr * 4;
    const buf = ctx.createBuffer(1, len, sr);
    const data = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, peak = 0.001;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + w * 0.099;
      b1 = 0.963 * b1 + w * 0.296;
      b2 = 0.57 * b2 + w * 1.052;
      b3 = 0.185 * w;
      const s = b0 + b1 + b2 + b3;
      data[i] = s;
      peak = Math.max(peak, Math.abs(s));
    }
    for (let i = 0; i < len; i++) data[i] *= 0.3 / peak;
    const fade = Math.floor(sr * 0.1);
    for (let i = 0; i < fade; i++) {
      const t = i / fade;
      const j = len - fade + i;
      const v = data[i] * t + data[j] * (1 - t);
      data[i] = v;
      data[j] = v;
    }

    noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = buf;
    noiseSrc.loop = true;

    surfFilter = ctx.createBiquadFilter();
    surfFilter.type = 'lowpass';
    surfFilter.frequency.value = mood === 'night' ? 300 : 410;
    surfFilter.Q.value = 0.6;

    lfoOsc = ctx.createOscillator();
    lfoOsc.frequency.value = 0.12;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 135;
    lfoOsc.connect(lfoGain);
    lfoGain.connect(surfFilter.frequency);

    surfBus = ctx.createGain();
    surfBus.gain.value = mood === 'night' ? 0.075 : 0.095;

    noiseSrc.connect(surfFilter);
    surfFilter.connect(surfBus);
    surfBus.connect(masterGain);

    noiseSrc.start();
    lfoOsc.start();
    return ctx;
  }

  function pluck(
    freq: number,
    when: number,
    vol: number,
    decay: number,
    type: OscillatorType,
    bus: GainNode | null
  ) {
    if (!ctx || !bus) return;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(vol, when + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0004, when + decay);

    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, when);
    osc.connect(env);
    env.connect(bus);
    osc.start(when);
    osc.stop(when + decay + 0.03);
  }

  function startLoop() {
    if (timer) return;
    timer = setInterval(() => {
      if (muted || !ctx || ctx.state !== 'running') return;
      const notes = mood === 'night' ? NIGHT_MELODY : DAY_MELODY;
      const note = notes[stepIdx % notes.length];
      const now = ctx.currentTime + 0.02;
      if (note) {
        pluck(note, now, mood === 'night' ? 0.16 : 0.2, mood === 'night' ? 1.5 : 0.95, mood === 'night' ? 'sine' : 'triangle', musicBus);
      }
      if (stepIdx % 4 === 0) {
        const bass = BASS_CYCLE[Math.floor(stepIdx / 4) % BASS_CYCLE.length];
        pluck(bass, now, 0.12, 1.35, 'sine', musicBus);
      }
      stepIdx++;
    }, 360);
  }

  function stopLoop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function toggleMute(): boolean {
    muted = !muted;
    if (!muted) {
      const c = ensureContext();
      if (!c || !masterGain) {
        muted = true;
        return muted;
      }
      c.resume().catch(() => {});
      const now = c.currentTime;
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setTargetAtTime(0.56, now, 0.14);
      startLoop();
      // Gentle welcome chord
      pluck(PENTATONIC[0], now + 0.02, 0.22, 0.9, 'triangle', uiBus);
      pluck(PENTATONIC[2], now + 0.09, 0.2, 1.0, 'triangle', uiBus);
      pluck(PENTATONIC[4], now + 0.17, 0.18, 1.15, 'sine', uiBus);
    } else if (ctx && masterGain) {
      const now = ctx.currentTime;
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setTargetAtTime(0.0001, now, 0.08);
      stopLoop();
    }
    return muted;
  }

  function setTheme(next: AudioMood) {
    mood = next;
    if (!ctx) return;
    const now = ctx.currentTime;
    surfFilter?.frequency.setTargetAtTime(mood === 'night' ? 300 : 410, now, 0.4);
    surfBus?.gain.setTargetAtTime(mood === 'night' ? 0.075 : 0.095, now, 0.4);
  }

  function playWoodTap(pitchHz = 420) {
    if (muted || !ctx) return;
    const now = ctx.currentTime;
    pluck(pitchHz, now, 0.18, 0.11, 'triangle', uiBus);
    pluck(pitchHz * 1.5, now, 0.07, 0.06, 'sine', uiBus);
  }

  function playDropChime(index: number) {
    if (muted || !ctx) return;
    const now = ctx.currentTime;
    const hz = PENTATONIC[index % PENTATONIC.length];
    pluck(hz, now, 0.22, 0.65, 'triangle', uiBus);
  }

  function playPetCombo(combo: number) {
    if (muted || !ctx) return;
    const now = ctx.currentTime;
    const idx = Math.min(PENTATONIC.length - 1, Math.max(0, combo - 1));
    pluck(PENTATONIC[idx], now, 0.26, 0.72, 'triangle', uiBus);
    pluck(PENTATONIC[idx] * 2, now + 0.015, 0.09, 0.45, 'sine', uiBus);
    if (combo >= 5) {
      // Celebratory pentatonic flourish!
      [0, 1, 2, 4, 5].forEach((nIdx, i) => {
        pluck(PENTATONIC[nIdx], now + 0.06 + i * 0.065, 0.2, 0.85, 'sine', uiBus);
      });
    }
  }

  function playGliderLaunch() {
    if (muted || !ctx) return;
    const now = ctx.currentTime;
    pluck(PENTATONIC[1], now, 0.22, 0.45, 'triangle', uiBus);
    pluck(PENTATONIC[3], now + 0.07, 0.2, 0.55, 'sine', uiBus);
  }

  function playGliderLand() {
    if (muted || !ctx) return;
    const now = ctx.currentTime;
    pluck(PENTATONIC[2], now, 0.25, 0.9, 'sine', uiBus);
    pluck(PENTATONIC[4], now + 0.085, 0.26, 1.25, 'sine', uiBus);
  }

  function playBuoySplash(toNight: boolean) {
    if (muted || !ctx) return;
    const now = ctx.currentTime;
    pluck(toNight ? 240 : 320, now, 0.22, 0.24, 'sine', uiBus);
    pluck(toNight ? PENTATONIC[0] : PENTATONIC[4], now + 0.07, 0.2, 0.9, 'sine', uiBus);
  }

  function playLensClick(active: boolean) {
    if (muted || !ctx) return;
    const now = ctx.currentTime;
    pluck(active ? 540 : 390, now, 0.16, 0.1, 'triangle', uiBus);
    pluck(active ? 810 : 510, now + 0.035, 0.12, 0.14, 'sine', uiBus);
  }

  function playCopyPing() {
    if (muted || !ctx) return;
    const now = ctx.currentTime;
    pluck(PENTATONIC[2], now, 0.24, 0.65, 'triangle', uiBus);
    pluck(PENTATONIC[5], now + 0.075, 0.22, 0.9, 'sine', uiBus);
  }

  function dispose() {
    stopLoop();
    try {
      noiseSrc?.stop();
      lfoOsc?.stop();
      ctx?.close();
    } catch {
      // ignore close errors
    }
    ctx = null;
  }

  return {
    isMuted: () => muted,
    toggleMute,
    setTheme,
    playWoodTap,
    playDropChime,
    playPetCombo,
    playGliderLaunch,
    playGliderLand,
    playBuoySplash,
    playLensClick,
    playCopyPing,
    dispose,
  };
}
