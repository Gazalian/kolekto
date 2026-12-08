-- ─────────────────────────────────────────────────────────────────────────────
-- 99 — app.reserve_email_attempt: the L1 per-address limit is NULL-safe
--      (20261210100000)
--
--   · the live body is the NULL-safe one ("is distinct from 'essential'")
--   · security definer, search_path = '', and no execute for public / anon /
--     authenticated (unchanged from 20261116120000)
--   · a delivery with communication_category NULL counts against L1: at the
--     limit (3 sends to the address in 24 h) it is skipped as
--     recipient_rate_limited and hands nothing to the provider
--   · the same NULL category below the limit is granted
--   · an 'essential' delivery to an address already at the limit is not held
--     by L1
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
select plan(13);

-- ── The definition ──────────────────────────────────────────────────────────

select ok(pg_get_functiondef('app.reserve_email_attempt(uuid)'::regprocedure) ~ 'communication_category is distinct from ''essential''',
  'L1 is wrapped in a NULL-safe essential check');
select ok(pg_get_functiondef('app.reserve_email_attempt(uuid)'::regprocedure) !~ 'communication_category <> ''essential''',
  'the drifted "<>" form is gone');
select is((select prosecdef from pg_proc where oid = 'app.reserve_email_attempt(uuid)'::regprocedure), true,
  'still security definer');
select is((select proconfig from pg_proc where oid = 'app.reserve_email_attempt(uuid)'::regprocedure), array['search_path=""'],
  'search_path is still pinned to empty');
select ok(not has_function_privilege('anon', 'app.reserve_email_attempt(uuid)', 'execute')
       and not has_function_privilege('authenticated', 'app.reserve_email_attempt(uuid)', 'execute'),
  'anon and authenticated still cannot call it');
select ok(not exists (select 1 from pg_proc p, aclexplode(p.proacl) a
                      where p.oid = 'app.reserve_email_attempt(uuid)'::regprocedure and a.grantee = 0),
  'public still has no grant');

