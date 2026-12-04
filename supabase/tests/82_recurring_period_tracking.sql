-- ─────────────────────────────────────────────────────────────────────────────
-- 82 — Recurring collections: periods open on schedule, per-period tracking,
--      defaulters, reminders, paying a chosen period, plan edits
--      (20261202100000)
--
-- A monthly ₦5,000 plan for all members, started on the 1st two months ago,
-- due on the 5th with 3 days' grace, 6 payments. Members Ada, Bola, Chidi.
--
--   · the server job opens the three periods that have started, with their
--     obligations, and is idempotent; a client role cannot run it
--   · a member who joins later owes nothing for earlier periods, and is
--     asked from the next period that opens
--   · a member pays a period they choose (p_cycle_key); the payment is filed
--     under that period only; paying it again is refused; an unknown or
--     someone else's period is refused; null keeps the newest open period
--   · states come from records: paid, processing (live checkout), overdue
--   · overview / roster / history figures; defaulters (missed periods)
--   · reminders skip anyone with nothing owed for the named period; the
--     worker's send-time read lists only what is still owed
--   · plan edits apply to periods not opened yet; opened ones keep amount,
--     due date and grace; the plan cannot end before what is open
--   · outsiders cannot read; a period cannot be marked paid by hand
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
select plan(51);

-- ── Fixtures ────────────────────────────────────────────────────────────────

