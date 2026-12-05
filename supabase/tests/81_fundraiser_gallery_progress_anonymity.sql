-- ─────────────────────────────────────────────────────────────────────────────
-- 81 — Fundraiser gallery, live stock, progress, activity, anonymous giving
--      (20261201100000)
--
--   · the gallery accepts only this collection's own uploads, at most 10,
--     no duplicates, fundraisers only; keeps cover_image_url = first image
--   · public stock is the remainder checkout uses (live holds count)
--   · progress counts applied contributions only — never initialized, failed
--     or a second verification of the same payment
--   · activity names a giver only on an explicit "show my name", as
--     "First L."; no choice = anonymous; anonymous still counts and shows
--   · anonymous is refused where the collection disallows it, and the choice
--     is frozen once the contribution exists
--   · anon can call the four public reads; no client role can call the
--     display-choice writer or read the choices table
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
select plan(31);

-- ── Fixtures ────────────────────────────────────────────────────────────────

insert into auth.users (id, instance_id, aud, role, email) values
  ('a8110000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner@fund.example.test');

insert into public.users (id, full_name, email) values
  ('a8110000-0000-4000-8000-000000000001', 'Fund Owner', 'owner@fund.example.test')
on conflict (id) do update set full_name = excluded.full_name;

insert into public.communities (id, slug, name, type, is_personal, created_by) values
  ('a8120000-0000-4000-8000-00000000000a', 'fund-tests', 'Fund Tests', 'social_group', false, 'a8110000-0000-4000-8000-000000000001');

insert into public.officer_terms (community_id, user_id, role, actor_name_snapshot, start_reason) values
  ('a8120000-0000-4000-8000-00000000000a', 'a8110000-0000-4000-8000-000000000001', 'owner', 'Fund Owner', 'created');

-- F: fundraiser, anonymous allowed, activity on. G: fundraiser, anonymous NOT allowed.
-- S: an item shop with 5 in stock. D: dues (not a fundraiser).
insert into public.collections
  (id, community_id, slug, name, category, participation_mode, audience_mode, amount_model,
   target_amount_kobo, status, visibility, fee_mode, allow_anonymous, display_options, created_by)
values
  ('a8150000-0000-4000-8000-000000000001', 'a8120000-0000-4000-8000-00000000000a', 'roof-appeal', 'Roof Appeal',
   'fundraiser', 'open', 'public', 'open_amount', 2000000, 'active', 'unlisted', 'community_absorbs', true,
   '{"show_amount_raised": true, "show_target": true, "show_progress_bar": true, "show_contributor_count": true, "show_recent_contributors": true}'::jsonb,
   'a8110000-0000-4000-8000-000000000001'),
  ('a8150000-0000-4000-8000-000000000002', 'a8120000-0000-4000-8000-00000000000a', 'named-only', 'Named Only',
   'fundraiser', 'open', 'public', 'open_amount', null, 'active', 'unlisted', 'community_absorbs', false,
   '{"show_amount_raised": false, "show_contributor_count": true, "show_recent_contributors": false}'::jsonb,
   'a8110000-0000-4000-8000-000000000001');

insert into public.collections
  (id, community_id, slug, name, category, participation_mode, audience_mode, amount_model,
   status, visibility, fee_mode, created_by)
values
  ('a8150000-0000-4000-8000-000000000003', 'a8120000-0000-4000-8000-00000000000a', 'shirt-shop', 'Shirt Shop',
   'items', 'open', 'public', 'items', 'active', 'unlisted', 'community_absorbs', 'a8110000-0000-4000-8000-000000000001');

insert into public.collections
  (id, community_id, slug, name, category, participation_mode, audience_mode, amount_model, fixed_amount_kobo,
   status, visibility, fee_mode, created_by)
values
  ('a8150000-0000-4000-8000-000000000004', 'a8120000-0000-4000-8000-00000000000a', 'plain-dues', 'Plain Dues',
   'dues', 'open', 'public', 'fixed', 500000, 'draft', 'unlisted', 'community_absorbs', 'a8110000-0000-4000-8000-000000000001');

insert into public.collection_items (id, collection_id, community_id, name, price_kobo, quantity_available, sort_order) values
  ('a8140000-0000-4000-8000-000000000001', 'a8150000-0000-4000-8000-000000000003', 'a8120000-0000-4000-8000-00000000000a', 'Shirt', 500000, 5, 0),
  ('a8140000-0000-4000-8000-000000000002', 'a8150000-0000-4000-8000-000000000003', 'a8120000-0000-4000-8000-00000000000a', 'Cap',   500000, null, 1);

create function pg_temp.ref(n integer) returns text language sql as $$
  select 'KLK-' || lpad(n::text, 26, '0')
$$;

