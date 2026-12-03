import React, { useEffect, useRef, useState } from 'react';
import { Pal } from '../theme';
import { ThinProgress } from './StudioUi';

const TOTAL_SECONDS = 12;

interface Star {
  x: number;
  y: number;
  r: number;
  speed: number;
  phase: number;
  color: string;
}

function createStars(): Star[] {
  const cols = [Pal.GOLD, Pal.CYAN, '#FFFFFF', Pal.MAGENTA, Pal.VIOLET];
  // Deterministic PRNG matching seed 11 feel
  let seed = 11;
  const next = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  return Array.from({ length: 70 }, () => ({
    x: next(),
    y: next(),
    r: 0.8 + next() * 2.2,
    speed: 0.02 + next() * 0.05,
    phase: next() * 6.28,
    color: cols[Math.floor(next() * cols.length)],
  }));
}

function hexWithAlpha(hex: string, alpha: number): string {
  const a = Math.max(0, Math.min(1, alpha));
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
}

function smooth(x: number): number {
  const v = Math.max(0, Math.min(1, x));
  return v * v * (3 - 2 * v);
}

function fade(t: number, from: number, to: number): number {
  return Math.max(0, Math.min(1, (t - from) / (to - from)));
}

export const SplashIntro: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const starsRef = useRef<Star[]>(createStars());
  const doneRef = useRef(false);
  const [t, setT] = useState(0);

  const finish = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    try {
      audioRef.current?.pause();
      if (audioRef.current) audioRef.current.currentTime = 0;
    } catch {
      // ignore
    }
    onDone();
  };

  useEffect(() => {
    const audio = new Audio('/assets/intro_sound.ogg');
    audio.volume = 0.92;
    audioRef.current = audio;
    audio.play().catch(() => {
      // Autoplay blocked by browser until user interaction; play on first click
    });

    const unlockAudio = () => {
      if (audioRef.current && audioRef.current.paused && !doneRef.current) {
        audioRef.current.play().catch(() => {});
      }
    };
    window.addEventListener('pointerdown', unlockAudio, { once: true });

    const startMs = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      if (doneRef.current) return;
      const elapsed = (now - startMs) / 1000;
      setT(elapsed);

      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = window.devicePixelRatio || 1;
        const rect = canvas.getBoundingClientRect();
        if (canvas.width !== Math.floor(rect.width * dpr) || canvas.height !== Math.floor(rect.height * dpr)) {
          canvas.width = Math.floor(rect.width * dpr);
          canvas.height = Math.floor(rect.height * dpr);
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.save();
          ctx.scale(dpr, dpr);
          drawGlow(ctx, rect.width, rect.height, elapsed, starsRef.current);
          ctx.restore();
        }
      }

      if (elapsed >= TOTAL_SECONDS) {
        finish();
      } else {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('pointerdown', unlockAudio);
      try {
        audio.pause();
      } catch {
        // ignore
      }
    };
  }, []);

  const appear = fade(t, 0, 1.3);
  const back = 1 + 2.2 * Math.pow(appear - 1, 3) + 1.2 * Math.pow(appear - 1, 2);
  let scale = 0.7 + 0.3 * back;
  const beat = (t * 96 / 60) % 1;
  if (t > 1.3) scale += 0.035 * Math.pow(1 - beat, 3);
  if (t >= 8) scale += 0.09 * Math.exp(-(t - 8) * 5);

  const out = fade(t, TOTAL_SECONDS - 0.6, TOTAL_SECONDS);
  const logoAlpha = appear * (1 - out);
  const titleFade = fade(t, 1.8, 2.8);
  const titleAlpha = titleFade * (1 - out);
  const tagAlpha = fade(t, 3.0, 4.0) * (1 - out);
  const skipAlpha = 0.75 * fade(t, 1.0, 1.6);

  return (
    <div
      dir="rtl"
      className="relative flex h-full w-full flex-col items-center overflow-hidden select-none"
      style={{ backgroundColor: '#05030F' }}
    >
      <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" />

      <div className="relative z-10 flex w-full flex-1 flex-col items-center pt-[16vh]">
        <img
          src="/assets/logo_splash.png"
          alt="Suno Studio"
          className="h-[190px] w-[190px] rounded-[22%] object-cover shadow-2xl sm:h-[210px] sm:w-[210px]"
          style={{
            opacity: logoAlpha,
            transform: `scale(${scale.toFixed(4)})`,
          }}
        />
        <div
          className="mt-7 text-[32px] font-bold tracking-[0.06em] text-white"
          style={{
            opacity: titleAlpha,
            transform: `translateY(${((1 - titleFade) * 14).toFixed(2)}px)`,
            textShadow: `0 0 22px ${Pal.VIOLET}`,
          }}
        >
          Suno Studio
        </div>
        <div
          className="mt-2.5 text-sm"
          style={{
            color: Pal.MUTED,
            opacity: tagAlpha,
          }}
        >
          دانلودر و مبدل حرفه‌ای موسیقی و ویدیو
        </div>
      </div>

      <div className="relative z-10 mb-5 flex w-full flex-col items-center gap-4 px-6">
        <div className="w-40">
          <ThinProgress
            state={{ mode: 'determinate', value: Math.min(1, t / TOTAL_SECONDS) }}
            colors={[Pal.VIOLET, Pal.CYAN, Pal.GOLD]}
            heightClass="h-[3px]"
          />
        </div>
        <button
          type="button"
          onClick={finish}
          className="cursor-pointer rounded-[20px] border px-[18px] py-[9px] text-[13px] transition-opacity hover:opacity-100"
          style={{
            backgroundColor: '#1A1740',
            borderColor: Pal.STROKE,
            color: Pal.MUTED,
            opacity: skipAlpha,
          }}
        >
          رد کردن
        </button>
      </div>
    </div>
  );
};

