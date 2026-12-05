-- ─────────────────────────────────────────────────────────────────────────────
-- 90 — "Payment started" is sent only while the payment is in progress
--      (20261205100200)
--
--   · app.recheck_delivery_eligibility refuses a payment.initialized email
--     once its attempt has left created/initialized (completed, failed,
--     expired, needs_review…): payment_no_longer_in_progress
--   · it does not touch the other payment emails (the receipt still goes)
--   · session 81: "not completed" (payment.failed) is refused once money is
--     recorded for the attempt — payment_no_longer_failed — and "being
--     verified" (payment.needs_review) once it is settled —
--     payment_no_longer_under_review; a failed email for a closed attempt
--     still goes
--   · at send time (claim → reserve) the stale email is skipped with that
--     code and consumes no attempt — the race where the receipt is processed
--     before the delayed "started" email
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
select plan(14);

insert into auth.users (id, instance_id, aud, role, email) values
  ('e9010000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner@started.example.test');
insert into public.users (id, full_name, email) values
  ('e9010000-0000-4000-8000-000000000001', 'Started Owner', 'owner@started.example.test')
on conflict (id) do update set full_name = excluded.full_name;
insert into public.communities (id, slug, name, type, is_personal, created_by) values
  ('e9020000-0000-4000-8000-00000000000a', 'started-tests', 'Started Tests', 'social_group', false, 'e9010000-0000-4000-8000-000000000001');
insert into public.officer_terms (community_id, user_id, role, actor_name_snapshot, start_reason) values
  ('e9020000-0000-4000-8000-00000000000a', 'e9010000-0000-4000-8000-000000000001', 'owner', 'Started Owner', 'created');
insert into public.members (id, community_id, full_name, phone_e164, member_code, status, joined_via) values
  ('e9030000-0000-4000-8000-000000000001', 'e9020000-0000-4000-8000-00000000000a', 'Started Ada', '+2348097790001', 'ST/0001', 'active', 'manual');
insert into public.collections
  (id, community_id, slug, name, category, participation_mode, amount_model, fixed_amount_kobo,
   min_amount_kobo, max_amount_kobo, target_amount_kobo, deadline_at, status, visibility, fee_mode,
   collect_attendee_details, close_when_target_reached, created_by)
values
  ('e9040000-0000-4000-8000-000000000001', 'e9020000-0000-4000-8000-00000000000a', 'started-dues', 'Started Dues',
   'dues', 'managed', 'fixed', 500000, null, null, null, null, 'active', 'unlisted', 'community_absorbs',
   false, false, 'e9010000-0000-4000-8000-000000000001');
insert into public.obligations (id, community_id, collection_id, member_id, expected_amount_kobo) values
  ('e9060000-0000-4000-8000-000000000001', 'e9020000-0000-4000-8000-00000000000a', 'e9040000-0000-4000-8000-000000000001', 'e9030000-0000-4000-8000-000000000001', 500000);

create temporary table t_ids (name text primary key, id uuid);

create function pg_temp.pass() returns text language plpgsql as $$
declare
  v_token text := encode(extensions.gen_random_bytes(32), 'hex');
  v_mi    uuid;
begin
  insert into public.membership_ids (community_id, member_id, membership_id, canonical_id, prefix, separator, last2)
  values ('e9020000-0000-4000-8000-00000000000a', 'e9030000-0000-4000-8000-000000000001', 'STR/X0001',
          app.canonical_membership_id('STR/X0001'), 'STR', '/', '01')
  returning id into v_mi;
  insert into public.membership_access_grants (token_hash, membership_id_id, member_id, collection_id, community_id, expires_at)
  values (extensions.digest(v_token, 'sha256'), v_mi, 'e9030000-0000-4000-8000-000000000001',
          'e9040000-0000-4000-8000-000000000001', 'e9020000-0000-4000-8000-00000000000a', now() + interval '30 minutes');
  return v_token;
end;
$$;

insert into t_ids
select 'A', attempt_id from app.create_payment_attempt(
  'e9040000-0000-4000-8000-000000000001', 'started-key-0001', 'KLK-' || lpad('900001', 26, '0'), 'fake',
  'e9030000-0000-4000-8000-000000000001',
  'Test Payer', 'payer@example.test', '+2348000000000', '{}'::jsonb, '{}'::text[],
  null, null, 500000, 2500, 7500, 0, 10000, 500000, 490000, 5000,
  'community_absorbs', '2026-11-founder', pg_temp.pass());
select app.mark_payment_attempt_initialized((select id from t_ids where name = 'A'), 'FAKE_ACC_ST1');

-- The worker's rows for "payment started" and the receipt (as notification-payment.ts writes them).
insert into public.notification_events (id, community_id, event_type, event_key, actor_type, object_type, object_id, payload) values
  ('e9070000-0000-4000-8000-000000000001', 'e9020000-0000-4000-8000-00000000000a', 'payment.initialized',
   'payment.initialized:started-test', 'system', 'payment_attempt', (select id from t_ids where name = 'A'), '{}'::jsonb),
  ('e9070000-0000-4000-8000-000000000002', 'e9020000-0000-4000-8000-00000000000a', 'payment.captured',
   'payment.captured:started-test', 'system', 'payment_attempt', (select id from t_ids where name = 'A'), '{}'::jsonb),
  ('e9070000-0000-4000-8000-000000000003', 'e9020000-0000-4000-8000-00000000000a', 'payment.failed',
   'payment.failed:started-test', 'system', 'payment_attempt', (select id from t_ids where name = 'A'), '{}'::jsonb),
  ('e9070000-0000-4000-8000-000000000004', 'e9020000-0000-4000-8000-00000000000a', 'payment.needs_review',
   'payment.needs_review:started-test', 'system', 'payment_attempt', (select id from t_ids where name = 'A'), '{}'::jsonb);
