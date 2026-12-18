import type { RadioView } from './radio';

/** Short status for the LED panel (uppercase, fits a corner). */
export function radioPanelLabel(v: RadioView): string {
  const m = v.muted ? ' · MUTED' : '';
  switch (v.state) {
    case 'needs-tap': return 'TAP FOR KARACHI ATC';
    case 'live': return (v.transmitting === false && v.quietFor != null && v.quietFor >= 60 ? `KARACHI ATC · QUIET ${Math.floor(v.quietFor / 60)}M` : 'KARACHI ATC') + m;
    case 'buffering': return 'KARACHI ATC · BUFFERING' + m;
    case 'connecting': case 'reconnecting': return 'KARACHI ATC · CONNECTING';
    case 'unavailable':
      return v.reason === 'down' ? `KARACHI ATC · FEED DOWN${v.retryIn != null ? ` · ${v.retryIn}S` : ''}`
        : v.reason === 'verify' ? 'KARACHI ATC · VERIFY IN SETTINGS'
          : v.reason === 'offline' ? 'KARACHI ATC · NO INTERNET'
            : `KARACHI ATC · RETRY ${v.retryIn ?? ''}S`;
    default: return 'KARACHI ATC';
  }
}

/** Full sentence for Settings. */
export function radioLabel(v: RadioView): string {
  const mins = (s: number) => `${Math.floor(s / 60)} min`;
  let t: string;
  switch (v.state) {
    case 'live':
      t = v.transmitting === false && v.quietFor != null && v.quietFor >= 60 ? `Karachi ATC · quiet ${mins(v.quietFor)}` : 'Karachi ATC';
      break;
    case 'buffering': t = 'Karachi ATC · buffering'; break;
    case 'connecting': case 'reconnecting': t = 'Karachi ATC · connecting'; break;
    case 'unavailable': {
      const retry = v.retryIn != null ? ` · retrying in ${v.retryIn} s` : '';
      t = v.reason === 'down' ? `Karachi ATC · feed down${retry}`
        : v.reason === 'verify' ? 'Karachi ATC · LiveATC wants to verify this browser'
          : v.reason === 'offline' ? 'Karachi ATC · no internet'
            : `Karachi ATC unavailable${retry}`;
      break;
    }
    default: t = 'Karachi ATC';
  }
  return v.muted && v.state !== 'unavailable' ? `${t} · muted` : t;
}
