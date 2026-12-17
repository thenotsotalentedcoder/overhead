import { useEffect, useState } from 'react';
import type { Airline } from '../../shared/types';

const lumCache = new Map<string, boolean>(); // url -> visible on dark

/** Raster logos with mostly-dark ink vanish on black. Measure, and drop them rather than add a plate. */
function useVisibleOnDark(url: string | null, enabled: boolean): boolean | null {
  const [ok, setOk] = useState<boolean | null>(url ? lumCache.get(url) ?? null : null);
  useEffect(() => {
    if (!url || !enabled) return;
    if (lumCache.has(url)) { setOk(lumCache.get(url)!); return; }
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        const g = c.getContext('2d', { willReadFrequently: true })!;
        g.drawImage(img, 0, 0);
        const px = g.getImageData(0, 0, c.width, c.height).data;
        let sum = 0, n = 0;
        for (let i = 0; i < px.length; i += 4) {
          const a = px[i + 3] / 255;
          if (a < 0.5) continue;
          const [r, gg, b] = [px[i], px[i + 1], px[i + 2]].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
          sum += 0.2126 * r + 0.7152 * gg + 0.0722 * b; n++;
        }
        const visible = n > 0 && sum / n > 0.18;
        lumCache.set(url, visible); setOk(visible);
      } catch { lumCache.set(url, false); setOk(false); }
    };
    img.onerror = () => { lumCache.set(url, false); setOk(false); };
    img.src = url;
  }, [url, enabled]);
  return enabled ? ok : true;
}

export type LogoSize = 'large' | 'medium' | 'small' | 'hidden';

// soaring-symbols draws every mark inside a square 64×64 viewBox, so wide wordmarks float in empty space.
// Measure the inked area once and rewrite the viewBox to it: the logo stays vector and fills its slot.
const tightCache = new Map<string, Promise<{ url: string; aspect: number } | null>>();
function tighten(url: string) {
  if (!tightCache.has(url)) {
    tightCache.set(url, (async () => {
      try {
        const text = await (await fetch(url)).text();
        const vb = text.match(/viewBox="([\d.\s-]+)"/)?.[1].trim().split(/\s+/).map(Number);
        if (!vb || vb.length !== 4) return null;
        const S = 512, img = new Image();
        const src = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
        await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(); img.src = src; });
        const c = document.createElement('canvas'); c.width = S; c.height = S;
        const g = c.getContext('2d', { willReadFrequently: true })!;
        g.drawImage(img, 0, 0, S, S);
        URL.revokeObjectURL(src);
        const px = g.getImageData(0, 0, S, S).data;
        let x0 = S, y0 = S, x1 = -1, y1 = -1;
        for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (px[(y * S + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        if (x1 < 0) return null;
        const k = vb[2] / S, pad = 0.5;
        const nb = [vb[0] + x0 * k - pad, vb[1] + y0 * k - pad, (x1 - x0 + 1) * k + pad * 2, (y1 - y0 + 1) * k + pad * 2];
        const out = text.replace(/viewBox="[^"]*"/, `viewBox="${nb.map(n => +n.toFixed(3)).join(' ')}"`);
        return { url: URL.createObjectURL(new Blob([out], { type: 'image/svg+xml' })), aspect: nb[2] / nb[3] };
      } catch { return null; }
    })());
  }
  return tightCache.get(url)!;
}

function useTight(url: string | null) {
  const [r, setR] = useState<{ url: string; aspect: number } | null>(null);
  useEffect(() => {
    setR(null);
    if (!url) return;
    let live = true;
    void tighten(url).then(x => { if (live) setR(x); });
    return () => { live = false; };
  }, [url]);
  return r;
}

/** Returns what was rendered so the caller can give the name more room when there is no big logo. */
export function useLogoPlan(airline: Airline | null, size: LogoSize) {
  const logo = airline?.logo ?? null;
  const raster = logo?.kind === 'raster';
  const visible = useVisibleOnDark(raster ? logo!.url : null, raster);
  if (!logo || size === 'hidden') return { kind: 'none' as const };
  if (raster) return visible ? { kind: 'raster' as const, url: logo.url } : { kind: 'none' as const };
  return { kind: 'vector' as const, url: logo.url, shape: logo.shape, iconUrl: logo.iconUrl };
}

export function Logo({ airline, plan, className, pixel }: { airline: Airline | null; plan: ReturnType<typeof useLogoPlan>; className?: string; pixel?: boolean }) {
  const [failed, setFailed] = useState(false);
  const tight = useTight(plan.kind === 'vector' ? plan.url : null);
  useEffect(() => setFailed(false), [plan.kind === 'none' ? null : plan.url]);
  if (plan.kind === 'none' || failed) return null;
  if (plan.kind === 'vector' && !tight) return <span className={`${className ?? ''} logo-pending`} aria-hidden="true" />;
  const src = tight?.url ?? plan.url;
  if (pixel) return <PixelLogo url={src} className={className} alt={airline?.name ?? ''} />;
  const shape = tight ? (tight.aspect > 1.7 ? 'wordmark' : 'icon') : plan.kind === 'vector' ? plan.shape : '';
  return (
    <img
      className={`${className ?? ''} logo-${plan.kind} ${shape ? `shape-${shape}` : ''}`}
      style={tight ? { aspectRatio: String(tight.aspect) } : undefined}
      src={src}
      alt={airline?.name ?? ''}
      draggable={false}
      onError={() => setFailed(true)}
      decoding="async"
    />
  );
}

/** Retro LED: the logo resampled onto a coarse grid and drawn as lit dots. */
function PixelLogo({ url, className, alt }: { url: string; className?: string; alt: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const img = new Image();
    img.onload = () => {
      const rows = 22;
      const w = img.naturalWidth || 300, h = img.naturalHeight || 100;
      const cols = Math.max(8, Math.round((w / h) * rows));
      const c = document.createElement('canvas');
      c.width = cols; c.height = rows;
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0, cols, rows);
      const data = g.getImageData(0, 0, cols, rows).data;
      const cell = 12, out = document.createElement('canvas');
      out.width = cols * cell; out.height = rows * cell;
      const o = out.getContext('2d')!;
      for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
        const i = (y * cols + x) * 4;
        if (data[i + 3] < 90) continue;
        o.fillStyle = `rgb(${data[i]},${data[i + 1]},${data[i + 2]})`;
        o.beginPath(); o.arc(x * cell + cell / 2, y * cell + cell / 2, cell * 0.38, 0, Math.PI * 2); o.fill();
      }
      if (live) setSrc(out.toDataURL());
    };
    img.src = url;
    return () => { live = false; };
  }, [url]);
  return src ? <img className={`${className ?? ''} logo-pixel`} src={src} alt={alt} draggable={false} /> : null;
}
