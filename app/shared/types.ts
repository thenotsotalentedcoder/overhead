// Shared contract between the tracker server and the display client.
// Every optional field is genuinely optional at the source: the UI must close up around it, never print a placeholder.

export type LatLon = { lat: number; lon: number };

export type AirportRef = {
  iata: string | null;
  icao: string | null;
  name: string | null;
  city: string | null;
  country: string | null;
  cc: string | null; // ISO 3166-1 alpha-2, lowercase
  lat: number | null;
  lon: number | null;
  tz: string | null; // IANA, e.g. Asia/Karachi
};

export type LogoRef = {
  /** vector = soaring-symbols SVG; raster = FR24 logotype PNG (150px wide, only used small) */
  kind: 'vector' | 'raster';
  url: string; // for dark backgrounds
  /** horizontal wordmark vs square icon */
  shape: 'wordmark' | 'icon';
  iconUrl: string | null;
};

export type Airline = {
  icao: string | null;
  iata: string | null;
  name: string | null;
  color: string | null;
  logo: LogoRef | null;
};

export type PhaseCode =
  | 'parked' | 'on-ground' | 'taxi-out' | 'taking-off' | 'climbing' | 'cruising'
  | 'descending' | 'approach' | 'final' | 'landing' | 'just-landed' | 'taxi-in';

export type Phase = { code: PhaseCode; label: string; runway: string | null };

export type Times = {
  /** All epoch seconds. Semantics verified against FR24 trails:
   *  takeoff = wheels-up (first airborne trail point), touchdown = landing.
   *  scheduled = timetable (gate) times. eta = estimated touchdown. */
  scheduledDeparture: number | null;
  scheduledArrival: number | null;
  takeoff: number | null;
  touchdown: number | null;
  estimatedDeparture: number | null;
  eta: number | null;
};

export type ViewerGeom = {
  /** what the distance is measured from: the viewer's own location, or the circle centre */
  from: 'viewer' | 'centre';
  fromLabel: string;
  distKm: number;
  bearing: number; // from observer to aircraft, degrees true
  elevation: number; // degrees above horizon, earth-curvature corrected
  approaching: boolean;
  closestKm: number | null; // predicted closest approach within the look-ahead window
  closestInSec: number | null;
};

export type Flight = {
  id: string; // FR24 flight id
  hex: string | null;
  reg: string | null;
  typeCode: string | null;
  model: string | null;
  callsign: string | null;
  flightNumber: string | null; // IATA style, e.g. FZ336
  airline: Airline | null;
  operatedBy: string | null; // only when it differs from the marketed airline
  origin: AirportRef | null;
  destination: AirportRef | null;
  pos: {
    lat: number; lon: number;
    alt: number; // ft, barometric (1013.25 hPa) as reported; FR24 floors it at 0
    altAmsl: number | null; // ft above sea level, corrected with the local QNH; null when no QNH is known
    aglFt: number | null; // ft above the nearest airfield within 20 km (QNH-corrected when known); null elsewhere
    gs: number; // kt
    track: number; // deg
    vs: number | null; // ft/min, fitted over the last ~30 s (see core/kinematics)
    onGround: boolean;
    ts: number; // epoch s of the position report
    source: string | null; // e.g. ADS-B / MLAT
  };
  geom: ViewerGeom;
  phase: Phase | null;
  times: Times | null;
  photo: { url: string; by: string | null; link: string | null } | null;
  pinned: boolean;
  rank: number; // priority bucket, lower is more important
  rankReason: string;
};

export type FeedStatus = {
  state: 'live' | 'delayed' | 'outage' | 'starting';
  lastSuccess: number | null; // epoch ms
  lastAttempt: number | null;
  error: string | null;
  pollMs: number;
};

export type Snapshot = {
  type: 'snapshot';
  areaKey: string;
  serverTime: number; // epoch ms
  status: FeedStatus;
  flights: Flight[]; // eligible flights, already in priority order
  totalInCircle: number;
};

export type ScheduleItem = {
  flightNumber: string | null;
  airline: Airline | null;
  other: AirportRef | null; // origin for arrivals, destination for departures
  scheduled: number | null;
  estimated: number | null;
  actual: number | null;
  status: string | null; // FR24 status text, e.g. "Estimated 23:05"
};

