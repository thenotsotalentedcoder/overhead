# Overhead

A full-screen ambient display of the aircraft passing over you, built to the spec in `../Ambient_Flight_Tracker.md`. Private, personal use only.

## Run

```
npm install          # also builds data/ (airports, runways, airline logos)
cp config.example.json config.local.json   # then put your home location in it (never committed)
npm start            # build the web app and serve it on http://127.0.0.1:4180
```

- `npm run serve` serves the existing build without rebuilding.
- `npm run dev` runs the server plus Vite with hot reload on :5173.
- `npm test` runs the tests. `npm run typecheck` type-checks.
- To reach it from the tablet on your Wi-Fi: `set HOST=0.0.0.0` (PowerShell: `$env:HOST='0.0.0.0'`), then `npm run serve`, and open `http://<this-PC's-LAN-IP>:4180`.
- Optional environment variables: `PORT` (default 4180), `POLL_MS` (default 4000).

Keys: `S` settings, `Space` pause rotation, `→` next aircraft, `F` full screen. A tap or mouse move shows the controls.

## Karachi ATC radio

Settings → Karachi ATC plays LiveATC's Karachi feed ("OPKC Gnd/Twr/Radar": Ground 121.6, Radar 125.5, Tower 118.3). It's off by default and **private use only**: LiveATC's terms don't allow its streams in third-party products.

- Your browser plays the stream straight from LiveATC; nothing is relayed through the server. If it won't play, open the feed once in the same browser (https://d.liveatc.net/opkc), or use the "Open LiveATC's own player" button.
- It reconnects quietly (5, 15, 30, then every 60 s), catches up when it drifts more than 20 s behind live, and stops on the sleep timer or when the screen sleeps. It never plays a recording as live.
- Keys: `R` on/off, `M` mute, `[` `]` volume.
- The level meter only appears if the stream lets the page read its audio. If not, there's no meter rather than a fake one.
- Testing without LiveATC: `node scripts/fake-atc.mjs` runs a fake station on :8099. Open `http://127.0.0.1:4180/?atc=http://127.0.0.1:8099/opkc` (only honoured on localhost), or run `node scripts/radio-e2e.cjs`.

## Deploy on Cloudflare (free plan)

Same app, with no PC needed: static files are served free, and one Durable Object polls FR24 while a screen is open. FR24 accepts Cloudflare's network (checked with a probe Worker on 2026-12-18).

In the dashboard, go to **Workers & Pages → Create → Import a repository → overhead** and set:

| Setting | Value |
|---|---|
| Project name | `overhead` (must match `wrangler.jsonc`) |
| Root directory | `app` |
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` |
| Variables (optional) | `HOME_LAT`, `HOME_LON`, `HOME_LABEL`: where first-time visitors start. Without them it starts on Karachi, and anyone can set their own spot in Settings. |

Every push to `main` redeploys. To test the Cloudflare version locally: `npm run cf:dev` (http://127.0.0.1:8787).

**Staying inside the free plan:** static files (the app, logos, flags, airport data) never invoke the Worker. Only `/api/*` and `/ws` do. The tracker polls every 4 s only while a screen is connected, and stops when the last one closes. With a screen open all day that is about 21,600 Durable Object alarms against a 100,000-a-day allowance. The Workers Free plan never bills; over a limit, requests simply fail until 00:00 UTC. To pause it, go to **Settings → Domains & Routes** and turn off `workers.dev`.

## How it works

```
FR24 live feed ──┐   core/: one poll per watched area, every 4 s,      ──WebSocket──► web/ (React)
FR24 flight info ┼─► shared by every screen; phases, priority,           rotation, layouts, settings
FR24 schedule ───┤   geometry, runway direction, quiet-screen data
NOAA METAR ──────┘   run by server/ (PC, curl) or worker/ (Cloudflare, Durable Object alarms)
```

- **Data:** the Flightradar24 public web feed. It's the only free source with Karachi coverage; the community ADS-B networks have no receivers there. Requests go through `curl`, because FR24's bot protection rejects Node's own HTTP client.
- **Times:** checked against recorded trails. FR24's "real departure" is wheels-up and its "real arrival" is touchdown, so the UI labels them *Took off* and *Landed*. Scheduled times are timetable (gate) times. When FR24 hasn't posted a time yet but the server saw the air/ground change, it uses that.
- **Airline:** the flight number decides the marketing airline. FR24's airline field is the operator, so EY296 flown by GetJet reads "Etihad Airways · Operated by GetJet Airlines".
- **Logos:** soaring-symbols vector logos (MIT, served locally, viewBox cropped to the ink). The fallback is FR24's operator logotype, shown small and only if it stays legible on black. With no logo, the name gets the room.
- **Phases:** inferred cautiously from the position history, vertical speed and runway geometry (OurAirports runways). Shown only when the evidence supports it.
- **Absence:** a missing field removes its line. An unavailable schedule says so. With live data gone for 60 s, the screen falls back to the clock with a notice.

## Layout

- `core/`: tracker, FR24 client, phase inference, runway direction, weather, logos. Shared by both runtimes.
- `server/`: the PC runtime (Fastify, curl transport, JSON-file settings).
- `worker/`: the Cloudflare runtime (Worker plus a Durable Object for the live channel and settings).
- `shared/`: types, defaults, geometry.
- `web/`: the display, settings and styles.
- `DESIGN.md`: the design system.
- `tests/`: phase tests on real Karachi trails, plus formatting and data hygiene tests.
- `screens/`: verification screenshots.
