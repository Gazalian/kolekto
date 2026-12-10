-- ─────────────────────────────────────────────────────────────────────────────
-- 107 — A checkout opened while an option was unlimited holds its units once
--       the option is given a limit (20261213100000)
--
-- Checkout writes a stock reservation only for a line whose row has a limit.
-- A checkout opened while the row was unlimited therefore has none. Before
-- this was counted, an organiser could set a limit below what such open
-- checkouts needed; each was accepted at checkout, the buyer paid, and capture
-- then refused it for stock and parked it needs_review — money taken, nothing
-- sold. Found under real concurrency by
-- scripts/verify/option-stock-concurrency.mjs (scenario U); this file pins the
-- same rule in one session.
--
--   · the open checkout counts as held (app.collection_option_units)
--   · the quantity floor includes it; checkout sees it (app.stock_remaining)
--   · once paid, it completes — never needs_review
--   · it stops holding when its hold lapses, exactly like a reservation
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
select plan(16);

-- ── Fixtures ────────────────────────────────────────────────────────────────

insert into auth.users (id, instance_id, aud, role, email) values
  ('f1070000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner@unreserved.example.test');
insert into public.users (id, full_name, email) values
  ('f1070000-0000-4000-8000-000000000001', 'Unreserved Owner', 'owner@unreserved.example.test')
on conflict (id) do update set full_name = excluded.full_name;
insert into public.communities (id, slug, name, type, is_personal, created_by) values
  ('f2070000-0000-4000-8000-00000000000a', 'unreserved-tests', 'Unreserved Tests', 'social_group', false, 'f1070000-0000-4000-8000-000000000001');
insert into public.officer_terms (community_id, user_id, role, actor_name_snapshot, start_reason) values
  ('f2070000-0000-4000-8000-00000000000a', 'f1070000-0000-4000-8000-000000000001', 'owner', 'Unreserved Owner', 'created');

insert into public.collections
  (id, community_id, slug, name, category, participation_mode, amount_model, status, visibility, fee_mode, created_by)
values
  ('f4070000-0000-4000-8000-000000000001', 'f2070000-0000-4000-8000-00000000000a', 'unreserved-stall', 'Stall',
   'items', 'open', 'items', 'active', 'public', 'contributor_pays', 'f1070000-0000-4000-8000-000000000001'),
  ('f4070000-0000-4000-8000-000000000002', 'f2070000-0000-4000-8000-00000000000a', 'unreserved-fair', 'Fair',
   'event', 'open', 'tiers', 'active', 'public', 'contributor_pays', 'f1070000-0000-4000-8000-000000000001');

insert into public.collection_items (id, collection_id, community_id, name, price_kobo, quantity_available, hidden, sort_order) values
  ('f6070000-0000-4000-8000-000000000001', 'f4070000-0000-4000-8000-000000000001', 'f2070000-0000-4000-8000-00000000000a', 'Pin', 500000, null, false, 0);
insert into public.collection_tiers (id, collection_id, community_id, name, price_kobo, quantity_limit, hidden, sort_order) values
  ('f5070000-0000-4000-8000-000000000001', 'f4070000-0000-4000-8000-000000000002', 'f2070000-0000-4000-8000-00000000000a', 'Entry', 500000, null, false, 0);

create function pg_temp.ref(n integer) returns text language sql as $$
  select 'KLK-' || lpad((107000 + n)::text, 26, '0')
$$;

-- A checkout for C kobo, contributor pays (the same breakdown test 105 uses).
create function pg_temp.buy(p_collection uuid, p_key text, p_ref integer, p_lines jsonb, p_c bigint)
returns uuid language sql as $$
  select attempt_id from app.create_payment_attempt(
    p_collection, p_key, pg_temp.ref(p_ref), 'fake', null,
    'Test Buyer', 'buyer@example.test', '+2348000000000', '{}'::jsonb, '{}'::text[],
    p_lines, null, p_c, p_c / 200, p_c * 3 / 200, 0, p_c / 50, p_c + p_c / 50, p_c, p_c / 100,
    'contributor_pays', '2026-11-founder', null)
$$;

create function pg_temp.capture(p_ref integer, p_attempt uuid) returns text language plpgsql as $$
declare v_amount bigint; v_status text;
begin
  select amount_kobo into v_amount from public.payment_attempts where id = p_attempt;
  perform app.record_provider_transaction(
    pg_temp.ref(p_ref), 'fake', 'FAKE_TXN_U' || p_ref, pg_temp.ref(p_ref), 'succeeded', 'succeeded',
    v_amount, 'NGN', 1000, now(), 'card', null, '{"__fake": true}'::jsonb);
  select status::text into v_status from app.complete_payment_capture(p_attempt);
  return v_status;
end;
$$;

-- Pin × 2 in checkout while Pin has no limit; Entry × 3 likewise.
create temporary table tmp_pin as
  select pg_temp.buy('f4070000-0000-4000-8000-000000000001', 'unreserved-key-0001', 1,
    '[{"item_id":"f6070000-0000-4000-8000-000000000001","quantity":2}]', 1000000) as attempt_id;
