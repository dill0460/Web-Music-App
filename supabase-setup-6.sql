-- Wavelength: daily YouTube look-up log (how many look-ups each person's devices used, and why).
-- Paste this whole file into Supabase > SQL Editor > New query, then press Run. Safe to run twice.
create table if not exists public.seed_radio_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,                       -- the Pacific-time day (the YouTube quota resets at midnight Pacific)
  dev text not null,                       -- which device (or 'pc-nightly' for the computer's nightly job)
  who text,                                -- the account's email, so the report can name people
  pick int not null default 0,             -- look-ups for songs the person chose (playlists, tapped songs)
  station int not null default 0,          -- look-ups for songs a radio station picked
  night int not null default 0,            -- look-ups spent by the late-night top-up
  pod int not null default 0,              -- podcast look-ups (1 quota unit each, not 100)
  updated_at timestamptz not null default now(),
  primary key (user_id, day, dev)
);
alter table public.seed_radio_usage enable row level security;
drop policy if exists "usage read" on public.seed_radio_usage;
drop policy if exists "usage insert own" on public.seed_radio_usage;
drop policy if exists "usage update own" on public.seed_radio_usage;
create policy "usage read" on public.seed_radio_usage for select to authenticated using (true);
create policy "usage insert own" on public.seed_radio_usage for insert to authenticated with check (auth.uid() = user_id);
create policy "usage update own" on public.seed_radio_usage for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Needed on projects where new tables are not opened to signed-in users automatically:
grant select, insert, update on public.seed_radio_usage to authenticated;
