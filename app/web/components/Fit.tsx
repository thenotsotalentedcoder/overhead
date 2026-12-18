import { createContext, useCallback, useContext, useLayoutEffect, useRef, type ReactNode } from 'react';

/**
 * Display text that is always shown in full, never cut off with "…":
 *   1. at its set size if it fits;
 *   2. else slightly smaller (down to `shrink` of its set size) on one line;
 *   3. else wrapped onto balanced lines (up to `lines`), stepping the size down to `min` if needed;
 *   4. last resort (one word longer than the box at the smallest size): one line scaled to fit.
 * The set size comes from CSS, so the stylesheet stays in charge of the type scale.
 */
type Opts = { lines?: number; shrink?: number; min?: number };

export const FitScopeCtx = createContext<Set<() => void> | null>(null);
const Scope = FitScopeCtx;

/** A group of fitted texts that its owner re-fits together (e.g. after scaling the whole card). */
export function useFitScope() {
  const set = useRef(new Set<() => void>()).current;
  const refit = useCallback(() => set.forEach(f => f()), [set]);
  return { set, refit };
}

const FLOOR = 11; // px: smaller than this is unreadable across a room

export function fitText(el: HTMLElement, { lines = 2, shrink = 0.82, min = 0.62 }: Opts) {
  // Note: only white-space and text-wrap-style are touched. The text-wrap shorthand shares text-wrap-mode with
  // white-space, so clearing it would silently undo a nowrap.
  el.style.fontSize = '';
  el.style.whiteSpace = 'nowrap';
  el.style.removeProperty('text-wrap-style');
  const base = parseFloat(getComputedStyle(el).fontSize);
  const avail = el.clientWidth;
  if (!avail) return;
  const need = el.scrollWidth;
  if (need <= avail + 0.5) return;
  const one = (base * avail) / need * 0.98;
  if (one >= base * shrink || lines <= 1) { el.style.fontSize = `${Math.max(FLOOR, one)}px`; return; }
  // wrap: the largest size (set size down to `min`) that fits in `lines` lines with no word wider than the box;
  // failing that, one more line at the smaller sizes.
  el.style.whiteSpace = 'normal';
  el.style.setProperty('text-wrap-style', 'balance');
  const lh = parseFloat(getComputedStyle(el).lineHeight) / base || 1.15;
  const floor = Math.max(FLOOR, base * min);
  for (const [n, from] of [[lines, base], [lines + 1, base * 0.8]] as const) {
    for (let size = from; size >= floor - 0.01; size *= 0.94) {
      el.style.fontSize = `${size}px`;
      if (el.scrollWidth <= el.clientWidth + 0.5 && el.scrollHeight <= size * lh * n + 2) return;
    }
  }
  el.style.whiteSpace = 'nowrap';
  el.style.removeProperty('text-wrap-style');
  el.style.fontSize = `${Math.max(FLOOR, one)}px`;
}

export function Fit({ children, className, lines, shrink, min, as: Tag = 'span', title }: Opts & { children: ReactNode; className?: string; as?: 'span' | 'div'; title?: string }) {
  const ref = useRef<HTMLElement>(null);
  const scope = useContext(Scope);
  const text = typeof children === 'string' || typeof children === 'number' ? String(children) : null;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const run = () => fitText(el, { lines, shrink, min });
    run();
    if (scope) { scope.add(run); return () => { scope.delete(run); }; }
    // outside a scope: refit when the box changes width or the web font arrives
    let w = el.parentElement?.clientWidth ?? 0;
    const ro = new ResizeObserver(() => { const nw = el.parentElement?.clientWidth ?? 0; if (Math.abs(nw - w) > 0.5) { w = nw; run(); } });
    if (el.parentElement) ro.observe(el.parentElement);
    void document.fonts?.ready.then(run);
    return () => ro.disconnect();
  }, [text, children, lines, shrink, min, scope]);
  return <Tag ref={ref as never} className={`fit ${className ?? ''}`} title={title}>{children}</Tag>;
}
