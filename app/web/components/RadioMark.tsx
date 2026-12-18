import { useEffect, useRef } from 'react';
import type { Settings } from '../../shared/types';
import { getRadio, useRadio, type RadioView } from '../radio';

/** A small live oscilloscope of the real ATC audio. Flat when nobody is talking; never drawn from anything else. */
function Waveform({ dots }: { dots: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!;
    const g = c.getContext('2d')!;
    const buf = new Float32Array(2048);
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const dpr = window.devicePixelRatio || 1;
      const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      g.clearRect(0, 0, w, h);
      if (!getRadio().readWaveform(buf)) return;
      const color = getComputedStyle(c).color;
      // Trigger on a rising zero crossing so the trace stands still instead of jittering sideways.
      let start = 0;
      for (let i = 1; i < 1024; i++) if (buf[i - 1] < 0 && buf[i] >= 0) { start = i; break; }
      const span = 900, gain = 3.2, mid = h / 2;
      if (dots) {
        const cols = 22, r = Math.max(1, h / 9);
        g.fillStyle = color;
        for (let k = 0; k < cols; k++) {
          const v = Math.max(-1, Math.min(1, buf[start + Math.floor((k / cols) * span)] * gain));
          g.beginPath(); g.arc((k + 0.5) * (w / cols), mid - v * (mid - r), r, 0, Math.PI * 2); g.fill();
        }
      } else {
        g.strokeStyle = color; g.lineWidth = Math.max(1, dpr * 1.2); g.lineJoin = 'round';
        g.beginPath();
        const n = 160;
        for (let k = 0; k <= n; k++) {
          const v = Math.max(-1, Math.min(1, buf[start + Math.floor((k / n) * span)] * gain));
          const x = (k / n) * w, y = mid - v * (mid - g.lineWidth);
          if (k) g.lineTo(x, y); else g.moveTo(x, y);
        }
        g.stroke();
      }
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [dots]);
  return <canvas ref={ref} className="rm-wave" aria-hidden="true" />;
}

export function radioLabel(v: RadioView): string {
  const mins = (s: number) => `${Math.floor(s / 60)} min`;
  let t: string;
  switch (v.state) {
    case 'live':
      t = v.transmitting === false && v.quietFor != null && v.quietFor >= 60 ? `ATC · quiet ${mins(v.quietFor)}` : 'ATC';
      break;
    case 'buffering': t = 'ATC · buffering'; break;
    case 'connecting': case 'reconnecting': t = 'ATC · connecting'; break;
    case 'unavailable': {
      const retry = v.retryIn != null ? ` · retrying in ${v.retryIn} s` : '';
      t = v.reason === 'down' ? `ATC · feed down${retry}`
        : v.reason === 'verify' ? 'ATC · LiveATC wants to verify this browser'
          : v.reason === 'offline' ? 'ATC · no internet'
            : `ATC unavailable${retry}`;
      break;
    }
    default: t = 'ATC';
  }
  return v.muted && v.state !== 'unavailable' ? `${t} · muted` : t;
}

/** The only trace of the radio on the display: a tiny "ATC" mark with a live waveform of the real audio. */
export function RadioMark({ s }: { s: Settings }) {
  const v = useRadio();
  const a = s.display.audio;
  if (!a.on || v.state === 'off') return null;
  if (v.state === 'needs-tap') return <div className="radio-mark tap">Tap to resume Karachi ATC</div>;
  const healthy = v.state === 'live' && !v.muted;
  if (!a.indicator && healthy) return null;

  const motionOk = !s.display.motion.reduced && !s.display.motion.lightweight;
  const showWave = v.state === 'live' && v.meter && motionOk;
  return (
    <div className={`radio-mark ${v.state} ${v.transmitting ? 'tx' : ''}`} aria-label={`Karachi ATC: ${radioLabel(v)}`}>
      {showWave && <Waveform dots={s.display.layout === 'retro'} />}
      <span className="rm-label">{radioLabel(v)}</span>
    </div>
  );
}
