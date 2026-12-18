import { useEffect, useState } from 'react';
import type { Airline, Settings } from '../../shared/types';
import { logoArt } from '../logoArt';

const THEME_INK: Record<Settings['display']['appearance']['theme'], [number, number, number]> = {
  amber: [255, 180, 74], white: [236, 230, 216], green: [140, 255, 168], red: [255, 122, 92], colour: [236, 230, 216],
};

export type LogoState = 'none' | 'loading' | 'ok' | 'failed';

/** Whether this airline has a logo source at all (before loading). */
export const hasLogo = (a: Airline | null, icon = false) => !!(a?.logo && (!icon || a.logo.iconUrl || a.logo.shape === 'icon'));

/**
 * An airline logo, fitted inside maxW×maxH CSS px: pixel art or smooth, airline colours or the display colour.
 * Calls onState so the caller can show the airline name only when no logo appears (never both).
 */
/** Symbol mark if the airline has one (reads best as pixel art, like TheFlightWall), else the wordmark. */
export const logoKind = (a: Airline | null): 'symbol' | 'wordmark' | null => {
  const l = a?.logo;
  if (!l) return null;
  return l.iconUrl || l.shape === 'icon' ? 'symbol' : 'wordmark';
};

export function AirlineLogo({ airline, s, maxW, maxH, icon = false, className, onState }: {
  airline: Airline | null; s: Settings; maxW: number; maxH: number; icon?: boolean; className?: string; onState?: (st: LogoState) => void;
}) {
  const a = s.display.appearance;
  const l = airline?.logo ?? null;
  const src = l ? (icon ? l.iconUrl ?? (l.shape === 'icon' ? l.url : null) ?? l.url : l.url) : null;
  const [img, setImg] = useState<{ url: string; w: number; h: number; key: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const W = Math.max(8, Math.round(maxW)), H = Math.max(8, Math.round(maxH));
  // Pixel size scales with the logo's height, so small and large logos look equally "pixel".
  const pixel = a.pixelLogos ? Math.max(2, Math.round(H / (icon ? 30 : 42))) : null;
  const key = `${src}|${W}|${H}|${pixel}|${a.logoStyle}|${a.theme}`;

  useEffect(() => {
    if (!src || !l) { onState?.('none'); return; }
    let live = true;
    setFailed(false);
    onState?.('loading');
    void logoArt(src, l.kind, { cssW: W, cssH: H, pixel, style: a.logoStyle, ink: THEME_INK[a.theme], dpr: window.devicePixelRatio || 1 }).then(c => {
      if (!live) return;
      if (!c) { setFailed(true); onState?.('failed'); return; }
      setImg({ url: c.toDataURL(), w: Number(c.dataset.w), h: Number(c.dataset.h), key });
      onState?.('ok');
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!src || failed || !img || img.key !== key) return null;
  return <img className={`logo ${pixel ? 'pixel' : 'smooth'} ${className ?? ''}`} src={img.url} width={img.w} height={img.h} alt={airline?.name ?? ''} draggable={false} />;
}
