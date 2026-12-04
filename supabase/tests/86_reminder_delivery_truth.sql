-- ─────────────────────────────────────────────────────────────────────────────
-- 86 — Payment reminders: truthful delivery state and a fair cooldown
--      (20261204100100) + the bulk send class opened (20261204100200)
--
--   · the delivery-state reader is server-only; the batch summary needs
--     transaction.view
--   · a reminder the worker has not processed yet is "queued" and holds the
--     24-hour cooldown (two clicks cannot both send)
--   · after processing each member's reminder reads as what happened:
--     skipped:<reason>, deferred, sent, in_app:<reason>, failed:<reason>, and
--     a send-time "already paid" is a skip, not a failure
--   · only skipped and failed reminders give the cooldown back
--   · the batch summary counts each outcome, names the commonest skip reason,
--     and says whether email can go out at all (sender switch + caps)
--
-- The worker's processing is simulated by writing the notification event and
-- delivery rows it would write; nothing is sent.
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
select plan(30);

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at) values
  ('a8610000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner@truth.example.test',    now()),
  ('a8610000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'stranger@truth.example.test', now()),
  ('a8610000-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'linked@truth.example.test',   now());
insert into public.users (id, full_name, email) values
  ('a8610000-0000-4000-8000-000000000001', 'Truth Owner',    'owner@truth.example.test'),
  ('a8610000-0000-4000-8000-000000000002', 'Truth Stranger', 'stranger@truth.example.test'),
  ('a8610000-0000-4000-8000-000000000003', 'Linked Lola',    'linked@truth.example.test')
on conflict (id) do update set full_name = excluded.full_name;

insert into public.communities (id, slug, name, type, is_personal, created_by) values
  ('a8620000-0000-4000-8000-00000000000a', 'truth-tests', 'Truth Tests', 'social_group', false, 'a8610000-0000-4000-8000-000000000001');
insert into public.officer_terms (community_id, user_id, role, actor_name_snapshot, start_reason, scope) values
  ('a8620000-0000-4000-8000-00000000000a', 'a8610000-0000-4000-8000-000000000001', 'owner', 'Truth Owner', 'created', null);

insert into public.collections
  (id, community_id, slug, name, category, participation_mode, audience_mode, amount_model, fixed_amount_kobo,
   status, visibility, fee_mode, created_by)
values
  ('a8650000-0000-4000-8000-000000000001', 'a8620000-0000-4000-8000-00000000000a', 'truth-levy', 'Truth Levy',
   'dues', 'managed', 'all_members', 'fixed', 500000, 'active', 'unlisted', 'community_absorbs', 'a8610000-0000-4000-8000-000000000001');

insert into public.members (id, community_id, full_name, email, phone_e164, member_code, status, joined_via, user_id, claimed_at) values
  ('a8630000-0000-4000-8000-000000000001', 'a8620000-0000-4000-8000-00000000000a', 'M1 Notice',   'm1@truth.example.test', '+2348000086001', 'T1', 'active', 'manual', null, null),
  ('a8630000-0000-4000-8000-000000000002', 'a8620000-0000-4000-8000-00000000000a', 'M2 Deferred', 'm2@truth.example.test', '+2348000086002', 'T2', 'active', 'manual', null, null),
  ('a8630000-0000-4000-8000-000000000003', 'a8620000-0000-4000-8000-00000000000a', 'M3 Sent',     'm3@truth.example.test', '+2348000086003', 'T3', 'active', 'manual', null, null),
  ('a8630000-0000-4000-8000-000000000004', 'a8620000-0000-4000-8000-00000000000a', 'M4 PaidLate', 'm4@truth.example.test', '+2348000086004', 'T4', 'active', 'manual', null, null),
  ('a8630000-0000-4000-8000-000000000005', 'a8620000-0000-4000-8000-00000000000a', 'M5 Failed',   'm5@truth.example.test', '+2348000086005', 'T5', 'active', 'manual', null, null),
  ('a8630000-0000-4000-8000-000000000006', 'a8620000-0000-4000-8000-00000000000a', 'M6 NoRow',    'm6@truth.example.test', '+2348000086006', 'T6', 'active', 'manual', null, null),
  ('a8630000-0000-4000-8000-000000000007', 'a8620000-0000-4000-8000-00000000000a', 'M7 Linked',   null,                    '+2348000086007', 'T7', 'active', 'manual', 'a8610000-0000-4000-8000-000000000003', now());

create temporary table t_batch (label text primary key, id uuid, audit uuid);
grant all on t_batch to authenticated;

create function pg_temp.member(n integer) returns uuid language sql as $$
  select ('a8630000-0000-4000-8000-00000000000' || n)::uuid
$$;
create function pg_temp.state(n integer) returns text language sql as $$
  select app.payment_reminder_delivery_state((select audit from t_batch where label = 'first'), pg_temp.member(n))
$$;


-- ── Access ──────────────────────────────────────────────────────────────────

select ok(
  not has_function_privilege('authenticated', 'app.payment_reminder_delivery_state(uuid, uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'app.payment_reminder_delivery_state(uuid, uuid)', 'EXECUTE'),
  'the delivery-state reader is not callable by clients');
select ok(
  has_function_privilege('authenticated', 'app.payment_reminder_recent_batches(uuid, integer)', 'EXECUTE')
  and not has_function_privilege('anon', 'app.payment_reminder_recent_batches(uuid, integer)', 'EXECUTE'),
  'the batch summary is for signed-in officers only');


-- ── The organiser sends one batch to all seven ──────────────────────────────

set local role authenticated;
set local request.jwt.claims = '{"sub":"a8610000-0000-4000-8000-000000000001","role":"authenticated"}';

insert into t_batch (label, id)
select 'first', batch_id from app.send_payment_reminders(
  'a8650000-0000-4000-8000-000000000001',
  array(select pg_temp.member(n) from generate_series(1, 7) n),
  'truth-batch-0001');

select is(
  (select count(*)::integer from app.payment_reminder_roster('a8650000-0000-4000-8000-000000000001', 'all', null, 50, 0)
    where last_email_status = 'queued' and blocked_reason = 'cooldown'),
  7, 'before the worker runs, every reminder is queued — not "sent" — and holds the cooldown');
select is(
  (select queued_count || '/' || member_count from app.payment_reminder_recent_batches('a8650000-0000-4000-8000-000000000001', 5)),
  '7/7', 'the batch summary says seven queued');
select is(
  (select sent_count from app.send_payment_reminders('a8650000-0000-4000-8000-000000000001',
     array[pg_temp.member(1)], 'truth-batch-0002')),
  0, 'a second click while the first is still queued cannot pass the cooldown');

set local request.jwt.claims = '{"sub":"a8610000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok(
  $$ select * from app.payment_reminder_recent_batches('a8650000-0000-4000-8000-000000000001', 5) $$,
  '42501', null, 'someone without transaction.view cannot read the batch summary');

reset role;
update t_batch set audit = (select audit_log_id from public.payment_reminder_batches where id = t_batch.id) where label = 'first';


-- ── The worker processes the batch (simulated) ──────────────────────────────

insert into public.notification_events (community_id, event_type, event_key, actor_type, actor_user_id, object_type, object_id, payload)
values ('a8620000-0000-4000-8000-00000000000a', 'collection.remind_unpaid',
        'collection.remind_unpaid:' || (select audit from t_batch where label = 'first'),
        'officer', 'a8610000-0000-4000-8000-000000000001', 'collection', 'a8650000-0000-4000-8000-000000000001', '{}'::jsonb);

create function pg_temp.event() returns uuid language sql as $$
  select id from public.notification_events
  where event_key = 'collection.remind_unpaid:' || (select audit from t_batch where label = 'first')
$$;

-- M1: email skipped, community notice missing.
insert into public.notification_deliveries (notification_event_id, community_id, recipient_member_id, channel, status, error_code, send_class, communication_category)
values (pg_temp.event(), 'a8620000-0000-4000-8000-00000000000a', pg_temp.member(1), 'email', 'skipped', 'community_notice_missing', 'bulk', 'payment');
-- M2: pending, deferred by the daily limit (next_retry_at in the future).
insert into public.notification_deliveries (notification_event_id, community_id, recipient_member_id, recipient_address, recipient_address_assurance, channel, status, next_retry_at, send_class, communication_category)
values (pg_temp.event(), 'a8620000-0000-4000-8000-00000000000a', pg_temp.member(2), 'm2@truth.example.test', 'unverified_supplied', 'email', 'pending', now() + interval '6 hours', 'bulk', 'payment');
-- M3: the provider accepted it.
insert into public.notification_deliveries (notification_event_id, community_id, recipient_member_id, recipient_address, recipient_address_assurance, channel, status, provider_message_id, send_class, communication_category)
values (pg_temp.event(), 'a8620000-0000-4000-8000-00000000000a', pg_temp.member(3), 'm3@truth.example.test', 'unverified_supplied', 'email', 'sent', 'msg-truth-3', 'bulk', 'payment');
-- M4: the send-time re-check found the member had paid.
insert into public.notification_deliveries (notification_event_id, community_id, recipient_member_id, recipient_address, recipient_address_assurance, channel, status, error_code, send_class, communication_category)
values (pg_temp.event(), 'a8620000-0000-4000-8000-00000000000a', pg_temp.member(4), 'm4@truth.example.test', 'unverified_supplied', 'email', 'dead', 'already_paid', 'bulk', 'payment');
-- M5: ran out of retries.
insert into public.notification_deliveries (notification_event_id, community_id, recipient_member_id, recipient_address, recipient_address_assurance, channel, status, error_code, send_class, communication_category)
values (pg_temp.event(), 'a8620000-0000-4000-8000-00000000000a', pg_temp.member(5), 'm5@truth.example.test', 'unverified_supplied', 'email', 'dead', 'provider_rejected', 'bulk', 'payment');
-- M6: nothing written for this member.
-- M7: linked account — in-app delivered, email skipped.
insert into public.notification_deliveries (notification_event_id, community_id, recipient_member_id, recipient_user_id, channel, status)
values (pg_temp.event(), 'a8620000-0000-4000-8000-00000000000a', pg_temp.member(7), 'a8610000-0000-4000-8000-000000000003', 'in_app', 'sent');
insert into public.notification_deliveries (notification_event_id, community_id, recipient_member_id, recipient_user_id, channel, status, error_code, send_class, communication_category)
values (pg_temp.event(), 'a8620000-0000-4000-8000-00000000000a', pg_temp.member(7), 'a8610000-0000-4000-8000-000000000003', 'email', 'skipped', 'unverified_account_email', 'bulk', 'payment');


-- ── Each member's reminder reads as what happened ───────────────────────────

select is(pg_temp.state(1), 'skipped:community_notice_missing', 'M1: skipped, with the reason');
select is(pg_temp.state(2), 'deferred', 'M2: deferred by a sending limit — not sent');
select is(pg_temp.state(3), 'sent', 'M3: sent (the provider accepted it)');
select is(pg_temp.state(4), 'skipped:already_paid', 'M4: paid before it went out — a skip, not a failure');
select is(pg_temp.state(5), 'failed:provider_rejected', 'M5: failed, with the code');
select is(pg_temp.state(6), 'skipped:no_recipient', 'M6: nothing to send to');
select is(pg_temp.state(7), 'in_app:unverified_account_email', 'M7: reached their Kolekto inbox; no email');

update public.notification_deliveries set next_retry_at = now() - interval '1 second'
 where notification_event_id = pg_temp.event() and recipient_member_id = pg_temp.member(2);
select is(pg_temp.state(2), 'queued', 'a pending email whose retry time has come is queued again');
update public.notification_deliveries set next_retry_at = now() + interval '6 hours'
 where notification_event_id = pg_temp.event() and recipient_member_id = pg_temp.member(2);


-- ── The cooldown: only skipped and failed give it back ──────────────────────

set local role authenticated;
set local request.jwt.claims = '{"sub":"a8610000-0000-4000-8000-000000000001","role":"authenticated"}';

create temporary table t_roster as
  select member_code, last_email_status, blocked_reason, can_remind, reminder_count
  from app.payment_reminder_roster('a8650000-0000-4000-8000-000000000001', 'all', null, 50, 0);

select ok((select can_remind from t_roster where member_code = 'T1'), 'M1 (skipped) can be reminded again at once');
select is((select blocked_reason from t_roster where member_code = 'T2'), 'cooldown', 'M2 (deferred, still on its way) stays in cooldown');
select is((select blocked_reason from t_roster where member_code = 'T3'), 'cooldown', 'M3 (sent) stays in cooldown');
select ok((select can_remind from t_roster where member_code = 'T4'), 'M4 (skipped: paid) is not held by the cooldown');
select ok((select can_remind from t_roster where member_code = 'T5'), 'M5 (failed) can be reminded again');
select ok((select can_remind from t_roster where member_code = 'T6'), 'M6 (nothing sent) can be reminded again');
select is((select blocked_reason from t_roster where member_code = 'T7'), 'cooldown', 'M7 (reached in-app) stays in cooldown');
select is((select last_email_status from t_roster where member_code = 'T2'), 'deferred', 'the roster shows the delivery state, not "pending"');


-- ── The batch summary ───────────────────────────────────────────────────────

select is(
  (select queued_count || '/' || deferred_count || '/' || sent_count || '/' || in_app_count || '/' || skipped_count || '/' || failed_count
     from app.payment_reminder_recent_batches('a8650000-0000-4000-8000-000000000001', 5)
    where batch_id = (select id from t_batch where label = 'first')),
  '0/1/1/1/3/1', 'queued 0 / deferred 1 / sent 1 / in-app 1 / skipped 3 / failed 1');
select is(
  (select top_skip_reason from app.payment_reminder_recent_batches('a8650000-0000-4000-8000-000000000001', 5)
    where batch_id = (select id from t_batch where label = 'first')),
  'already_paid', 'the commonest skip reason (ties broken by name)');

reset role;
update public.notification_sender_state set email_sending_enabled = false where id;
set local role authenticated;
select is(
  (select bool_and(email_available) from app.payment_reminder_recent_batches('a8650000-0000-4000-8000-000000000001', 5)),
  false, 'with the sender switched off, the summary says email cannot go out');
reset role;
update public.notification_sender_state set email_sending_enabled = true where id;
set local role authenticated;
select is(
  (select bool_and(email_available) from app.payment_reminder_recent_batches('a8650000-0000-4000-8000-000000000001', 5)),
  true, 'with the sender on and the bulk class open, email can go out');


-- ── Sending again ───────────────────────────────────────────────────────────

create temporary table t_again as
  select * from app.send_payment_reminders('a8650000-0000-4000-8000-000000000001',
    array(select pg_temp.member(n) from generate_series(1, 7) n), 'truth-batch-0003');
select is((select sent_count from t_again), 4, 'the four whose reminder reached nobody are queued again (M1, M4, M5, M6)');
select is((select skipped_cooldown from t_again), 3, 'the three still on their way or reached stay in cooldown (M2, M3, M7)');
select is(
  (select reminder_count from app.payment_reminder_roster('a8650000-0000-4000-8000-000000000001', 'all', 'M1', 50, 0)),
  2, 'every reminder requested is still counted in the history');

reset role;
select is(
  (select l4_daily || '/' || l5_per_second from app.notification_send_limits('bulk')),
  '500/1', 'the reminder send class is open: 500 a day, 1 a second (20261204100200)');

select * from finish();
rollback;
