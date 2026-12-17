# Ambient Flight Tracker
## Concept and feature note

> Would you leave it running in your living room all day, even when you aren't actively tracking a flight?

That question is the design test. The FlightWall Mini's appeal comes from how little you need to read. A familiar airline logo and two airport codes tell most of the story. Keep that simplicity on a desk or across a lounge, and let people choose how much more they want to see.

Build a full-screen web app and an Android APK for older tablets and Google TV. Both share the same tracking logic. Each screen gets its own layout and preferences.

## 1. What the viewer sees

**Classic is the default on both devices.** Give one aircraft the whole screen. Pair a large, full-colour airline logo with the airline name and flight number. Make the route the largest text. Set the aircraft type in a smaller line. City names are optional.

An illustrative card would read **flydubai · FZ336**, with **KHI → DXB** at centre stage and **Boeing 737-800** beneath. The route should be legible before the viewer can read the model.

Use a black background, clean white type, generous spacing and restrained airline colours. Fade gently between flights. Keep the clock, controls, borders, scrolling text, maps and technical readouts off the default flight screen. A missing logo gives the airline name more room. Missing fields leave no gaps.

### 10-inch tablet — Desktop companion

Prop an unused tablet on a desk or shelf. In landscape, place the logo beside the route. In portrait, stack the logo above it. A tap brings up controls that disappear again. Offer reduced motion and a lightweight mode for older hardware. Prioritise smooth text and logo rendering over effects.

### 55-inch Google TV — Living room screensaver

Use extra space for larger typography and breathing room. Design for reading from the sofa. The TV remote opens settings, and a QR code pairs a phone for map selection, flight searches and configuration. Keep controls hidden during playback.

### Optional TV layout — Flight strip tray

Borrow the physical flight progress strips once used at air traffic control desks. Give roughly three quarters of the screen to the featured flight. Reserve the right quarter for up to four slim strips showing the next aircraft in rotation.

- Each strip carries a small airline mark, flight identifier and route. Add activity only when available.
- The next strip moves into the main area as the featured flight returns to the queue if still eligible.
- Insert new arrivals by priority and remove departed aircraft smoothly. Collapse the tray when only one aircraft remains.
- Use airline colours or subtle activity accents. Keep status text legible without relying on colour.
- Switching the tray off restores full-screen Classic. Audio works with either layout.

## 2. Choosing flights

| Mode | Behaviour |
| --- | --- |
| Nearby | Drop or drag a pin anywhere on an interactive map, or use the device location. Adjust one circle with a radius slider. Include every detectable aircraft inside it. |
| Airport | Search by name, IATA or ICAO code, such as Karachi, KHI or OPKC. Centre the same adjustable circle on the airport. Keep overflights eligible alongside arrivals, departures and reported ground traffic. |
| Follow | Search by flight number, callsign or registration. A pinned active flight takes precedence beyond the circle. After landing, return to local traffic after a configurable delay or keep it pinned until removed. |

An **anchor airport** changes the wording. With Karachi selected, a Dubai arrival can read “Arriving from Dubai” and the reverse journey “Departing to Dubai”. Keep ordinary route labels for unrelated flights.

Use one active circle. Saved display presets do not introduce simultaneous tracking zones. Exclude polygon drawing, altitude bands and aircraft, airline or speed filters from scope.

### Rotation and priority

- Target a **four-second data refresh**. Set how long each card stays visible independently. Updating data should never restart the rotation.
- Rotate up to **five flights** at a time. When more qualify, cycle additional aircraft into later rounds. Offer a count, a subtle indicator, a short message or no overflow notice.
- Give a pinned flight first priority. Otherwise favour aircraft overhead or approaching the viewer, then takeoffs and landings, other airborne traffic, taxiing aircraft and finally stationary aircraft. Keep ground traffic from filling every slot while a flight passes overhead.
- Offer nearest-first and airport-activity preferences. If the viewer's location is unknown, measure proximity from the selected centre. Label that distance accurately.

## 3. Display settings

Preview changes before applying them. Save presets independently for each device. The display stays simple even when the settings panel offers detailed control.

