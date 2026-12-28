-- Run this ONCE in Supabase > SQL Editor > New query, then press Run. Safe to run twice.
-- "Send to partner": only a person YOU linked can send you songs. Before this, anyone who linked you from their side could.
drop policy if exists "shares: send" on public.seed_radio_shares;
create policy "shares: send" on public.seed_radio_shares for insert to authenticated
  with check (auth.uid() = from_id and exists (select 1 from public.seed_radio_partners p where p.user_id = to_id and p.partner_id = from_id));
