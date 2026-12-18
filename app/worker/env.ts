import type { Hub } from './hub';

export interface Env {
  ASSETS: Fetcher;
  HUB: DurableObjectNamespace<Hub>;
  /** Optional: where the screen starts for first-time visitors (plain variables, set in the Cloudflare dashboard). */
  HOME_LAT?: string;
  HOME_LON?: string;
  HOME_LABEL?: string;
  POLL_MS?: string;
  MAX_AREAS?: string;
}
