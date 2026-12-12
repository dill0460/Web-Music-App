-- Paste this whole thing into Supabase > SQL Editor > Run (one time).
create table if not exists public.seed_radio_data (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.seed_radio_data enable row level security;
create policy "own row: read"   on public.seed_radio_data for select using (auth.uid() = user_id);
create policy "own row: add"    on public.seed_radio_data for insert with check (auth.uid() = user_id);
create policy "own row: change" on public.seed_radio_data for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own row: delete" on public.seed_radio_data for delete using (auth.uid() = user_id);
-- lets logged-in people use the table (their own row only, enforced by the policies above)
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.seed_radio_data to authenticated;
