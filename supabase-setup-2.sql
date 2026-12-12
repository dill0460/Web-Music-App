-- Run this ONCE in Supabase > SQL Editor (it adds the shared song memory and the per-account listening history).
create table if not exists public.yt_cache (
  key text primary key,
  video_id text not null,
  alts jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);
create index if not exists yt_cache_updated on public.yt_cache (updated_at);
alter table public.yt_cache enable row level security;
create policy "songs: read"   on public.yt_cache for select to authenticated using (true);
create policy "songs: add"    on public.yt_cache for insert to authenticated with check (true);
create policy "songs: change" on public.yt_cache for update to authenticated using (true) with check (true);
grant select, insert, update on public.yt_cache to authenticated;

create table if not exists public.seed_radio_history (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.seed_radio_history enable row level security;
create policy "history: read"   on public.seed_radio_history for select to authenticated using (auth.uid() = user_id);
create policy "history: add"    on public.seed_radio_history for insert to authenticated with check (auth.uid() = user_id);
create policy "history: change" on public.seed_radio_history for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "history: delete" on public.seed_radio_history for delete to authenticated using (auth.uid() = user_id);
grant select, insert, update, delete on public.seed_radio_history to authenticated;
