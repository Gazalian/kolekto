-- ─────────────────────────────────────────────────────────────────────────────
-- 105 — Editing a published collection's offer (20261213100000)
--
--   · a published option or item can be renamed, described, repriced and
--     restocked; a price edit needs collection.change_amount
--   · a price edit applies to new checkouts only: recorded attempt lines,
--     contribution lines, contributions and the ledger are untouched, and a
--     page still showing the old price is refused (AMOUNT_MISMATCH)
--   · a quantity never goes below units sold plus units held by a checkout
--   · an unsold option can be removed; one with payments cannot, and can be
--     taken off sale instead; re-saving the list never puts it back on sale
--   · a row sold while unlimited is counted once it is given a limit
--   · an option members are assigned to at its price cannot be repriced
--   · questions: reword, add optional, never retype or drop an answered one
--   · update_collection: target editable; open min/max need change_amount
--
-- Purchases are made through the real checkout and capture functions as the
-- server's owner connection does (session role `none`); edits are made as a
-- signed-in officer.
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
select plan(47);

-- ── Fixtures ────────────────────────────────────────────────────────────────

insert into auth.users (id, instance_id, aud, role, email) values
  ('f1050000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner@edit.example.test'),
  ('f1050000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin@edit.example.test');
insert into public.users (id, full_name, email) values
  ('f1050000-0000-4000-8000-000000000001', 'Edit Owner', 'owner@edit.example.test'),
  ('f1050000-0000-4000-8000-000000000002', 'Edit Admin', 'admin@edit.example.test')
on conflict (id) do update set full_name = excluded.full_name;

insert into public.communities (id, slug, name, type, is_personal, created_by) values
  ('f2050000-0000-4000-8000-00000000000a', 'edit-tests', 'Edit Tests', 'social_group', false, 'f1050000-0000-4000-8000-000000000001');

insert into public.officer_terms (community_id, user_id, role, actor_name_snapshot, start_reason) values
  ('f2050000-0000-4000-8000-00000000000a', 'f1050000-0000-4000-8000-000000000001', 'owner', 'Edit Owner', 'created'),
  ('f2050000-0000-4000-8000-00000000000a', 'f1050000-0000-4000-8000-000000000002', 'admin', 'Edit Admin', 'invited');

insert into public.members (id, community_id, full_name, phone_e164, member_code, status, joined_via) values
  ('f3050000-0000-4000-8000-000000000001', 'f2050000-0000-4000-8000-00000000000a', 'Assigned Member', '+2348097771001', 'ED/0001', 'active', 'manual');

insert into public.collections
  (id, community_id, slug, name, category, participation_mode, amount_model, fixed_amount_kobo,
   min_amount_kobo, max_amount_kobo, target_amount_kobo, status, visibility, fee_mode, created_by)
values
  ('f4050000-0000-4000-8000-000000000001', 'f2050000-0000-4000-8000-00000000000a', 'edit-gala', 'Edit Gala',
   'event', 'open', 'tiers', null, null, null, null, 'active', 'public', 'contributor_pays', 'f1050000-0000-4000-8000-000000000001'),
  ('f4050000-0000-4000-8000-000000000002', 'f2050000-0000-4000-8000-00000000000a', 'edit-shop', 'Edit Shop',
   'items', 'open', 'items', null, null, null, null, 'active', 'public', 'contributor_pays', 'f1050000-0000-4000-8000-000000000001'),
  ('f4050000-0000-4000-8000-000000000003', 'f2050000-0000-4000-8000-00000000000a', 'edit-pot', 'Edit Pot',
   'fundraiser', 'open', 'open_amount', null, 10000, null, 1000000, 'active', 'public', 'contributor_pays', 'f1050000-0000-4000-8000-000000000001'),
  ('f4050000-0000-4000-8000-000000000004', 'f2050000-0000-4000-8000-00000000000a', 'edit-levy', 'Edit Levy',
   'dues', 'open', 'fixed', 500000, null, null, null, 'active', 'public', 'community_absorbs', 'f1050000-0000-4000-8000-000000000001'),
  ('f4050000-0000-4000-8000-000000000005', 'f2050000-0000-4000-8000-00000000000a', 'edit-tiers-managed', 'Edit Managed Tiers',
   'dues', 'managed', 'tiers', null, null, null, null, 'active', 'unlisted', 'community_absorbs', 'f1050000-0000-4000-8000-000000000001');

