// Airline identity + logo resolution.
//  1. soaring-symbols vector logos (MIT, bundled locally) — preferred, crisp at any size.
//  2. FR24 operator logotype PNG (150 px wide) — fallback, proxied + cached; client only renders it small.
//  2. Flyt Wingsuit vector logos (~3,000 airlines incl. regional and cargo carriers), loaded from jsDelivr.
//  3. FR24 operator logotype PNG (150 px wide) — fallback, proxied + cached; client only renders it small.
//  4. none — the UI gives the airline name more room.
import { AIRLINE_LOGOS } from './geodata';
import wingsuitJson from '../data/wingsuit.json';

type Wing = { s: string; n: string; iata: string | null; icon: 0 | 1; full: 0 | 1 };
const WING = wingsuitJson as unknown as { v: string; airlines: Record<string, Wing> };
const wingUrl = (pkg: 'symbol' | 'logo', slug: string) =>
  `https://cdn.jsdelivr.net/npm/flyt-wingsuit-${pkg}@${WING.v}/logos/${pkg === 'symbol' ? 'symbol' : 'full'}/${slug}.svg`;
import { getJson, proxiedImage } from './fr24';
import type { Airline, LogoRef } from '../shared/types';

// FR24 operator lookups (for airlines without a vector logo), kept in memory. A runtime may persist them:
// the PC server writes a file, the Worker keeps them in Durable Object storage.
export type Op = { name: string | null; iata: string | null; logo: string | null; checked: number };
export const ops: Record<string, Op> = {};
const pending = new Set<string>();
let onChange: (all: Record<string, Op>) => void = () => {};
export const persistOperators = (load: Record<string, Op> | null, save: (all: Record<string, Op>) => void) => {
  if (load) Object.assign(ops, load);
  onChange = save;
};
const save = () => onChange(ops);

async function lookupOperator(icao: string) {
  if (pending.has(icao)) return;
  pending.add(icao);
  try {
    const d: any = await getJson(`https://www.flightradar24.com/v1/search/web/find?query=${encodeURIComponent(icao)}&limit=5`);
    const hit = (d?.results ?? []).find((r: any) => r.type === 'operator' && r.id === icao);
    ops[icao] = {
      name: hit?.name ?? null,
      iata: hit?.detail?.iata ?? null,
      // FR24 sometimes stores the logo as "s3:<id>.png" instead of a URL; both point at the same logotype file.
      logo: typeof hit?.detail?.logo === 'string'
        ? hit.detail.logo.startsWith('s3:') ? `https://cdn.flightradar24.com/assets/airlines/logotypes/${hit.detail.logo.slice(3)}` : hit.detail.logo
        : null,
      checked: Date.now(),
    };
    save();
  } catch {
    /* retry on a later request */
  } finally {
    pending.delete(icao);
  }
}

export function resolveAirline(icao: string | null, name: string | null, iata: string | null): Airline | null {
  if (!icao && !name) return null;
  const ss = icao ? AIRLINE_LOGOS[icao] : undefined;
  const wg = icao ? WING.airlines[icao] : undefined;
  let logo: LogoRef | null = null;
  // The full-colour logo (the display lifts very dark parts so they read on black); the dark-background
  // variant only when there is no colour one. A symbol mark from either set, curated set first.
  const base = ss ? `/static/airlines/${ss.slug}` : '';
  const ssWord = ss ? (ss.logo ? `${base}/logo.svg` : ss.logoDark ? `${base}/logo-dark.svg` : null) : null;
  const ssIcon = ss ? (ss.icon ? `${base}/icon.svg` : ss.iconDark ? `${base}/icon-dark.svg` : null) : null;
  const wgWord = wg?.full ? wingUrl('logo', wg.s) : null;
  const wgIcon = wg?.icon ? wingUrl('symbol', wg.s) : null;
  const word = ssWord ?? wgWord, icon = ssIcon ?? wgIcon;
  if (word || icon) {
    logo = { kind: 'vector', url: (word ?? icon)!, shape: word ? 'wordmark' : 'icon', iconUrl: icon };
  } else if (icao) {
    const op = ops[icao];
    if (!op || Date.now() - op.checked > 30 * 86400e3) void lookupOperator(icao);
    const src = op?.logo?.startsWith('s3:') ? `https://cdn.flightradar24.com/assets/airlines/logotypes/${op.logo.slice(3)}` : op?.logo;
    if (src) logo = { kind: 'raster', url: proxiedImage(src), shape: 'wordmark', iconUrl: null };
  }
  return {
    icao,
    iata: iata ?? ss?.iata ?? wg?.iata ?? (icao ? ops[icao]?.iata ?? null : null),
    // Curated brand name first; FR24 names can carry livery notes, e.g. "Qatar Airways (25 Years of Excellence Sticker)".
    name: ss?.name ?? cleanName(name) ?? wg?.n ?? (icao ? cleanName(ops[icao]?.name ?? null) : null),
    color: ss?.color ?? null,
    logo,
  };
}

