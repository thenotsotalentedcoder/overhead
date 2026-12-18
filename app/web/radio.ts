// Karachi ATC radio. The browser plays LiveATC's Icecast stream directly (never relayed through our server).
// Spec §5: off by default, natural pauses preserved, quiet reconnect, never a recording presented as live.
//
// Connection health is judged by whether audio DATA keeps arriving, not by playback pauses: LiveATC's Karachi feed
// comes from a volunteer's receiver and arrives in uneven bursts, so the browser often pauses briefly while data
// is still flowing. Reconnecting on those pauses (an earlier version did) throws away the buffer and causes gaps.
import { useSyncExternalStore } from 'react';

export const LIVEATC_SOURCE = 'https://d.liveatc.net/opkc';
export const LIVEATC_PLAYER = 'https://www.liveatc.net/hlisten.php?mount=opkc&icao=opkc';
export const FEED_LABEL = 'LiveATC · OPKC Gnd/Twr/Radar';
export const FEED_DETAIL = 'Ground 121.6 · Radar 125.5 · Tower 118.3';

export type RadioState =
  | 'off'
  | 'connecting' // starting up (first bytes can take several seconds)
  | 'live' // connected and playing (may be a quiet channel)
  | 'buffering' // connected, but no new audio data for a few seconds
  | 'reconnecting' // was live, lost it, retrying
  | 'unavailable' // could not reach the feed; retrying
  | 'needs-tap'; // the browser wants a tap before it plays sound

/** Why the feed is unreachable, when we can tell. */
export type RadioReason = 'down' | 'verify' | 'offline' | null;

export type RadioView = {
  state: RadioState;
  reason: RadioReason;
  muted: boolean;
  meter: boolean; // real audio can be read (level meter + waveform available)
  level: number; // 0..1, smoothed; 0 when no meter
  transmitting: boolean | null; // null when unknown (no meter)
  quietFor: number | null; // seconds since the last transmission (meter only)
  retryIn: number | null; // seconds until the next attempt
  sleepAt: number | null; // epoch ms when the sleep timer stops the radio
  behind: number | null; // seconds behind the live edge
  reconnects: number; // reconnections this session (diagnostics)
};

/** Retry schedule after a failure: 5 s, 15 s, 30 s, then every 60 s. */
export const backoffSec = (attempt: number) => [5, 15, 30][attempt] ?? 60;

/** Catch up with the live edge only when far behind (a bursty feed builds up a few seconds of lag normally). */
export const tooFarBehind = (behindSec: number | null, limit = 45) => behindSec != null && behindSec > limit;

/** Is the connection dead? Only when no new data has arrived for `limitMs`. */
export const dataStopped = (lastDataAt: number, now: number, limitMs = 20000) => now - lastDataAt > limitMs;

const START_TIMEOUT_MS = 25000; // first audio can be slow on this feed; give it time before retrying
const BUFFERING_AFTER_MS = 3000; // no new data this long → show "buffering" (but keep waiting)
const TX_THRESHOLD = 0.035; // RMS above this counts as someone transmitting
const TX_HOLD_MS = 450;

export class Radio {
  private audio: HTMLAudioElement | null = null;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private buf: Float32Array<ArrayBuffer> | null = null;
  private wanted = false;
  private everPlayed = false;
  private attempt = 0;
  private retryTimer: number | null = null;
  private retryAt: number | null = null;
  private connectedAt = 0;
  private lastDataAt = 0;
  private lastBufferedEnd = 0;
  private txUntil = 0;
  private lastTxAt = 0;
  private corsMode: 'try' | 'no' = 'try';
  private volume = 0.5;
  private muted = false;
  private sleepAt: number | null = null;
  private listeners = new Set<() => void>();
  private view: RadioView = {
    state: 'off', reason: null, muted: false, meter: false, level: 0, transmitting: null, quietFor: null,
    retryIn: null, sleepAt: null, behind: null, reconnects: 0,
  };

  /** The user turned the radio on/off from outside the app (media keys). The app saves it as a setting. */
  onUserIntent: (on: boolean) => void = () => {};
  /** The sleep timer ran out. The app saves the radio as off. */
  onSleepEnd: () => void = () => {};

  constructor(public source: string) {
    // Every connection tries the waveform path first. Nothing is remembered across connections: an earlier build
    // saved "no waveform" for a day after a single failure, which hid the waveform. Clear that leftover.
    localStorage.removeItem('atc.cors');
    this.corsMode = 'try';
    window.setInterval(() => this.tick(), 250);
    window.addEventListener('online', () => { if (this.wanted && this.view.state !== 'live') { this.attempt = 0; this.corsMode = 'try'; this.connect(); } });
    if ('mediaSession' in navigator) {
      navigator.mediaSession.setActionHandler?.('play', () => this.onUserIntent(true));
      navigator.mediaSession.setActionHandler?.('pause', () => this.onUserIntent(false));
      navigator.mediaSession.setActionHandler?.('stop', () => this.onUserIntent(false));
    }
  }

  // ---------- public ----------
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  getView = () => this.view;

