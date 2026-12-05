-- ─────────────────────────────────────────────────────────────────────────────
-- 20261203100100 — amount-change requests: no client read, never deleted
--
-- Follow-up to 20261203100000, matching community_withdrawal_approvers
-- (20261120100000): a deny-all client policy, so the table is reached only
-- through the app.*_collection_amount_change functions, and a guard so a
-- request is never deleted and its facts (who asked, for what, from what)
-- never change after the fact. Only a pending request may be decided, once.
--
-- Rollback: drop trigger collection_amount_change_requests_guard on
-- public.collection_amount_change_requests; drop function
-- app.guard_collection_amount_change_request(); drop policy
-- amount_change_requests_no_client_read on public.collection_amount_change_requests;
-- delete from supabase_migrations.schema_migrations where version = '20261203100100'.
-- ─────────────────────────────────────────────────────────────────────────────

create policy amount_change_requests_no_client_read on public.collection_amount_change_requests
  for select to authenticated using (false);

create or replace function app.guard_collection_amount_change_request()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'AMOUNT_CHANGE_IS_PERMANENT: amount-change requests are kept, never deleted' using errcode = 'P0001';
  end if;
  if new.id is distinct from old.id
     or new.community_id is distinct from old.community_id
     or new.collection_id is distinct from old.collection_id
     or new.current_amount_kobo is distinct from old.current_amount_kobo
     or new.proposed_amount_kobo is distinct from old.proposed_amount_kobo
     or new.reason is distinct from old.reason
     or new.requested_by is distinct from old.requested_by
     or new.requested_at is distinct from old.requested_at then
    raise exception 'AMOUNT_CHANGE_IS_PERMANENT: a request''s facts do not change' using errcode = 'P0001';
  end if;
  if old.status <> 'pending' then
    raise exception 'AMOUNT_CHANGE_IS_PERMANENT: a decided request is not decided again' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function app.guard_collection_amount_change_request() from public, anon, authenticated;

create trigger collection_amount_change_requests_guard
  before update or delete on public.collection_amount_change_requests
  for each row execute function app.guard_collection_amount_change_request();
