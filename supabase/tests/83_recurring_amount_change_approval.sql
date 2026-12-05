-- ─────────────────────────────────────────────────────────────────────────────
-- 83 — Recurring plans: an amount change needs a second approver
--      (20261203100000, collection.change_amount, PRD 17.5)
--
-- A monthly ₦5,000 plan for all members, started two months ago, three
-- periods open. Owner Olu and treasurer Tade hold collection.change_amount;
-- collector Kemi does not.
--
--   · the plan-terms function no longer changes a published amount
--   · only a change_amount holder can ask; one pending request at a time
--   · the requester cannot approve their own request; a different holder can
--   · approval changes the amount for the next period only; open periods
--     keep theirs, including for a member added to an open period later
--   · rejection and withdrawal change nothing; every step is audited
--   · the table is reachable only through the functions
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
select plan(34);

-- ── Fixtures ────────────────────────────────────────────────────────────────

insert into auth.users (id, instance_id, aud, role, email) values
  ('a8310000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'olu@r83.example.test'),
  ('a8310000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'tade@r83.example.test'),
  ('a8310000-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kemi@r83.example.test');
insert into public.users (id, full_name, email) values
  ('a8310000-0000-4000-8000-000000000001', 'R83 Olu Owner', 'olu@r83.example.test'),
  ('a8310000-0000-4000-8000-000000000002', 'R83 Tade Treasurer', 'tade@r83.example.test'),
  ('a8310000-0000-4000-8000-000000000003', 'R83 Kemi Collector', 'kemi@r83.example.test')
on conflict (id) do update set full_name = excluded.full_name;

insert into public.communities (id, slug, name, type, is_personal, created_by) values
  ('a8320000-0000-4000-8000-00000000000a', 'r83-estate', 'R83 Estate', 'social_group', false, 'a8310000-0000-4000-8000-000000000001');
insert into public.officer_terms (community_id, user_id, role, actor_name_snapshot, start_reason) values
  ('a8320000-0000-4000-8000-00000000000a', 'a8310000-0000-4000-8000-000000000001', 'owner', 'R83 Olu Owner', 'created'),
  ('a8320000-0000-4000-8000-00000000000a', 'a8310000-0000-4000-8000-000000000002', 'treasurer', 'R83 Tade Treasurer', 'invited'),
  ('a8320000-0000-4000-8000-00000000000a', 'a8310000-0000-4000-8000-000000000003', 'collector', 'R83 Kemi Collector', 'invited');

insert into public.members (id, community_id, full_name, phone_e164, status, joined_via) values
  ('a8340000-0000-4000-8000-000000000001', 'a8320000-0000-4000-8000-00000000000a', 'Ada', '+2348098830001', 'active', 'manual'),
  ('a8340000-0000-4000-8000-000000000002', 'a8320000-0000-4000-8000-00000000000a', 'Bola', '+2348098830002', 'active', 'manual');

insert into public.collections
  (id, community_id, slug, name, category, participation_mode, audience_mode, amount_model, schedule, fixed_amount_kobo,
   status, visibility, fee_mode, created_by)
values
  ('a8360000-0000-4000-8000-000000000001', 'a8320000-0000-4000-8000-00000000000a', 'r83-dues', 'Dues',
   'dues', 'managed', 'all_members', 'fixed', 'recurring', 500000, 'active', 'unlisted', 'community_absorbs',
   'a8310000-0000-4000-8000-000000000001');

create temporary table tmp_d as
select (date_trunc('month', (now() at time zone 'Africa/Lagos')::date) - interval '2 months')::date as m1,
       (date_trunc('month', (now() at time zone 'Africa/Lagos')::date) + interval '1 month')::date as m4,
       date_trunc('month', (now() at time zone 'Africa/Lagos')::date)::date as m3;
grant select on tmp_d to authenticated;
insert into public.collection_recurrences (collection_id, community_id, frequency, interval_count, starts_on, due_after_days, grace_days)
select 'a8360000-0000-4000-8000-000000000001', 'a8320000-0000-4000-8000-00000000000a', 'monthly', 1, m1, 4, 3 from tmp_d;

create temporary table tmp_req (label text primary key, id uuid);
grant select, insert on tmp_req to authenticated;

create function pg_temp.as_user(p_n integer) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims',
           format('{"sub":"a8310000-0000-4000-8000-00000000000%s","role":"authenticated"}', p_n), true);
$$;
create function pg_temp.req(p_label text) returns uuid language sql as $$ select id from tmp_req where label = p_label $$;

select is(app.open_due_collection_cycles(50), 3, 'three periods open at ₦5,000');
select is(
  (select string_agg(distinct amount_kobo::text, ',') from public.collection_cycles
    where collection_id = 'a8360000-0000-4000-8000-000000000001'),
  '500000', 'each open period snapshots ₦5,000');

-- ── 1. The terms path no longer moves money ─────────────────────────────────

select pg_temp.as_user(1);
select throws_ok(
  $$ select app.update_recurring_plan('a8360000-0000-4000-8000-000000000001', 700000, 4::smallint, 3::smallint, null, null) $$,
  'P0001', 'APPROVAL_REQUIRED: changing the amount needs a second approver; request the change instead',
  'the owner cannot change a published amount directly');
select lives_ok(
  $$ select app.update_recurring_plan('a8360000-0000-4000-8000-000000000001', 500000, 4::smallint, 5::smallint, null, null) $$,
  'the same amount with new grace is still a plain terms edit');

-- ── 2. Asking ───────────────────────────────────────────────────────────────

select pg_temp.as_user(3);
select throws_ok(
  $$ select app.request_collection_amount_change('a8360000-0000-4000-8000-000000000001', 700000, 'raise') $$,
  '42501', null, 'a collector (no change_amount) cannot ask');

select pg_temp.as_user(1);
select throws_ok(
  $$ select app.request_collection_amount_change('a8360000-0000-4000-8000-000000000001', 500000, null) $$,
  'P0001', 'INVALID_AMOUNT: that is already the amount', 'asking for the same amount is refused');
insert into tmp_req values ('raise',
  app.request_collection_amount_change('a8360000-0000-4000-8000-000000000001', 700000, 'Costs went up'));
select isnt(pg_temp.req('raise'), null, 'the owner asks for ₦7,000');
select is(
  (select fixed_amount_kobo::bigint from public.collections where id = 'a8360000-0000-4000-8000-000000000001'),
  500000::bigint, 'asking changes nothing yet');
select throws_ok(
  $$ select app.request_collection_amount_change('a8360000-0000-4000-8000-000000000001', 800000, null) $$,
  'P0001', 'CHANGE_PENDING: a change to this amount is already waiting for approval', 'one pending request at a time');

-- ── 3. Deciding ─────────────────────────────────────────────────────────────

select throws_ok(
  format($$ select app.decide_collection_amount_change(%L, true, null) $$, pg_temp.req('raise')),
  '42501', 'SECOND_APPROVER_REQUIRED: someone other than the person who asked must decide',
  'the requester cannot approve their own request');
select is(
  (select requested_by_me::text || '/' || can_decide::text from app.list_collection_amount_changes('a8360000-0000-4000-8000-000000000001')),
  'true/false', 'the requester sees it as theirs, not theirs to decide');

select pg_temp.as_user(3);
select throws_ok(
  format($$ select app.decide_collection_amount_change(%L, true, null) $$, pg_temp.req('raise')),
  '42501', null, 'a collector cannot approve');

select pg_temp.as_user(2);
select is(
  (select can_decide from app.list_collection_amount_changes('a8360000-0000-4000-8000-000000000001')),
  true, 'the treasurer can decide');
select is(app.decide_collection_amount_change(pg_temp.req('raise'), true, 'Agreed at the meeting'), 'approved',
  'the treasurer approves');
select throws_ok(
  format($$ select app.decide_collection_amount_change(%L, true, null) $$, pg_temp.req('raise')),
  'P0001', 'NOT_PENDING: this request was already approved', 'a decided request cannot be decided again');

reset role;
select is(
  (select fixed_amount_kobo::bigint from public.collections where id = 'a8360000-0000-4000-8000-000000000001'),
  700000::bigint, 'the plan amount is now ₦7,000');
select is(
  (select applies_from_cycle_key from public.collection_amount_change_requests where id = pg_temp.req('raise')),
  (select to_char(m4, 'YYYY-MM') from tmp_d), 'the request records next month as the first period it applies to');
select is(
  (select count(*)::int from public.obligations
    where collection_id = 'a8360000-0000-4000-8000-000000000001' and expected_amount_kobo <> 500000),
  0, 'every obligation of an open period still asks ₦5,000');
select is(
  (select count(*)::int from public.audit_logs
    where object_id = 'a8360000-0000-4000-8000-000000000001'
      and action in ('collection.amount_change_requested', 'collection.amount_change_approved')),
  2, 'the request and the approval are both in the audit log');
select is(
  (select (before_state ->> 'amount_kobo') || '>' || (after_state ->> 'amount_kobo') || ' by ' || actor_user_id::text
     from public.audit_logs
    where object_id = 'a8360000-0000-4000-8000-000000000001' and action = 'collection.amount_change_approved'),
  '500000>700000 by a8310000-0000-4000-8000-000000000002', 'the approval records the old and new amounts and who approved');

-- ── 4. Open periods keep their amount; the next one takes the new one ──────

insert into public.members (id, community_id, full_name, phone_e164, status, joined_via) values
  ('a8340000-0000-4000-8000-000000000003', 'a8320000-0000-4000-8000-00000000000a', 'Chidi Joins', '+2348098830003', 'active', 'manual');
select pg_temp.as_user(1);
select is(
  app.sync_collection_obligations('a8360000-0000-4000-8000-000000000001', null, null,
    (select to_char(m3, 'YYYY-MM') from tmp_d)),
  1, 'the owner adds the new member to this month');
reset role;
select is(
  (select expected_amount_kobo::bigint from public.obligations
    where member_id = 'a8340000-0000-4000-8000-000000000003' and cycle_key = (select to_char(m3, 'YYYY-MM') from tmp_d)),
  500000::bigint, 'a member added to an open period is asked for that period''s ₦5,000, not the new amount');

select pg_temp.as_user(1);
select is((select cycle_key from app.open_collection_cycle('a8360000-0000-4000-8000-000000000001')),
  (select to_char(m4, 'YYYY-MM') from tmp_d), 'next month opens');
reset role;
select is(
  (select count(*)::int || '/' || min(expected_amount_kobo) || '/' || max(expected_amount_kobo) from public.obligations
    where collection_id = 'a8360000-0000-4000-8000-000000000001' and cycle_key = (select to_char(m4, 'YYYY-MM') from tmp_d)),
  '3/700000/700000', 'next month asks all three members for ₦7,000');

-- ── 5. Rejecting and withdrawing change nothing ─────────────────────────────

select pg_temp.as_user(2);
insert into tmp_req values ('cut', app.request_collection_amount_change('a8360000-0000-4000-8000-000000000001', 400000, null));
select pg_temp.as_user(1);
select is(app.decide_collection_amount_change(pg_temp.req('cut'), false, 'Not this year'), 'rejected', 'the owner rejects a cut');
reset role;
select is(
  (select fixed_amount_kobo::bigint from public.collections where id = 'a8360000-0000-4000-8000-000000000001'),
  700000::bigint, 'a rejected request changes nothing');

select pg_temp.as_user(1);
insert into tmp_req values ('again', app.request_collection_amount_change('a8360000-0000-4000-8000-000000000001', 900000, null));
select pg_temp.as_user(2);
select throws_ok(
  format($$ select app.cancel_collection_amount_change(%L) $$, pg_temp.req('again')),
  '42501', null, 'only the requester can withdraw a request');
select pg_temp.as_user(1);
select lives_ok(format($$ select app.cancel_collection_amount_change(%L) $$, pg_temp.req('again')), 'the requester withdraws it');
reset role;
select is(
  (select string_agg(status, ',' order by requested_at) from public.collection_amount_change_requests
    where collection_id = 'a8360000-0000-4000-8000-000000000001'),
  'approved,rejected,cancelled', 'every request is kept with its outcome');

-- ── 6. No way around the functions ──────────────────────────────────────────

select pg_temp.as_user(1);
select throws_ok(
  $$ select count(*) from public.collection_amount_change_requests $$,
  '42501', null, 'the table cannot be read directly');
select throws_ok(
  $$ update public.collections set fixed_amount_kobo = 1 where id = 'a8360000-0000-4000-8000-000000000001' $$,
  null, null, 'the amount cannot be written directly');
reset role;
select throws_ok(
  format($q$ delete from public.collection_amount_change_requests where id = %L $q$, pg_temp.req('raise')),
  'P0001', 'AMOUNT_CHANGE_IS_PERMANENT: amount-change requests are kept, never deleted',
  'not even the database owner can delete a request');
select throws_ok(
  format($q$ update public.collection_amount_change_requests set status = 'rejected' where id = %L $q$, pg_temp.req('raise')),
  'P0001', 'AMOUNT_CHANGE_IS_PERMANENT: a decided request is not decided again',
  'or rewrite a decided one');
select ok(not has_function_privilege('anon', 'app.request_collection_amount_change(uuid, bigint, text)', 'execute'),
  'an anonymous caller cannot ask');

select * from finish();
rollback;