  /** Idempotent: safe to call on every render where the radio should be playing. */
  start() {
    this.wanted = true;
    if (this.audio || this.retryTimer != null) return; // already connecting, playing or waiting to retry
    this.attempt = 0;
    this.connect();
  }

  /** Idempotent. */
  stop() {
    this.wanted = false;
    this.clearRetry();
    this.teardown();
    this.set({ state: 'off', reason: null, level: 0, transmitting: null, quietFor: null, retryIn: null, behind: null });
  }

  /** Connect again straight away (after the person passed LiveATC's check), skipping any back-off wait. */
  retryNow() {
    if (!this.wanted) return;
    this.clearRetry();
    this.teardown();
    this.attempt = 0;
    this.corsMode = 'try';
    this.connect();
  }

  setVolume(v: number) { this.volume = Math.max(0, Math.min(1, v)); this.applyVolume(); }
  setMuted(m: boolean) { this.muted = m; this.applyVolume(); this.set({ muted: m }); }
  isMuted() { return this.muted; }

  /** minutes = 0 clears the timer. */
  setSleep(minutes: number) {
    this.sleepAt = minutes > 0 ? Date.now() + minutes * 60e3 : null;
    this.set({ sleepAt: this.sleepAt });
  }

  /** Called from a tap/click: unlocks audio if the browser blocked autoplay. */
  unlock() {
    if (this.view.state === 'needs-tap' && this.wanted) { this.attempt = 0; this.connect(); }
    void this.ctx?.resume?.();
  }

  /** Fills `out` with the current waveform (−1..1). Returns false when no real audio can be read. */
  readWaveform(out: Float32Array<ArrayBuffer>): boolean {
    if (!this.analyser || this.view.state !== 'live') return false;
    this.analyser.getFloatTimeDomainData(out);
    return true;
  }

  // ---------- internals ----------
  private set(p: Partial<RadioView>) {
    let changed = false;
    for (const k in p) if ((this.view as any)[k] !== (p as any)[k]) { changed = true; break; }
    if (!changed) return;
    this.view = { ...this.view, ...p };
    for (const l of this.listeners) l();
  }

  private applyVolume() { if (this.audio) this.audio.volume = this.muted ? 0 : this.volume; }

  private clearRetry() {
    if (this.retryTimer != null) window.clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.retryAt = null;
  }

  private teardown() {
    const a = this.audio;
    this.audio = null;
    if (a) {
      a.onplaying = a.onerror = a.onended = a.onprogress = null;
      a.pause(); a.removeAttribute('src'); a.load();
    }
    this.analyser = null;
    if (this.ctx) { void this.ctx.close().catch(() => {}); this.ctx = null; }
  }

  private connect() {
    this.clearRetry();
    this.teardown();
    if (!this.wanted) return;
    if (this.everPlayed) this.set({ reconnects: this.view.reconnects + 1 });
    this.set({ state: this.everPlayed ? 'reconnecting' : 'connecting', retryIn: null });

    const a = new Audio();
    const tryMeter = this.corsMode === 'try';
    if (tryMeter) a.crossOrigin = 'anonymous';
    a.preload = 'auto';
    // Cache-buster: always join the live stream, never a stale buffered copy.
    a.src = `${this.source}${this.source.includes('?') ? '&' : '?'}_=${Date.now()}`;
    this.audio = a;
    this.applyVolume();
    this.connectedAt = Date.now();
    this.lastDataAt = Date.now();
    this.lastBufferedEnd = 0;
    let played = false;

    a.onprogress = () => { if (this.audio === a) this.lastDataAt = Date.now(); };
    a.onplaying = () => {
      if (this.audio !== a) return;
      played = true;
      this.everPlayed = true;
      this.attempt = 0;
      this.lastDataAt = Date.now();
      if (tryMeter && !this.analyser) this.attachMeter(a);
      if (!this.lastTxAt) this.lastTxAt = Date.now();
      this.set({ state: 'live', reason: null, meter: !!this.analyser, retryIn: null });
      if ('mediaSession' in navigator && 'MediaMetadata' in window) {
        navigator.mediaSession.metadata = new MediaMetadata({ title: 'Karachi ATC', artist: FEED_LABEL, album: 'Overhead' });
        navigator.mediaSession.playbackState = 'playing';
      }
    };
    a.onerror = () => {
      if (this.audio !== a) return;
      // A cross-origin attempt that never played may only have failed because the stream refuses cross-origin
      // reads: try once more without (no meter). The setting is remembered only if that attempt then plays.
      if (tryMeter && !played) { this.corsMode = 'no'; this.connect(); return; }
      this.fail(!played);
    };
    a.onended = () => { if (this.audio === a) this.fail(false); };

    a.play().catch((e: DOMException) => {
      if (this.audio !== a) return;
      if (e?.name === 'NotAllowedError') this.set({ state: 'needs-tap' });
      // other failures surface through onerror
    });
  }

