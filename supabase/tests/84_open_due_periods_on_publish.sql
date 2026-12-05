-- ─────────────────────────────────────────────────────────────────────────────
-- 84 — A recurring plan's due periods open when it is published
--      (20261203100200, app.open_due_collection_periods)
--
-- A monthly ₦5,000 plan for all members that started two months ago.
--
--   · an officer who may publish opens every period whose start has arrived,
--     and no period ahead of its date; obligations and audit as the job does
--   · calling it again opens nothing (idempotent)
--   · a draft, or a collection that does not repeat, opens nothing
--   · someone who is not an officer is refused; anon cannot call it
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
select plan(11);

insert into auth.users (id, instance_id, aud, role, email) values
  ('a8410000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'olu@r84.example.test'),
  ('a8410000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'stranger@r84.example.test');
insert into public.users (id, full_name, email) values
  ('a8410000-0000-4000-8000-000000000001', 'R84 Olu Owner', 'olu@r84.example.test'),
  ('a8410000-0000-4000-8000-000000000002', 'R84 Stranger', 'stranger@r84.example.test')
on conflict (id) do update set full_name = excluded.full_name;

insert into public.communities (id, slug, name, type, is_personal, created_by) values
  ('a8420000-0000-4000-8000-00000000000a', 'r84-estate', 'R84 Estate', 'social_group', false, 'a8410000-0000-4000-8000-000000000001');
insert into public.officer_terms (community_id, user_id, role, actor_name_snapshot, start_reason) values
  ('a8420000-0000-4000-8000-00000000000a', 'a8410000-0000-4000-8000-000000000001', 'owner', 'R84 Olu Owner', 'created');

insert into public.members (id, community_id, full_name, phone_e164, status, joined_via) values
  ('a8440000-0000-4000-8000-000000000001', 'a8420000-0000-4000-8000-00000000000a', 'Ada', '+2348098840001', 'active', 'manual'),
  ('a8440000-0000-4000-8000-000000000002', 'a8420000-0000-4000-8000-00000000000a', 'Bola', '+2348098840002', 'active', 'manual');

insert into public.collections
  (id, community_id, slug, name, category, participation_mode, audience_mode, amount_model, schedule, fixed_amount_kobo,
   status, visibility, fee_mode, created_by)
values
  ('a8460000-0000-4000-8000-000000000001', 'a8420000-0000-4000-8000-00000000000a', 'r84-dues', 'Dues',
   'dues', 'managed', 'all_members', 'fixed', 'recurring', 500000, 'active', 'unlisted', 'community_absorbs',
   'a8410000-0000-4000-8000-000000000001'),
  ('a8460000-0000-4000-8000-000000000002', 'a8420000-0000-4000-8000-00000000000a', 'r84-draft', 'Draft dues',
   'dues', 'managed', 'all_members', 'fixed', 'recurring', 500000, 'draft', 'unlisted', 'community_absorbs',
   'a8410000-0000-4000-8000-000000000001'),
  ('a8460000-0000-4000-8000-000000000003', 'a8420000-0000-4000-8000-00000000000a', 'r84-once', 'Once',
   'dues', 'managed', 'all_members', 'fixed', 'one_time', 500000, 'active', 'unlisted', 'community_absorbs',
   'a8410000-0000-4000-8000-000000000001');

insert into public.collection_recurrences (collection_id, community_id, frequency, interval_count, starts_on, due_after_days, grace_days)
select c.id, 'a8420000-0000-4000-8000-00000000000a', 'monthly', 1,
       (date_trunc('month', (now() at time zone 'Africa/Lagos')::date) - interval '2 months')::date, 9, 5
from (values ('a8460000-0000-4000-8000-000000000001'::uuid), ('a8460000-0000-4000-8000-000000000002'::uuid)) c(id);

create function pg_temp.as_user(p_n integer) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims',
           format('{"sub":"a8410000-0000-4000-8000-00000000000%s","role":"authenticated"}', p_n), true);
$$;

-- ── Refusals ───────────────────────────────────────────────────────────────
select pg_temp.as_user(2);
select throws_ok(
  $$ select app.open_due_collection_periods('a8460000-0000-4000-8000-000000000001') $$,
  '42501', 'FORBIDDEN: you cannot open periods for this collection', 'someone who is not an officer is refused');
reset role;
select ok(not has_function_privilege('anon', 'app.open_due_collection_periods(uuid)', 'execute'), 'anon cannot call it');

-- ── The owner, right after publishing ──────────────────────────────────────
select pg_temp.as_user(1);
select is(app.open_due_collection_periods('a8460000-0000-4000-8000-000000000001'), 3,
  'the two past periods and the current one open at once');
select is(app.open_due_collection_periods('a8460000-0000-4000-8000-000000000001'), 0, 'calling again opens nothing');
select is(app.open_due_collection_periods('a8460000-0000-4000-8000-000000000002'), 0, 'a draft opens nothing');
select is(app.open_due_collection_periods('a8460000-0000-4000-8000-000000000003'), 0, 'a one-time collection opens nothing');
reset role;

select is(
  (select max(period_start) from public.collection_cycles where collection_id = 'a8460000-0000-4000-8000-000000000001'),
  date_trunc('month', (now() at time zone 'Africa/Lagos')::date)::date,
  'no period ahead of its start date is opened');
select is(
  (select count(*)::int from public.obligations
    where collection_id = 'a8460000-0000-4000-8000-000000000001' and expected_amount_kobo = 500000),
  6, 'each of the two members is asked ₦5,000 for each of the three periods');
select is(
  (select count(*)::int from public.audit_logs
    where object_id = 'a8460000-0000-4000-8000-000000000001' and action = 'collection.open_cycle'
      and actor_user_id = 'a8410000-0000-4000-8000-000000000001'
      and after_state->>'via' = 'officer'),
  3, 'each opening is audited with the officer as actor');
select is(
  (select count(*)::int from public.collection_cycles where collection_id = 'a8460000-0000-4000-8000-000000000002'),
  0, 'the draft has no periods');
select app.open_due_collection_cycles(500);
select is(
  (select count(*)::int from public.collection_cycles where collection_id = 'a8460000-0000-4000-8000-000000000001'),
  3, 'the worker''s job finds nothing left to open for this plan');

select * from finish();
rollback;