insert into public.collection_tiers (id, collection_id, community_id, name, price_kobo, quantity_limit, hidden, sort_order) values
  ('f5050000-0000-4000-8000-000000000001', 'f4050000-0000-4000-8000-000000000001', 'f2050000-0000-4000-8000-00000000000a', 'Standard', 500000,  100,  false, 0),
  ('f5050000-0000-4000-8000-000000000002', 'f4050000-0000-4000-8000-000000000001', 'f2050000-0000-4000-8000-00000000000a', 'Premium', 1000000,  50,  false, 1),
  ('f5050000-0000-4000-8000-000000000003', 'f4050000-0000-4000-8000-000000000001', 'f2050000-0000-4000-8000-00000000000a', 'VIP',     2000000,  20,  false, 2),
  ('f5050000-0000-4000-8000-000000000004', 'f4050000-0000-4000-8000-000000000001', 'f2050000-0000-4000-8000-00000000000a', 'Walk-in',  300000, null, false, 3),
  ('f5050000-0000-4000-8000-000000000005', 'f4050000-0000-4000-8000-000000000005', 'f2050000-0000-4000-8000-00000000000a', 'Senior',   500000, null, false, 0);

insert into public.collection_items (id, collection_id, community_id, name, price_kobo, quantity_available, hidden, sort_order) values
  ('f6050000-0000-4000-8000-000000000001', 'f4050000-0000-4000-8000-000000000002', 'f2050000-0000-4000-8000-00000000000a', 'Blue', 350000, 40,   false, 0),
  ('f6050000-0000-4000-8000-000000000002', 'f4050000-0000-4000-8000-000000000002', 'f2050000-0000-4000-8000-00000000000a', 'Gold', 500000, null, false, 1);

insert into public.collection_fields (collection_id, community_id, key, label, type, required, sort_order) values
  ('f4050000-0000-4000-8000-000000000004', 'f2050000-0000-4000-8000-00000000000a', 'shirt_size', 'Shirt size', 'text', true, 0),
  ('f4050000-0000-4000-8000-000000000004', 'f2050000-0000-4000-8000-00000000000a', 'house_no',   'House number', 'text', false, 1);

insert into public.obligations (id, community_id, collection_id, member_id, expected_amount_kobo, tier_id) values
  ('f7050000-0000-4000-8000-000000000001', 'f2050000-0000-4000-8000-00000000000a', 'f4050000-0000-4000-8000-000000000005',
   'f3050000-0000-4000-8000-000000000001', 500000, 'f5050000-0000-4000-8000-000000000005');

create function pg_temp.ref(n integer) returns text language sql as $$
  select 'KLK-' || lpad((105000 + n)::text, 26, '0')
$$;

-- A checkout for C kobo, contributor pays at 0.5% + 1.5% with a 1% estimate.
-- The database checks the breakdown's arithmetic, not its rates.
create function pg_temp.buy(p_collection uuid, p_key text, p_ref integer, p_lines jsonb, p_c bigint, p_answers jsonb default '{}'::jsonb)
returns uuid language sql as $$
  select attempt_id from app.create_payment_attempt(
    p_collection, p_key, pg_temp.ref(p_ref), 'fake', null,
    'Test Buyer', 'buyer@example.test', '+2348000000000', p_answers, '{}'::text[],
    p_lines, null, p_c, p_c / 200, p_c * 3 / 200, 0, p_c / 50, p_c + p_c / 50, p_c, p_c / 100,
    'contributor_pays', '2026-11-founder', null)
$$;