  private attachMeter(a: HTMLAudioElement) {
    try {
      const Ctx = window.AudioContext ?? (window as any).webkitAudioContext;
      this.ctx = new Ctx();
      const src = this.ctx.createMediaElementSource(a);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.buf = new Float32Array(this.analyser.fftSize);
      src.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
      void this.ctx.resume();
    } catch {
      this.analyser = null;
    }
  }

  /** The connection failed or died: back off and retry. Finds out why when it never played. */
  private fail(neverPlayed: boolean) {
    this.teardown();
    if (!this.wanted) return;
    // The next attempt tries the waveform path again.
    this.corsMode = 'try';
    const wait = backoffSec(this.attempt++);
    this.retryAt = Date.now() + wait * 1000;
    this.set({
      state: this.everPlayed ? 'reconnecting' : 'unavailable', level: 0, retryIn: wait,
      transmitting: this.view.meter ? false : null,
    });
    this.retryTimer = window.setTimeout(() => { this.retryTimer = null; this.connect(); }, wait * 1000);
    if (neverPlayed || !navigator.onLine) void this.diagnose();
  }

  /** Ask the stream server directly what's wrong (LiveATC allows our page to read its responses). */
  private async diagnose() {
    if (!navigator.onLine) { this.set({ reason: 'offline' }); return; }
    const ctrl = new AbortController();
    const t = window.setTimeout(() => ctrl.abort(), 10000);
    try {
      const r = await fetch(`${this.source}${this.source.includes('?') ? '&' : '?'}_=${Date.now()}`, { cache: 'no-store', signal: ctrl.signal });
      const type = r.headers.get('content-type') ?? '';
      ctrl.abort(); // headers are enough; don't download the stream
      if (r.ok && /audio|mpeg|ogg|aac/.test(type)) this.set({ reason: null }); // reachable now; the retry should work
      else if (r.status === 403 || /html/.test(type)) this.set({ reason: 'verify' });
      else this.set({ reason: 'down' });
    } catch (e) {
      // A bot-check page carries no cross-origin permission, so the browser hides it as a network error.
      if (!(e instanceof DOMException && e.name === 'AbortError')) this.set({ reason: navigator.onLine ? 'verify' : 'offline' });
    } finally {
      window.clearTimeout(t);
    }
  }

  private tick() {
    const now = Date.now();
    if (this.sleepAt && now >= this.sleepAt) {
      this.sleepAt = null;
      this.set({ sleepAt: null });
      this.onSleepEnd();
      this.stop();
      return;
    }
    if (this.retryAt) this.set({ retryIn: Math.max(0, Math.ceil((this.retryAt - now) / 1000)) });
    const a = this.audio;
    if (!a) return;

    // Data arriving? The buffered end growing is the most reliable signal across browsers.
    const end = a.buffered.length ? a.buffered.end(a.buffered.length - 1) : 0;
    if (end > this.lastBufferedEnd + 0.01) { this.lastBufferedEnd = end; this.lastDataAt = now; }

    if (this.view.state === 'connecting' || this.view.state === 'reconnecting') {
      if (now - this.connectedAt > START_TIMEOUT_MS) this.fail(!this.everPlayed);
      return;
    }
    if (this.view.state !== 'live' && this.view.state !== 'buffering') return;

    if (dataStopped(this.lastDataAt, now)) { this.fail(false); return; }
    const starving = now - this.lastDataAt > BUFFERING_AFTER_MS && (a.readyState < 3 || end - a.currentTime < 0.3);
    if (starving !== (this.view.state === 'buffering')) this.set({ state: starving ? 'buffering' : 'live' });

    const behind = end ? end - a.currentTime : null;
    if (tooFarBehind(behind)) { this.attempt = 0; this.corsMode = 'try'; this.connect(); return; }

    let level = 0, tx: boolean | null = null;
    if (this.analyser && this.buf) {
      this.analyser.getFloatTimeDomainData(this.buf);
      let sum = 0;
      for (let i = 0; i < this.buf.length; i++) sum += this.buf[i] * this.buf[i];
      const rms = Math.sqrt(sum / this.buf.length);
      if (rms > TX_THRESHOLD) { this.txUntil = now + TX_HOLD_MS; this.lastTxAt = now; }
      tx = now < this.txUntil;
      level = Math.min(1, rms * 6);
      level = this.view.level * 0.6 + level * 0.4;
      if (level < 0.01) level = 0;
    }
    this.set({
      level: +level.toFixed(2), transmitting: tx, behind: behind == null ? null : Math.round(behind),
      quietFor: this.analyser && !tx ? Math.floor((now - this.lastTxAt) / 1000) : null,
    });
  }
}

let radio: Radio | null = null;

/** The app-wide radio. On localhost, ?atc=<url> points it at a test stream (scripts/fake-atc.mjs). */
export function getRadio(): Radio {
  if (!radio) {
    let src = LIVEATC_SOURCE;
    const q = new URLSearchParams(location.search).get('atc');
    if (q && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) src = q;
    radio = new Radio(src);
    (window as any).__radio = radio; // for automated tests
  }
  return radio;
}

export function useRadio(): RadioView {
  const r = getRadio();
  return useSyncExternalStore(r.subscribe, r.getView);
}
