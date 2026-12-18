import type { Settings } from '../../shared/types';
import { useRadio } from '../radio';

/** The only trace of the radio on the display: a tiny "ATC" mark with a level meter that lights only on real audio. */
export function RadioMark({ s }: { s: Settings }) {
  const v = useRadio();
  const a = s.display.audio;
  if (!a.on || v.state === 'off') return null;

  if (v.state === 'needs-tap') return <div className="radio-mark tap">Tap to resume Karachi ATC</div>;
  if (!a.indicator && v.state === 'live') return null;

  const label =
    v.state === 'live' ? 'ATC'
      : v.state === 'connecting' ? 'ATC · connecting'
        : `ATC unavailable${v.retryIn != null ? ` · retrying in ${v.retryIn} s` : ''}`;
  const bars = 5;
  const lit = v.meter ? Math.round(v.level * bars) : 0;
  return (
    <div className={`radio-mark ${v.state} ${v.transmitting ? 'tx' : ''}`} aria-label={`Karachi ATC ${v.state}`}>
      {v.state === 'live' && v.meter && (
        <span className="rm-meter" aria-hidden="true">
          {Array.from({ length: bars }, (_, i) => <i key={i} className={i < lit ? 'on' : ''} />)}
        </span>
      )}
      <span className="rm-label">{label}</span>
    </div>
  );
}