-- A provider success for the attempt, then the capture that makes the contribution.
create function pg_temp.capture(p_ref integer, p_attempt uuid) returns uuid language plpgsql as $$
declare v_amount bigint; v_c uuid;
begin
  select amount_kobo into v_amount from public.payment_attempts where id = p_attempt;
  perform app.record_provider_transaction(
    pg_temp.ref(p_ref), 'fake', 'FAKE_TXN_E' || p_ref, pg_temp.ref(p_ref), 'succeeded', 'succeeded',
    v_amount, 'NGN', 1000, now(), 'card', null, '{"__fake": true}'::jsonb);
  select contribution_id into v_c from app.complete_payment_capture(p_attempt);
  return v_c;
end;
$$;

-- Premium × 2 bought (₦20,000) · Premium × 1 in checkout · Walk-in × 3 bought while unlimited.
create temporary table tmp_premium_paid as
  select pg_temp.buy('f4050000-0000-4000-8000-000000000001', 'edit-checkout-key-0001', 1,
    '[{"tier_id":"f5050000-0000-4000-8000-000000000002","quantity":2}]', 2000000) as attempt_id;
create temporary table tmp_premium_contribution as
  select pg_temp.capture(1, (select attempt_id from tmp_premium_paid)) as id;
create temporary table tmp_premium_held as
  select pg_temp.buy('f4050000-0000-4000-8000-000000000001', 'edit-checkout-key-0002', 2,
    '[{"tier_id":"f5050000-0000-4000-8000-000000000002","quantity":1}]', 1000000) as attempt_id;
create temporary table tmp_walkin_paid as
  select pg_temp.buy('f4050000-0000-4000-8000-000000000001', 'edit-checkout-key-0003', 3,
    '[{"tier_id":"f5050000-0000-4000-8000-000000000004","quantity":3}]', 900000) as attempt_id;
create temporary table tmp_walkin_contribution as select pg_temp.capture(3, (select attempt_id from tmp_walkin_paid)) as id;

-- Blue × 5 bought on the shop.
create temporary table tmp_blue_paid as
  select pg_temp.buy('f4050000-0000-4000-8000-000000000002', 'edit-checkout-key-0004', 4,
    '[{"item_id":"f6050000-0000-4000-8000-000000000001","quantity":5}]', 1750000) as attempt_id;
create temporary table tmp_blue_contribution as select pg_temp.capture(4, (select attempt_id from tmp_blue_paid)) as id;

-- A levy payment that answered the shirt-size question (community absorbs: payable = C).
create temporary table tmp_levy_attempt as select attempt_id from app.create_payment_attempt(
  'f4050000-0000-4000-8000-000000000004', 'edit-checkout-key-0005', pg_temp.ref(5), 'fake', null,
  'Test Buyer', 'buyer@example.test', '+2348000000000', '{"shirt_size":"L"}'::jsonb, '{}'::text[],
  null, null, 500000, 2500, 7500, 0, 10000, 500000, 490000, 5000, 'community_absorbs', '2026-11-founder', null);

-- What the financial record looks like before any edit.
create temporary table tmp_money_before as
  select
    (select count(*) from public.contributions where community_id = 'f2050000-0000-4000-8000-00000000000a') as contributions,
    (select sum(contribution_kobo) from public.contributions where community_id = 'f2050000-0000-4000-8000-00000000000a') as contributed,
    (select string_agg(l.tier_id::text || l.item_id::text || l.quantity || ':' || l.unit_price_kobo || ':' || l.amount_kobo, ',' order by l.contribution_id, l.line_no)
       from public.contribution_lines l join public.contributions c on c.id = l.contribution_id
      where c.community_id = 'f2050000-0000-4000-8000-00000000000a') as lines,
    (select string_agg(a.id::text || ':' || a.amount_kobo || ':' || a.contribution_kobo, ',' order by a.id)
       from public.payment_attempts a where a.community_id = 'f2050000-0000-4000-8000-00000000000a') as attempts,
    (select string_agg(l.attempt_id::text || l.line_no || ':' || l.unit_price_kobo, ',' order by l.attempt_id, l.line_no)
       from public.payment_attempt_lines l join public.payment_attempts a on a.id = l.attempt_id
      where a.community_id = 'f2050000-0000-4000-8000-00000000000a') as attempt_lines,
    (select count(*) from public.ledger_entries e join public.ledger_journals j on j.id = e.journal_id
      where j.collection_id in (select id from public.collections where community_id = 'f2050000-0000-4000-8000-00000000000a')) as ledger_entries,
    (select coalesce(sum(e.amount_kobo), 0) from public.ledger_entries e join public.ledger_journals j on j.id = e.journal_id
      where j.collection_id in (select id from public.collections where community_id = 'f2050000-0000-4000-8000-00000000000a')) as ledger_total;
