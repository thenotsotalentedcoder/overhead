import { useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import type { Flight, Settings } from '../../shared/types';
import { bayLabel, bays, type StripData } from '../strips';
import { TrendIcon } from './Icons';
import { Fit } from './Fit';

function Strip({ x, live }: { x: StripData; live: boolean }) {
  return (
    <div className={`strip p-${x.purpose} ${live ? 'live' : ''}`} aria-current={live || undefined}>
      <div className="s-band" />
      <div className="s-box s-time">
        <small>{x.time?.label ?? ''}</small>
        <b><Fit lines={1}>{x.time?.value ?? ''}</Fit></b>
      </div>
      <div className="s-box s-call">
        <small className="s-pair"><Fit lines={1}>{x.type ?? ''}</Fit></small>
        <b><Fit lines={1}>{x.callsign}</Fit></b>
        <small><Fit lines={1}>{x.reg ?? ''}</Fit></small>
      </div>
      <div className="s-box s-route">
        <b className="s-mid"><Fit lines={1}>{x.adep ?? ''}</Fit></b>
        <b className="s-mid"><Fit lines={1}>{x.ades ?? ''}</Fit></b>
      </div>
      <div className="s-box s-level">
        <small>&nbsp;</small>
        <b>{x.trend && x.trend !== 'ground' && <TrendIcon trend={x.trend} />}<Fit lines={1}>{x.level}</Fit></b>
        <small><Fit lines={1}>{x.sub ?? ''}</Fit></small>
      </div>
      <div className="s-box s-phase">
        {x.runway ? <><small>{x.phase ?? ''}</small><b><Fit lines={1}>{x.runway}</Fit></b><small>&nbsp;</small></>
          : <b className="s-mid"><Fit lines={1}>{x.phase ?? ''}</Fit></b>}
      </div>
    </div>
  );
}

/**
 * The strip board: every aircraft in range on a strip, in bays by what it is doing. The aircraft on the main
 * card is "cocked out" (pushed out of line), as a controller marks the strip they are dealing with.
 * Strips that don't fit are counted, never cut in half.
 */
export function StripBoard({ flights, currentId, s, now, reduced }: { flights: Flight[]; currentId: string | null; s: Settings; now: number; reduced: boolean }) {
  const groups = bays(flights, s, now);
  const anchored = !!(s.tracking.anchor ?? (s.tracking.mode === 'airport' ? s.tracking.airport : null));
  const listRef = useRef<HTMLDivElement>(null);
  const order = groups.map(g => g.key + ':' + g.strips.map(x => x.id).join(',')).join('|');
  const total = groups.reduce((n, g) => n + g.strips.length, 0);

  // How many strips fit: render them all once, count the ones whose bottom is inside the board (offsets ignore
  // the moving animations), then render only those. Whole strips are left out and counted; none is cut in half.
  const [cap, setCap] = useState(Infinity);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => { setCap(Infinity); }, [order, height, s.display.appearance.density]);
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el || cap !== Infinity) return;
    let n = 0;
    for (const slot of el.querySelectorAll<HTMLElement>('.strip-slot')) {
      if (slot.offsetTop + slot.offsetHeight <= el.clientHeight + 0.5) n++; else break;
    }
    setCap(n);
  }, [cap, order]);
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(Math.round(el.clientHeight)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  let left = cap;
  const shown = groups.map(g => { const strips = g.strips.slice(0, Math.max(0, left)); left -= strips.length; return { ...g, strips }; }).filter(g => g.strips.length);
  const hidden = cap === Infinity ? 0 : total - Math.min(cap, total);

  const dur = reduced ? 0 : 0.55;
  return (
    <aside className="rack" aria-label="Flight strips">
      <div className="rack-bays" ref={listRef}>
        <LayoutGroup>
          {shown.map(g => (
            <motion.section layout={reduced ? false : 'position'} className="bay" key={g.key} transition={{ duration: dur, ease: [0.2, 0.7, 0.2, 1] }}>
              <h3 className="bay-head"><span>{bayLabel(g.key, anchored)}</span><span className="bay-n">{groups.find(x => x.key === g.key)!.strips.length}</span></h3>
              <ol>
                <AnimatePresence initial={false}>
                  {g.strips.map(x => (
                    <motion.li
                      className="strip-slot"
                      key={x.id}
                      layoutId={reduced ? undefined : 'strip-' + x.id}
                      layout={!reduced}
                      initial={{ opacity: 0, x: 24 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: dur, ease: [0.2, 0.7, 0.2, 1] }}
                    >
                      <Strip x={x} live={x.id === currentId} />
                    </motion.li>
                  ))}
                </AnimatePresence>
              </ol>
            </motion.section>
          ))}
        </LayoutGroup>
      </div>
      <div className="rack-foot">{hidden > 0 ? `+${hidden} more` : ''}</div>
    </aside>
  );
}
