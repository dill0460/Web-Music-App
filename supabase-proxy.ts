// Paste this whole file into Supabase > Edge Functions > (new function named "music"). Turn OFF "Verify JWT".
// It fetches a few free music websites on behalf of Seed Radio, because some phones refuse to reach them directly.
const ALLOW = new Set(['itunes.apple.com', 'musicbrainz.org', 'api.listenbrainz.org', 'labs.api.listenbrainz.org', 'api.setlist.fm']);
const ORIGIN = 'https://dill0460.github.io';

Deno.serve(async (req) => {
  const cors = { 'Access-Control-Allow-Origin': ORIGIN, 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': '*', 'Vary': 'Origin' };
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'GET') return new Response('GET only', { status: 405, headers: cors });
  if (req.headers.get('origin') !== ORIGIN) return new Response('not allowed', { status: 403, headers: cors });
  let target: URL;
  try { target = new URL(new URL(req.url).searchParams.get('u') ?? ''); } catch { return new Response('bad address', { status: 400, headers: cors }); }
  if (target.protocol !== 'https:' || !ALLOW.has(target.hostname)) return new Response('site not allowed', { status: 400, headers: cors });
  const headers: Record<string, string> = { 'User-Agent': 'SeedRadio/1.0 (personal use; https://github.com/dill0460/Web-Music-App)', 'Accept': 'application/json' };
  // setlist.fm needs our key. It lives in Supabase > Edge Functions > Secrets as SETLISTFM_KEY, never in this file.
  if (target.hostname === 'api.setlist.fm') {
    if (target.pathname !== '/rest/1.0/search/setlists') return new Response('not allowed', { status: 400, headers: cors });
    headers['x-api-key'] = Deno.env.get('SETLISTFM_KEY') ?? '';
  }
  const r = await fetch(target.toString(), { headers });
  return new Response(await r.text(), { status: r.status, headers: { ...cors, 'Content-Type': r.headers.get('content-type') ?? 'application/json', 'Cache-Control': 'public, max-age=300' } });
});