create temporary table tmp_attempts_before as
  select id from public.payment_attempts where community_id = 'f2050000-0000-4000-8000-00000000000a';

-- The admin keeps collection.draft but, for this test only, loses change_amount.
delete from public.role_permissions where role = 'admin' and permission = 'collection.change_amount';

set local role authenticated;
set local request.jwt.claims = '{"sub":"f1050000-0000-4000-8000-000000000001","role":"authenticated"}';


-- ── Tiers: a published option is edited in place ────────────────────────────

select lives_ok(
  $$ select app.set_collection_tiers('f4050000-0000-4000-8000-000000000001', '[
       {"id":"f5050000-0000-4000-8000-000000000001","name":"Standard","price_kobo":"500000","quantity_limit":100},
       {"id":"f5050000-0000-4000-8000-000000000002","name":"Premium","description":"Now with dinner","price_kobo":"1200000","quantity_limit":80},
       {"id":"f5050000-0000-4000-8000-000000000003","name":"VIP","price_kobo":"2000000","quantity_limit":20},
       {"id":"f5050000-0000-4000-8000-000000000004","name":"Walk-in","price_kobo":"300000"},
       {"name":"Student","price_kobo":"200000","quantity_limit":30}]'::jsonb) $$,
  'an owner can describe, reprice, restock and add options on a published collection'
);

select results_eq(
  $$ select name, description, price_kobo::bigint, quantity_limit from public.collection_tiers
     where id = 'f5050000-0000-4000-8000-000000000002' $$,
  $$ values ('Premium'::text, 'Now with dinner'::text, 1200000::bigint, 80) $$,
  'the edit is stored on the same option row (identity is the id)'
);

select is(
  (select count(*)::integer from public.collection_tiers where collection_id = 'f4050000-0000-4000-8000-000000000001' and name = 'Student'),
  1,
  'the new option exists beside the old ones'
);

select results_eq(
  $$ select quantity_limit, sold, held from app.get_collection_option_stock('f4050000-0000-4000-8000-000000000001')
     where tier_id = 'f5050000-0000-4000-8000-000000000002' $$,
  $$ values (80, 2, 1) $$,
  'Settings sees Premium as 80 in total, 2 sold, 1 in checkout'
);

select is(
  (select remaining from app.get_public_collection_stock('f4050000-0000-4000-8000-000000000001')
    where tier_id = 'f5050000-0000-4000-8000-000000000002'),
  77,
  'and the public page offers the rest: 80 − 2 sold − 1 held'
);

-- ── Quantity floors ──────────────────────────────────────────────────────────


create temporary table tmp_student as
  select id from public.collection_tiers where collection_id = 'f4050000-0000-4000-8000-000000000001' and name = 'Student';
grant select on tmp_student to authenticated;