create temporary table tmp_entry as
  select pg_temp.buy('f4070000-0000-4000-8000-000000000002', 'unreserved-key-0002', 2,
    '[{"tier_id":"f5070000-0000-4000-8000-000000000001","quantity":3}]', 1500000) as attempt_id;


-- ── The open checkout is held ───────────────────────────────────────────────

select is(
  (select count(*)::integer from public.stock_reservations where attempt_id = (select attempt_id from tmp_pin)),
  0,
  'a checkout opened while the item was unlimited has no reservation'
);

select results_eq(
  $$ select sold, held from app.collection_option_units(null, 'f6070000-0000-4000-8000-000000000001', now()) $$,
  $$ values (0, 2) $$,
  'but its 2 units count as held'
);

select results_eq(
  $$ select sold, held from app.collection_option_units(null, 'f6070000-0000-4000-8000-000000000001', now() + interval '1 day') $$,
  $$ values (0, 0) $$,
  'and stop counting once its hold has lapsed, as a reservation does'
);

-- ── The floor includes it ────────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claims = '{"sub":"f1070000-0000-4000-8000-000000000001","role":"authenticated"}';

select throws_like(
  $$ select app.set_collection_items('f4070000-0000-4000-8000-000000000001',
       '[{"id":"f6070000-0000-4000-8000-000000000001","name":"Pin","price_kobo":"500000","quantity_available":1}]'::jsonb) $$,
  'QUANTITY_BELOW_SOLD: "Pin" has 0 sold and 2 in checkout right now, so it needs at least 2',
  'the item cannot be limited below the open checkout'
);

select lives_ok(
  $$ select app.set_collection_items('f4070000-0000-4000-8000-000000000001',
       '[{"id":"f6070000-0000-4000-8000-000000000001","name":"Pin","price_kobo":"500000","quantity_available":2}]'::jsonb) $$,
  'it can be limited to exactly what the open checkout holds'
);

select throws_like(
  $$ select app.set_collection_tiers('f4070000-0000-4000-8000-000000000002',
       '[{"id":"f5070000-0000-4000-8000-000000000001","name":"Entry","price_kobo":"500000","quantity_limit":2}]'::jsonb) $$,
  'QUANTITY_BELOW_SOLD: "Entry" has 0 sold and 3 in checkout right now, so it needs at least 3',
  'the same for a ticket: it cannot be limited below its open checkout'
);

select lives_ok(
  $$ select app.set_collection_tiers('f4070000-0000-4000-8000-000000000002',
       '[{"id":"f5070000-0000-4000-8000-000000000001","name":"Entry","price_kobo":"500000","quantity_limit":4}]'::jsonb) $$,
  'and can be limited above it'
);

-- ── Checkout sees it ────────────────────────────────────────────────────────

reset role;

select is(
  app.stock_remaining(null, 'f6070000-0000-4000-8000-000000000001', null, now()),
  0,
  'checkout sees nothing left of the item: the open checkout holds both'
);

select is(
  (select remaining from app.get_public_collection_stock('f4070000-0000-4000-8000-000000000002')
    where tier_id = 'f5070000-0000-4000-8000-000000000001'),
  1,
  'the public page offers 1 ticket: 4 − 3 held by the open checkout'
);

select throws_like(
  $$ select pg_temp.buy('f4070000-0000-4000-8000-000000000001', 'unreserved-key-0003', 3,
       '[{"item_id":"f6070000-0000-4000-8000-000000000001","quantity":1}]', 500000) $$,
  'SOLD_OUT:%',
  'a new buyer cannot take the units the open checkout holds'
);

select throws_like(
  $$ select pg_temp.buy('f4070000-0000-4000-8000-000000000002', 'unreserved-key-0004', 4,
       '[{"tier_id":"f5070000-0000-4000-8000-000000000001","quantity":2}]', 1000000) $$,
  'SOLD_OUT:%',
  'nor 2 tickets when 1 is left'
);

-- ── Once paid, it completes ─────────────────────────────────────────────────

select is(
  pg_temp.capture(1, (select attempt_id from tmp_pin)),
  'completed',
  'the open item checkout, paid, completes (not needs_review)'
);

select is(
  pg_temp.capture(2, (select attempt_id from tmp_entry)),
  'completed',
  'and so does the open ticket checkout'
);

select results_eq(
  $$ select sold, held from app.collection_option_units(null, 'f6070000-0000-4000-8000-000000000001', now()) $$,
  $$ values (2, 0) $$,
  'the item now shows 2 sold and nothing held: each unit counted once'
);

select is(
  app.stock_remaining('f5070000-0000-4000-8000-000000000001', null, null, now()),
  1,
  'the ticket has 1 left: 4 − 3 sold'
);

select is(
  (select count(*)::integer from public.payment_attempts
    where community_id = 'f2070000-0000-4000-8000-00000000000a' and status = 'needs_review'),
  0,
  'no payment in this community was sent to review'
);

select * from finish();
rollback;
