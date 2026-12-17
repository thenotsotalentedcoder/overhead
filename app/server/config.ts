// Personal settings that must never be committed (your home location) live in config.local.json or env vars.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Place } from '../shared/types';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'config.local.json');

export function homePlace(): Place | null {
  const env = process.env;
  if (env.HOME_LAT && env.HOME_LON) {
    const lat = Number(env.HOME_LAT), lon = Number(env.HOME_LON);
    if (Number.isFinite(lat) && Number.isFinite(lon)) return { lat, lon, label: env.HOME_LABEL || 'Home', source: 'default' };
  }
  try {
    const c = JSON.parse(fs.readFileSync(file, 'utf8'));
    const { lat, lon, label } = c.home ?? {};
    if (Number.isFinite(lat) && Number.isFinite(lon)) return { lat, lon, label: typeof label === 'string' ? label : 'Home', source: 'default' };
  } catch { /* no local config */ }
  return null;
}