-- ₦5,000 open gift, host absorbs: fees ₦100, estimate ₦50 (same schedule as 56).
create function pg_temp.give(p_collection uuid, p_ref integer, p_name text) returns uuid language sql as $$
  select attempt_id from app.create_payment_attempt(
    p_collection, 'checkout-key-fund-' || p_ref, pg_temp.ref(p_ref), 'fake', null,
    p_name, 'giver' || p_ref || '@fund.example.test', '+2348000000081', '{}'::jsonb, '{}'::text[],
    null, 500000, 500000, 2500, 7500, 0, 10000, 500000, 490000, 5000,
    'community_absorbs', '2026-11-founder', null)
$$;

create function pg_temp.capture(p_ref integer, p_attempt uuid) returns text language plpgsql as $$
declare
  v_result text;
begin
  perform app.record_provider_transaction(
    pg_temp.ref(p_ref), 'fake', 'FAKE_TXN_' || p_ref, pg_temp.ref(p_ref), 'succeeded', 'succeeded',
    500000, 'NGN', null, now(), 'card', null, '{"__fake": true}'::jsonb);
  select c.status::text into v_result from app.complete_payment_capture(p_attempt) c;
  return v_result;
end;
$$;

create temporary table tmp_att (label text primary key, id uuid);
insert into tmp_att values
  ('named',   pg_temp.give('a8150000-0000-4000-8000-000000000001', 8101, '  Ada   Okafor Bello ')),
  ('anon',    pg_temp.give('a8150000-0000-4000-8000-000000000001', 8102, 'Secret Giver')),
  ('nochoice',pg_temp.give('a8150000-0000-4000-8000-000000000001', 8103, 'Old Giver')),
  ('pending', pg_temp.give('a8150000-0000-4000-8000-000000000001', 8104, 'Pending Giver')),
  ('single',  pg_temp.give('a8150000-0000-4000-8000-000000000001', 8105, 'Cher'));

-- ── Display choice (server connection) ──────────────────────────────────────

select is(app.set_contribution_display_choice(pg_temp.ref(8101), true),  true,  'a choice can be recorded…');
select is(app.set_contribution_display_choice(pg_temp.ref(8101), false), false, '…and changed before payment completes');
select is(app.set_contribution_display_choice(pg_temp.ref(8102), true),  true,  'anonymous is accepted where allowed');
select is(app.set_contribution_display_choice(pg_temp.ref(8105), false), false, 'a one-word name can be shown');
select is(app.set_contribution_display_choice(pg_temp.ref(8104), false), false, 'a pending gift may record a choice');

insert into tmp_att values
  ('g_named', pg_temp.give('a8150000-0000-4000-8000-000000000002', 8106, 'Bola Ade'));
select throws_ok(
  format('select app.set_contribution_display_choice(%L, true)', pg_temp.ref(8106)),
  'P0001', null, 'anonymous is refused where the collection does not allow it');
select is(app.set_contribution_display_choice(pg_temp.ref(8106), false), false, 'naming is still accepted there');

-- Capture: named, anon, nochoice, single, g_named. Pending stays initialized.
select is(pg_temp.capture(8101, (select id from tmp_att where label = 'named')),   'completed', 'named gift captured');
select is(pg_temp.capture(8102, (select id from tmp_att where label = 'anon')),    'completed', 'anonymous gift captured');
select is(pg_temp.capture(8103, (select id from tmp_att where label = 'nochoice')),'completed', 'no-choice gift captured');
select is(pg_temp.capture(8105, (select id from tmp_att where label = 'single')),  'completed', 'one-word gift captured');
select is(pg_temp.capture(8106, (select id from tmp_att where label = 'g_named')), 'completed', 'other fundraiser captured');

-- A second, identical verification of the same payment adds nothing.
select lives_ok(
  format($q$select app.record_provider_transaction(%L, 'fake', 'FAKE_TXN_8101', %L, 'succeeded', 'succeeded',
    500000, 'NGN', null, now(), 'card', null, '{"__fake": true}'::jsonb)$q$, pg_temp.ref(8101), pg_temp.ref(8101)),
  'a repeated verification is accepted');
select lives_ok(
  $$select app.complete_payment_capture((select id from tmp_att where label = 'named'))$$,
  'a repeated capture call is a no-op');

select is(app.set_contribution_display_choice(pg_temp.ref(8102), false), true,
  'once the contribution exists the choice is frozen (returns the recorded one)');

-- ── Progress and activity, as anon ──────────────────────────────────────────

set local role anon;

select results_eq(
  $$select raised_kobo, contribution_count, target_kobo, show_progress_bar, allow_anonymous, show_activity
    from app.get_public_collection_progress('a8150000-0000-4000-8000-000000000001')$$,
  $$values (2000000::bigint, 4, 2000000::bigint, true, true, true)$$,
  'raised = four applied ₦5,000 gifts; the pending one and the repeat verification add nothing');

