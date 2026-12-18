// Pixel-art icons drawn on a small grid (crisp at any size, retro by construction). All use currentColor.
type Grid = string[];

function Pixel({ grid, className, title, style }: { grid: Grid; className?: string; title?: string; style?: React.CSSProperties }) {
  const h = grid.length, w = grid[0].length;
  const rects: React.ReactElement[] = [];
  grid.forEach((row, y) => [...row].forEach((ch, x) => { if (ch === '#') rects.push(<rect key={`${x}-${y}`} x={x} y={y} width={1.02} height={1.02} />); }));
  return (
    <svg className={`px-icon ${className ?? ''}`} viewBox={`0 0 ${w} ${h}`} shapeRendering="crispEdges" fill="currentColor" role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true} style={style}>
      {rects}
    </svg>
  );
}

const CLIMB: Grid = ['..#####', '.....##', '....#.#', '...#..#', '..#....', '.#.....', '#......'];
const DESCEND: Grid = ['#......', '.#.....', '..#....', '...#..#', '....#.#', '.....##', '..#####'];
const LEVEL: Grid = ['...#...', '....#..', '#######', '....#..', '...#...'];
const GROUND: Grid = ['.......', '.......', '.......', '.......', '.......', '#######', '#######'];
// Aircraft seen from above, nose to the right.

export type Trend = 'up' | 'down' | 'level' | 'ground';

/** Climb / descent / level / on-ground marker that sits before a status line or an altitude. */
export function TrendIcon({ trend, className }: { trend: Trend; className?: string }) {
  const g = trend === 'up' ? CLIMB : trend === 'down' ? DESCEND : trend === 'level' ? LEVEL : GROUND;
  const label = trend === 'up' ? 'Climbing' : trend === 'down' ? 'Descending' : trend === 'level' ? 'Level' : 'On the ground';
  return <Pixel grid={g} className={`trend trend-${trend} ${className ?? ''}`} title={label} />;
}

/** A small aircraft seen from above (Material Icons "flight", Apache-2.0): tilted up for departures, down for arrivals. */
export function PlaneIcon({ kind, className }: { kind: 'arrival' | 'departure' | 'level'; className?: string }) {
  const r = kind === 'departure' ? 45 : kind === 'arrival' ? 135 : 90;
  return (
    <svg className={`plane plane-${kind} ${className ?? ''}`} viewBox="0 0 24 24" fill="currentColor" role="img" aria-label={kind === 'arrival' ? 'Arrival' : kind === 'departure' ? 'Departure' : 'Aircraft'}>
      <path transform={`rotate(${r} 12 12)`} d="M21 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z" />
    </svg>
  );
}

/** The route arrow, matched to the dot-matrix route lettering. */
export function RouteArrow() {
  return <Pixel grid={['....#....', '.....#...', '......#..', '#########', '......#..', '.....#...', '....#....']} className="route-arrow" />;
}
