import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Flight, Settings, Snapshot } from '../../shared/types';
import { useStore } from '../state';
import { useRotation } from '../rotation';
import { FlightCard, Strip } from './FlightCard';
import { IdleScreen } from './Idle';

function useNow(ms: number) {
  const [now, setNow] = useState(Date.now() / 1000);
  useEffect(() => { const t = setInterval(() => setNow(Date.now() / 1000), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

/** Cross-dissolve / slide between cards without remounting on data updates. */
function Transition({ id, mode, children }: { id: string; mode: string; children: React.ReactNode }) {
  const [leaving, setLeaving] = useState<{ id: string; node: React.ReactNode } | null>(null);
  const lastId = useRef(id);
  const lastNode = useRef<React.ReactNode>(children);
  useLayoutEffect(() => {
    if (id === lastId.current) return;
    const prev = { id: lastId.current, node: lastNode.current };
    lastId.current = id;
    if (mode === 'instant') { setLeaving(null); return; }
    setLeaving(prev);
    const t = setTimeout(() => setLeaving(null), 760);
    return () => clearTimeout(t);
  }, [id, mode]);
  useLayoutEffect(() => { lastNode.current = children; });
  return (
    <div className={`xfade mode-${mode}`}>
      {leaving && <div key={leaving.id + '-out'} className="layer leave" aria-hidden="true">{leaving.node}</div>}
      <div key={id} className={`layer ${leaving ? 'enter' : ''}`}>{children}</div>
    </div>
  );
}

function OverflowNote({ mode, total, roundSize, position }: { mode: string; total: number; roundSize: number; position: number }) {
  if (mode === 'none') return null;
  if (mode === 'indicator') return <div className="overflow-ind" aria-label={`${total} aircraft in range`} />;
  if (mode === 'count') return <span className="overflow-count">{position} of {roundSize} · {total} in range</span>;
  return null;
}

function dataNotice(snap: Snapshot | null, conn: string, busy: boolean): string | null {
  if (conn !== 'open') return 'Reconnecting to the tracker';
  if (busy) return 'The tracker is busy watching other areas · try the default location';
  if (!snap) return null;
  if (snap.status.state === 'outage') return 'Live flight data unavailable · retrying';
  return null;
}

export function Stage({ s, unitPx }: { s: Settings; unitPx: number }) {
  const snap = useStore(x => x.snapshot);
  const idle = useStore(x => x.idle);
  const conn = useStore(x => x.conn);
  const busy = useStore(x => x.busy);
  const paused = useStore(x => x.paused);
  const now = useNow(1000);
  const d = s.display;
  const flights: Flight[] = snap && snap.status.state !== 'outage' && conn === 'open' ? snap.flights : [];
  const rot = useRotation(flights, d.rotation.seconds, d.rotation.max, paused, d.rotation.overflow);
  const transition = d.motion.reduced ? 'instant' : d.rotation.transition;

  // Delay indicator: the server last succeeded more than ~3 polls ago.
  const lag = snap?.status.lastSuccess ? Math.round((Date.now() - snap.status.lastSuccess) / 1000) : null;
  const delayed = snap?.status.state === 'delayed' && lag != null && lag > 12;

  useEffect(() => { (window as any).__next = rot.next; }, [rot.next]);

  if (!rot.current) {
    return <IdleScreen s={s} info={idle} notice={dataNotice(snap, conn, busy)} unitPx={unitPx} />;
  }

  const tray = d.layout === 'board' && rot.upcoming.length > 0;
  return (
    <div className={`stage ${tray ? 'with-tray' : ''}`}>
      <div className="featured">
        {rot.message ? (
          <Transition id="__msg" mode={transition}>
            <div className="overflow-msg">
              <div className="om-big">{rot.total} aircraft in range</div>
              <div className="om-small">Showing {d.rotation.max} at a time</div>
            </div>
          </Transition>
        ) : (
          <Transition id={rot.current.id} mode={transition}>
            <FlightCard f={rot.current} s={s} unitPx={unitPx} now={now} />
          </Transition>
        )}
      </div>
      {tray && (
        <aside className="tray" aria-label="Next aircraft">
          <div className="tray-head"><span>Next</span><span>{rot.upcoming.length > 4 ? `+${rot.upcoming.length - 4} more` : ''}</span></div>
          <ol>
            <AnimatePresence initial={false}>
              {rot.upcoming.slice(0, 4).map(f => (
                <motion.div
                  key={f.id}
                  layout={!d.motion.reduced}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: d.motion.reduced ? 0 : 0.5, ease: [0.2, 0.7, 0.2, 1] }}
                >
                  <Strip f={f} s={s} />
                </motion.div>
              ))}
            </AnimatePresence>
          </ol>
        </aside>
      )}
      <footer className="stage-foot">
        <span className="data-delay">{delayed ? `Data delayed · ${lag} s` : paused ? 'Rotation paused' : ''}</span>
        {rot.overflow ? <OverflowNote mode={d.rotation.overflow} total={rot.total} roundSize={rot.roundSize} position={rot.position} />
          : d.rotation.overflow === 'count' && rot.total > 1 ? <span className="overflow-count">{rot.position} of {rot.total}</span> : null}
      </footer>
    </div>
  );
}