| Control | Choices |
| --- | --- |
| Layout | Classic, Technical, Journey, Retro LED and TV flight strips |
| Identity | Airline name, flight number, callsign or registration as title. Choose IATA flight number or ICAO callsign. Resize or hide the logo. |
| Route | IATA or ICAO codes, cities, full airport names, countries and anchor-airport wording |
| Aircraft | Full model, abbreviated type code, registration or hidden |
| Metrics | Choose zero to four slots. Select, reorder or hide fields. Keep slots fixed or adapt them to flight activity. |
| Units | Ground speed defaults to knots, altitude to feet and vertical speed to ft/min. Offer configurable units, direction in degrees and distance in km or nautical miles. |
| Timing | Scheduled and actual departure, estimated and actual arrival, delay, time remaining and progress bar when available. Choose 12/24-hour time and device local, airport local or UTC. |
| Rotation | 2, 3, 5, 10, 15, 20, 30 or custom seconds per aircraft. Fade, slide or instant changes. |
| Appearance | Classic black, airline colours, midnight, amber or custom. Font, weight, size, spacing and minimal, standard or detailed density. |
| Viewing | Desk, room or lounge sizing. Landscape or portrait where supported. |
| Screen care | Brightness, scheduled sleep, night dimming, subtle pixel shifting and keep-awake controls where supported |
| Idle | Clock, weather, upcoming arrivals, departures or a combined view. Choose two or three flights. |

**Technical** can show altitude, ground speed, vertical speed and track. Distance, direction and ETA are alternatives. **Journey** emphasises progress, departure time, ETA and time remaining for a followed flight. **Retro LED** uses pixel-style lettering while preserving the Classic hierarchy.

## 4. Optional activity and airport data

When movement data supports it, show a concise flight phase. A departure might progress from on ground to taxiing out, taking off, climbing and cruising. An arrival might progress through descent, approach, final approach, landing, just landed and taxiing in.

Infer phases cautiously from recent position, speed, altitude, vertical rate and runway alignment. Use “On ground” when taxi direction is unclear. Hide the status if there is too little evidence. Adaptive metrics could switch from altitude and climb rate after takeoff to landing time and ground speed after touchdown.

When the circle is quiet, show a clock and optional date. If available, add weather or the next two or three expected airport arrivals or departures, with flight number, city and time. Alternate lists if requested. Return to the live display when an aircraft appears.

Airport schedules, ground coverage, detailed activity, gates, weather and delays are optional. Never present an unavailable schedule as an empty airport. During a data outage, stop presenting stale positions as live, retry automatically and fall back to the clock.

## 5. Karachi live ATC ambience

Treat air traffic control audio like an optional radio in a game. A viewer can switch it on, set a low volume and leave it playing while flights change. Preserve natural pauses between transmissions. The radio covers the airport and may have no connection to the aircraft on screen.

- Launch scope is Karachi only (KHI / OPKC). The proposed source is [LiveATC.net](https://www.liveatc.net/). Confirm an active feed and permission for in-app playback before enabling it.
- Default to off. Provide independent volume, quick mute, sleep scheduling and a choice to continue during the idle clock.
- Offer only verified channels. An optional small waveform can respond to real audio and fade during silence. Identify the actual feed accurately.
- Reconnect quietly after interruptions. If unavailable, keep the display running silently. Never substitute a recording labelled as live.

## 6. What to verify before launch

1. **Karachi coverage.** Compare simultaneous observations against Flightradar24 around KHI. Check overflights, low approaches and ground movement separately. Record missing flights, position age and missing route information.
2. **Data cost and freshness.** Four-second polling amounts to 21,600 requests per continuously active area per day. Verify provider limits, per-aircraft costs and display rights. Test sharing a fetch across devices watching the same area.
3. **Field accuracy.** Check ETA, logos, registration and route availability. Distinguish gate departure from takeoff and gate arrival from touchdown. Label each time according to what the source supplies.
4. **Real screens.** Read the route from a sofa and the tablet from a desk. Test long names, a missing logo, a single aircraft, a busy airport, an offline connection and recovery on an older tablet.
5. **TV behaviour.** Verify whether each target Google TV supports system screensaver integration. Provide full-screen ambient playback in the app independently.
6. **Audio.** Confirm Karachi stream availability, playback permissions and reliable background behaviour. Core tracking can launch without audio, airport schedules or detailed ground activity.

## Reference material

- [FlightWall Mini and Widescreen overview](https://docs.theflightwall.com/flightwall)
- [FlightWall layout and customisation guide](https://docs.theflightwall.com/flightwall/display/layout-and-templates)
- [Flightradar24 API endpoints](https://fr24api.flightradar24.com/docs/endpoints/overview)
- [Flightradar24 API credit model](https://fr24api.flightradar24.com/docs/credit-overview/)

**Final design check** — With every optional feature switched off, the airline and route should still make the screen worth leaving on.