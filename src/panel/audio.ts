/**
 * Procedural Web Audio synthesizer for Orcamily's cozy Low-poly island soundscape.
 *
 * 100% zero-network Web Audio synthesis (zero external audio files):
 * - Warm pentatonic kalimba (Day) / lantern music-box (Night) melody loop with gentle acoustic echo
 * - Subtle warm chord pad cushion shifting smoothly per phrase bar
 * - Soft wave-swelling ocean surf bed underneath
 * - Crisp tactile marimba/chime UI feedback on clicks, islander selection, tabs, and copy actions
 *
 * STRICT RULE: Muted by default. Never instantiates or starts AudioContext until
 * an explicit user click toggles sound on.
 */

export type AudioThemeMood = 'day' | 'night';

export interface IslandAudioDiagnostics {
  muted: boolean;
  contextState: AudioContextState | 'uninitialized';
  theme: AudioThemeMood;
  scheduledNotes: number;
  masterGain: number;
  welcomePlayed: boolean;
}

export interface IslandAudioController {
  isMuted: () => boolean;
  onStateChange: (listener: (failed?: boolean) => void) => void;
  toggleMute: () => boolean;
  setTheme: (theme: AudioThemeMood) => void;
  playWoodTap: (pitchHz?: number) => void;
  playSelectChime: () => void;
  playTabTick: () => void;
  playCopyPing: () => void;
  getDiagnostics: () => IslandAudioDiagnostics;
  dispose: () => void;
}

interface MelodyStep {
  note?: number; // Hz
  bass?: number; // Hz
  vel?: number; // 0..1
}

// MIDI note -> frequency helper
function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// F-major pentatonic sunlit kalimba scale & bass notes
const N = {
  Bb2: midiToHz(46),
  C3: midiToHz(48),
  D3: midiToHz(50),
  F3: midiToHz(53),
  G3: midiToHz(55),
  A3: midiToHz(57),
  Bb3: midiToHz(58),
  C4: midiToHz(60),
  D4: midiToHz(62),
  E4: midiToHz(64),
  F4: midiToHz(65),
  G4: midiToHz(67),
  A4: midiToHz(69),
  C5: midiToHz(72),
  D5: midiToHz(74),
  E5: midiToHz(76),
  F5: midiToHz(77),
  G5: midiToHz(79),
  A5: midiToHz(81),
};

// 4-bar chord pads (8 steps per bar -> 32 steps per cycle)
const DAY_CHORDS: readonly [number, number, number][] = [
  [N.F3, N.C4, N.A4], // Fmaj
  [N.D3, N.A3, N.F4], // Dm7
  [N.Bb2, N.F3, N.D4], // Bbmaj
  [N.C3, N.G3, N.D4], // Csus2/6
];

const NIGHT_CHORDS: readonly [number, number, number][] = [
  [N.D3, N.A3, N.E4], // Dm9
  [N.Bb2, N.F3, N.C4], // Bbmaj9
  [N.F3, N.C4, N.G4], // Fadd9
  [N.C3, N.G3, N.D4], // Csus2
];

// Cozy sunlit island kalimba phrases (32 steps, 8 steps/bar, ~94 BPM eighth-note grid)
const DAY_MELODY_A: readonly MelodyStep[] = [
  // Bar 1: Fmaj
  { note: N.F4, bass: N.F3, vel: 0.92 },
  {},
  { note: N.A4, vel: 0.84 },
  { note: N.C5, vel: 0.96 },
  {},
  { note: N.D5, vel: 0.88 },
  { note: N.C5, vel: 0.82 },
  { note: N.A4, vel: 0.74 },
  // Bar 2: Dm7
  { note: N.G4, bass: N.D3, vel: 0.88 },
  {},
  { note: N.A4, vel: 0.82 },
  {},
  { note: N.C5, vel: 0.92 },
  { note: N.A4, vel: 0.78 },
  { note: N.G4, vel: 0.76 },
  { note: N.F4, vel: 0.7 },
  // Bar 3: Bbmaj
  { note: N.D4, bass: N.Bb2, vel: 0.84 },
  { note: N.F4, vel: 0.76 },
  { note: N.A4, vel: 0.9 },
  {},
  { note: N.G4, vel: 0.82 },
  { note: N.F4, vel: 0.78 },
  { note: N.D4, vel: 0.72 },
  {},
  // Bar 4: Csus
  { note: N.C4, bass: N.C3, vel: 0.86 },
  {},
  { note: N.G4, vel: 0.84 },
  { note: N.A4, vel: 0.9 },
  { note: N.G4, vel: 0.78 },
  {},
  { note: N.F4, vel: 0.74 },
  {},
];

