-- ─────────────────────────────────────────────────────────────────────────────
-- 87 — The public page can name real due dates on a recurring plan
--
-- Coverage for 20261204100300_public_recurring_plan_dates.sql:
--   · app.get_public_collection returns the plan's start, end and period
--     count for a recurring collection, and nulls for one that does not repeat
--   · the grants are unchanged: anon and authenticated may call it
--   · drafts still never resolve
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
select plan(12);

-- ── Fixtures ────────────────────────────────────────────────────────────────

insert into auth.users (id, instance_id, aud, role, email) values
  ('a8710000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner@r87.example.test');
insert into public.users (id, full_name, email) values
  ('a8710000-0000-4000-8000-000000000001', 'R87 Owner', 'owner@r87.example.test')
on conflict (id) do update set full_name = excluded.full_name;

insert into public.communities (id, slug, name, type, is_personal, created_by) values
  ('a8720000-0000-4000-8000-00000000000a', 'r87-estate', 'R87 Estate', 'social_group', false, 'a8710000-0000-4000-8000-000000000001');
insert into public.officer_terms (community_id, user_id, role, actor_name_snapshot, start_reason) values
  ('a8720000-0000-4000-8000-00000000000a', 'a8710000-0000-4000-8000-000000000001', 'owner', 'R87 Owner', 'created');

insert into public.collections
  (id, community_id, slug, name, category, participation_mode, audience_mode, amount_model, schedule, fixed_amount_kobo,
   status, visibility, fee_mode, created_by)
values
  ('a8760000-0000-4000-8000-000000000001', 'a8720000-0000-4000-8000-00000000000a', 'r87-service', 'Service Charge',
   'dues', 'managed', 'all_members', 'fixed', 'recurring', 500000, 'active', 'unlisted', 'community_absorbs',
   'a8710000-0000-4000-8000-000000000001'),
  ('a8760000-0000-4000-8000-000000000002', 'a8720000-0000-4000-8000-00000000000a', 'r87-levy', 'One-off Levy',
   'dues', 'managed', 'all_members', 'fixed', 'one_time', 500000, 'active', 'unlisted', 'community_absorbs',
   'a8710000-0000-4000-8000-000000000001'),
  ('a8760000-0000-4000-8000-000000000003', 'a8720000-0000-4000-8000-00000000000a', 'r87-draft', 'Draft Plan',
   'dues', 'managed', 'all_members', 'fixed', 'recurring', 500000, 'draft', 'unlisted', 'community_absorbs',
   'a8710000-0000-4000-8000-000000000001');

insert into public.collection_recurrences (collection_id, community_id, frequency, interval_count, starts_on, due_after_days, grace_days, period_count) values
  ('a8760000-0000-4000-8000-000000000001', 'a8720000-0000-4000-8000-00000000000a', 'monthly', 1, '2027-01-01', 9, 3, 12),
  ('a8760000-0000-4000-8000-000000000003', 'a8720000-0000-4000-8000-00000000000a', 'monthly', 1, '2027-01-01', 9, 3, null);

-- Three opened periods around today in Lagos (t): one already past its due
-- date, one due in 5 days, one due in 35 days. Their own due dates differ
-- from the plan's 9-day offset, as after a plan edit.
create temporary table t87 as select (now() at time zone 'Africa/Lagos')::date as t;
grant select on t87 to anon;
insert into public.collection_cycles (collection_id, community_id, cycle_key, period_start, period_end, due_on)
select 'a8760000-0000-4000-8000-000000000001', 'a8720000-0000-4000-8000-00000000000a', k, t + s, t + e, t + d
from t87, (values ('r87-a', -20, -1, -10), ('r87-b', 0, 29, 5), ('r87-c', 30, 59, 35)) as v (k, s, e, d);

-- ── 1. The plan's dates are served ──────────────────────────────────────────

set local role anon;

select is(
  (select recurrence_starts_on from app.get_public_collection('r87-estate', 'r87-service')),
  '2027-01-01'::date,
  'a recurring plan serves its first period''s start');

select is(
  (select recurrence_period_count from app.get_public_collection('r87-estate', 'r87-service')),
  12,
  'and how many periods it runs for');

select is(
  (select recurrence_ends_on from app.get_public_collection('r87-estate', 'r87-service')),
  null::date,
  'and no end date when the plan ends by count');

select is(
  (select recurrence_due_after_days from app.get_public_collection('r87-estate', 'r87-service')),
  9,
  'the existing due offset is unchanged');

select is(
  (select row(recurrence_starts_on, recurrence_ends_on, recurrence_period_count)::text
     from app.get_public_collection('r87-estate', 'r87-levy')),
  '(,,)',
  'a collection that does not repeat serves nulls');

select is(
  (select recurrence_next_open_due_on from app.get_public_collection('r87-estate', 'r87-service')),
  (select t + 5 from t87),
  'the next due date is the earliest OPENED period''s own due date that is today or later in Lagos (the past one is skipped)');

select is(
  (select recurrence_last_opened_on from app.get_public_collection('r87-estate', 'r87-service')),
  (select t + 30 from t87),
  'and the start of the latest opened period');

select is(
  (select row(recurrence_next_open_due_on, recurrence_last_opened_on)::text
     from app.get_public_collection('r87-estate', 'r87-levy')),
  '(,)',
  'a collection without periods serves nulls for both');

select is(
  (select count(*)::integer from app.get_public_collection('r87-estate', 'r87-draft')),
  0,
  'a draft still never resolves');

reset role;

-- ── 2. Grants are unchanged ─────────────────────────────────────────────────

select ok(has_function_privilege('anon', 'app.get_public_collection(text, text)', 'execute'), 'anon may call it');
select ok(has_function_privilege('authenticated', 'app.get_public_collection(text, text)', 'execute'), 'authenticated may call it');
select is(
  (select prosecdef from pg_proc where oid = 'app.get_public_collection(text, text)'::regprocedure),
  true,
  'still security definer');

select * from finish();
rollback;
