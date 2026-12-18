// Karachi ATC radio. The browser plays LiveATC's Icecast stream directly (never relayed through our server).
// Spec §5: off by default, natural pauses preserved, quiet reconnect, never a recording presented as live.
import { useSyncExternalStore } from 'react';

export const LIVEATC_SOURCE = 'https://d.liveatc.net/opkc';
export const LIVEATC_PLAYER = 'https://www.liveatc.net/hlisten.php?mount=opkc&icao=opkc';
export const FEED_LABEL = 'LiveATC · OPKC Gnd/Twr/Radar';
export const FEED_DETAIL = 'Ground 121.6 · Radar 125.5 · Tower 118.3';

export type RadioState =
  | 'off'
  | 'connecting'
  | 'live'
  | 'reconnecting' // was live, dropped, retrying
  | 'unavailable' // could not reach the feed; retrying
  | 'needs-tap'; // the browser wants a tap before it plays sound

export type RadioView = {
  state: RadioState;
  meter: boolean; // a real level meter is available (the stream allowed our page to read it)
  level: number; // 0..1, smoothed; 0 when no meter
  transmitting: boolean | null; // null when unknown (no meter)
  retryIn: number | null; // seconds until the next attempt
  sleepAt: number | null; // epoch ms when the sleep timer stops the radio
  behind: number | null; // seconds behind the live edge
};

/** Retry schedule after a failure: 5 s, 15 s, 30 s, then every 60 s. */
export const backoffSec = (attempt: number) => [5, 15, 30][attempt] ?? 60;

/** Should we reconnect to catch up with the live edge? (Icecast buffers drift behind over time.) */
export const tooFarBehind = (behindSec: number | null, limit = 20) => behindSec != null && behindSec > limit;