/**
 * FR24 sometimes leaves the airline code out (seen for a parked Thai 787: empty in the feed, null in the details),
 * which would leave the flight without a logo. ICAO callsigns start with the airline's code (THA342 -> THA), and
 * the flight number with its IATA code (TG342 -> TG): use them, but only for codes we know are airlines.
 */
export function inferAirlineIcao(callsign: string | null, flightNumber: string | null): string | null {
  const c = callsign?.match(/^([A-Z]{3})\d/)?.[1];
  if (c && (AIRLINE_LOGOS[c] || WING.airlines[c])) return c;
  const i = flightNumber?.match(/^([A-Z0-9]{2})\d/)?.[1];
  if (i) return byIata.get(i) ?? PK_IATA[i] ?? wingByIata.get(i) ?? null;
  return null;
}

export const cleanName = (n: string | null) => (n ? n.replace(/\s*\([^)]*\)\s*$/g, '').trim() || null : null);

// IATA designator -> ICAO for marketed-vs-operating resolution (curated set only, to avoid ambiguous designators).
const byIata = new Map<string, string>();
for (const [icao, a] of Object.entries(AIRLINE_LOGOS)) if (a.iata && !byIata.has(a.iata)) byIata.set(a.iata, icao);
const PK_IATA: Record<string, string> = { PK: 'PIA', PA: 'ABQ', '9P': 'FJL', PF: 'SIF', ER: 'SEP' };
// IATA -> ICAO from the second logo set, only where one airline uses the IATA code (designators get reused)
const wingByIata = (() => {
  const seen = new Map<string, string | null>();
  for (const [icao, w] of Object.entries(WING.airlines)) if (w.iata) seen.set(w.iata, seen.has(w.iata) && seen.get(w.iata) !== icao ? null : icao);
  return new Map([...seen].filter(([, v]) => v) as [string, string][]);
})();

/**
 * The flight number belongs to the marketing airline; FR24's airline field is the operator.
 * EY296 operated by GetJet -> airline Etihad, "Operated by GetJet Airlines".
 */
export function airlineForFlight(flightNumber: string | null, op: { icao: string | null; name: string | null; iata: string | null } | null): { airline: Airline | null; operatedBy: string | null } {
  // FR24 labels privately owned aircraft "Private owner" / "Private". That is not an airline: show none,
  // so the card titles itself by callsign or registration instead.
  if (op && !op.icao && /^private( owner)?$/i.test((op.name ?? '').trim())) op = null;
  const operator = op ? resolveAirline(op.icao, op.name, op.iata) : null;
  const prefix = flightNumber?.match(/^([A-Z0-9]{2})\d/)?.[1] ?? null;
  if (prefix && operator && operator.iata && prefix !== operator.iata) {
    const mIcao = byIata.get(prefix) ?? PK_IATA[prefix];
    if (mIcao && mIcao !== operator.icao) {
      const marketed = resolveAirline(mIcao, null, prefix);
      if (marketed?.name) return { airline: marketed, operatedBy: operator.name };
    }
  }
  return { airline: operator, operatedBy: null };
}
