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

// Aircraft from above, nose right, drawn on the pixel grid (crisp at small sizes, where a tilted shape blurs).
const PLANE: Grid = [
  '.....#.....',
  '.....##....',
  '.....###...',
  '#....####..',
  '###########',
  '#....####..',
  '.....###...',
  '.....##....',
  '.....#.....',
];

/** A small aircraft with the climb (departures) or descent (arrivals) arrow after it. */
export function PlaneIcon({ kind, className }: { kind: 'arrival' | 'departure' | 'level'; className?: string }) {
  return (
    <span className={`plane plane-${kind} ${className ?? ''}`} role="img" aria-label={kind === 'arrival' ? 'Arrivals' : kind === 'departure' ? 'Departures' : 'Aircraft'}>
      <Pixel grid={PLANE} />
      {kind !== 'level' && <Pixel grid={kind === 'departure' ? CLIMB : DESCEND} />}
    </span>
  );
}

/** The route arrow, matched to the dot-matrix route lettering. */
export function RouteArrow() {
  return <Pixel grid={['....#....', '.....#...', '......#..', '#########', '......#..', '.....#...', '....#....']} className="route-arrow" />;
}