create function pg_temp.gala(p_premium_limit text, p_walkin_limit text, p_extra jsonb default '{}'::jsonb) returns jsonb language sql as $$
  select jsonb_build_array(
    jsonb_build_object('id','f5050000-0000-4000-8000-000000000001','name','Standard','price_kobo','500000','quantity_limit',100) || coalesce(p_extra -> 'standard', '{}'),
    jsonb_build_object('id','f5050000-0000-4000-8000-000000000002','name','Premium','price_kobo',coalesce(p_extra ->> 'premium_price','1200000'),'quantity_limit',p_premium_limit::integer),
    jsonb_build_object('id','f5050000-0000-4000-8000-000000000003','name','VIP','price_kobo','2000000','quantity_limit',20),
    jsonb_build_object('id','f5050000-0000-4000-8000-000000000004','name','Walk-in','price_kobo','300000','quantity_limit',p_walkin_limit::integer),
    jsonb_build_object('id',(select id from tmp_student),'name','Student','price_kobo','200000','quantity_limit',30))
$$;

select throws_like(
  $$ select app.set_collection_tiers('f4050000-0000-4000-8000-000000000001', pg_temp.gala('2', null)) $$,
  'QUANTITY_BELOW_SOLD: "Premium" has 2 sold and 1 in checkout right now, so it needs at least 3',
  'a quantity below sold + in checkout is refused, and says what the floor is'
);

select throws_like(
  $$ select app.set_collection_tiers('f4050000-0000-4000-8000-000000000001', pg_temp.gala('1', null)) $$,
  'QUANTITY_BELOW_SOLD:%',
  'a quantity below the units sold is refused'
);

select lives_ok(
  $$ select app.set_collection_tiers('f4050000-0000-4000-8000-000000000001', pg_temp.gala('30', null)) $$,
  'a quantity can be reduced to anything at or above sold + held'
);

select is(
  (select remaining from app.get_public_collection_stock('f4050000-0000-4000-8000-000000000001')
    where tier_id = 'f5050000-0000-4000-8000-000000000002'),
  27,
  'reducing 80 → 30 leaves 27 on sale (30 − 2 sold − 1 held)'
);

-- ── Units sold while unlimited count once a limit is set ─────────────────────

select throws_like(
  $$ select app.set_collection_tiers('f4050000-0000-4000-8000-000000000001', pg_temp.gala('30', '2')) $$,
  'QUANTITY_BELOW_SOLD: "Walk-in" has already sold 3%',
  'an option that sold 3 while unlimited cannot be capped at 2'
);

select lives_ok(
  $$ select app.set_collection_tiers('f4050000-0000-4000-8000-000000000001', pg_temp.gala('30', '5')) $$,
  'it can be capped at 5'
);

reset role;
select is(
  app.stock_remaining('f5050000-0000-4000-8000-000000000004', null, null, now()),
  2,
  'and checkout sees 2 left — the 3 sold before the cap are counted (no reservation backs them)'
);

select throws_like(
  $$ select pg_temp.buy('f4050000-0000-4000-8000-000000000001', 'edit-checkout-key-0006', 6,
       '[{"tier_id":"f5050000-0000-4000-8000-000000000004","quantity":3}]', 900000) $$,
  'SOLD_OUT:%',
  'so buying 3 more is refused at checkout'
);

-- ── Price: new checkouts only ────────────────────────────────────────────────

select throws_like(
  $$ select pg_temp.buy('f4050000-0000-4000-8000-000000000001', 'edit-checkout-key-0007', 7,
       '[{"tier_id":"f5050000-0000-4000-8000-000000000002","quantity":1}]', 1000000) $$,
  'AMOUNT_MISMATCH:%',
  'a page still showing the old Premium price is refused at checkout'
);

select isnt(
  pg_temp.buy('f4050000-0000-4000-8000-000000000001', 'edit-checkout-key-0008', 8,
    '[{"tier_id":"f5050000-0000-4000-8000-000000000002","quantity":1}]', 1200000),
  null,
  'a new checkout is priced at the new Premium price'
);

select is(
  (select unit_price_kobo::bigint from public.contribution_lines where contribution_id = (select id from tmp_premium_contribution)),
  1000000::bigint,
  'the Premium bought before the change keeps the price it was bought at'
);

select is(
  (select contribution_kobo::bigint from public.contributions where id = (select id from tmp_premium_contribution)),
  2000000::bigint,
  'and its contribution keeps the amount actually paid'
);

