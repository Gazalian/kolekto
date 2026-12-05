-- ─────────────────────────────────────────────────────────────────────────────
-- 91 — Who may read reminder data and opened-period dates (session 80)
--
-- app.payment_reminder_recent_batches / app.payment_reminder_roster
-- (20261204100100, permission first):
--   · the owner and an officer with transaction.view read them
--   · an unrelated signed-in user, the owner of ANOTHER community, and a
--     caller naming a collection that does not exist all get the SAME
--     refusal (42501, same message): no way to tell "missing" from "not
--     yours", so collection ids cannot be enumerated
--   · anonymous callers cannot execute them at all
--
-- app.recurring_opened_period_dates (20261204100300, security invoker):
--   · the organiser preview reads the same dates the public page serves
--   · it grants nothing: an unrelated user sees no opened periods, anon
--     cannot execute it
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
select plan(17);

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at) values
  ('e9110000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner@r91.example.test',    now()),
  ('e9110000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'treasurer@r91.example.test', now()),
  ('e9110000-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'stranger@r91.example.test', now()),
  ('e9110000-0000-4000-8000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'other@r91.example.test',    now());
insert into public.users (id, full_name, email) values
  ('e9110000-0000-4000-8000-000000000001', 'R91 Owner',     'owner@r91.example.test'),
  ('e9110000-0000-4000-8000-000000000002', 'R91 Treasurer', 'treasurer@r91.example.test'),
  ('e9110000-0000-4000-8000-000000000003', 'R91 Stranger',  'stranger@r91.example.test'),
  ('e9110000-0000-4000-8000-000000000004', 'R91 Other',     'other@r91.example.test')
on conflict (id) do update set full_name = excluded.full_name;

insert into public.communities (id, slug, name, type, is_personal, created_by) values
  ('e9120000-0000-4000-8000-00000000000a', 'r91-estate', 'R91 Estate', 'social_group', false, 'e9110000-0000-4000-8000-000000000001'),
  ('e9120000-0000-4000-8000-00000000000b', 'r91-other',  'R91 Other',  'social_group', false, 'e9110000-0000-4000-8000-000000000004');
insert into public.officer_terms (community_id, user_id, role, actor_name_snapshot, start_reason) values
  ('e9120000-0000-4000-8000-00000000000a', 'e9110000-0000-4000-8000-000000000001', 'owner',     'R91 Owner',     'created'),
  ('e9120000-0000-4000-8000-00000000000a', 'e9110000-0000-4000-8000-000000000002', 'treasurer', 'R91 Treasurer', 'invited'),
  ('e9120000-0000-4000-8000-00000000000b', 'e9110000-0000-4000-8000-000000000004', 'owner',     'R91 Other',     'created');

insert into public.collections
  (id, community_id, slug, name, category, participation_mode, audience_mode, amount_model, schedule, fixed_amount_kobo,
   status, visibility, fee_mode, created_by)
values
  ('e9160000-0000-4000-8000-000000000001', 'e9120000-0000-4000-8000-00000000000a', 'r91-service', 'Service Charge',
   'dues', 'managed', 'all_members', 'fixed', 'recurring', 500000, 'active', 'unlisted', 'community_absorbs',
   'e9110000-0000-4000-8000-000000000001');
insert into public.collection_recurrences (collection_id, community_id, frequency, interval_count, starts_on, due_after_days, grace_days, period_count) values
  ('e9160000-0000-4000-8000-000000000001', 'e9120000-0000-4000-8000-00000000000a', 'monthly', 1, '2027-01-01', 9, 3, 12);

create temporary table t91 as select (now() at time zone 'Africa/Lagos')::date as t;
grant select on t91 to anon, authenticated;
insert into public.collection_cycles (collection_id, community_id, cycle_key, period_start, period_end, due_on)
select 'e9160000-0000-4000-8000-000000000001', 'e9120000-0000-4000-8000-00000000000a', k, t + s, t + e, t + d
from t91, (values ('r91-a', -20, -1, -10), ('r91-b', 0, 29, 5)) as v (k, s, e, d);

create function pg_temp.as_user(p_user text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
end;
$$;

-- The one refusal every non-reader gets.
create temporary table t_msg as select 'FORBIDDEN: missing permission transaction.view for this collection'::text as m;
grant select on t_msg to authenticated;


-- ── Readers ─────────────────────────────────────────────────────────────────

set local role authenticated;
select pg_temp.as_user('e9110000-0000-4000-8000-000000000001');
select lives_ok($$ select * from app.payment_reminder_recent_batches('e9160000-0000-4000-8000-000000000001', 5) $$,
  'the owner reads the batch summary');
select lives_ok($$ select * from app.payment_reminder_roster('e9160000-0000-4000-8000-000000000001', 'all', null, 50, 0) $$,
  'the owner reads the roster');

select pg_temp.as_user('e9110000-0000-4000-8000-000000000002');
select lives_ok($$ select * from app.payment_reminder_recent_batches('e9160000-0000-4000-8000-000000000001', 5) $$,
  'an officer with transaction.view reads the batch summary');
select lives_ok($$ select * from app.payment_reminder_roster('e9160000-0000-4000-8000-000000000001', 'all', null, 50, 0) $$,
  'and the roster');


-- ── Non-readers: one indistinguishable refusal ──────────────────────────────

select pg_temp.as_user('e9110000-0000-4000-8000-000000000003');
select throws_ok($$ select * from app.payment_reminder_recent_batches('e9160000-0000-4000-8000-000000000001', 5) $$,
  '42501', 'FORBIDDEN: missing permission transaction.view for this collection',
  'an unrelated user is refused the batch summary of an existing collection');
select throws_ok($$ select * from app.payment_reminder_recent_batches('e9160000-0000-4000-8000-0000000000ff', 5) $$,
  '42501', 'FORBIDDEN: missing permission transaction.view for this collection',
  'and gets the identical refusal for a collection that does not exist');
select throws_ok($$ select * from app.payment_reminder_roster('e9160000-0000-4000-8000-000000000001', 'all', null, 50, 0) $$,
  '42501', 'FORBIDDEN: missing permission transaction.view for this collection',
  'an unrelated user is refused the roster of an existing collection');
select throws_ok($$ select * from app.payment_reminder_roster('e9160000-0000-4000-8000-0000000000ff', 'all', null, 50, 0) $$,
  '42501', 'FORBIDDEN: missing permission transaction.view for this collection',
  'and the identical refusal for one that does not exist');

select pg_temp.as_user('e9110000-0000-4000-8000-000000000004');
select throws_ok($$ select * from app.payment_reminder_recent_batches('e9160000-0000-4000-8000-000000000001', 5) $$,
  '42501', 'FORBIDDEN: missing permission transaction.view for this collection',
  'the owner of another community is refused an existing-but-inaccessible collection, identically');
select throws_ok($$ select * from app.payment_reminder_roster('e9160000-0000-4000-8000-000000000001', 'all', null, 50, 0) $$,
  '42501', 'FORBIDDEN: missing permission transaction.view for this collection',
  'and its roster');

reset role;
select ok(
  not has_function_privilege('anon', 'app.payment_reminder_recent_batches(uuid, integer)', 'EXECUTE')
  and not has_function_privilege('anon', 'app.payment_reminder_roster(uuid, text, text, integer, integer)', 'EXECUTE'),
  'anonymous callers cannot execute either reader');


-- ── Opened-period dates: preview and public page agree ──────────────────────

set local role authenticated;
select pg_temp.as_user('e9110000-0000-4000-8000-000000000001');
select is(
  (select row(next_open_due_on, last_opened_on)::text from app.recurring_opened_period_dates('e9160000-0000-4000-8000-000000000001')),
  (select row(t + 5, t)::text from t91),
  'the organiser sees the opened periods'' dates (next due today or later in Lagos; latest opened start)');
select is(
  (select row(next_open_due_on, last_opened_on)::text from app.recurring_opened_period_dates('e9160000-0000-4000-8000-000000000001')),
  (select row(recurrence_next_open_due_on, recurrence_last_opened_on)::text from app.get_public_collection('r91-estate', 'r91-service')),
  'the preview helper names the same dates as the public page');

select pg_temp.as_user('e9110000-0000-4000-8000-000000000003');
select is(
  (select row(next_open_due_on, last_opened_on)::text from app.recurring_opened_period_dates('e9160000-0000-4000-8000-000000000001')),
  '(,)', 'it grants nothing: an unrelated user sees no opened periods through it');
reset role;

select ok(not has_function_privilege('anon', 'app.recurring_opened_period_dates(uuid)', 'EXECUTE'),
  'anonymous callers cannot execute the helper');
select is(
  (select prosecdef from pg_proc where oid = 'app.recurring_opened_period_dates(uuid)'::regprocedure), false,
  'the helper is security invoker');

set local role anon;
select is(
  (select recurrence_next_open_due_on from app.get_public_collection('r91-estate', 'r91-service')),
  (select t + 5 from t91),
  'the public page still serves the opened date to anonymous visitors (through the definer function)');
reset role;

select * from finish();
rollback;
