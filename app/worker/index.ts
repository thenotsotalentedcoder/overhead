// Overhead on Cloudflare. Static files (the app, logos, flags, airport data) are served by Cloudflare directly and
// never reach this code; only /api/* and /ws do. FR24 is reached with fetch(), which it accepts from Cloudflare.
import { search, getRaw } from '../core/fr24';
import { IMG_HOSTS, imageType } from '../core/devices';
import type { Env } from './env';

export { Hub } from './hub';

const hub = (env: Env) => env.HUB.get(env.HUB.idFromName('overhead'));

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const p = url.pathname;

    if (p === '/ws' || p.startsWith('/api/device/')) return hub(env).fetch(req);

    if (p === '/api/config') {
      const lat = Number(env.HOME_LAT), lon = Number(env.HOME_LON);
      const home = env.HOME_LAT && env.HOME_LON && Number.isFinite(lat) && Number.isFinite(lon)
        ? { lat, lon, label: env.HOME_LABEL || 'Home', source: 'default' } : null;
      return Response.json({ home });
    }

    if (p === '/api/health') return Response.json({ ok: true, runtime: 'cloudflare' });

    if (p === '/api/search') {
      const q = (url.searchParams.get('q') ?? '').trim();
      if (q.length < 2) return Response.json([]);
      try { return Response.json(await search(q)); } catch { return Response.json({ error: 'search unavailable' }, { status: 502 }); }
    }

    if (p === '/api/img') {
      let src: URL;
      try { src = new URL(url.searchParams.get('u') ?? ''); } catch { return new Response(null, { status: 400 }); }
      if (src.protocol !== 'https:' || !IMG_HOSTS.has(src.hostname)) return new Response(null, { status: 403 });
      const cache = caches.default;
      const hit = await cache.match(req);
      if (hit) return hit;
      const r = await getRaw(src.href, 10000, true).catch(() => null);
      if (!r || r.status !== 200 || !r.body.length) return new Response(null, { status: 502 });
      const res = new Response(r.body, { headers: { 'Content-Type': imageType(src.pathname), 'Cache-Control': 'public, max-age=604800' } });
      ctx.waitUntil(cache.put(req, res.clone()));
      return res;
    }

    if (p.startsWith('/api/')) return Response.json({ error: 'not found' }, { status: 404 });
    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;
