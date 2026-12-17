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

## How it works

```
FR24 live feed ──┐   one poll per watched area, every 4 s, shared by every screen watching it
FR24 flight info ┼─► server/tracker.ts ──WebSocket──► web/ (React)
FR24 schedule ───┤   phases, priority, geometry       rotation, layouts, settings
NOAA METAR ──────┘   server/idle.ts (quiet screen)
```

- **Data:** the Flightradar24 public web feed. It's the only free source with Karachi coverage; the community ADS-B networks have no receivers there. Requests go through `curl`, because FR24's bot protection rejects Node's own HTTP client.
- **Times:** checked against recorded trails. FR24's "real departure" is wheels-up and its "real arrival" is touchdown, so the UI labels them *Took off* and *Landed*. Scheduled times are timetable (gate) times. When FR24 hasn't posted a time yet but the server saw the air/ground change, it uses that.
- **Airline:** the flight number decides the marketing airline. FR24's airline field is the operator, so EY296 flown by GetJet reads "Etihad Airways · Operated by GetJet Airlines".
- **Logos:** soaring-symbols vector logos (MIT, served locally, viewBox cropped to the ink). The fallback is FR24's operator logotype, shown small and only if it stays legible on black. With no logo, the name gets the room.
- **Phases:** inferred cautiously from the position history, vertical speed and runway geometry (OurAirports runways). Shown only when the evidence supports it.
- **Absence:** a missing field removes its line. An unavailable schedule says so. With live data gone for 60 s, the screen falls back to the clock with a notice.

## Layout

- `server/`: tracker, FR24 client, phase inference, weather, logos.
- `shared/`: types, defaults, geometry.
- `web/`: the display, settings and styles.
- `DESIGN.md`: the design system.
- `tests/`: phase tests on real Karachi trails, plus formatting and data hygiene tests.
- `screens/`: verification screenshots.
