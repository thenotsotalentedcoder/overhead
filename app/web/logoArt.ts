// Airline logos prepared for a dark ambient screen:
//  - vector logos have their square 64×64 viewBox cropped to the ink, so they fill their space;
//  - every logo can be drawn as crisp pixel art (retro) or smooth;
//  - colours stay the airline's own, but very dark parts are lifted (same hue) so navy or black logos stay
//    visible on black — nothing is dropped; or the logo is drawn in the display's colour ("theme").
import { readableImage } from './platform';

const imgCache = new Map<string, Promise<HTMLImageElement | null>>();
const tightCache = new Map<string, Promise<{ url: string; aspect: number } | null>>();
const artCache = new Map<string, Promise<HTMLCanvasElement | null>>();

function loadImage(src: string) {
  if (!imgCache.has(src)) imgCache.set(src, readableImage(src).then(url => new Promise<HTMLImageElement | null>(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = url; }), () => null));
  return imgCache.get(src)!;
}

function tightSvg(url: string) {
  if (!tightCache.has(url)) {
    tightCache.set(url, (async () => {
      try {
        const r = await fetch(url);
        if (!r.ok) return null;
        const text = await r.text();
        let vb = text.match(/viewBox=["']([\d.\s,eE+-]+)["']/)?.[1].trim().split(/[\s,]+/).map(Number);
        if (!vb || vb.length !== 4 || vb.some(n => !Number.isFinite(n))) {
          // no viewBox: take it from width/height so the crop below still works
          const w = parseFloat(text.match(/<svg[^>]*\swidth=["']([\d.]+)/)?.[1] ?? ''), h = parseFloat(text.match(/<svg[^>]*\sheight=["']([\d.]+)/)?.[1] ?? '');
          if (!(w > 0 && h > 0)) return { url, aspect: 1 };
          vb = [0, 0, w, h];
        }
        const S = 512;
        const img = await loadImage(URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' })));
        if (!img) return null;
        const c = document.createElement('canvas'); c.width = S; c.height = S;
        const g = c.getContext('2d', { willReadFrequently: true })!;
        g.drawImage(img, 0, 0, S, S);
        const px = g.getImageData(0, 0, S, S).data;
        let x0 = S, y0 = S, x1 = -1, y1 = -1;
        for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (px[(y * S + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        if (x1 < 0) return null;
        // the SVG was drawn stretched to S×S, so each axis maps back with its own scale (logos are rarely square)
        const kx = vb[2] / S, ky = vb[3] / S;
        const nb = [vb[0] + x0 * kx, vb[1] + y0 * ky, (x1 - x0 + 1) * kx, (y1 - y0 + 1) * ky];
        const vbAttr = `viewBox="${nb.map(n => +n.toFixed(3)).join(' ')}"`;
        // width/height on the root would fix the old box size; drop them so the new viewBox decides the shape
        const out = /viewBox=/.test(text)
          ? text.replace(/viewBox=["'][^"']*["']/, vbAttr).replace(/<svg([^>]*?)\s(width|height)=["'][^"']*["']/g, '<svg$1').replace(/<svg([^>]*?)\s(width|height)=["'][^"']*["']/g, '<svg$1')
          : text.replace(/<svg([^>]*?)\swidth=["'][^"']*["']/, '<svg$1').replace(/<svg([^>]*?)\sheight=["'][^"']*["']/, '<svg$1').replace('<svg', `<svg ${vbAttr}`);
        return { url: URL.createObjectURL(new Blob([out], { type: 'image/svg+xml' })), aspect: nb[2] / nb[3] };
      } catch { return null; }
    })());
  }
  return tightCache.get(url)!;
}

/** Aspect ratio of a logo once loaded (for layout). */
export async function logoAspect(src: string, kind: 'vector' | 'raster'): Promise<number | null> {
  if (kind === 'vector') { const t = await tightSvg(src); return t?.aspect ?? null; }
  const i = await loadImage(src);
  return i ? (i.naturalWidth || 1) / (i.naturalHeight || 1) : null;
}

const toHsl = (r: number, g: number, b: number) => {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
};
const fromHsl = (h: number, s: number, l: number): [number, number, number] => {
  if (!s) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = (t: number) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
};

export type ArtOpts = { cssW: number; cssH: number; pixel: number | null; style: 'colour' | 'theme'; ink: [number, number, number]; dpr: number };

/**
 * Render a logo into a canvas of exactly cssW×cssH CSS px (aspect preserved, contained).
 * pixel = size of one logo pixel in CSS px (pixel art), or null for smooth.
 */
export function logoArt(src: string, kind: 'vector' | 'raster', o: ArtOpts): Promise<HTMLCanvasElement | null> {
  const key = `${src}|${o.cssW}x${o.cssH}|${o.pixel}|${o.style}|${o.ink}|${o.dpr}`;
  if (!artCache.has(key)) artCache.set(key, build(src, kind, o));
  return artCache.get(key)!;
}

async function build(src: string, kind: 'vector' | 'raster', o: ArtOpts): Promise<HTMLCanvasElement | null> {
  let url = src, aspect = 0;
  if (kind === 'vector') { const t = await tightSvg(src); if (!t) return null; url = t.url; aspect = t.aspect; }
  const img = await loadImage(url);
  if (!img) return null;
  if (!aspect) aspect = (img.naturalWidth || 1) / (img.naturalHeight || 1);
  let w = o.cssW, h = w / aspect;
  if (h > o.cssH) { h = o.cssH; w = h * aspect; }
  // Grid: one cell per logo pixel (pixel art) or per device pixel (smooth).
  const cell = o.pixel ?? 1 / o.dpr;
  const gw = Math.max(1, Math.round(w / cell)), gh = Math.max(1, Math.round(h / cell));
  const S = o.pixel ? 6 : 1;
  const src2 = document.createElement('canvas'); src2.width = gw * S; src2.height = gh * S;
  const g = src2.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, src2.width, src2.height);
  let data: Uint8ClampedArray;
  try { data = g.getImageData(0, 0, src2.width, src2.height).data; } catch { return null; }

  // Average each cell (pixel art) and adjust colour.
  const cells = new Uint8ClampedArray(gw * gh * 4);
  let maxL = 0;
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    let r = 0, gg = 0, b = 0, a = 0;
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const p = ((y * S + j) * src2.width + (x * S + i)) * 4, al = data[p + 3] / 255;
      r += data[p] * al; gg += data[p + 1] * al; b += data[p + 2] * al; a += al;
    }
    const k = (y * gw + x) * 4;
    if (a > 0) { cells[k] = r / a; cells[k + 1] = gg / a; cells[k + 2] = b / a; }
    cells[k + 3] = (a / (S * S)) * 255;
    if (cells[k + 3] > 100) maxL = Math.max(maxL, 0.2126 * cells[k] + 0.7152 * cells[k + 1] + 0.0722 * cells[k + 2]);
  }
  for (let k = 0; k < cells.length; k += 4) {
    const a = cells[k + 3];
    if (o.pixel && a < 100) { cells[k + 3] = 0; continue; }
    if (o.pixel) cells[k + 3] = 255;
    if (o.style === 'theme') {
      const L = (0.2126 * cells[k] + 0.7152 * cells[k + 1] + 0.0722 * cells[k + 2]) / Math.max(1, maxL);
      const kk = 0.42 + 0.58 * Math.min(1, L);
      cells[k] = o.ink[0] * kk; cells[k + 1] = o.ink[1] * kk; cells[k + 2] = o.ink[2] * kk;
    } else {
      const [hh, ss, ll] = toHsl(cells[k], cells[k + 1], cells[k + 2]);
      if (ll < 0.5) { const [r, g2, b] = fromHsl(hh, ss, 0.5 + ll * 0.3); cells[k] = r; cells[k + 1] = g2; cells[k + 2] = b; }
    }
  }
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(w * o.dpr)); out.height = Math.max(1, Math.round(h * o.dpr));
  out.dataset.w = String(w); out.dataset.h = String(h);
  const og = out.getContext('2d')!;
  const tmp = document.createElement('canvas'); tmp.width = gw; tmp.height = gh;
  tmp.getContext('2d')!.putImageData(new ImageData(cells, gw, gh), 0, 0);
  og.imageSmoothingEnabled = !o.pixel;
  og.drawImage(tmp, 0, 0, out.width, out.height);
  return out;
}
