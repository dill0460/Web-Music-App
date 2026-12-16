-- Run this ONCE in Supabase > SQL Editor. It lets a Siri Shortcut ask "what is playing" (a secret link finds your row).
alter table public.seed_radio_now add column if not exists np_token text;
create unique index if not exists seed_radio_now_np_token on public.seed_radio_now (np_token) where np_token is not null;