-- ── Removal and stop-selling ─────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claims = '{"sub":"f1050000-0000-4000-8000-000000000001","role":"authenticated"}';

select throws_like(
  $$ select app.set_collection_tiers('f4050000-0000-4000-8000-000000000001',
       (select jsonb_agg(e) from jsonb_array_elements(pg_temp.gala('30', '5')) e
         where e ->> 'name' <> 'Premium')) $$,
  'TIER_HAS_PURCHASES: "Premium"%',
  'an option with payments cannot be removed'
);

select lives_ok(
  $$ select app.set_collection_tiers('f4050000-0000-4000-8000-000000000001',
       (select jsonb_agg(e) from jsonb_array_elements(pg_temp.gala('30', '5')) e
         where e ->> 'name' <> 'VIP')) $$,
  'an option nobody has bought can be removed'
);

select is(
  (select count(*)::integer from public.collection_tiers where id = 'f5050000-0000-4000-8000-000000000003'),
  0,
  'and it is gone'
);

select lives_ok(
  $$ select app.set_tier_hidden('f5050000-0000-4000-8000-000000000002', true) $$,
  'an option with payments can be taken off sale'
);

select lives_ok(
  $$ select app.set_collection_tiers('f4050000-0000-4000-8000-000000000001',
       (select jsonb_agg(e) from jsonb_array_elements(pg_temp.gala('30', '5')) e
         where e ->> 'name' <> 'VIP')) $$,
  're-saving the list without saying whether it is on sale…'
);

select is(
  (select hidden from public.collection_tiers where id = 'f5050000-0000-4000-8000-000000000002'),
  true,
  '…keeps it off sale'
);

reset role;
select throws_like(
  $$ select pg_temp.buy('f4050000-0000-4000-8000-000000000001', 'edit-checkout-key-0009', 9,
       '[{"tier_id":"f5050000-0000-4000-8000-000000000002","quantity":1}]', 1200000) $$,
  'TIER_NOT_AVAILABLE:%',
  'an option taken off sale cannot be bought'
);

select is(
  (select count(*)::integer from public.contribution_lines where tier_id = 'f5050000-0000-4000-8000-000000000002'),
  1,
  'and its recorded purchase is still there, against the same option'
);

-- ── Who may change a price ───────────────────────────────────────────────────

set local role authenticated;
set local request.jwt.claims = '{"sub":"f1050000-0000-4000-8000-000000000002","role":"authenticated"}';

select throws_like(
  $$ select app.set_collection_tiers('f4050000-0000-4000-8000-000000000001',
       (select jsonb_agg(e) from jsonb_array_elements(pg_temp.gala('30', '5', '{"premium_price":"1500000"}')) e
         where e ->> 'name' <> 'VIP')) $$,
  'PRICE_CHANGE_NOT_PERMITTED:%',
  'an officer without collection.change_amount cannot change a published price'
);

select lives_ok(
  $$ select app.set_collection_tiers('f4050000-0000-4000-8000-000000000001',
       (select jsonb_agg(e) from jsonb_array_elements(pg_temp.gala('35', '5', '{"standard":{"description":"Front rows"}}')) e
         where e ->> 'name' <> 'VIP')) $$,
  'but can still change its wording and quantities'
);

set local request.jwt.claims = '{"sub":"f1050000-0000-4000-8000-000000000001","role":"authenticated"}';

select throws_like(
  $$ select app.set_collection_tiers('f4050000-0000-4000-8000-000000000005',
       '[{"id":"f5050000-0000-4000-8000-000000000005","name":"Senior","price_kobo":"600000"}]'::jsonb) $$,
  'TIER_PRICE_ASSIGNED: "Senior"%',
  'an option members owe at its current price cannot be repriced'
);

select lives_ok(
  $$ select app.set_collection_tiers('f4050000-0000-4000-8000-000000000005',
       '[{"id":"f5050000-0000-4000-8000-000000000005","name":"Senior members","price_kobo":"500000"}]'::jsonb) $$,
  'but it can be renamed'
);

