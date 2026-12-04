-- ─────────────────────────────────────────────────────────────────────────────
-- 93 — The opened bulk class at its limits (20261204100200)
--
-- 44 proves the bulk caps' configured values and one bulk grant. This file
-- proves the caps bind where they should once real bulk traffic exists:
--
--   A. L4 boundary: with 499 bulk grants in the last 24 h, the 500th bulk
--      reservation is granted and the 501st is deferred
--      (provider_daily_limited): pending, address kept, attempt undone, no
--      ledger row, retried when the oldest grant leaves the 24 h window.
--   B. Class independence: with bulk at its daily cap, a transactional
--      reservation is still granted, and counted only as transactional.
--   C. L1 applies to bulk: an address with 3 grants in 24 h is not emailed a
--      4th time (address_limited → skipped recipient_rate_limited, address
--      erased, no ledger row). Bulk rows are never 'essential', so L1 is
--      never skipped for them.
--
-- Runs in one transaction and rolls back. The ledger may already hold rows
-- from other suites on a shared local stack, so the L4 pre-fill tops the
-- bulk window up to exactly 499 rather than assuming it is empty.
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
select plan(20);


-- ── Fixtures ────────────────────────────────────────────────────────────────
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at) values
  ('e9300000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'owner@p93b.example.test', now());
insert into public.users (id, full_name, email) values
  ('e9300000-0000-4000-8000-000000000001', 'P93B Owner', 'owner@p93b.example.test')
on conflict (id) do update set full_name = excluded.full_name, email = excluded.email;

-- 01: the deliveries under test. 02 and 03: carry the pre-fill, so 01's own
-- L2 (100/community/h) is never what binds.
insert into public.communities (id, slug, name, type, is_personal, created_by) values
  ('e9310000-0000-4000-8000-000000000001', 'p93b-bulk-01', 'P93B Bulk 01', 'social_group', false, 'e9300000-0000-4000-8000-000000000001'),
  ('e9310000-0000-4000-8000-000000000002', 'p93b-bulk-02', 'P93B Bulk 02', 'social_group', false, 'e9300000-0000-4000-8000-000000000001'),
  ('e9310000-0000-4000-8000-000000000003', 'p93b-bulk-03', 'P93B Bulk 03', 'social_group', false, 'e9300000-0000-4000-8000-000000000001');

insert into public.notification_events (id, community_id, event_type, event_key, actor_type, actor_user_id, object_type, object_id, payload) values
  ('e9320000-0000-4000-8000-000000000001', 'e9310000-0000-4000-8000-000000000001', 'member.create', 'p93b-01', 'officer', 'e9300000-0000-4000-8000-000000000001', 'member', 'e9330000-0000-4000-8000-0000000000a1', '{}'),
  ('e9320000-0000-4000-8000-000000000002', 'e9310000-0000-4000-8000-000000000001', 'member.create', 'p93b-02', 'officer', 'e9300000-0000-4000-8000-000000000001', 'member', 'e9330000-0000-4000-8000-0000000000a2', '{}'),
  ('e9320000-0000-4000-8000-000000000003', 'e9310000-0000-4000-8000-000000000001', 'member.create', 'p93b-03', 'officer', 'e9300000-0000-4000-8000-000000000001', 'member', 'e9330000-0000-4000-8000-0000000000a3', '{}'),
  ('e9320000-0000-4000-8000-000000000004', 'e9310000-0000-4000-8000-000000000001', 'member.create', 'p93b-04', 'officer', 'e9300000-0000-4000-8000-000000000001', 'member', 'e9330000-0000-4000-8000-0000000000a4', '{}');

--   B1: bulk, the 500th grant.          B2: bulk, the 501st (deferred).
--   T1: transactional, with bulk full.  B3: bulk, to an address at its L1 cap.
insert into public.notification_deliveries
  (id, notification_event_id, community_id, channel, status,
   recipient_address, recipient_address_assurance, attempt_count,
   send_class, created_at)
values
  ('e9330000-0000-4000-8000-000000000001', 'e9320000-0000-4000-8000-000000000001', 'e9310000-0000-4000-8000-000000000001', 'email', 'pending', 'b1@p93b.example.test', 'unverified_supplied', 0, 'bulk',          now() - interval '5 minutes'),
  ('e9330000-0000-4000-8000-000000000002', 'e9320000-0000-4000-8000-000000000002', 'e9310000-0000-4000-8000-000000000001', 'email', 'pending', 'b2@p93b.example.test', 'unverified_supplied', 0, 'bulk',          now() - interval '4 minutes'),
  ('e9330000-0000-4000-8000-000000000003', 'e9320000-0000-4000-8000-000000000003', 'e9310000-0000-4000-8000-000000000001', 'email', 'pending', 't1@p93b.example.test', 'unverified_supplied', 0, 'transactional', now() - interval '3 minutes'),
  ('e9330000-0000-4000-8000-000000000004', 'e9320000-0000-4000-8000-000000000004', 'e9310000-0000-4000-8000-000000000001', 'email', 'pending', 'b3@p93b.example.test', 'unverified_supplied', 0, 'bulk',          now() - interval '2 minutes');

create function pg_temp.claim_and_reserve(p_id uuid)
returns text language plpgsql as $$
declare
  v_claimed boolean;
  v_result text;
begin
  select claimed into v_claimed from app.claim_notification_delivery(p_id, 300);
  if not v_claimed then
    return 'claim_failed';
  end if;
  select reservation into v_result from app.reserve_email_attempt(p_id);
  return v_result;
end $$;

-- ── Pre-fill: bulk grants in the last 24 h, topped up to exactly 499 ───────
-- Spread over 1–23 h ago: none in the last second (L5), at most a few per
-- hour (L3 1000/h), on addresses of their own (L1), in communities 02/03 (L2).
insert into public.notification_send_attempts
  (delivery_id, community_id, address_key, send_class, attempted_at)
select
  'e9330000-0000-4000-8000-000000000001'::uuid,
  case when i % 2 = 0 then 'e9310000-0000-4000-8000-000000000002'::uuid
       else 'e9310000-0000-4000-8000-000000000003'::uuid end,
  'prefill-' || i || '@p93b.example.test',
  'bulk',
  now() - interval '1 hour' - make_interval(secs => i * 79)
from generate_series(1, greatest(0, 499 - (
  select count(*)::int from public.notification_send_attempts
  where send_class = 'bulk' and attempted_at > now() - interval '24 hours'))) i;

select is(
  (select count(*)::int from public.notification_send_attempts
    where send_class = 'bulk' and attempted_at > now() - interval '24 hours'),
  499,
  'setup: 499 bulk grants in the 24 h window');


-- ── A. L4 boundary for bulk (500/day) ───────────────────────────────────────
select is(
  pg_temp.claim_and_reserve('e9330000-0000-4000-8000-000000000001'::uuid),
  'granted',
  'A: the 500th bulk reservation in 24 h is granted');
select is(
  (select count(*)::int from public.notification_send_attempts
    where delivery_id = 'e9330000-0000-4000-8000-000000000001'::uuid and send_class = 'bulk' and attempted_at = now()),
  1,
  'A: and recorded once in the bulk ledger');

select is(
  pg_temp.claim_and_reserve('e9330000-0000-4000-8000-000000000002'::uuid),
  'provider_daily_limited',
  'A: the 501st bulk reservation is deferred by L4 (L4 is checked before L5)');
select is(
  (select status::text from public.notification_deliveries where id = 'e9330000-0000-4000-8000-000000000002'::uuid),
  'pending',
  'A: deferred, not skipped');
select is(
  (select attempt_count from public.notification_deliveries where id = 'e9330000-0000-4000-8000-000000000002'::uuid),
  0,
  'A: the attempt is undone');
select is(
  (select recipient_address from public.notification_deliveries where id = 'e9330000-0000-4000-8000-000000000002'::uuid),
  'b2@p93b.example.test',
  'A: the address is kept (only waiting its turn)');
select is(
  (select count(*)::int from public.notification_send_attempts
    where delivery_id = 'e9330000-0000-4000-8000-000000000002'::uuid),
  0,
  'A: no ledger row for the deferral');
select is(
  (select next_retry_at from public.notification_deliveries where id = 'e9330000-0000-4000-8000-000000000002'::uuid),
  (select min(attempted_at) + interval '24 hours' from public.notification_send_attempts
    where send_class = 'bulk' and attempted_at > now() - interval '24 hours'),
  'A: retried when the oldest bulk grant leaves the 24 h window');
select ok(
  (select next_retry_at > now() from public.notification_deliveries where id = 'e9330000-0000-4000-8000-000000000002'::uuid),
  'A: next_retry_at is in the future');


-- ── B. Class independence: transactional is not held back by full bulk ─────
select is(
  pg_temp.claim_and_reserve('e9330000-0000-4000-8000-000000000003'::uuid),
  'granted',
  'B: a transactional reservation is granted while bulk is at its daily cap');
select is(
  (select send_class::text from public.notification_send_attempts
    where delivery_id = 'e9330000-0000-4000-8000-000000000003'::uuid),
  'transactional',
  'B: counted as transactional');
select is(
  (select count(*)::int from public.notification_send_attempts
    where send_class = 'bulk' and attempted_at > now() - interval '24 hours'),
  500,
  'B: the bulk window is unchanged by it (500)');


-- ── C. L1 applies to bulk (3 per address per 24 h) ──────────────────────────
-- Three earlier grants to B3's address (any class counts: L1 is per address).
-- B3 is reserved with bulk L4 full, which proves L1 is checked first.
insert into public.notification_send_attempts
  (delivery_id, community_id, address_key, send_class, attempted_at)
select 'e9330000-0000-4000-8000-000000000004'::uuid, 'e9310000-0000-4000-8000-000000000002'::uuid,
       'b3@p93b.example.test', 'bulk', now() - make_interval(hours => h)
from generate_series(2, 4) h;

select is(
  (select communication_category is distinct from 'essential'
     from public.notification_deliveries where id = 'e9330000-0000-4000-8000-000000000004'::uuid),
  true,
  'C: B3 is not essential, so L1 applies');
select is(
  pg_temp.claim_and_reserve('e9330000-0000-4000-8000-000000000004'::uuid),
  'address_limited',
  'C: a 4th email to the address in 24 h is refused by L1');
select is(
  (select status::text from public.notification_deliveries where id = 'e9330000-0000-4000-8000-000000000004'::uuid),
  'skipped',
  'C: terminally skipped');
select is(
  (select error_code from public.notification_deliveries where id = 'e9330000-0000-4000-8000-000000000004'::uuid),
  'recipient_rate_limited',
  'C: with the stable reason recipient_rate_limited');
select is(
  (select recipient_address from public.notification_deliveries where id = 'e9330000-0000-4000-8000-000000000004'::uuid),
  null,
  'C: the address is erased');
select is(
  (select attempt_count from public.notification_deliveries where id = 'e9330000-0000-4000-8000-000000000004'::uuid),
  0,
  'C: the attempt is undone');
select is(
  (select count(*)::int from public.notification_send_attempts
    where address_key = 'b3@p93b.example.test' and attempted_at > now() - interval '24 hours'),
  3,
  'C: no 4th ledger row for the address');


select * from finish();
rollback;
