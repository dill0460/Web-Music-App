-- Run this ONCE in Supabase > SQL Editor. It lets your phone and computer hand off what is playing ("continue where I left off").
create table if not exists public.seed_radio_now (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.seed_radio_now enable row level security;
create policy "now: read"   on public.seed_radio_now for select to authenticated using (auth.uid() = user_id);
create policy "now: add"    on public.seed_radio_now for insert to authenticated with check (auth.uid() = user_id);
create policy "now: change" on public.seed_radio_now for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "now: delete" on public.seed_radio_now for delete to authenticated using (auth.uid() = user_id);
grant select, insert, update, delete on public.seed_radio_now to authenticated;
