import { useEffect, useMemo, useRef, useState } from 'react';
import type { Flight } from '../shared/types';

export type RotationView = {
  current: Flight | null;
  upcoming: Flight[]; // next flights in display order (for the strip tray)
  position: number; // 1-based position in the round
  roundSize: number;
  total: number;
  overflow: boolean;
  message: boolean; // overflow "short message" interstitial is showing
  next: () => void;
};

/**
 * Rotation that survives data refreshes: it keys on flight ids, so a new snapshot never restarts it.
 * A round holds up to `max` flights. Urgent flights (pinned, overhead, approaching) are in every round;
 * the rest take turns across rounds.
 */
export function useRotation(flights: Flight[], seconds: number, max: number, paused: boolean, overflowMode: string): RotationView {
  const byId = useMemo(() => new Map(flights.map(f => [f.id, f])), [flights]);
  const round = useRef<string[]>([]);
  const pos = useRef(0);
  const cursor = useRef(0);
  const [tick, setTick] = useState(0);
  const [message, setMessage] = useState(false);
  const flightsRef = useRef(flights);
  flightsRef.current = flights;

  const buildRound = () => {
    const fl = flightsRef.current;
    const urgent = fl.filter(f => f.rank <= 1).slice(0, max);
    const rest = fl.filter(f => f.rank > 1);
    const room = Math.max(0, max - urgent.length);
    const picked: Flight[] = [];
    if (rest.length) {
      const start = cursor.current % rest.length;
      for (let i = 0; i < Math.min(room, rest.length); i++) picked.push(rest[(start + i) % rest.length]);
      cursor.current = rest.length > room ? start + room : 0;
    }
    // keep priority order inside the round
    const ids = new Set([...urgent, ...picked].map(f => f.id));
    round.current = fl.filter(f => ids.has(f.id)).map(f => f.id);
    pos.current = 0;
    if (fl.length > max && overflowMode === 'message') setMessage(true);
  };

  const advance = () => {
    if (message) { setMessage(false); setTick(t => t + 1); return; }
    pos.current++;
    // skip flights that left the data
    while (pos.current < round.current.length && !byIdRef.current.has(round.current[pos.current])) pos.current++;
    if (pos.current >= round.current.length) buildRound();
    setTick(t => t + 1);
  };
  const byIdRef = useRef(byId);
  byIdRef.current = byId;

  // Data changed: drop vanished flights; promote a newly urgent flight to be next; start if empty.
  useEffect(() => {
    if (!flights.length) { round.current = []; pos.current = 0; return; }
    const cur = round.current[pos.current];
    if (!cur || !byId.has(cur)) {
      buildRound();
      setTick(t => t + 1);
      return;
    }
    const newUrgent = flights.filter(f => f.rank <= 1 && !round.current.includes(f.id));
    if (newUrgent.length) round.current.splice(pos.current + 1, 0, ...newUrgent.map(f => f.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flights]);

  // Timer: a single aircraft stays put; otherwise advance every `seconds`.
  useEffect(() => {
    if (paused) return;
    const many = flights.length > 1 || message;
    if (!many) return;
    const ms = message ? 3000 : seconds * 1000;
    const t = setTimeout(advance, ms);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, paused, seconds, flights.length > 1, message]);

  const currentId = round.current[pos.current];
  const current = (currentId && byId.get(currentId)) || flights[0] || null;
  const after = round.current.slice(pos.current + 1).map(id => byId.get(id)).filter(Boolean) as Flight[];
  const others = flights.filter(f => f.id !== current?.id && !after.includes(f));
  return {
    current,
    upcoming: [...after, ...others],
    position: Math.min(pos.current + 1, round.current.length || 1),
    roundSize: round.current.length || (current ? 1 : 0),
    total: flights.length,
    overflow: flights.length > max,
    message,
    next: advance,
  };
}
