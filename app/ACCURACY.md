# What the display claims, and when

Every sentence and number on the screen is a claim about a real aircraft. Each one below has a source, the
conditions under which it is shown, and what is shown instead when they do not hold. Nothing is guessed: an
uncertain claim is left out, not softened.

Checked by `tests/replay.test.ts` (real FR24 tracks from Karachi, Dubai, Heathrow, Denver and en-route traffic,
replayed through the real tracker the way the live feed delivers them) and `tests/synthetic.test.ts` (generated
edge cases: holding turns, a go-around, stale data, position jumps, high pressure, the maths against brute force).

## The raw data, and what is done to it first (`core/kinematics.ts`, `core/phase.ts`)

| FR24 gives | What it really is | Cleaned to |
|---|---|---|
| altitude | barometric, referenced to 1013.25 hPa; floored at 0, 25 ft steps | corrected with the local QNH (nearest airport's METAR, refreshed every 20 min) below 10,000 ft; `0` = on the ground or below the floor, never a height |
| "on ground" flag | set a few seconds after touchdown | also on the ground: at the 0 ft floor and slower than 60 kt anywhere, or under 200 kt on or right next to a runway |
| vertical rate | one noisy value, sometimes missing or 0 | least-squares fit over the last ~30 s of positions |
| track, speed | single samples, MLAT can be noisy | turn rate, track spread, acceleration and speed consistency over ~30 s; position jumps detected |
| position | 5-15 s old on arrival | a steady aircraft is moved on to "now" along its track; a turning or changing one is not |

## Phase (`core/phase.ts` judges a moment, `core/phaseState.ts` decides what is shown)

- Legal order only: once landed, never "on final" again unless it climbs away first (shown as "Going around").
- A new phase must hold for 2 positions, 6 s apart; runway events (take-off roll, landing roll) apply at once.
- When evidence thins out, an airborne phase is kept up to 45 s, never across an air/ground change.
- On the ground: on-ground phases only. In the air: airborne phases only (`core/sanity.ts`).
- "Climbing" is dropped if the fitted rate is below −300 ft/min; descending / approach / final if above +500.

## Statements (`web/format.ts`)

| Claim | Shown only when | Otherwise |
|---|---|---|
| Taking off / final / landing / just landed | that is the phase | (this wins over everything below) |
| "Overhead now · altitude · look X" | airborne, at least 30° above the viewer's horizon (QNH altitude, position moved on to now, Earth curvature) | the phase |
| "Nearest in N min" / "Near you in N min" | airborne, steady path (≥ 12 s of history, turn ≤ 0.6°/s, track within 12°, speed change ≤ 0.8 kt/s, speeds consistent, no jump, position ≤ 20 s old), not on a runway phase, not in airport arrival/departure airspace (arrivals below FL200 within 120 km of their destination, departures below FL150 within 80 km of their origin), nearest point within 4 minutes | the phase ("On approach to Karachi") |
| "Passing now" | as above, nearest point under 45 s away | |
| "In from the X" | as above, predicted to enter the circle within 2 minutes | |

## Numbers

| Number | Rule |
|---|---|
| Altitude, 10,000 ft and up | barometric as reported: a flight level (FL370 reads "37,000 ft") |
| Altitude, below | QNH-corrected; without a QNH: "About …", rounded to 100 ft |
| Altitude, near the ground | under 100 ft above the airfield (QNH-corrected), or at the 0 ft floor: "Near the ground"; with a high QNH the floor is an upper bound: "Below 600 ft" |
| Vertical rate | the fitted rate |
| To landing | only while the estimate is more than 30 s ahead |
| Times | no take-off or touchdown in the future, none in the wrong order; an ETA more than 5 min in the past is dropped |

## Known limits (no data fixes these)

- Positions are a few seconds old; "now" means as of the latest report, moved on only for steady aircraft.
- Without a METAR nearby, altitudes below 10,000 ft stay barometric and are marked "About".
- Temperature is not corrected (a few % of height above the airfield on very hot or cold days).
- Airports without runway data in OurAirports: no runway phases, only climbing / descending / on the ground.
