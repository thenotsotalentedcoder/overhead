import type { RadioView } from './radio';

/** Short status for the LED panel (uppercase, fits a corner). */
export function radioPanelLabel(v: RadioView): string {
  const m = v.muted ? ' · MUTED' : '';
  switch (v.state) {
    case 'needs-tap': return 'TAP FOR ATC';
    case 'live': return (v.transmitting === false && v.quietFor != null && v.quietFor >= 60 ? `ATC · QUIET ${Math.floor(v.quietFor / 60)}M` : 'ATC') + m;
    case 'buffering': return 'ATC · BUFFERING' + m;
    case 'connecting': case 'reconnecting': return 'ATC · CONNECTING';
    case 'unavailable':
      return v.reason === 'down' ? `ATC · FEED DOWN${v.retryIn != null ? ` · ${v.retryIn}S` : ''}`
        : v.reason === 'verify' ? 'ATC · VERIFY IN SETTINGS'
          : v.reason === 'offline' ? 'ATC · NO INTERNET'
            : `ATC · RETRY ${v.retryIn ?? ''}S`;
    default: return 'ATC';
  }
}

/** Full sentence for Settings. */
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
