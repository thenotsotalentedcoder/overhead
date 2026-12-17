// One-off probe: can a Cloudflare Worker reach the FR24 endpoints Overhead needs?
// Deploy, open the URL, read the statuses. 200 everywhere = Overhead can run fully on Cloudflare.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const TESTS: Record<string, string> = {
  feed: 'https://data-cloud.flightradar24.com/zones/fcgi/feed.js?bounds=25.6,24.3,66.3,67.8&adsb=1&mlat=1&air=1&gnd=1',
  search: 'https://www.flightradar24.com/v1/search/web/find?query=PK301&limit=3',
  schedule: 'https://api.flightradar24.com/common/v1/airport.json?code=khi&plugin[]=schedule&limit=5',
  metar: 'https://aviationweather.gov/api/data/metar?ids=OPKC&format=json',
};
export default {
  async fetch(): Promise<Response> {
    const out: Record<string, unknown> = {};
    for (const [k, url] of Object.entries(TESTS)) {
      try {
        const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', Referer: 'https://www.flightradar24.com/' } });
        const body = await r.text();
        out[k] = { status: r.status, bytes: body.length };
        // the detail endpoint needs a live flight id; take one from the feed
        if (k === 'feed' && r.ok) {
          const id = Object.keys(JSON.parse(body)).find(x => /^[0-9a-f]{8}$/.test(x));
          if (id) {
            const d = await fetch(`https://data-live.flightradar24.com/clickhandler/?version=1.5&flight=${id}`, { headers: { 'User-Agent': UA, Referer: 'https://www.flightradar24.com/' } });
            out.detail = { status: d.status };
          } else out.detail = { status: 'no aircraft in the box right now' };
        }
      } catch (e) { out[k] = { error: String(e) }; }
    }
    return new Response(JSON.stringify(out, null, 2), { headers: { 'content-type': 'application/json' } });
  },
};