const DAY_MELODY_B: readonly MelodyStep[] = [
  // Bar 1: Fmaj (lifted sunny sparkle)
  { note: N.A4, bass: N.F3, vel: 0.92 },
  {},
  { note: N.C5, vel: 0.88 },
  { note: N.F5, vel: 0.94 },
  {},
  { note: N.D5, vel: 0.84 },
  { note: N.C5, vel: 0.8 },
  {},
  // Bar 2: Dm7
  { note: N.A4, bass: N.D3, vel: 0.86 },
  { note: N.C5, vel: 0.78 },
  { note: N.D5, vel: 0.9 },
  {},
  { note: N.C5, vel: 0.82 },
  { note: N.A4, vel: 0.76 },
  { note: N.G4, vel: 0.74 },
  {},
  // Bar 3: Bbmaj
  { note: N.F4, bass: N.Bb2, vel: 0.86 },
  {},
  { note: N.A4, vel: 0.84 },
  { note: N.D5, vel: 0.9 },
  {},
  { note: N.C5, vel: 0.8 },
  { note: N.A4, vel: 0.76 },
  { note: N.G4, vel: 0.72 },
  // Bar 4: Csus -> gentle resolve
  { note: N.G4, bass: N.C3, vel: 0.84 },
  {},
  { note: N.A4, vel: 0.82 },
  {},
  { note: N.G4, vel: 0.76 },
  { note: N.F4, vel: 0.74 },
  {},
  {},
];

// Serene lantern night music-box phrases (slower, spacious lullaby)
const NIGHT_MELODY_A: readonly MelodyStep[] = [
  { note: N.A4, bass: N.D3, vel: 0.78 },
  {},
  { note: N.C5, vel: 0.72 },
  {},
  { note: N.E5, vel: 0.76 },
  {},
  { note: N.D5, vel: 0.68 },
  {},
  { note: N.F4, bass: N.Bb2, vel: 0.76 },
  {},
  { note: N.A4, vel: 0.72 },
  {},
  { note: N.C5, vel: 0.74 },
  {},
  { note: N.A4, vel: 0.64 },
  {},
  { note: N.G4, bass: N.F3, vel: 0.74 },
  {},
  { note: N.A4, vel: 0.7 },
  { note: N.C5, vel: 0.76 },
  {},
  { note: N.G4, vel: 0.66 },
  {},
  {},
  { note: N.D4, bass: N.C3, vel: 0.72 },
  {},
  { note: N.G4, vel: 0.7 },
  {},
  { note: N.F4, vel: 0.68 },
  {},
  {},
  {},
];

const NIGHT_MELODY_B: readonly MelodyStep[] = [
  { note: N.D5, bass: N.D3, vel: 0.76 },
  {},
  { note: N.C5, vel: 0.7 },
  {},
  { note: N.A4, vel: 0.72 },
  {},
  { note: N.G4, vel: 0.64 },
  {},
  { note: N.F4, bass: N.Bb2, vel: 0.74 },
  {},
  { note: N.C5, vel: 0.76 },
  {},
  { note: N.D5, vel: 0.72 },
  {},
  { note: N.C5, vel: 0.66 },
  {},
  { note: N.A4, bass: N.F3, vel: 0.74 },
  {},
  { note: N.G4, vel: 0.68 },
  {},
  { note: N.F4, vel: 0.7 },
  {},
  {},
  {},
  { note: N.G4, bass: N.C3, vel: 0.7 },
  {},
  { note: N.A4, vel: 0.68 },
  {},
  { note: N.G4, vel: 0.64 },
  {},
  { note: N.F4, vel: 0.62 },
  {},
];

const TARGET_MASTER_GAIN = 0.62;
const LOOKAHEAD_MS = 90;
const SCHEDULE_AHEAD_SEC = 0.28;

