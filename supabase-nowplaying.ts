// Paste this whole file into Supabase > Edge Functions > (new function named "nowplaying"). Turn OFF "Verify JWT".
// A Siri Shortcut opens  .../functions/v1/nowplaying?t=YOUR_SECRET  and reads out the answer. The secret is made in Seed Radio (Settings > Advanced > Ask Siri what is playing).
import { createClient } from 'npm:@supabase/supabase-js@2';

const say = (s: string) => new Response(s, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' } });
  const t = new URL(req.url).searchParams.get('t') ?? '';
  if (t.length < 24) return say('Seed Radio is not set up for Siri yet.');
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data } = await sb.from('seed_radio_now').select('data, updated_at').eq('np_token', t).maybeSingle();
  const song = data?.data?.song;
  if (!song) return say('Nothing is playing on Seed Radio right now.');
  const from = data?.data?.list?.name ? ' from ' + data.data.list.name : '';
  const hours = (Date.now() - new Date(data.updated_at).getTime()) / 3600000;
  return say((hours > 3 ? 'The last song was ' : 'Now playing ') + song.title + ' by ' + song.artist + from + '.');
});