select results_eq(
  $$select raised_kobo, contribution_count, show_activity
    from app.get_public_collection_progress('a8150000-0000-4000-8000-000000000002')$$,
  $$values (null::bigint, 1, false)$$,
  'a hidden figure comes back null; the count is still shown');

select is_empty(
  $$select * from app.get_public_collection_progress('a8150000-0000-4000-8000-000000000003')$$,
  'no progress for a collection that is not a fundraiser');

select bag_eq(
  $$select display_name, amount_kobo from app.get_public_collection_activity('a8150000-0000-4000-8000-000000000001', 20)$$,
  $$values ('Ada B.'::text, 500000::bigint), (null, 500000), (null, 500000), ('Cher', 500000)$$,
  'named as "First L." only on an explicit choice; anonymous and no-choice gifts appear without a name');

select is(
  (select count(*)::integer from app.get_public_collection_activity('a8150000-0000-4000-8000-000000000001', 2)),
  2, 'the limit is honoured');

select is_empty(
  $$select * from app.get_public_collection_activity('a8150000-0000-4000-8000-000000000002', 20)$$,
  'no activity when the host has not chosen to show it');

-- ── Stock, as anon ──────────────────────────────────────────────────────────

reset role;
select lives_ok(
  $$select app.create_payment_attempt(
    'a8150000-0000-4000-8000-000000000003', 'checkout-key-fund-8107', 'KLK-00000000000000000000008107', 'fake', null,
    'Shirt Buyer', 'shirt@fund.example.test', '+2348000000081', '{}'::jsonb, '{}'::text[],
    '[{"item_id": "a8140000-0000-4000-8000-000000000001", "quantity": 3}]'::text::jsonb, null,
    1500000, 7500, 22500, 0, 30000, 1500000, 1470000, 15000, 'community_absorbs', '2026-11-founder', null)$$,
  'a held order of 3 shirts');

set local role anon;
select results_eq(
  $$select item_id, remaining from app.get_public_collection_stock('a8150000-0000-4000-8000-000000000003')$$,
  $$values ('a8140000-0000-4000-8000-000000000001'::uuid, 2)$$,
  'stock is what is left after live holds; unlimited items are absent');

select is_empty(
  $$select * from app.get_public_collection_stock('a8150000-0000-4000-8000-000000000004')$$,
  'nothing for a draft');

-- ── Who may call what ───────────────────────────────────────────────────────

select throws_ok(
  format('select app.set_contribution_display_choice(%L, false)', pg_temp.ref(8104)),
  '42501', null, 'anon cannot record a display choice');
select throws_ok(
  'select * from public.contribution_display_choices',
  '42501', null, 'anon cannot read display choices');

-- ── Gallery, as the owner ───────────────────────────────────────────────────

reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"a8110000-0000-4000-8000-000000000001","role":"authenticated"}';

select is(
  app.set_collection_gallery('a8150000-0000-4000-8000-000000000001', array[
    'http://127.0.0.1:54321/storage/v1/object/public/collection-covers/a8120000-0000-4000-8000-00000000000a/a8150000-0000-4000-8000-000000000001/gallery/2.jpg',
    'http://127.0.0.1:54321/storage/v1/object/public/collection-covers/a8120000-0000-4000-8000-00000000000a/a8150000-0000-4000-8000-000000000001/gallery/1.jpg']),
  2, 'a gallery of this collection''s own uploads is saved');

select is(
  (select cover_image_url from public.collections where id = 'a8150000-0000-4000-8000-000000000001'),
  'http://127.0.0.1:54321/storage/v1/object/public/collection-covers/a8120000-0000-4000-8000-00000000000a/a8150000-0000-4000-8000-000000000001/gallery/2.jpg',
  'the first image becomes the cover');

select throws_ok(
  $$select app.set_collection_gallery('a8150000-0000-4000-8000-000000000001', array[
    'https://evil.example/storage/v1/object/public/collection-covers/a8120000-0000-4000-8000-00000000000a/a8150000-0000-4000-8000-000000000002/x.jpg'])$$,
  'P0001', null, 'another collection''s image is refused');

select throws_ok(
  $$select app.set_collection_gallery('a8150000-0000-4000-8000-000000000004', '{}'::text[])$$,
  'P0001', null, 'a collection that is not a fundraiser has no gallery');

reset role;
set local role anon;
select results_eq(
  $$select sort_order::integer, right(url, 13) from app.get_public_collection_images('a8150000-0000-4000-8000-000000000001')$$,
  $$values (0, 'gallery/2.jpg'), (1, 'gallery/1.jpg')$$,
  'the public page reads the gallery in order');

reset role;
select * from finish();
rollback;