export function createIslandAudio(): IslandAudioController {
  let muted = true;
  let notify: (failed?: boolean) => void = () => {};
  let attempt = 0;
  function fail(token: number) {
    if (token !== attempt || muted) return;
    muted = true;
    stopSoundscape();
    notify(true);
  }
  let theme: AudioThemeMood = 'day';
  let ctx: AudioContext | null = null;
  let masterGain: GainNode | null = null;
  let musicBus: GainNode | null = null;
  let padBus: GainNode | null = null;
  let padFilter: BiquadFilterNode | null = null;
  let surfBus: GainNode | null = null;
  let surfFilter: BiquadFilterNode | null = null;
  let echoInput: GainNode | null = null;
  let echoFilter: BiquadFilterNode | null = null;
  let uiBus: GainNode | null = null;
  let lfoOsc: OscillatorNode | null = null;
  let noiseSrc: AudioBufferSourceNode | null = null;

  let schedulerTimer: ReturnType<typeof setInterval> | null = null;
  let suspendTimer: ReturnType<typeof setTimeout> | null = null;
  let nextStepTime = 0;
  let stepIndex = 0;
  let phraseCycle = 0;
  let scheduledNotes = 0;
  let welcomePlayed = false;

  function stepDurationSec(): number {
    return theme === 'night' ? 0.43 : 0.32;
  }

  function applyThemeTone(immediate = false) {
    if (!ctx) return;
    const now = ctx.currentTime;
    const tc = immediate ? 0.02 : 0.45;
    if (padFilter) {
      padFilter.frequency.setTargetAtTime(theme === 'night' ? 430 : 690, now, tc);
    }
    if (echoFilter) {
      echoFilter.frequency.setTargetAtTime(theme === 'night' ? 1250 : 1850, now, tc);
    }
    if (surfFilter) {
      surfFilter.frequency.setTargetAtTime(theme === 'night' ? 310 : 410, now, tc);
    }
    if (surfBus) {
      surfBus.gain.setTargetAtTime(theme === 'night' ? 0.08 : 0.105, now, tc);
    }
  }

  function buildGraph() {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    ctx = new AudioCtx();
    ctx.onstatechange = () => notify();

    // Master output limiter/glue so cozy layers stay warm and never clip
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 18;
    compressor.ratio.value = 3;
    compressor.attack.value = 0.008;
    compressor.release.value = 0.18;

    masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.0001, ctx.currentTime);
    masterGain.connect(compressor);
    compressor.connect(ctx.destination);

    // Dry music bus
    musicBus = ctx.createGain();
    musicBus.gain.value = 0.95;
    musicBus.connect(masterGain);

    // Warm wooden acoustic echo bus (zero impulse file needed)
    echoInput = ctx.createGain();
    echoInput.gain.value = 1.0;

    const delayNode = ctx.createDelay(1.0);
    delayNode.delayTime.value = 0.28;

    echoFilter = ctx.createBiquadFilter();
    echoFilter.type = 'lowpass';
    echoFilter.frequency.value = theme === 'night' ? 1250 : 1850;
    echoFilter.Q.value = 0.6;

    const echoFeedback = ctx.createGain();
    echoFeedback.gain.value = 0.28;

    const echoWet = ctx.createGain();
    echoWet.gain.value = 0.28;

    echoInput.connect(delayNode);
    delayNode.connect(echoFilter);
    echoFilter.connect(echoFeedback);
    echoFeedback.connect(delayNode);
    echoFilter.connect(echoWet);
    echoWet.connect(masterGain);

    // Warm chord pad bus
    padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.value = theme === 'night' ? 430 : 690;
    padFilter.Q.value = 0.5;

    padBus = ctx.createGain();
    padBus.gain.value = 0.42;
    padBus.connect(padFilter);
    padFilter.connect(masterGain);

    // Tactile UI sounds bus
    uiBus = ctx.createGain();
    uiBus.gain.value = 0.85;
    uiBus.connect(masterGain);

    // Soft seamless pink-noise ocean surf bed (4s crossfaded loop)
    const sampleRate = ctx.sampleRate;
    const length = sampleRate * 4;
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let maxAbs = 0.001;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.963 * b1 + white * 0.2965164;
      b2 = 0.57 * b2 + white * 1.0526913;
      b3 = 0.1848 * white;
      const sample = b0 + b1 + b2 + b3;
      data[i] = sample;
      const a = Math.abs(sample);
      if (a > maxAbs) maxAbs = a;
    }
    // Normalize to comfortable peak ~0.35 and crossfade edges for click-free loop
    const norm = 0.35 / maxAbs;
    for (let i = 0; i < length; i++) {
      data[i] *= norm;
    }
    const fadeSamples = Math.floor(sampleRate * 0.12);
    for (let i = 0; i < fadeSamples; i++) {
      const t = i / fadeSamples;
      const tailIdx = length - fadeSamples + i;
      const blended = data[i] * t + data[tailIdx] * (1 - t);
      data[i] = blended;
      data[tailIdx] = blended;
    }

    noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = buffer;
    noiseSrc.loop = true;

    surfFilter = ctx.createBiquadFilter();
    surfFilter.type = 'lowpass';
    surfFilter.frequency.value = theme === 'night' ? 310 : 410;
    surfFilter.Q.value = 0.65;

    lfoOsc = ctx.createOscillator();
    lfoOsc.type = 'sine';
    lfoOsc.frequency.value = 0.11;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 150;
    lfoOsc.connect(lfoGain);
    lfoGain.connect(surfFilter.frequency);

    surfBus = ctx.createGain();
    surfBus.gain.value = theme === 'night' ? 0.08 : 0.105;

    noiseSrc.connect(surfFilter);
    surfFilter.connect(surfBus);
    surfBus.connect(masterGain);

    noiseSrc.start();
    lfoOsc.start();
  }

  /**
   * Schedule one warm kalimba (day) or music-box (night) plucked note.
   */
  function schedulePluck(freqHz: number, when: number, velocity = 0.85, isBass = false) {
    if (!ctx || !musicBus || !echoInput) return;

    const isNight = theme === 'night';
    const decaySec = isBass ? 1.55 : isNight ? 1.65 : 1.05;
    const peak = (isBass ? 0.19 : isNight ? 0.21 : 0.25) * velocity;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(peak, when + 0.007);
    env.gain.exponentialRampToValueAtTime(0.0004, when + decaySec);

    // Main body oscillator
    const bodyOsc = ctx.createOscillator();
    bodyOsc.type = isBass || isNight ? 'sine' : 'triangle';
    // Subtle organic pluck pitch settle on day kalimba
    if (!isNight && !isBass) {
      bodyOsc.frequency.setValueAtTime(freqHz * 1.015, when);
      bodyOsc.frequency.exponentialRampToValueAtTime(freqHz, when + 0.016);
    } else {
      bodyOsc.frequency.setValueAtTime(freqHz, when);
    }
    bodyOsc.connect(env);

    // Shimmer overtone (kalimba wooden tine or celesta bell harmonic)
    const overtoneOsc = ctx.createOscillator();
    const overtoneGain = ctx.createGain();
    overtoneOsc.type = 'sine';
    overtoneOsc.frequency.setValueAtTime(freqHz * (isNight ? 2.0 : 2.0), when);
    const overPeak = peak * (isBass ? 0.18 : isNight ? 0.2 : 0.28);
    overtoneGain.gain.setValueAtTime(0.0001, when);
    overtoneGain.gain.linearRampToValueAtTime(overPeak, when + 0.004);
    overtoneGain.gain.exponentialRampToValueAtTime(0.0003, when + (isNight ? 0.45 : 0.24));
    overtoneOsc.connect(overtoneGain);
    overtoneGain.connect(musicBus);

    // Gentle crystalline 3x music-box sparkle at night
    let bellOsc: OscillatorNode | null = null;
    if (isNight && !isBass) {
      bellOsc = ctx.createOscillator();
      const bellGain = ctx.createGain();
      bellOsc.type = 'sine';
      bellOsc.frequency.setValueAtTime(freqHz * 3.0, when);
      bellGain.gain.setValueAtTime(0.0001, when);
      bellGain.gain.linearRampToValueAtTime(peak * 0.075, when + 0.003);
      bellGain.gain.exponentialRampToValueAtTime(0.0002, when + 0.16);
      bellOsc.connect(bellGain);
      bellGain.connect(musicBus);
    }

    // Dry + warm acoustic echo send
    const send = ctx.createGain();
    send.gain.value = isBass ? 0.18 : isNight ? 0.44 : 0.34;
    env.connect(musicBus);
    env.connect(send);
    send.connect(echoInput);

    const stopAt = when + decaySec + 0.05;
    bodyOsc.start(when);
    bodyOsc.stop(stopAt);
    overtoneOsc.start(when);
    overtoneOsc.stop(when + (isNight ? 0.52 : 0.3));
    if (bellOsc) {
      bellOsc.start(when);
      bellOsc.stop(when + 0.2);
    }

    scheduledNotes += 1;
  }

  /**
   * Schedule a soft breathing 3-note warm chord pad lasting 1 bar.
   */
  function schedulePadChord(notes: readonly [number, number, number], when: number, barDurSec: number) {
    if (!ctx || !padBus) return;
    const attack = Math.min(0.65, barDurSec * 0.25);
    const release = Math.min(0.95, barDurSec * 0.35);
    const stopAt = when + barDurSec + 0.35;

    for (let i = 0; i < notes.length; i++) {
      const freq = notes[i]!;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = i === 0 ? 'sine' : 'triangle';
      // Tiny lush detune for acoustic warmth
      osc.detune.value = i === 1 ? -4 : i === 2 ? 4 : 0;
      osc.frequency.setValueAtTime(freq, when);

      const voicePeak = i === 0 ? 0.095 : 0.068;
      g.gain.setValueAtTime(0.0001, when);
      g.gain.linearRampToValueAtTime(voicePeak, when + attack);
      g.gain.setValueAtTime(voicePeak, when + Math.max(attack + 0.05, barDurSec - release));
      g.gain.exponentialRampToValueAtTime(0.0003, stopAt);

      osc.connect(g);
      g.connect(padBus);
      osc.start(when);
      osc.stop(stopAt + 0.05);
    }
  }

  /**
   * Immediate warm welcoming arpeggio when user toggles music ON.
   */
  function playWelcomeArpeggio() {
    if (!ctx) return;
    const base = ctx.currentTime + 0.015;
    const triad = theme === 'night' ? [N.D4, N.A4, N.C5] : [N.F4, N.A4, N.C5];
    triad.forEach((hz, idx) => {
      schedulePluck(hz, base + idx * 0.085, 0.92 - idx * 0.05, false);
    });
    welcomePlayed = true;
  }

  function scheduleTick() {
    if (muted || !ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    // Catch up gracefully if browser tab was throttled
    if (nextStepTime < now - 0.15) {
      nextStepTime = now + 0.04;
    }

    const stepSec = stepDurationSec();
    const melody =
      theme === 'night'
        ? phraseCycle % 2 === 0
          ? NIGHT_MELODY_A
          : NIGHT_MELODY_B
        : phraseCycle % 2 === 0
          ? DAY_MELODY_A
          : DAY_MELODY_B;
    const chords = theme === 'night' ? NIGHT_CHORDS : DAY_CHORDS;

    while (nextStepTime < now + SCHEDULE_AHEAD_SEC) {
      const idx = stepIndex % melody.length;
      const step = melody[idx]!;

      // Trigger breathing chord pad on each bar boundary (every 8 steps)
      if (idx % 8 === 0) {
        const barIdx = Math.floor(idx / 8) % chords.length;
        schedulePadChord(chords[barIdx]!, nextStepTime, stepSec * 8);
      }

      if (step.bass) {
        schedulePluck(step.bass, nextStepTime, (step.vel ?? 0.8) * 0.82, true);
      }
      if (step.note) {
        schedulePluck(step.note, nextStepTime, step.vel ?? 0.84, false);
      }

      nextStepTime += stepSec;
      stepIndex += 1;
      if (stepIndex % melody.length === 0) {
        phraseCycle += 1;
      }
    }
  }

  function startScheduler() {
    if (schedulerTimer !== null) return;
    schedulerTimer = setInterval(scheduleTick, LOOKAHEAD_MS);
  }

  function stopScheduler() {
    if (schedulerTimer !== null) {
      clearInterval(schedulerTimer);
      schedulerTimer = null;
    }
  }

  /**
   * Tactile marimba/wood pebble blip for general UI clicks.
   */
  function playWoodTap(pitchHz = 540) {
    if (muted || !ctx || !uiBus || ctx.state !== 'running') return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const harmonic = ctx.createOscillator();
    const gain = ctx.createGain();
    const hGain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(pitchHz * 1.04, now);
    osc.frequency.exponentialRampToValueAtTime(pitchHz * 0.88, now + 0.07);

    harmonic.type = 'triangle';
    harmonic.frequency.setValueAtTime(pitchHz * 2.0, now);

    gain.gain.setValueAtTime(0.0008, now);
    gain.gain.linearRampToValueAtTime(0.22, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0005, now + 0.095);

    hGain.gain.setValueAtTime(0.0005, now);
    hGain.gain.linearRampToValueAtTime(0.055, now + 0.004);
    hGain.gain.exponentialRampToValueAtTime(0.0004, now + 0.045);

    osc.connect(gain);
    harmonic.connect(hGain);
    gain.connect(uiBus);
    hGain.connect(uiBus);

    osc.start(now);
    osc.stop(now + 0.105);
    harmonic.start(now);
    harmonic.stop(now + 0.055);
  }

  /**
   * Cheerful two-note marimba chime when greeting/selecting a Westie resident.
   */
  function playSelectChime() {
    if (muted || !ctx || !uiBus || ctx.state !== 'running') return;
    const audioCtx = ctx;
    const targetUiBus = uiBus;
    const now = audioCtx.currentTime;
    const pair = theme === 'night' ? [N.A4, N.C5] : [N.A4, N.D5];
    pair.forEach((hz, idx) => {
      const t = now + idx * 0.058;
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(hz, t);
      g.gain.setValueAtTime(0.0006, t);
      g.gain.linearRampToValueAtTime(0.18, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0004, t + 0.22);
      osc.connect(g);
      g.connect(targetUiBus);
      if (echoInput) g.connect(echoInput);
      osc.start(t);
      osc.stop(t + 0.24);
    });
  }

  /**
   * Crisp light pebble tick for drawer tab switches.
   */
  function playTabTick() {
    playWoodTap(theme === 'night' ? 580 : 660);
  }

  /**
   * Bright tiny pleasant sparkle ping when copy succeeds.
   */
  function playCopyPing() {
    if (muted || !ctx || !uiBus || ctx.state !== 'running') return;
    const audioCtx = ctx;
    const targetUiBus = uiBus;
    const now = audioCtx.currentTime;
    [N.C5, N.F5].forEach((hz, idx) => {
      const t = now + idx * 0.048;
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(hz, t);
      g.gain.setValueAtTime(0.0005, t);
      g.gain.linearRampToValueAtTime(0.14, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0004, t + 0.16);
      osc.connect(g);
      g.connect(targetUiBus);
      osc.start(t);
      osc.stop(t + 0.18);
    });
  }

  function startSoundscape(token: number) {
    if (suspendTimer !== null) {
      clearTimeout(suspendTimer);
      suspendTimer = null;
    }

    if (!ctx) {
      buildGraph();
    }
    if (!ctx || !masterGain) return fail(token);

    applyThemeTone(true);

    const activatePlayback = () => {
      if (muted || token !== attempt || !ctx || !masterGain) return;
      if (ctx.state !== 'running') return fail(token);
      notify();
      const now = ctx.currentTime;
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setTargetAtTime(TARGET_MASTER_GAIN, now, 0.08);
      playWelcomeArpeggio();
      nextStepTime = now + 0.42;
      scheduleTick();
      startScheduler();
      console.info(
        `[Orcamily Audio] Active (state=${ctx.state}, theme=${theme}, scheduledNotes=${scheduledNotes})`
      );
    };

    // Always invoke resume() synchronously within the user click gesture
    if (ctx.state !== 'running') {
      void ctx
        .resume()
        .then(activatePlayback)
        .catch(() => fail(token));
    } else activatePlayback();
  }

  function stopSoundscape() {
    stopScheduler();
    if (!ctx || !masterGain) return;
    const now = ctx.currentTime;
    masterGain.gain.cancelScheduledValues(now);
    masterGain.gain.setTargetAtTime(0.0001, now, 0.09);
    suspendTimer = setTimeout(() => {
      if (muted && ctx && ctx.state === 'running') {
        void ctx.suspend();
      }
    }, 240);
  }

  return {
    isMuted: () => muted || ctx?.state !== 'running',
    onStateChange(listener) {
      notify = listener;
    },
    toggleMute() {
      attempt++;
      muted = !muted && ctx?.state === 'running';
      if (!muted) {
        try {
          startSoundscape(attempt);
        } catch {
          fail(attempt);
        }
      } else {
        stopSoundscape();
      }
      return muted;
    },
    setTheme(nextTheme: AudioThemeMood) {
      if (theme === nextTheme) return;
      theme = nextTheme;
      applyThemeTone(false);
    },
    playWoodTap,
    playSelectChime,
    playTabTick,
    playCopyPing,
    getDiagnostics(): IslandAudioDiagnostics {
      return {
        muted,
        contextState: ctx ? ctx.state : 'uninitialized',
        theme,
        scheduledNotes,
        masterGain: muted ? 0 : TARGET_MASTER_GAIN,
        welcomePlayed,
      };
    },
    dispose() {
      stopScheduler();
      if (suspendTimer !== null) {
        clearTimeout(suspendTimer);
        suspendTimer = null;
      }
      try {
        noiseSrc?.stop();
        lfoOsc?.stop();
        void ctx?.close();
      } catch {
        // ignore close errors
      }
      ctx = null;
      masterGain = null;
      musicBus = null;
      padBus = null;
      surfBus = null;
      echoInput = null;
      uiBus = null;
    },
  };
}