-- ── Items ───────────────────────────────────────────────────────────────────

reset role;
create temporary table tmp_blue_created as
  select created_at from public.collection_items where id = 'f6050000-0000-4000-8000-000000000001';
grant select on tmp_blue_created to authenticated;
set local role authenticated;

select throws_like(
  $$ select app.set_collection_items('f4050000-0000-4000-8000-000000000002', '[
       {"id":"f6050000-0000-4000-8000-000000000001","name":"Blue","price_kobo":"350000","quantity_available":4},
       {"id":"f6050000-0000-4000-8000-000000000002","name":"Gold","price_kobo":"500000"}]'::jsonb) $$,
  'QUANTITY_BELOW_SOLD: "Blue" has already sold 5%',
  'an item cannot be restocked below what it sold'
);

select throws_like(
  $$ select app.set_collection_items('f4050000-0000-4000-8000-000000000002', '[
       {"id":"f6050000-0000-4000-8000-000000000002","name":"Gold","price_kobo":"500000"}]'::jsonb) $$,
  'ITEM_HAS_PURCHASES: "Blue"%',
  'an item with payments cannot be removed'
);

select lives_ok(
  $$ select app.set_collection_items('f4050000-0000-4000-8000-000000000002', '[
       {"id":"f6050000-0000-4000-8000-000000000001","name":"Royal Blue","price_kobo":"380000","quantity_available":60},
       {"name":"Silver","price_kobo":"420000","quantity_available":10}]'::jsonb) $$,
  'an item can be renamed, repriced and restocked, an unsold one removed and a new one added'
);

select results_eq(
  $$ select name, price_kobo::bigint, quantity_available, created_at = (select created_at from tmp_blue_created)
     from public.collection_items where id = 'f6050000-0000-4000-8000-000000000001' $$,
  $$ values ('Royal Blue'::text, 380000::bigint, 60, true) $$,
  'the item keeps its row, and so its history (updated in place, not re-created)'
);

select is(
  (select count(*)::integer from public.collection_items where id = 'f6050000-0000-4000-8000-000000000002'),
  0,
  'the unsold item is gone'
);

-- ── Questions ───────────────────────────────────────────────────────────────

select throws_like(
  $$ select app.set_collection_fields('f4050000-0000-4000-8000-000000000004', '[
       {"key":"shirt_size","label":"Shirt size","type":"number"},
       {"key":"house_no","label":"House number","type":"text"}]'::jsonb) $$,
  'FIELD_TYPE_LOCKED:%',
  'a published question cannot change type'
);

select throws_like(
  $$ select app.set_collection_fields('f4050000-0000-4000-8000-000000000004', '[
       {"key":"shirt_size","label":"Shirt size","type":"text"},
       {"key":"house_no","label":"House number","type":"text"},
       {"key":"diet","label":"Dietary needs","type":"text","required":true}]'::jsonb) $$,
  'NEW_FIELD_MUST_BE_OPTIONAL:%',
  'a new question on a published collection must be optional'
);

select throws_like(
  $$ select app.set_collection_fields('f4050000-0000-4000-8000-000000000004', '[
       {"key":"house_no","label":"House number","type":"text"}]'::jsonb) $$,
  'FIELD_HAS_ANSWERS: "Shirt size"%',
  'a question with answers cannot be removed'
);

select lives_ok(
  $$ select app.set_collection_fields('f4050000-0000-4000-8000-000000000004', '[
       {"key":"shirt_size","label":"T-shirt size","type":"text","required":false},
       {"key":"diet","label":"Dietary needs","type":"text"}]'::jsonb) $$,
  'a question can be reworded and made optional, an unanswered one removed and an optional one added'
);

select results_eq(
  $$ select key, label, required from public.collection_fields
     where collection_id = 'f4050000-0000-4000-8000-000000000004' order by sort_order $$,
  $$ values ('shirt_size'::text, 'T-shirt size'::text, false), ('diet', 'Dietary needs', false) $$,
  'the answered question keeps its key, so its answers still read under it'
);