insert into auth.users (id, instance_id, aud, role, email) values
  ('a8210000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner@r82.example.test'),
  ('a8210000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'outsider@r82.example.test');
insert into public.users (id, full_name, email) values
  ('a8210000-0000-4000-8000-000000000001', 'R82 Owner', 'owner@r82.example.test'),
  ('a8210000-0000-4000-8000-000000000002', 'R82 Outsider', 'outsider@r82.example.test')
on conflict (id) do update set full_name = excluded.full_name;

insert into public.communities (id, slug, name, type, is_personal, created_by) values
  ('a8220000-0000-4000-8000-00000000000a', 'r82-estate', 'R82 Estate', 'social_group', false, 'a8210000-0000-4000-8000-000000000001');
insert into public.officer_terms (community_id, user_id, role, actor_name_snapshot, start_reason) values
  ('a8220000-0000-4000-8000-00000000000a', 'a8210000-0000-4000-8000-000000000001', 'owner', 'R82 Owner', 'created');
insert into public.community_membership_id_settings (community_id, prefix, separator, suffix_length, enabled) values
  ('a8220000-0000-4000-8000-00000000000a', 'RTE', '/', 5, true);

insert into public.members (id, community_id, full_name, phone_e164, email, status, joined_via) values
  ('a8240000-0000-4000-8000-000000000001', 'a8220000-0000-4000-8000-00000000000a', 'Ada Payer',   '+2348098820001', 'ada@r82.example.test',   'active', 'manual'),
  ('a8240000-0000-4000-8000-000000000002', 'a8220000-0000-4000-8000-00000000000a', 'Bola Pending','+2348098820002', 'bola@r82.example.test',  'active', 'manual'),
  ('a8240000-0000-4000-8000-000000000003', 'a8220000-0000-4000-8000-00000000000a', 'Chidi Late',  '+2348098820003', 'chidi@r82.example.test', 'active', 'manual');

insert into public.membership_ids (community_id, member_id, membership_id, canonical_id, prefix, separator, last2)
select 'a8220000-0000-4000-8000-00000000000a'::uuid, m, id, app.canonical_membership_id(id), 'RTE', '/', right(id, 2)
from (values
  ('a8240000-0000-4000-8000-000000000001'::uuid, 'RTE/BBBB1'),
  ('a8240000-0000-4000-8000-000000000002', 'RTE/BBBB2'),
  ('a8240000-0000-4000-8000-000000000003', 'RTE/BBBB3')
) as t (m, id);

insert into public.collections
  (id, community_id, slug, name, category, participation_mode, audience_mode, amount_model, schedule, fixed_amount_kobo,
   status, visibility, fee_mode, created_by)
values
  ('a8260000-0000-4000-8000-000000000001', 'a8220000-0000-4000-8000-00000000000a', 'r82-service', 'Service Charge',
   'dues', 'managed', 'all_members', 'fixed', 'recurring', 500000, 'active', 'unlisted', 'community_absorbs',
   'a8210000-0000-4000-8000-000000000001');

create temporary table tmp_d as
select (date_trunc('month', (now() at time zone 'Africa/Lagos')::date) - interval '2 months')::date as m1,
       (date_trunc('month', (now() at time zone 'Africa/Lagos')::date) - interval '1 month')::date as m2,
       date_trunc('month', (now() at time zone 'Africa/Lagos')::date)::date as m3,
       (date_trunc('month', (now() at time zone 'Africa/Lagos')::date) + interval '1 month')::date as m4;
grant select on tmp_d to authenticated;
create function pg_temp.k(p_n integer) returns text language sql as $$
  select to_char(case p_n when 1 then m1 when 2 then m2 when 3 then m3 else m4 end, 'YYYY-MM') from tmp_d
$$;

insert into public.collection_recurrences (collection_id, community_id, frequency, interval_count, starts_on, due_after_days, grace_days, period_count)
select 'a8260000-0000-4000-8000-000000000001', 'a8220000-0000-4000-8000-00000000000a', 'monthly', 1, m1, 4, 3, 6 from tmp_d;

create temporary table tmp_tok (label text primary key, token text);
create function pg_temp.issue_pass(p_label text, p_member uuid) returns text language plpgsql as $$
declare v_token text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  insert into public.membership_access_grants (token_hash, membership_id_id, member_id, collection_id, community_id, created_at, expires_at)
  select extensions.digest(v_token, 'sha256'), mi.id, mi.member_id, 'a8260000-0000-4000-8000-000000000001', mi.community_id,
         now(), now() + interval '30 minutes'
  from public.membership_ids mi where mi.member_id = p_member and mi.revoked_at is null;
  insert into tmp_tok values (p_label, v_token);
  return v_token;
end;
$$;
create function pg_temp.tok(p_label text) returns text language sql as $$ select token from tmp_tok where label = p_label $$;

-- ₦5,000, host absorbs (same fee vector as 78).
create function pg_temp.pay(p_key text, p_ref integer, p_member uuid, p_token text, p_cycle text)
returns uuid language sql as $$
  select attempt_id from app.create_payment_attempt(
    'a8260000-0000-4000-8000-000000000001', 'checkout-key-r82-' || p_key, 'KLK-' || lpad(p_ref::text, 26, '0'), 'fake', p_member,
    'Test Payer', 'payer@r82.example.test', '+2348000000082', '{}'::jsonb, '{}'::text[],
    null, null, 500000, 2500, 7500, 0, 10000, 500000, 490000, 5000,
    'community_absorbs', '2026-11-founder', p_token, p_cycle)
$$;
create function pg_temp.capture(p_ref integer, p_attempt uuid) returns text language plpgsql as $$
declare v_result text;
begin
  perform app.record_provider_transaction(
    'KLK-' || lpad(p_ref::text, 26, '0'), 'fake', 'FAKE_TXN_' || p_ref, 'KLK-' || lpad(p_ref::text, 26, '0'),
    'succeeded', 'succeeded', 500000, 'NGN', null, now(), 'card', null, '{"__fake": true}'::jsonb);
  select c.status::text into v_result from app.complete_payment_capture(p_attempt) c;
  return v_result;
end;
$$;

create function pg_temp.as_owner() returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', '{"sub":"a8210000-0000-4000-8000-000000000001","role":"authenticated"}', true);
$$;
create function pg_temp.as_outsider() returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', '{"sub":"a8210000-0000-4000-8000-000000000002","role":"authenticated"}', true);
$$;

-- ── 1. Periods open on schedule ─────────────────────────────────────────────

select is(app.open_due_collection_cycles(50), 3, 'the job opens the three periods that have started');
select is(app.open_due_collection_cycles(50), 0, 'running it again opens nothing');
select is(
  (select string_agg(cycle_key, ',' order by period_start) from public.collection_cycles
    where collection_id = 'a8260000-0000-4000-8000-000000000001'),
  pg_temp.k(1) || ',' || pg_temp.k(2) || ',' || pg_temp.k(3), 'keys are the calendar months, in order');
select is(
  (select due_on - period_start || '/' || grace_days from public.collection_cycles
    where collection_id = 'a8260000-0000-4000-8000-000000000001' and cycle_key = pg_temp.k(1)),
  '4/3', 'each period snapshots its due date (start + 4) and grace (3)');
select is(
  (select count(*)::int from public.obligations where collection_id = 'a8260000-0000-4000-8000-000000000001'),
  9, 'each opened period asks all three members, ₦5,000 each');
select is(
  (select count(*)::int from public.audit_logs where object_id = 'a8260000-0000-4000-8000-000000000001'
      and action = 'collection.open_cycle' and actor_type = 'system'),
  3, 'each opening is audited as the system');

select pg_temp.as_owner();
select throws_ok($$ select app.open_due_collection_cycles(50) $$, '42501', null, 'a client session cannot run the job');
reset role;

-- ── 2. Joining midway ───────────────────────────────────────────────────────

insert into public.members (id, community_id, full_name, phone_e164, status, joined_via) values
  ('a8240000-0000-4000-8000-000000000004', 'a8220000-0000-4000-8000-00000000000a', 'Dayo New', '+2348098820004', 'active', 'manual');
select is(
  (select count(*)::int from public.obligations where member_id = 'a8240000-0000-4000-8000-000000000004'),
  0, 'a member who joins later owes nothing for periods already open');

-- ── 3. Paying a chosen period ───────────────────────────────────────────────

do $$ begin
  perform pg_temp.issue_pass('ada', 'a8240000-0000-4000-8000-000000000001');
  perform pg_temp.issue_pass('bola', 'a8240000-0000-4000-8000-000000000002');
end $$;

create temporary table tmp_att (label text primary key, id uuid);
insert into tmp_att values ('ada-m1', pg_temp.pay('ada-m1', 8201, 'a8240000-0000-4000-8000-000000000001', pg_temp.tok('ada'), pg_temp.k(1)));

select is(
  (select o.cycle_key from public.payment_attempts a join public.obligations o on o.id = a.obligation_id
    where a.id = (select id from tmp_att where label = 'ada-m1')),
  pg_temp.k(1), 'a payment for the oldest period is filed under that period');
select is(pg_temp.capture(8201, (select id from tmp_att where label = 'ada-m1')), 'completed', 'it is captured');
select is(
  (select status::text from public.obligations where member_id = 'a8240000-0000-4000-8000-000000000001' and cycle_key = pg_temp.k(1)),
  'paid', 'that period is paid');
select is(
  (select string_agg(status::text, ',' order by cycle_key) from public.obligations
    where member_id = 'a8240000-0000-4000-8000-000000000001' and cycle_key <> pg_temp.k(1)),
  'unpaid,unpaid', 'no other period is touched');

select throws_ok(
  format($$ select pg_temp.pay('ada-m1-again', 8202, 'a8240000-0000-4000-8000-000000000001', %L, %L) $$, pg_temp.tok('ada'), pg_temp.k(1)),
  'P0001', 'ALREADY_PAID: this has already been paid in full', 'a paid period cannot be paid again');
select throws_ok(
  format($$ select pg_temp.pay('ada-nope', 8203, 'a8240000-0000-4000-8000-000000000001', %L, '1999-01') $$, pg_temp.tok('ada')),
  'P0001', 'PERIOD_NOT_OWED: there is nothing to pay for that period', 'a period that does not exist is refused');

insert into tmp_att values ('ada-now', pg_temp.pay('ada-now', 8204, 'a8240000-0000-4000-8000-000000000001', pg_temp.tok('ada'), null));
select is(
  (select cycle_key from public.payment_attempts where id = (select id from tmp_att where label = 'ada-now')),
  pg_temp.k(3), 'without a period, checkout still pays the newest open period');
select is(pg_temp.capture(8204, (select id from tmp_att where label = 'ada-now')), 'completed', 'and it is captured');

select throws_ok(
  format($$ select pg_temp.pay('ada-now', 8204, 'a8240000-0000-4000-8000-000000000001', %L, %L) $$, pg_temp.tok('ada'), pg_temp.k(2)),
  'P0001', null, 'a checkout key reused for a different period is refused');

-- Bola starts paying the middle period and does not finish.
insert into tmp_att values ('bola-m2', pg_temp.pay('bola-m2', 8205, 'a8240000-0000-4000-8000-000000000002', pg_temp.tok('bola'), pg_temp.k(2)));

-- ── 4. The organiser's view ─────────────────────────────────────────────────

select pg_temp.as_owner();

create temporary table tmp_ov as select * from app.recurring_period_overview('a8260000-0000-4000-8000-000000000001');
select is((select count(*)::int from tmp_ov where opened), 3, 'overview lists the three opened periods');
select is((select count(*)::int from tmp_ov where not opened), 3, '…and the three still to come (6 payments in all)');
select is(
  (select phase from tmp_ov where cycle_key = pg_temp.k(1)) || '/' || (select phase from tmp_ov where cycle_key = pg_temp.k(3))
    || '/' || (select phase from tmp_ov where cycle_key = pg_temp.k(4)),
  'previous/current/upcoming', 'phases: previous, current, upcoming');
select is(
  (select paid_count || '/' || overdue_count || '/' || expected_kobo || '/' || collected_kobo || '/' || outstanding_kobo
     from tmp_ov where cycle_key = pg_temp.k(1)),
  '1/2/1500000/500000/1000000', 'first period: 1 paid, 2 overdue; ₦15,000 expected, ₦5,000 in, ₦10,000 outstanding');
select is((select pending_count from tmp_ov where cycle_key = pg_temp.k(2)), 1, 'a live checkout counts as pending, not paid');
select is((select label from tmp_ov where cycle_key = pg_temp.k(1)), to_char((select m1 from tmp_d), 'FMMonth YYYY'), 'periods are labelled as months');

select is(
  (select string_agg(full_name || ':' || state, ',' order by full_name)
     from app.recurring_period_roster('a8260000-0000-4000-8000-000000000001', pg_temp.k(1), 'all', null, 50, 0)),
  'Ada Payer:paid,Bola Pending:overdue,Chidi Late:overdue', 'roster for the first period');
select is(
  (select string_agg(full_name || ':' || state, ',' order by full_name)
     from app.recurring_period_roster('a8260000-0000-4000-8000-000000000001', pg_temp.k(2), 'all', null, 50, 0)),
  'Ada Payer:overdue,Bola Pending:processing,Chidi Late:overdue', 'roster for the second period');
select is(
  (select count(*)::int from app.recurring_period_roster('a8260000-0000-4000-8000-000000000001', pg_temp.k(1), 'overdue', null, 50, 0)),
  2, 'filter: overdue');
select is(
  (select count(*)::int from app.recurring_period_roster('a8260000-0000-4000-8000-000000000001', pg_temp.k(1), 'all', 'chid', 50, 0)),
  1, 'search by name');
select ok(
  (select missed_count >= 2 and outstanding_kobo >= 1000000
     from app.recurring_period_roster('a8260000-0000-4000-8000-000000000001', pg_temp.k(1), 'all', 'Chidi', 50, 0)),
  'Chidi has missed at least two periods and owes at least ₦10,000');
select is(
  (select count(*)::int from app.recurring_period_roster('a8260000-0000-4000-8000-000000000001', pg_temp.k(1), 'missed_2', null, 50, 0)
    where full_name = 'Ada Payer'),
  0, 'Ada (one missed period) is not among those who missed two or more');
select is(
  (select blocked_reason from app.recurring_period_roster('a8260000-0000-4000-8000-000000000001', pg_temp.k(1), 'all', 'Ada', 50, 0)),
  null, 'Ada can still be reminded (she owes the middle period)');

select is(
  (select string_agg(state, ',' order by period_start)
     from app.recurring_member_history('a8260000-0000-4000-8000-000000000001', 'a8240000-0000-4000-8000-000000000001')),
  'paid,overdue,paid', 'Ada''s history across the plan');
select is(
  (select payment_reference from app.recurring_member_history('a8260000-0000-4000-8000-000000000001', 'a8240000-0000-4000-8000-000000000001')
    where cycle_key = pg_temp.k(1)),
  'KLK-' || lpad('8201', 26, '0'), 'history names the payment that settled the period');

-- ── 5. Reminders ────────────────────────────────────────────────────────────

create temporary table tmp_rem as
select * from app.send_recurring_payment_reminders(
  'a8260000-0000-4000-8000-000000000001',
  array['a8240000-0000-4000-8000-000000000001', 'a8240000-0000-4000-8000-000000000003']::uuid[],
  pg_temp.k(1), 'r82-remind-first');
select is((select sent_count || '/' || skipped_paid from tmp_rem), '1/1', 'reminding about the first period skips Ada, who paid it');

reset role;

select is(
  (select cycle_key from public.payment_reminder_batches where id = (select batch_id from tmp_rem)),
  pg_temp.k(1), 'the batch records the period');

-- What the worker would put in Chidi's email, read at send time.
insert into public.notification_events (community_id, event_type, event_key, actor_type, object_type, object_id)
select 'a8220000-0000-4000-8000-00000000000a', 'collection.remind_unpaid', 'collection.remind_unpaid:' || b.audit_log_id,
       'officer', 'collection', 'a8260000-0000-4000-8000-000000000001'
from public.payment_reminder_batches b where b.id = (select batch_id from tmp_rem);
insert into public.notification_deliveries (id, notification_event_id, community_id, recipient_member_id, channel, status, error_code)
select 'a8290000-0000-4000-8000-000000000001', e.id, e.community_id, 'a8240000-0000-4000-8000-000000000003', 'email', 'skipped', 'test_fixture'
from public.notification_events e where e.event_key = 'collection.remind_unpaid:' ||
  (select audit_log_id from public.payment_reminder_batches where id = (select batch_id from tmp_rem));

select ok(
  (select (j ->> 'count')::int >= 2 and (j -> 'periods' -> 0 ->> 'amount_kobo')::bigint = 500000
          and (j -> 'periods' -> 0 ->> 'overdue')::boolean
     from (select app.reminder_delivery_outstanding('a8290000-0000-4000-8000-000000000001') as j) x),
  'the send-time read lists Chidi''s outstanding periods, oldest first, ₦5,000 each');

-- Chidi pays the first period after the reminder was queued.
do $$ begin perform pg_temp.issue_pass('chidi', 'a8240000-0000-4000-8000-000000000003'); end $$;
insert into tmp_att values ('chidi-m1', pg_temp.pay('chidi-m1', 8206, 'a8240000-0000-4000-8000-000000000003', pg_temp.tok('chidi'), pg_temp.k(1)));
select is(pg_temp.capture(8206, (select id from tmp_att where label = 'chidi-m1')), 'completed', 'Chidi pays the first period');
select is(
  (app.reminder_delivery_outstanding('a8290000-0000-4000-8000-000000000001') ->> 'count')::int, 0,
  'the reminder about the first period now has nothing to say: it is not sent');

-- ── 6. Changing the plan: future periods only ───────────────────────────────

select pg_temp.as_owner();
select throws_ok(
  $$ select app.update_recurring_plan('a8260000-0000-4000-8000-000000000001', 700000, 4::smallint, 5::smallint, null, 6::smallint) $$,
  'P0001', null, 'a published amount needs a second approver (20261203100000; see test 83)');
select lives_ok(
  $$ select app.update_recurring_plan('a8260000-0000-4000-8000-000000000001', null, 4::smallint, 5::smallint, null, 6::smallint) $$,
  'the owner raises the grace to 5 days');
select throws_ok(
  $$ select app.update_recurring_plan('a8260000-0000-4000-8000-000000000001', null, 4::smallint, 5::smallint, null, 2::smallint) $$,
  'P0001', null, 'the plan cannot end before the periods already open');
select throws_ok(
  $$ select app.update_recurring_plan('a8260000-0000-4000-8000-000000000001', null, 40::smallint, 5::smallint, null, 6::smallint) $$,
  'P0001', null, 'a due date outside the period is refused');
select is(
  (select count(*)::int from public.obligations
    where collection_id = 'a8260000-0000-4000-8000-000000000001' and expected_amount_kobo <> 500000),
  0, 'opened periods keep ₦5,000');

select is(
  (select cycle_key from app.open_collection_cycle('a8260000-0000-4000-8000-000000000001')),
  pg_temp.k(4), 'the owner opens next month early');
select is(
  (select count(*)::int || '/' || min(expected_amount_kobo) from public.obligations
    where collection_id = 'a8260000-0000-4000-8000-000000000001' and cycle_key = pg_temp.k(4)),
  '4/500000', 'the new period asks all four members (Dayo included) for the plan amount');
select is(
  (select grace_days from public.collection_cycles where collection_id = 'a8260000-0000-4000-8000-000000000001' and cycle_key = pg_temp.k(4)),
  5::smallint, 'and uses the new grace');
select is(
  (select grace_days from public.collection_cycles where collection_id = 'a8260000-0000-4000-8000-000000000001' and cycle_key = pg_temp.k(1)),
  3::smallint, 'an earlier period keeps its grace');

select lives_ok(
  $$ select app.update_recurring_plan('a8260000-0000-4000-8000-000000000001', null, 4::smallint, 5::smallint, null, 4::smallint) $$,
  'the plan is shortened to the four periods open');
select throws_ok(
  $$ select app.open_collection_cycle('a8260000-0000-4000-8000-000000000001') $$,
  'P0001', 'PLAN_ENDED: every period of this plan has already been opened', 'no period opens past the end');

-- ── 7. Access ───────────────────────────────────────────────────────────────

select pg_temp.as_outsider();
select throws_ok(
  format($$ select * from app.recurring_period_roster('a8260000-0000-4000-8000-000000000001', %L) $$, pg_temp.k(1)),
  '42501', null, 'someone outside the community cannot read the roster');
select throws_ok(
  $$ select * from app.recurring_obligation_states('a8260000-0000-4000-8000-000000000001') $$,
  '42501', null, 'no client role can call the internal state function');
reset role;

select throws_ok(
  format($$ update public.obligations set status = 'paid'
            where member_id = 'a8240000-0000-4000-8000-000000000003' and cycle_key = %L $$, pg_temp.k(2)),
  'P0001', null, 'a period still cannot be marked paid by hand');

select * from finish();
rollback;
