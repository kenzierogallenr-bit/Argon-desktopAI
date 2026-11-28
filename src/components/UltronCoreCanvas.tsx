import React, { useEffect, useRef } from 'react';
import type { LiveSessionState } from '../hooks/useLiveVoice';

interface UltronCoreCanvasProps {
  liveState: LiveSessionState;
  briefing: boolean;
  audioLevel: number;
  working?: boolean;
  size?: number;
  onToggleLive: () => void;
}

interface Particle {
  x: number;
  y: number;
  phase: number;
  brightness: number;
}

/** Deterministic constellation so the working animation never jitters between renders. */
function createParticles(count: number): Particle[] {
  let seed = 20261127;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  return Array.from({ length: count }, () => {
    const angle = random() * Math.PI * 2;
    const radius = Math.pow(random(), 0.82);
    return {
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
      phase: random() * Math.PI * 2,
      brightness: 0.45 + random() * 0.55,
    };
  });
}

const WORK_PARTICLES = createParticles(88);

export function UltronCoreCanvas({
  liveState,
  briefing,
  audioLevel,
  working = false,
  size = 240,
  onToggleLive,
}: UltronCoreCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({ liveState, briefing, audioLevel, working, size });

  useEffect(() => {
    stateRef.current = { liveState, briefing, audioLevel, working, size };
  }, [liveState, briefing, audioLevel, working, size]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let phase = 0;
    let smoothLevel = 0;

    const drawWorking = (now: number, canvasSize: number) => {
      const cx = canvasSize / 2;
      const cy = canvasSize / 2;
      const radius = canvasSize * 0.44;

      // Settled cluster → compress into a point → radial starburst → reform.
      const loopMs = 2400;
      const t = (now % loopMs) / loopMs;
      const burst = Math.pow(Math.sin(t * Math.PI), 3.2);
      const compression = 1 - 0.46 * burst;

      const points = WORK_PARTICLES.map((particle) => {
        const wobble = 1 + Math.sin(phase * 0.035 + particle.phase) * 0.045;
        return {
          x: cx + particle.x * radius * compression * wobble,
          y: cy + particle.y * radius * compression * wobble,
          particle,
        };
      });

      // Faint distant mesh.
      ctx.fillStyle = 'rgba(255, 255, 255, 0.11)';
      for (let i = 0; i < points.length; i += 3) {
        const point = points[i];
        ctx.beginPath();
        ctx.arc(point.x, point.y, 0.6, 0, Math.PI * 2);
        ctx.fill();
      }

      // Node-to-node constellations dissolve as the pulse takes over.
      const linkDistance = canvasSize * 0.19;
      ctx.lineWidth = 0.8;
      for (let i = 0; i < points.length; i++) {
        for (let j = i + 1; j < points.length; j++) {
          const dx = points[i].x - points[j].x;
          const dy = points[i].y - points[j].y;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist > linkDistance) continue;
          const proximity = 1 - dist / linkDistance;
          const alpha =
            proximity *
            0.38 *
            (1 - burst * 0.85) *
            points[i].particle.brightness *
            points[j].particle.brightness;
          ctx.strokeStyle = `rgba(239, 68, 68, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.moveTo(points[i].x, points[i].y);
          ctx.lineTo(points[j].x, points[j].y);
          ctx.stroke();
        }
      }

      // Radial spokes erupting from a single white-hot center.
      if (burst > 0.04) {
        ctx.lineWidth = 1.1;
        for (const point of points) {
          const gradient = ctx.createLinearGradient(cx, cy, point.x, point.y);
          gradient.addColorStop(0, `rgba(255, 255, 255, ${(burst * 0.92).toFixed(3)})`);
          gradient.addColorStop(0.35, `rgba(248, 113, 113, ${(burst * 0.6).toFixed(3)})`);
          gradient.addColorStop(1, 'rgba(239, 68, 68, 0)');
          ctx.strokeStyle = gradient;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(point.x, point.y);
          ctx.stroke();
        }
      }

      // Core bloom + hot pixel.
      const bloomRadius = 12 + burst * 38 + smoothLevel * 8;
      const bloom = ctx.createRadialGradient(cx, cy, 0, cx, cy, bloomRadius);
      bloom.addColorStop(0, `rgba(255, 255, 255, ${(0.24 + burst * 0.76).toFixed(3)})`);
      bloom.addColorStop(0.22, `rgba(248, 113, 113, ${(0.18 + burst * 0.52).toFixed(3)})`);
      bloom.addColorStop(1, 'rgba(239, 68, 68, 0)');
      ctx.fillStyle = bloom;
      ctx.beginPath();
      ctx.arc(cx, cy, bloomRadius, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = `rgba(255, 255, 255, ${(0.55 + burst * 0.45).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(cx, cy, 1.4 + burst * 2.4, 0, Math.PI * 2);
      ctx.fill();

      // Outer calibration ring stays visible so it still reads as the Argon core.
      ctx.strokeStyle = `rgba(239, 68, 68, ${(0.16 + burst * 0.22).toFixed(3)})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, radius + 8, 0, Math.PI * 2);
      ctx.stroke();
    };

    const draw = (now: number) => {
      const canvasSize = stateRef.current.size;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(canvasSize * dpr)) {
        canvas.width = Math.round(canvasSize * dpr);
        canvas.height = Math.round(canvasSize * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, canvasSize, canvasSize);

      const {
        liveState: curState,
        briefing: isBriefing,
        audioLevel: targetLvl,
        working: isWorking,
      } = stateRef.current;

      const isSpeaking = curState === 'speaking' || isBriefing;
      const isListening = curState === 'listening';
      const isThinking = curState === 'thinking' || curState === 'connecting';

      smoothLevel += (targetLvl - smoothLevel) * 0.22;
      phase += isSpeaking ? 0.055 : isThinking ? 0.045 : isListening ? 0.03 : 0.012;

      if (isWorking) {
        drawWorking(now, canvasSize);
        ctx.restore();
        rafId = requestAnimationFrame(draw);
        return;
      }

      const cx = canvasSize / 2;
      const cy = canvasSize / 2;
      const scale = canvasSize / 240;
      const baseR = 64 * scale;

      // Crimson-ember palette across every state — no blue anywhere in the core.
      const primaryRgb = isSpeaking
        ? '239, 68, 68'
        : isThinking
          ? '251, 113, 133'
          : isListening
            ? '248, 113, 113'
            : '244, 63, 94';

      const ambientAlpha = isListening || isSpeaking ? 0.2 : isThinking ? 0.14 : 0.07;
      const glow = ctx.createRadialGradient(cx, cy, 12 * scale, cx, cy, 108 * scale);
      glow.addColorStop(0, `rgba(${primaryRgb}, ${ambientAlpha + smoothLevel * 0.26})`);
      glow.addColorStop(0.55, `rgba(${primaryRgb}, 0.035)`);
      glow.addColorStop(1, 'rgba(9, 12, 18, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, 108 * scale, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, baseR + 28 * scale, 0, Math.PI * 2);
      ctx.stroke();

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(phase * 0.35);
      ctx.strokeStyle = `rgba(${primaryRgb}, ${isSpeaking || isListening ? 0.65 : 0.28})`;
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 4; i++) {
        const start = (i * Math.PI) / 2 + 0.18;
        const end = start + 0.55;
        ctx.beginPath();
        ctx.arc(0, 0, baseR + 22 * scale, start, end);
        ctx.stroke();
      }
      ctx.restore();

      const barCount = 60;
      for (let i = 0; i < barCount; i++) {
        const angle = (i / barCount) * Math.PI * 2 - Math.PI / 2;
        const harmonic =
          Math.sin(i * 0.45 + phase * 2.2) * 0.5 +
          Math.cos(i * 0.9 - phase * 1.6) * 0.5;
        const idleRipple = (2.5 + (harmonic + 1) * 2) * scale;
        const voiceSurge =
          isSpeaking || isListening
            ? (0.15 + smoothLevel * 0.85) * (8 + Math.abs(harmonic) * 22) * scale
            : isThinking
              ? (6 + Math.abs(Math.sin(i * 0.35 + phase * 3)) * 10) * scale
              : 0;
        const len = idleRipple + voiceSurge;

        const r1 = baseR;
        const r2 = baseR + len;
        const x1 = cx + Math.cos(angle) * r1;
        const y1 = cy + Math.sin(angle) * r1;
        const x2 = cx + Math.cos(angle) * r2;
        const y2 = cy + Math.sin(angle) * r2;

        ctx.strokeStyle = `rgba(${primaryRgb}, ${
          isSpeaking || isListening ? 0.55 + smoothLevel * 0.45 : 0.35
        })`;
        ctx.lineWidth = 2 * scale;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }

      ctx.fillStyle = '#0D121C';
      ctx.beginPath();
      ctx.arc(cx, cy, baseR - 4 * scale, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = `rgba(${primaryRgb}, ${0.4 + smoothLevel * 0.5})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, baseR - 4 * scale, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = `rgba(${primaryRgb}, 0.85)`;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      const waveW = (baseR - 18 * scale) * 2;
      const startX = cx - (baseR - 18 * scale);
      for (let x = 0; x <= waveW; x += 2) {
        const norm = x / waveW;
        const env = Math.sin(norm * Math.PI);
        const amp =
          (isSpeaking || isListening
            ? 4 + smoothLevel * 18
            : isThinking
              ? 6
              : 2.5) *
          env *
          scale;
        const y =
          cy +
          Math.sin(norm * 10 + phase * 3) * amp * 0.65 +
          Math.cos(norm * 18 - phase * 2) * amp * 0.35;
        if (x === 0) ctx.moveTo(startX + x, y);
        else ctx.lineTo(startX + x, y);
      }
      ctx.stroke();

      ctx.restore();
      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const isActive =
    liveState === 'connecting' ||
    liveState === 'listening' ||
    liveState === 'thinking' ||
    liveState === 'speaking';

  return (
    <div className="relative flex flex-col items-center justify-center">
      <button
        type="button"
        onClick={onToggleLive}
        data-testid="ultron-core-button"
        data-state={working ? 'working' : briefing ? 'briefing' : liveState}
        aria-label={working ? 'Argon is working on a workflow' : isActive ? 'Stop talking to Argon' : 'Speak to Argon'}
        style={{ width: size, height: size }}
        className="group relative flex items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-[#EF4444] transition-transform active:scale-[0.98]"
      >
        <canvas
          ref={canvasRef}
          className="pointer-events-none"
          style={{ width: size, height: size }}
        />
      </button>
    </div>
  );
}
