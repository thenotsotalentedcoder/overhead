# Overhead — Design System

This file is the source of truth for every screen. If a component needs something not defined here, add it here first.

## 0. The test
> Would you leave it running in your living room all day, even when you aren't actively tracking a flight?

With every optional feature off, the airline and route alone must make the screen worth leaving on.

## 1. Principles (and where they come from)

| # | Principle | Source | What it means here |
|---|---|---|---|
| P1 | **Periphery first** | Calm technology (Weiser & Brown; Amber Case) | The screen informs without demanding attention. No alerts, badges, pulsing, sound by default. Changes are slow dissolves. |
| P2 | **Match expectations** | Matthews, Forlizzi & Rohrbach, *Designing Glanceable Peripheral Displays* (UCB/EECS-2006-113) | Use the signs people already know: airline logos, IATA codes, an arrow for "to". |
| P3 | **Abstraction** | same | Show the essence: who, from where, to where. Altitude, speed and maps are opt-in layouts, never on Classic. |
| P4 | **Distinct visuals** | same; "representative image" scored highest of 25 variables | The logo carries recognition. Each line differs from the others in size *and* weight, not by a hair. |
| P5 | **Consistency** | same | The same field is always in the same place, in the same style, in every layout. Missing fields collapse; nothing shifts unexpectedly. |
| P6 | **Read from the sofa** | 10-foot UI guidance (Android TV 5 % safe margin; Smashing "Designing for TV" 2025: start body at 24 px on TV, "when in doubt, go larger"; avoid pure white in dim rooms) | All type scales from the viewport. Smallest text ≥ 2.4 % of screen height at desk distance. Off-white, not #FFF. |
| P7 | **Truthful absence** | Spec §1, §4 | No "N/A", "Unknown", "--", "null". A missing value removes its line. Unavailable schedules are labelled unavailable, never shown as empty. Stale data is never shown as live. |
| P8 | **The product's own artifacts** | Anti-slop research (see §8) | Visual language comes from aviation: airline liveries, airport codes, flight-strip trays, LED boards. Not from web-app templates. |

## 2. Colour

Classic is black with off-white type. Colour comes from the airline's own logo, nothing else.

| Token | Value | Use | Contrast on #000 |
|---|---|---|---|
| `--bg` | `#000000` | canvas (Classic) | — |
| `--ink-1` | `#ECEBE4` | route, primary text | 16.9 : 1 |
| `--ink-2` | `#A6A49B` | title, aircraft line | 8.1 : 1 |
| `--ink-3` | `#6E6C66` | captions, overflow count, credits | 3.9 : 1 (non-essential only) |
| `--rule` | `#26251F` | hairlines in settings only | — |
| `--accent` | theme-dependent | focus ring, active setting | — |

Themes: **Classic** (above), **Airline colours** (canvas = airline primary mixed 14 % into black; ink unchanged), **Midnight** (`#05080F`, cool ink `#E4E9F2`), **Amber** (monochrome `#FFB347` on black, after plasma/LED departure boards), **Custom** (user accent tints canvas 10 % and ink-2).

## 3. Type

One family, chosen for character disambiguation, since registrations and airport codes are strings of look-alike glyphs (`I l 1`, `O 0`, `B 8`, `S 5`):

- **Atkinson Hyperlegible Next** (Braille Institute, OFL, variable 200–800). All UI.
- **Atkinson Hyperlegible Mono**. Numbers in Technical metrics (tabular alignment).
- **Doto** (OFL). Retro LED layout only.

Scale unit `u` = `min(1vh, 0.625vw)` × viewing-distance factor (desk 1, room 1.2, lounge 1.4) × user scale. On a 1280×800 tablet, u = 8 px.

| Role | Size | Weight | Tracking | Notes |
|---|---|---|---|---|
| Route codes | fit-to-width, max 19u | 640 | +0.01em | the largest thing on screen, always |
| Title (airline · flight) | 4.6u | 560 | 0 | flight number in ink-1, airline in ink-2 |
| Cities / anchor wording | 3.4u | 420 | 0 | sits under the codes it belongs to |
| Aircraft | 3.2u | 420 | 0 | ink-2 |
| Status (phase) | 3.0u | 460 | 0 | ink-2, sentence case, no icon |
| Caption | 2.4u | 450 | +0.01em | ink-3 |
| Idle clock | 30u | 300 | −0.02em | tabular figures |

Zero is slashed in both Atkinson faces and has no plain alternate. That is kept on purpose: the slashed zero is aviation and ATC convention, and it separates 0 from O in codes like OPKC and 9P670.

Rules: sentence case everywhere (no all-caps labels, no letter-spaced mono "eyebrows"). Codes are uppercase because they are uppercase.

## 4. Space & layout

- Safe margin: 5 % of width on the sides, 6 % of height top and bottom.
- Spacing steps (in u): 1, 2, 3, 4, 6, 8, 12.
- **Classic landscape:** logo column 34 % | 6u gap | text column. Text column top to bottom: title, route, cities, aircraft, status. Everything is vertically centred as a block.
- **Classic portrait:** logo above, the same stack below, centred left-aligned.
- **Strip tray (TV):** 76 % featured | 24 % tray with up to 4 strips. The tray collapses with one aircraft.

## 5. Logos

1. Vector wordmark (soaring-symbols, dark-background variant). Large: up to 100 % of the logo column × 26u high.
2. Vector icon only: square, up to 30u.
3. Raster FR24 logotype (150 px): never upscaled past 1.25× its intrinsic CSS size. It moves to the title line, so the name gets the room.
4. None: the airline name is promoted to the title in ink-1.

Low-contrast check: raster logos whose opaque pixels average below 18 % luminance are dropped on dark themes (they'd vanish). No white "plates" or stickers.

## 6. Motion

- Flight change: cross-dissolve 700 ms, `cubic-bezier(.2,.7,.2,1)`. Slide is 5u plus fade, 600 ms. Instant is 0.
- Data updates never animate the card or restart rotation. Text values change in place.
- Strip tray: FLIP reorder 500 ms. Insertions fade in, removals fade out.
- No bounce, no spring overshoot, no count-up numbers, no pulsing. Reduced motion makes everything instant.

## 7. Controls

- Hidden during playback. Tap, mouse move or any key reveals a bottom bar for 5 s.
- Settings is a side sheet (bottom sheet in portrait). Edits are a **draft**, and the screen behind previews them live. *Apply* commits; *Cancel* reverts.
- Targets are at least 48 px. Visible focus ring (2 px accent, 3 px offset) for keyboard and D-pad.

## 8. Anti-slop rules (banned on every screen)

Purple/indigo gradients; glassmorphism and blur panels; card grids with drop shadows; bento boxes; pill badges and status chips; pulsing "live" dots; emoji or generic icon-library icons standing in for real marks; mono all-caps eyebrow labels; count-up stats; a big number as decoration; cream + terracotta "editorial" palettes; italic serif display type; fade-up-on-everything; placeholder names or numbers. If data is real, show it plainly; if it is missing, show nothing.