-- ── Fixture: two officials with confirmed emails, one access-change event ───

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at) values
  ('e9910000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner@l1null.example.test', now()),
  ('e9910000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'busy@l1null.example.test', now()),
  ('e9910000-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'quiet@l1null.example.test', now());
insert into public.users (id, full_name, email) values
  ('e9910000-0000-4000-8000-000000000001', 'L1 Owner', 'owner@l1null.example.test'),
  ('e9910000-0000-4000-8000-000000000002', 'Busy Official', 'busy@l1null.example.test'),
  ('e9910000-0000-4000-8000-000000000003', 'Quiet Official', 'quiet@l1null.example.test')
on conflict (id) do update set full_name = excluded.full_name;
insert into public.communities (id, slug, name, type, is_personal, created_by) values
  ('e9920000-0000-4000-8000-00000000000a', 'l1-null-tests', 'L1 Null Tests', 'social_group', false, 'e9910000-0000-4000-8000-000000000001');

-- One access-change event per delivery (a recipient gets one row per event and channel).
insert into public.notification_events (id, community_id, event_type, event_key, actor_type, object_type, object_id, payload)
select ('e9970000-0000-4000-8000-0000000000' || k)::uuid, 'e9920000-0000-4000-8000-00000000000a', 'officer.access_changed',
       'officer.access_changed:limit-test-' || k, 'officer', 'officer_term', 'e9990000-0000-4000-8000-000000000001', '{}'::jsonb
from unnest(array['01', '02', '03', '04', '05', 'a1', 'a2', 'a3']) k;

-- Earlier sends, an hour ago (inside L1's 24 h window, outside L5's second):
-- three to busy@ (at the limit), two to quiet@ (below it).
insert into public.notification_deliveries
  (id, notification_event_id, community_id, recipient_user_id, recipient_address, recipient_address_assurance, channel, status, dedupe_key, send_class)
select ('e9980000-0000-4000-8000-00000000000' || n)::uuid, ('e9970000-0000-4000-8000-00000000000' || n)::uuid, 'e9920000-0000-4000-8000-00000000000a',
       u, a, 'verified_account', 'email', 'sent', 'limit_earlier:' || n, 'transactional'
from (values (1, 'e9910000-0000-4000-8000-000000000002'::uuid, 'busy@l1null.example.test'),
             (2, 'e9910000-0000-4000-8000-000000000002'::uuid, 'busy@l1null.example.test'),
             (3, 'e9910000-0000-4000-8000-000000000002'::uuid, 'busy@l1null.example.test'),
             (4, 'e9910000-0000-4000-8000-000000000003'::uuid, 'quiet@l1null.example.test'),
             (5, 'e9910000-0000-4000-8000-000000000003'::uuid, 'quiet@l1null.example.test')) v(n, u, a);
insert into public.notification_send_attempts (delivery_id, community_id, address_key, attempted_at, send_class)
select id, community_id, lower(recipient_address), now() - interval '1 hour', 'transactional'
from public.notification_deliveries where dedupe_key like 'limit_earlier:%';

-- The deliveries under test, as the worker writes account-addressed notices.
insert into public.notification_deliveries
  (id, notification_event_id, community_id, recipient_user_id, recipient_address, recipient_address_assurance, channel, status, dedupe_key, send_class, communication_category)
values
  ('e9980000-0000-4000-8000-0000000000a1', 'e9970000-0000-4000-8000-0000000000a1', 'e9920000-0000-4000-8000-00000000000a',
   'e9910000-0000-4000-8000-000000000002', 'busy@l1null.example.test', 'verified_account', 'email', 'pending', 'limit_null:at-limit', 'transactional', null),
  ('e9980000-0000-4000-8000-0000000000a2', 'e9970000-0000-4000-8000-0000000000a2', 'e9920000-0000-4000-8000-00000000000a',
   'e9910000-0000-4000-8000-000000000003', 'quiet@l1null.example.test', 'verified_account', 'email', 'pending', 'limit_null:below-limit', 'transactional', null),
  ('e9980000-0000-4000-8000-0000000000a3', 'e9970000-0000-4000-8000-0000000000a3', 'e9920000-0000-4000-8000-00000000000a',
   'e9910000-0000-4000-8000-000000000002', 'BUSY@l1null.example.test', 'verified_account', 'email', 'pending', 'limit_essential:at-limit', 'transactional', 'essential');

-- ── NULL category at the limit: held by L1 ──────────────────────────────────

select is((select claimed from app.claim_notification_delivery('e9980000-0000-4000-8000-0000000000a1', 300)), true,
  'NULL category, address at the limit: claimed');
select is((select reservation from app.reserve_email_attempt('e9980000-0000-4000-8000-0000000000a1')), 'address_limited',
  'NULL category at the limit is held by L1 (with "<>" it would have passed)');
select is((select status::text || ':' || error_code from public.notification_deliveries where id = 'e9980000-0000-4000-8000-0000000000a1'),
  'skipped:recipient_rate_limited', 'it is skipped as recipient_rate_limited');
select is((select count(*)::integer from public.notification_send_attempts where delivery_id = 'e9980000-0000-4000-8000-0000000000a1'), 0,
  'and nothing is handed to the provider');

-- ── NULL category below the limit: granted ──────────────────────────────────

select app.claim_notification_delivery('e9980000-0000-4000-8000-0000000000a2', 300);
select is((select reservation from app.reserve_email_attempt('e9980000-0000-4000-8000-0000000000a2')), 'granted',
  'NULL category below the limit is granted');

-- ── 'essential' at the limit: L1 does not hold it ───────────────────────────
-- (L5 allows one transactional send per second and the grant above used it,
-- so the outcome here may be a deferral; it must not be the L1 refusal.)

select app.claim_notification_delivery('e9980000-0000-4000-8000-0000000000a3', 300);
select isnt((select reservation from app.reserve_email_attempt('e9980000-0000-4000-8000-0000000000a3')), 'address_limited',
  'an essential delivery to the same address (any case) is not held by L1');
select is((select error_code from public.notification_deliveries where id = 'e9980000-0000-4000-8000-0000000000a3') is distinct from 'recipient_rate_limited', true,
  'and is not marked recipient_rate_limited');

select * from finish();
rollback;