-- ── Collection amounts ──────────────────────────────────────────────────────

select lives_ok(
  $$ select app.update_collection('f4050000-0000-4000-8000-000000000003', 'Edit Pot', 'fundraiser', null,
       'open_amount', 'open', 'full_only', null, 10000, null, 2500000, null, null, 'public') $$,
  'a published fundraiser''s target can change'
);

select is(
  (select target_amount_kobo::bigint from public.collections where id = 'f4050000-0000-4000-8000-000000000003'),
  2500000::bigint,
  'and is stored'
);

set local request.jwt.claims = '{"sub":"f1050000-0000-4000-8000-000000000002","role":"authenticated"}';

select throws_like(
  $$ select app.update_collection('f4050000-0000-4000-8000-000000000003', 'Edit Pot', 'fundraiser', null,
       'open_amount', 'open', 'full_only', null, 50000, null, 2500000, null, null, 'public') $$,
  'AMOUNT_CHANGE_NOT_PERMITTED:%',
  'the smallest amount needs collection.change_amount'
);

set local request.jwt.claims = '{"sub":"f1050000-0000-4000-8000-000000000001","role":"authenticated"}';

select lives_ok(
  $$ select app.update_collection('f4050000-0000-4000-8000-000000000003', 'Edit Pot', 'fundraiser', null,
       'open_amount', 'open', 'full_only', null, 50000, 5000000, 2500000, null, null, 'public') $$,
  'which an owner holds'
);

select throws_like(
  $$ select app.update_collection('f4050000-0000-4000-8000-000000000004', 'Edit Levy', 'dues', null,
       'fixed', 'open', 'full_only', 600000) $$,
  'AMOUNTS_LOCKED:%',
  'a published fixed amount is still locked'
);

-- ── Nothing financial moved ─────────────────────────────────────────────────

reset role;

select results_eq(
  $$ select
       (select count(*) from public.contributions where community_id = 'f2050000-0000-4000-8000-00000000000a'),
       (select sum(contribution_kobo) from public.contributions where community_id = 'f2050000-0000-4000-8000-00000000000a'),
       (select string_agg(l.tier_id::text || l.item_id::text || l.quantity || ':' || l.unit_price_kobo || ':' || l.amount_kobo, ',' order by l.contribution_id, l.line_no)
          from public.contribution_lines l join public.contributions c on c.id = l.contribution_id
         where c.community_id = 'f2050000-0000-4000-8000-00000000000a') $$,
  $$ select contributions, contributed, lines from tmp_money_before $$,
  'contributions and their lines are exactly as they were before every edit'
);

select results_eq(
  $$ select
       (select string_agg(a.id::text || ':' || a.amount_kobo || ':' || a.contribution_kobo, ',' order by a.id)
          from public.payment_attempts a where a.id in (select id from tmp_attempts_before)),
       (select string_agg(l.attempt_id::text || l.line_no || ':' || l.unit_price_kobo, ',' order by l.attempt_id, l.line_no)
          from public.payment_attempt_lines l where l.attempt_id in (select id from tmp_attempts_before)) $$,
  $$ select attempts, attempt_lines from tmp_money_before $$,
  'attempts made before the edits keep their amounts and frozen line prices'
);

select results_eq(
  $$ select
       (select count(*) from public.ledger_entries e join public.ledger_journals j on j.id = e.journal_id
         where j.collection_id in (select id from public.collections where community_id = 'f2050000-0000-4000-8000-00000000000a')),
       (select coalesce(sum(e.amount_kobo), 0) from public.ledger_entries e join public.ledger_journals j on j.id = e.journal_id
         where j.collection_id in (select id from public.collections where community_id = 'f2050000-0000-4000-8000-00000000000a')) $$,
  $$ select ledger_entries, ledger_total from tmp_money_before $$,
  'no ledger entry was written or changed by any edit'
);

select * from finish();
rollback;