const STALL_MS = 12000; // no progress for this long while playing → reconnect
const WAITING_MS = 4000; // the browser says it ran out of data for this long → reconnect (a dropped stream)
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
  private lastProgress = { t: 0, at: 0 };
  private waitingSince: number | null = null;
  private txUntil = 0;
  private corsMode: 'try' | 'no';
  private volume = 0.5;
  private muted = false;
  private sleepAt: number | null = null;
  private listeners = new Set<() => void>();
  private view: RadioView = { state: 'off', meter: false, level: 0, transmitting: null, retryIn: null, sleepAt: null, behind: null };
  onSleepEnd: () => void = () => {};

  constructor(public source: string) {
    // Remember for a day if this stream refuses cross-origin reads, so we don't retry the meter path every time.
    const c = localStorage.getItem('atc.cors');
    this.corsMode = c && Date.now() - Number(c) < 86400e3 ? 'no' : 'try';
    window.setInterval(() => this.tick(), 250);
    if ('mediaSession' in navigator) {
      navigator.mediaSession.setActionHandler?.('play', () => this.start());
      navigator.mediaSession.setActionHandler?.('pause', () => this.stop());
      navigator.mediaSession.setActionHandler?.('stop', () => this.stop());
    }
  }

  // ---------- public ----------
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  getView = () => this.view;

  start() {
    this.wanted = true;
    if (this.audio && !this.audio.paused) return;
    this.attempt = 0;
    this.connect();
  }

  stop() {
    this.wanted = false;
    this.clearRetry();
    this.teardown();
    this.set({ state: 'off', level: 0, transmitting: null, retryIn: null, behind: null });
  }

  setVolume(v: number) { this.volume = Math.max(0, Math.min(1, v)); this.applyVolume(); }
  setMuted(m: boolean) { this.muted = m; this.applyVolume(); }
  isMuted() { return this.muted; }

  /** minutes = 0 clears the timer. */
  setSleep(minutes: number) {
    this.sleepAt = minutes > 0 ? Date.now() + minutes * 60e3 : null;
    this.set({ sleepAt: this.sleepAt });
  }

  /** Called from a tap/click: unlocks audio if the browser blocked autoplay. */
  unlock() {
    if (this.view.state === 'needs-tap' && this.wanted) this.connect();
    void this.ctx?.resume?.();
  }

  // ---------- internals ----------
  private set(p: Partial<RadioView>) {
    const next = { ...this.view, ...p };
    if (JSON.stringify(next) === JSON.stringify(this.view)) return;
    this.view = next;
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
    if (a) { a.onplaying = a.onerror = a.onended = a.onwaiting = null; a.pause(); a.removeAttribute('src'); a.load(); }
    this.waitingSince = null;
    this.analyser = null;
    if (this.ctx) { void this.ctx.close().catch(() => {}); this.ctx = null; }
  }

  private connect() {
    this.clearRetry();
    this.teardown();
    if (!this.wanted) return;
    this.set({ state: this.everPlayed ? 'reconnecting' : 'connecting', retryIn: null });

    const a = new Audio();
    const tryMeter = this.corsMode === 'try';
    if (tryMeter) a.crossOrigin = 'anonymous';
    a.preload = 'none';
    // Cache-buster: always join the live stream, never a stale buffered copy.
    a.src = `${this.source}${this.source.includes('?') ? '&' : '?'}_=${Date.now()}`;
    this.audio = a;
    this.applyVolume();
    let played = false;

    a.onwaiting = () => { if (this.audio === a) this.waitingSince = Date.now(); };
    a.onplaying = () => {
      this.waitingSince = null;
      played = true;
      this.everPlayed = true;
      this.attempt = 0;
      this.lastProgress = { t: a.currentTime, at: Date.now() };
      if (tryMeter && !this.analyser) this.attachMeter(a);
      this.set({ state: 'live', meter: !!this.analyser, retryIn: null });
      if ('mediaSession' in navigator && 'MediaMetadata' in window) {
        navigator.mediaSession.metadata = new MediaMetadata({ title: 'Karachi ATC', artist: FEED_LABEL, album: 'Overhead' });
      }
    };
    a.onerror = () => {
      if (this.audio !== a) return;
      // A cross-origin attempt can fail only because the stream doesn't allow it: retry at once without the meter.
      if (tryMeter && !played) {
        this.corsMode = 'no';
        localStorage.setItem('atc.cors', String(Date.now()));
        this.connect();
        return;
      }
      this.scheduleRetry();
    };
    a.onended = () => { if (this.audio === a) this.scheduleRetry(); };

    a.play().catch((e: DOMException) => {
      if (this.audio !== a) return;
      if (e?.name === 'NotAllowedError') { this.set({ state: 'needs-tap' }); return; }
      // other failures surface through onerror
    });
  }

  private attachMeter(a: HTMLAudioElement) {
    try {
      const Ctx = window.AudioContext ?? (window as any).webkitAudioContext;
      this.ctx = new Ctx();
      const src = this.ctx.createMediaElementSource(a);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.buf = new Float32Array(this.analyser.fftSize);
      src.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
      void this.ctx.resume();
    } catch {
      this.analyser = null;
    }
  }

  private scheduleRetry() {
    this.teardown();
    if (!this.wanted) return;
    const wait = backoffSec(this.attempt++);
    this.retryAt = Date.now() + wait * 1000;
    this.set({ state: this.everPlayed ? 'reconnecting' : 'unavailable', level: 0, transmitting: this.view.meter ? false : null, retryIn: wait });
    this.retryTimer = window.setTimeout(() => this.connect(), wait * 1000);
  }

  private tick() {
    const now = Date.now();
    if (this.sleepAt && now >= this.sleepAt) {
      this.sleepAt = null;
      this.set({ sleepAt: null });
      this.stop();
      this.onSleepEnd();
      return;
    }
    if (this.retryAt) this.set({ retryIn: Math.max(0, Math.ceil((this.retryAt - now) / 1000)) });
    const a = this.audio;
    if (!a || this.view.state !== 'live') return;

    // Ran dry (the stream connection dropped): reconnect quickly; a real outage then falls into the backoff.
    if (this.waitingSince && now - this.waitingSince > WAITING_MS) { this.scheduleRetryNow(); return; }
    // Stalled: no progress for a while → reconnect.
    if (a.currentTime !== this.lastProgress.t) this.lastProgress = { t: a.currentTime, at: now };
    else if (now - this.lastProgress.at > STALL_MS) { this.scheduleRetryNow(); return; }

    // Drifted behind the live edge → reconnect to catch up.
    const behind = a.buffered.length ? a.buffered.end(a.buffered.length - 1) - a.currentTime : null;
    if (tooFarBehind(behind)) { this.connect(); return; }

    let level = 0, tx: boolean | null = null;
    if (this.analyser && this.buf) {
      this.analyser.getFloatTimeDomainData(this.buf);
      let sum = 0;
      for (let i = 0; i < this.buf.length; i++) sum += this.buf[i] * this.buf[i];
      const rms = Math.sqrt(sum / this.buf.length);
      if (rms > TX_THRESHOLD) this.txUntil = now + TX_HOLD_MS;
      tx = now < this.txUntil;
      level = Math.min(1, rms * 6);
      level = this.view.level * 0.6 + level * 0.4;
      if (level < 0.01) level = 0;
    }
    this.set({ level: +level.toFixed(2), transmitting: tx, behind: behind == null ? null : Math.round(behind) });
  }

  private scheduleRetryNow() { this.attempt = 0; this.connect(); }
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