insert into public.notification_deliveries
  (id, notification_event_id, community_id, recipient_address, recipient_address_assurance, channel, status, dedupe_key, send_class, communication_category)
values
  ('e9080000-0000-4000-8000-000000000001', 'e9070000-0000-4000-8000-000000000001', 'e9020000-0000-4000-8000-00000000000a',
   'payer@example.test', 'unverified_supplied', 'email', 'pending', 'payment_started:' || (select id from t_ids where name = 'A'), 'transactional', 'essential'),
  ('e9080000-0000-4000-8000-000000000002', 'e9070000-0000-4000-8000-000000000002', 'e9020000-0000-4000-8000-00000000000a',
   'payer@example.test', 'unverified_supplied', 'email', 'pending', 'receipt:' || (select id from t_ids where name = 'A'), 'transactional', 'essential'),
  ('e9080000-0000-4000-8000-000000000003', 'e9070000-0000-4000-8000-000000000003', 'e9020000-0000-4000-8000-00000000000a',
   'payer@example.test', 'unverified_supplied', 'email', 'pending', 'payment_failed:' || (select id from t_ids where name = 'A'), 'transactional', 'essential'),
  ('e9080000-0000-4000-8000-000000000004', 'e9070000-0000-4000-8000-000000000004', 'e9020000-0000-4000-8000-00000000000a',
   'payer@example.test', 'unverified_supplied', 'email', 'pending', 'payment_review:' || (select id from t_ids where name = 'A'), 'transactional', 'essential');


-- ── While the payment is in progress ────────────────────────────────────────

select is(app.recheck_delivery_eligibility('e9080000-0000-4000-8000-000000000001'), null,
  'while the attempt is initialized, "payment started" is eligible');


-- ── The receipt is processed first; the delayed "started" email arrives ─────

select status from app.record_provider_transaction(
  'KLK-' || lpad('900001', 26, '0'), 'fake', 'FAKE_TXN_ST1', 'KLK-' || lpad('900001', 26, '0'), 'succeeded', 'succeeded',
  500000, 'NGN', null, now(), 'card', null, '{"__fake": true}'::jsonb);
select app.complete_payment_capture((select id from t_ids where name = 'A'));

select is(app.recheck_delivery_eligibility('e9080000-0000-4000-8000-000000000001'), 'payment_no_longer_in_progress',
  'once the payment is completed, "payment started" is no longer eligible');
select is(app.recheck_delivery_eligibility('e9080000-0000-4000-8000-000000000002'), null,
  'the receipt for the same attempt is still eligible');
select is(app.recheck_delivery_eligibility('e9080000-0000-4000-8000-000000000003'), 'payment_no_longer_failed',
  'a "not completed" email is refused once a success is recorded for the attempt (late success)');
select is(app.recheck_delivery_eligibility('e9080000-0000-4000-8000-000000000004'), 'payment_no_longer_under_review',
  'a "being verified" email is refused once the payment is settled');

select is((select claimed from app.claim_notification_delivery('e9080000-0000-4000-8000-000000000001', 300)), true,
  'the stale email can still be claimed by a delayed worker');
select is((select reservation from app.reserve_email_attempt('e9080000-0000-4000-8000-000000000001')), 'ineligible',
  'but the send-time reserve refuses it');
select is((select status::text || ':' || error_code from public.notification_deliveries where id = 'e9080000-0000-4000-8000-000000000001'),
  'skipped:payment_no_longer_in_progress', 'it is skipped with the reason');
select is((select attempt_count from public.notification_deliveries where id = 'e9080000-0000-4000-8000-000000000001'), 0,
  'and consumes no send attempt');
select is((select count(*)::integer from public.notification_send_attempts where delivery_id = 'e9080000-0000-4000-8000-000000000001'), 0,
  'nothing is handed to the email provider');


-- ── Other closed states ─────────────────────────────────────────────────────

alter table public.payment_attempts disable trigger payment_attempts_guard_update;
update public.payment_attempts set status = 'expired' where id = (select id from t_ids where name = 'A');
alter table public.payment_attempts enable trigger payment_attempts_guard_update;
select is(app.recheck_delivery_eligibility('e9080000-0000-4000-8000-000000000001'), 'payment_no_longer_in_progress',
  'an expired attempt''s "payment started" is not eligible either');
select is(app.recheck_delivery_eligibility('e9080000-0000-4000-8000-000000000003'), null,
  'a "not completed" email for an attempt that really is closed still goes');

alter table public.payment_attempts disable trigger payment_attempts_guard_update;
update public.payment_attempts set status = 'needs_review', review_reason = 'already_paid' where id = (select id from t_ids where name = 'A');
alter table public.payment_attempts enable trigger payment_attempts_guard_update;
select is(app.recheck_delivery_eligibility('e9080000-0000-4000-8000-000000000003'), 'payment_no_longer_failed',
  'a late success parked for review also makes "not completed" false');
select is(app.recheck_delivery_eligibility('e9080000-0000-4000-8000-000000000004'), null,
  'while under review, "being verified" is true');

select * from finish();
rollback;
