-- Run this ONCE in Supabase > SQL Editor (adds partner linking, the Blend, and "send to partner").

create table if not exists public.seed_radio_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  name text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.seed_radio_profiles enable row level security;
create policy "profiles: read"   on public.seed_radio_profiles for select to authenticated using (true);
create policy "profiles: add"    on public.seed_radio_profiles for insert to authenticated with check (auth.uid() = user_id);
create policy "profiles: change" on public.seed_radio_profiles for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant select, insert, update on public.seed_radio_profiles to authenticated;

-- A person lets exactly one other person see their listening history (for the Blend) and send them songs.
create table if not exists public.seed_radio_partners (
  user_id uuid primary key references auth.users(id) on delete cascade,
  partner_id uuid not null references auth.users(id) on delete cascade,
  updated_at timestamptz not null default now()
);
alter table public.seed_radio_partners enable row level security;
create policy "partners: read"   on public.seed_radio_partners for select to authenticated using (auth.uid() = user_id or auth.uid() = partner_id);
create policy "partners: add"    on public.seed_radio_partners for insert to authenticated with check (auth.uid() = user_id);
create policy "partners: change" on public.seed_radio_partners for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "partners: delete" on public.seed_radio_partners for delete to authenticated using (auth.uid() = user_id);
grant select, insert, update, delete on public.seed_radio_partners to authenticated;

-- ...which means the partner may read that person's history (nothing else).
create policy "history: partner read" on public.seed_radio_history for select to authenticated
  using (exists (select 1 from public.seed_radio_partners p where p.user_id = seed_radio_history.user_id and p.partner_id = auth.uid()));

create table if not exists public.seed_radio_shares (
  id uuid primary key default gen_random_uuid(),
  from_id uuid not null references auth.users(id) on delete cascade,
  to_id uuid not null references auth.users(id) on delete cascade,
  kind text not null,
  payload jsonb not null,
  note text not null default '',
  seen boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.seed_radio_shares enable row level security;
create policy "shares: read"   on public.seed_radio_shares for select to authenticated using (auth.uid() = from_id or auth.uid() = to_id);
create policy "shares: send"   on public.seed_radio_shares for insert to authenticated
  with check (auth.uid() = from_id and exists (select 1 from public.seed_radio_partners p where (p.user_id = from_id and p.partner_id = to_id) or (p.user_id = to_id and p.partner_id = from_id)));
create policy "shares: mark"   on public.seed_radio_shares for update to authenticated using (auth.uid() = to_id) with check (auth.uid() = to_id);
create policy "shares: delete" on public.seed_radio_shares for delete to authenticated using (auth.uid() = from_id or auth.uid() = to_id);
grant select, insert, update, delete on public.seed_radio_shares to authenticated;
