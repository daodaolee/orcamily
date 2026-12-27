/**
 * Crisp faceted origami paper confetti burst overlay (zero network, zero DOM bloat).
 * Respects `prefers-reduced-motion` cleanly.
 */

interface ConfettiShard {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vRot: number;
  w: number;
  h: number;
  color: string;
  life: number;
  maxLife: number;
}

const DAY_SHARDS = ['#205d4d', '#e8a845', '#d0623f', '#f6efd9', '#67a89c'];
const NIGHT_SHARDS = ['#ffd58a', '#7ed0b8', '#f2a472', '#fff3da', '#8cc0ea'];

export interface ConfettiRig {
  burst: (clientX: number, clientY: number, opts?: { count?: number; night?: boolean; spread?: number }) => void;
  resize: () => void;
  dispose: () => void;
}

export function createConfettiOverlay(canvas: HTMLCanvasElement): ConfettiRig {
  const ctx = canvas.getContext('2d');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const shards: ConfettiShard[] = [];
  let rafId = 0;
  let lastTs = 0;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function step(ts: number) {
    rafId = 0;
    if (!ctx) return;
    const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
    lastTs = ts;
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

    for (let i = shards.length - 1; i >= 0; i--) {
      const s = shards[i];
      s.life += dt;
      if (s.life >= s.maxLife) {
        shards.splice(i, 1);
        continue;
      }
      s.vy += 520 * dt;
      s.vx *= Math.pow(0.28, dt);
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.rot += s.vRot * dt;

      const alpha = 1 - Math.pow(s.life / s.maxLife, 1.8);
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.translate(s.x, s.y);
      ctx.rotate(s.rot);
      ctx.fillStyle = s.color;
      // Faceted folded paper diamond/trapezoid shard
      ctx.beginPath();
      ctx.moveTo(-s.w * 0.5, -s.h * 0.35);
      ctx.lineTo(s.w * 0.5, -s.h * 0.5);
      ctx.lineTo(s.w * 0.38, s.h * 0.5);
      ctx.lineTo(-s.w * 0.45, s.h * 0.42);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    if (shards.length > 0) {
      rafId = requestAnimationFrame(step);
    } else {
      lastTs = 0;
    }
  }

  function burst(
    clientX: number,
    clientY: number,
    opts: { count?: number; night?: boolean; spread?: number } = {}
  ) {
    if (!ctx || reducedMotion.matches) return;
    const count = opts.count ?? 22;
    const palette = opts.night ? NIGHT_SHARDS : DAY_SHARDS;
    const spread = opts.spread ?? 210;

    for (let i = 0; i < count; i++) {
      const angle = -Math.PI * 0.5 + (Math.random() - 0.5) * 2.1;
      const speed = 110 + Math.random() * spread;
      shards.push({
        x: clientX + (Math.random() - 0.5) * 14,
        y: clientY + (Math.random() - 0.5) * 10,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 65,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 11,
        w: 6 + Math.random() * 5,
        h: 4 + Math.random() * 4,
        color: palette[i % palette.length],
        life: 0,
        maxLife: 0.72 + Math.random() * 0.48,
      });
    }

    if (!rafId) {
      lastTs = 0;
      rafId = requestAnimationFrame(step);
    }
  }

  function dispose() {
    if (rafId) cancelAnimationFrame(rafId);
    shards.length = 0;
  }

  resize();
  return { burst, resize, dispose };
}