function drawGlow(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, stars: Star[]) {
  ctx.clearRect(0, 0, w, h);
  if (w <= 0 || h <= 0) return;

  const cx = w / 2;
  const cy = h * 0.36;
  const base = Math.min(w, h) * 0.34;

  const intro = smooth(t / 1.6);
  const rise = smooth((t - 1) / 7);
  const beatPhase = (t * 96 / 60) % 1;
  const pulse = Math.pow(1 - beatPhase, 3) * Math.min(1, t / 2);
  const after = t >= 8 ? t - 8 : -1;
  const flash = after >= 0 ? Math.exp(-after * 2.4) : 0;

  const bloom = (r: number, a: number, color: string, mid: string) => {
    if (a <= 0.003 || r <= 1) return;
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    grad.addColorStop(0, hexWithAlpha(color, a));
    grad.addColorStop(0.55, hexWithAlpha(mid, a * 0.4));
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  };

  bloom(base * (2.7 + 0.5 * rise + 0.3 * pulse), (0.5 + 0.3 * rise) * intro, Pal.VIOLET, '#3B1D8F');
  bloom(base * (1.6 + 0.35 * rise + 0.2 * pulse), (0.18 + 0.3 * rise) * intro, Pal.CYAN, '#1B5E9A');
  bloom(base * 1.2, (0.22 * (0.6 + 0.4 * pulse) + 0.55 * flash) * intro, Pal.GOLD, '#B8731F');

  const rayAlpha = (0.08 + 0.2 * rise + 0.5 * flash) * intro;
  if (rayAlpha > 0.01) {
    const len = base * (2.0 + 1.6 * rise + 1.4 * flash);
    const rayGrad = ctx.createLinearGradient(0, 0, len, 0);
    rayGrad.addColorStop(0, hexWithAlpha('#CDBBFF', rayAlpha));
    rayGrad.addColorStop(1, 'rgba(205,187,255,0)');
    ctx.fillStyle = rayGrad;
    const count = 14;
    for (let i = 0; i < count; i++) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(((i * (360 / count) + t * 9) * Math.PI) / 180);
      ctx.beginPath();
      ctx.moveTo(base * 0.45, 0);
      ctx.lineTo(len, -len * 0.06);
      ctx.lineTo(len, len * 0.06);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  const beatAlpha = Math.pow(1 - beatPhase, 2) * 0.28 * intro;
  if (beatAlpha > 0.01) {
    ctx.lineWidth = 2;
    ctx.strokeStyle = hexWithAlpha(Pal.CYAN, beatAlpha);
    ctx.beginPath();
    ctx.arc(cx, cy, base * (1.05 + 0.55 * beatPhase), 0, Math.PI * 2);
    ctx.stroke();
  }

  if (after >= 0) {
    const a1 = Math.exp(-after * 1.3) * 0.85;
    ctx.lineWidth = 4 * (1 - Math.min(1, after / 3.5)) + 1;
    ctx.strokeStyle = hexWithAlpha(Pal.GOLD, a1);
    ctx.beginPath();
    ctx.arc(cx, cy, base * (1.1 + after * 1.9), 0, Math.PI * 2);
    ctx.stroke();

    if (after > 0.25) {
      const a2 = Math.exp(-Math.max(0, after - 0.25) * 1.3) * 0.7;
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = hexWithAlpha(Pal.CYAN, a2);
      ctx.beginPath();
      ctx.arc(cx, cy, base * (1.1 + (after - 0.25) * 1.9), 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  const starFade = intro * (0.4 + 0.6 * rise);
  for (const s of stars) {
    const y = ((((s.y - t * s.speed) % 1) + 1) % 1) * h;
    const x = s.x * w + Math.sin(t * 0.6 + s.phase) * 10;
    const tw = 0.25 + 0.75 * Math.abs(Math.sin(t * 1.7 + s.phase));
    const a = tw * starFade;
    ctx.fillStyle = hexWithAlpha(s.color, a);
    ctx.beginPath();
    ctx.arc(x, y, s.r, 0, Math.PI * 2);
    ctx.fill();
    if (s.r > 2.2) {
      ctx.fillStyle = hexWithAlpha(s.color, a * 0.22);
      ctx.beginPath();
      ctx.arc(x, y, s.r * 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (flash > 0.01) {
    ctx.fillStyle = hexWithAlpha('#FFFFFF', 0.2 * flash);
    ctx.fillRect(0, 0, w, h);
  }
}