export type Weather = {
  station: string;
  raw: string;
  observed: number | null; // epoch s
  tempC: number | null;
  dewC: number | null;
  windDir: number | null; // null when variable
  windKt: number | null;
  gustKt: number | null;
  visibilityM: number | null;
  condition: string | null; // decoded human phrase e.g. "Haze"
  sky: string | null; // e.g. "No significant cloud"
  qnhHpa: number | null; // altimeter setting (local sea-level pressure), hPa; corrects barometric altitudes
};

export type RunwayFlow = { runway: string; towards: string; sightings: number; lastSeen: number };

export type IdleInfo = {
  type: 'idle';
  airport: AirportRef | null;
  flow: RunwayFlow | null; // observed operating direction; null when unclear
  arrivals: ScheduleItem[] | null; // null = unavailable (never present as an empty airport)
  departures: ScheduleItem[] | null;
  weather: Weather | null;
  fetchedAt: number;
};

// ---------------- Settings ----------------

export type Place = { lat: number; lon: number; label: string; source: 'pin' | 'device' | 'airport' | 'default' };

export type FollowPin = { query: string; kind: 'flight' | 'callsign' | 'reg'; label: string; addedAt: number };

export type TrackingSettings = {
  mode: 'nearby' | 'airport';
  centre: Place;
  radiusKm: number;
  viewer: Place | null; // where the viewer is (for "from you" distances)
  airport: AirportRef | null; // airport mode centre
  anchor: AirportRef | null; // anchor wording
  pins: FollowPin[];
  afterLanding: { mode: 'return' | 'keep'; delayMin: number };
  earlyWarning: boolean; // also show aircraft predicted to enter the circle within ~2 minutes
  preference: 'priority' | 'nearest' | 'airport-activity';
};

export type MetricKey = 'altitude' | 'speed' | 'vspeed' | 'track' | 'distance' | 'direction' | 'eta' | 'remaining' | 'elevation';

export type DisplaySettings = {
  layout: 'classic' | 'technical' | 'journey' | 'board';
  title: 'airline' | 'flight' | 'callsign' | 'reg';
  flightId: 'iata' | 'icao';
  logo: 'large' | 'medium' | 'small' | 'hidden';
  route: { codes: 'iata' | 'icao'; cities: boolean; airportNames: boolean; countries: boolean; anchorWording: boolean; flags: boolean };
  aircraft: 'model' | 'code' | 'reg' | 'hidden';
  metrics: { slots: MetricKey[]; adaptive: boolean };
  units: { speed: 'kt' | 'kmh' | 'mph'; altitude: 'ft' | 'm'; vspeed: 'fpm' | 'ms'; distance: 'km' | 'nm' | 'mi'; direction: 'cardinal' | 'degrees' };
  timing: { show: boolean; progress: boolean; clock: '24' | '12'; zone: 'device' | 'airport' | 'utc' };
  rotation: { seconds: number; transition: 'fade' | 'slide' | 'instant'; overflow: 'count' | 'indicator' | 'message' | 'none'; max: number };
  appearance: {
    theme: 'amber' | 'white' | 'green' | 'red' | 'colour'; // lettering colour; 'colour' = warm white with airline colour accents
    logoStyle: 'colour' | 'theme'; // logos in their own colours, or drawn in the display colour
    pixelLogos: boolean; // logos as crisp pixel art (retro) or smooth
    density: 'minimal' | 'standard' | 'detailed'; // how much information
  };
  viewing: { distance: 'desk' | 'room' | 'lounge'; orientation: 'auto' | 'landscape' | 'portrait' };
  screen: {
    brightness: number; // 0.2..1
    sleep: { on: boolean; from: string; to: string };
    nightDim: { on: boolean; from: string; to: string; level: number };
    pixelShift: boolean;
    keepAwake: boolean;
  };
  idle: { content: 'clock' | 'weather' | 'arrivals' | 'departures' | 'combined'; count: 2 | 3; date: boolean; alternate: boolean };
  motion: { reduced: boolean; lightweight: boolean };
  status: boolean; // show flight phase line
  audio: {
    on: boolean;
    volume: number; // 0..1
    keepOnIdle: boolean; // keep playing on the quiet (clock) screen
    sleepMin: number; // 0 = no sleep timer; else stop after this many minutes
    indicator: boolean; // small "ATC" mark on screen while playing
    nightQuieter: boolean; // halve the volume during night dimming
  };
};

export type Settings = { v: 1; tracking: TrackingSettings; display: DisplaySettings };

export type Preset = { name: string; settings: Settings; savedAt: number };
