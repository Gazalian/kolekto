-- ─────────────────────────────────────────────────────────────────────────────
-- 92 — Recurring plans: how often a published plan repeats never changes
--
-- PRD/owner decision (2026-12-01, session 77): plan edits after publish apply
-- to periods not opened yet, and the frequency and start stay locked. The
-- browser check in session 78 saw RECURRENCE_LOCKED; nothing in pgTAP pinned
-- it. This file does, for every path an organiser's session can reach:
--
--   · app.set_collection_recurrence refuses on a published plan, for the owner
--   · app.update_recurring_plan has no frequency or start parameter at all
--   · the table cannot be written directly by authenticated or anon
--   · after every refused attempt the stored frequency/start are unchanged
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
select plan(9);

insert into auth.users (id, instance_id, aud, role, email) values
  ('a9210000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'olu@r92.example.test');
insert into public.users (id, full_name, email) values
  ('a9210000-0000-4000-8000-000000000001', 'R92 Olu Owner', 'olu@r92.example.test')
on conflict (id) do update set full_name = excluded.full_name;
insert into public.communities (id, slug, name, type, is_personal, created_by) values
  ('a9220000-0000-4000-8000-00000000000a', 'r92-estate', 'R92 Estate', 'social_group', false, 'a9210000-0000-4000-8000-000000000001');
insert into public.officer_terms (community_id, user_id, role, actor_name_snapshot, start_reason) values
  ('a9220000-0000-4000-8000-00000000000a', 'a9210000-0000-4000-8000-000000000001', 'owner', 'R92 Olu Owner', 'created');

insert into public.collections
  (id, community_id, slug, name, category, participation_mode, audience_mode, amount_model, schedule, fixed_amount_kobo,
   status, visibility, fee_mode, created_by)
values
  ('a9260000-0000-4000-8000-000000000001', 'a9220000-0000-4000-8000-00000000000a', 'r92-dues', 'Dues',
   'dues', 'managed', 'all_members', 'fixed', 'recurring', 500000, 'active', 'unlisted', 'community_absorbs',
   'a9210000-0000-4000-8000-000000000001');
insert into public.collection_recurrences (collection_id, community_id, frequency, interval_count, starts_on, due_after_days, grace_days)
values ('a9260000-0000-4000-8000-000000000001', 'a9220000-0000-4000-8000-00000000000a', 'monthly', 1, date '2026-10-01', 9, 5);

create function pg_temp.as_owner() returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', '{"sub":"a9210000-0000-4000-8000-000000000001","role":"authenticated"}', true);
$$;
create function pg_temp.as_anon() returns void language sql as $$
  select set_config('role', 'anon', true), set_config('request.jwt.claims', '{"role":"anon"}', true);
$$;
create function pg_temp.reset_role() returns void language sql as $$
  select set_config('role', 'postgres', true);
$$;
create function pg_temp.terms() returns text language sql security definer set search_path = '' as $$
  select r.frequency::text || '/' || r.interval_count || '/' || r.starts_on
  from public.collection_recurrences r where r.collection_id = 'a9260000-0000-4000-8000-000000000001';
$$;
grant execute on function pg_temp.terms() to authenticated, anon;

select is(pg_temp.terms(), 'monthly/1/2026-10-01', 'the published plan is monthly from 1 Oct');

-- ── 1. The recurrence writer refuses once published, even for the owner ─────

select pg_temp.as_owner();
select throws_ok(
  $$ select app.set_collection_recurrence('a9260000-0000-4000-8000-000000000001', 'weekly', 1::smallint, date '2026-10-01', 0::smallint) $$,
  'P0001', 'RECURRENCE_LOCKED: how often a charge repeats cannot change once it is published',
  'the owner cannot change the frequency of a published plan');
select throws_ok(
  $$ select app.set_collection_recurrence('a9260000-0000-4000-8000-000000000001', 'monthly', 1::smallint, date '2026-12-01', 0::smallint) $$,
  'P0001', 'RECURRENCE_LOCKED: how often a charge repeats cannot change once it is published',
  'nor its start date');

-- ── 2. The plan editor cannot express a frequency or start change ───────────

select pg_temp.reset_role();
select is(
  (select pg_get_function_identity_arguments(p.oid) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app' and p.proname = 'update_recurring_plan'),
  'p_collection_id uuid, p_amount_kobo bigint, p_due_after_days smallint, p_grace_days smallint, p_ends_on date, p_period_count smallint',
  'app.update_recurring_plan takes no frequency, interval or start');

-- ── 3. No direct write path for client roles ────────────────────────────────

select ok(not has_table_privilege('authenticated', 'public.collection_recurrences', 'UPDATE')
          and not has_table_privilege('authenticated', 'public.collection_recurrences', 'INSERT')
          and not has_table_privilege('authenticated', 'public.collection_recurrences', 'DELETE'),
  'authenticated holds no INSERT/UPDATE/DELETE on collection_recurrences');
select ok(not has_table_privilege('anon', 'public.collection_recurrences', 'UPDATE')
          and not has_table_privilege('anon', 'public.collection_recurrences', 'INSERT')
          and not has_table_privilege('anon', 'public.collection_recurrences', 'DELETE'),
  'anon holds no INSERT/UPDATE/DELETE on collection_recurrences');

select pg_temp.as_owner();
select throws_ok(
  $$ update public.collection_recurrences set frequency = 'weekly' where collection_id = 'a9260000-0000-4000-8000-000000000001' $$,
  '42501', null, 'a direct UPDATE by the owner''s session is refused');

select pg_temp.as_anon();
select throws_ok(
  $$ update public.collection_recurrences set frequency = 'weekly' where collection_id = 'a9260000-0000-4000-8000-000000000001' $$,
  '42501', null, 'a direct UPDATE by anon is refused');

select pg_temp.reset_role();
select is(pg_temp.terms(), 'monthly/1/2026-10-01', 'after every refused attempt the plan is still monthly from 1 Oct');

select * from finish();
rollback;
