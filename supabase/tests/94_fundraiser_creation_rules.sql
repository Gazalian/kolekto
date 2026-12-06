-- ─────────────────────────────────────────────────────────────────────────────
-- 94 — Fundraisers: the donor pays the fees; no questions; no references
--
-- 20261206100000. Product rule (session 87): a fundraiser's fees are always
-- borne by the donor, and its creation asks no extra contributor questions and
-- switches on no contributor references. Pinned here at the database, for
-- every write path an organiser's session can reach:
--
--   · app.create_collection gives a new fundraiser contributor_pays even in a
--     community whose default is to absorb fees; other categories still copy
--     the community default
--   · app.set_collection_fee_mode refuses to make a fundraiser absorb fees;
--     other categories keep both choices
--   · app.set_collection_fields refuses questions on a fundraiser draft, and
--     still accepts an empty list (removal) and questions elsewhere
--   · app.set_collection_code_settings refuses to switch references on
--   · a legacy fundraiser draft is brought to contributor_pays, and cannot be
--     published while it still has questions
--   · a published legacy fundraiser that absorbs fees is NOT silently changed;
--     it can move to contributor_pays and never back
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
select plan(21);

insert into auth.users (id, instance_id, aud, role, email) values
  ('a9410000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ada@r94.example.test');
insert into public.users (id, full_name, email) values
  ('a9410000-0000-4000-8000-000000000001', 'R94 Ada Owner', 'ada@r94.example.test')
on conflict (id) do update set full_name = excluded.full_name;
-- default_fee_mode is left at its column default, community_absorbs: the case
-- where a fundraiser used to inherit the wrong answer.
insert into public.communities (id, slug, name, type, is_personal, created_by) values
  ('a9420000-0000-4000-8000-00000000000a', 'r94-health', 'R94 Health Post', 'social_group', false, 'a9410000-0000-4000-8000-000000000001');
insert into public.officer_terms (community_id, user_id, role, actor_name_snapshot, start_reason) values
  ('a9420000-0000-4000-8000-00000000000a', 'a9410000-0000-4000-8000-000000000001', 'owner', 'R94 Ada Owner', 'created');

create function pg_temp.as_owner() returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', '{"sub":"a9410000-0000-4000-8000-000000000001","role":"authenticated"}', true);
$$;
create function pg_temp.reset_role() returns void language sql as $$
  select set_config('role', 'postgres', true);
$$;
create function pg_temp.fee_mode(p_id uuid) returns text language sql security definer set search_path = '' as $$
  select c.fee_mode::text from public.collections c where c.id = p_id;
$$;
create function pg_temp.codes_enabled(p_id uuid) returns boolean language sql security definer set search_path = '' as $$
  select c.codes_enabled from public.collections c where c.id = p_id;
$$;
grant execute on function pg_temp.fee_mode(uuid), pg_temp.codes_enabled(uuid) to authenticated;

-- ── 1. Creation ─────────────────────────────────────────────────────────────

select pg_temp.as_owner();
create temporary table tmp_f as
  select app.create_collection('a9420000-0000-4000-8000-00000000000a', 'Roof Appeal', 'fundraiser', 'open', 'open_amount') as id;
create temporary table tmp_c as
  select app.create_collection('a9420000-0000-4000-8000-00000000000a', 'Welfare Fund', 'contribution', 'open', 'open_amount') as id;

select is(pg_temp.fee_mode((select id from tmp_f)), 'contributor_pays',
  'a new fundraiser has contributor_pays even where the community default absorbs fees');
select is(pg_temp.codes_enabled((select id from tmp_f)), false, 'a new fundraiser has references off');
select is(pg_temp.fee_mode((select id from tmp_c)), 'community_absorbs',
  'a new non-fundraiser still copies the community default');

-- ── 2. The fee mode writer ──────────────────────────────────────────────────

select throws_ok(
  format($$ select app.set_collection_fee_mode(%L, 'community_absorbs') $$, (select id from tmp_f)),
  'P0001', 'FUNDRAISER_FEES_FIXED: on a fundraiser the donor always pays the fees',
  'a fundraiser cannot be switched to absorbing fees');
select lives_ok(
  format($$ select app.set_collection_fee_mode(%L, 'contributor_pays') $$, (select id from tmp_f)),
  'setting a fundraiser to contributor_pays is accepted (idempotent)');
select is(pg_temp.fee_mode((select id from tmp_f)), 'contributor_pays', 'the fundraiser still has contributor_pays');

select lives_ok(
  format($$ select app.set_collection_fee_mode(%L, 'contributor_pays') $$, (select id from tmp_c)),
  'a non-fundraiser can pass fees to contributors');
select lives_ok(
  format($$ select app.set_collection_fee_mode(%L, 'community_absorbs') $$, (select id from tmp_c)),
  'and can go back to absorbing them');
select is(pg_temp.fee_mode((select id from tmp_c)), 'community_absorbs', 'the non-fundraiser absorbs fees again');

-- ── 3. Questions ────────────────────────────────────────────────────────────

select throws_ok(
  format($$ select app.set_collection_fields(%L, '[{"key": "house", "label": "House number", "type": "text", "required": true}]'::jsonb) $$,
         (select id from tmp_f)),
  'P0001', 'FUNDRAISER_QUESTIONS: a fundraiser asks no extra questions',
  'a fundraiser draft cannot be given a question');
select is(app.set_collection_fields((select id from tmp_f), '[]'::jsonb), 0,
  'an empty question list is still accepted on a fundraiser');
select is(
  app.set_collection_fields((select id from tmp_c), '[{"key": "house", "label": "House number", "type": "text", "required": true}]'::jsonb),
  1, 'other categories can still ask questions');

-- ── 4. References ───────────────────────────────────────────────────────────

select throws_ok(
  format($$ select app.set_collection_code_settings(%L, true, 'GIVE', '-', 4::smallint, 1::bigint, 'sequential') $$,
         (select id from tmp_f)),
  'P0001', 'FUNDRAISER_NO_REFERENCES: a fundraiser does not issue contributor references',
  'a fundraiser cannot switch references on');
select is(pg_temp.codes_enabled((select id from tmp_f)), false, 'the fundraiser''s references are still off');

-- ── 5. A legacy fundraiser draft (made before this rule) ────────────────────

select pg_temp.reset_role();
insert into public.collections
  (id, community_id, slug, name, category, participation_mode, audience_mode, amount_model, schedule,
   status, visibility, fee_mode, created_by)
values
  ('a9460000-0000-4000-8000-000000000001', 'a9420000-0000-4000-8000-00000000000a', 'r94-legacy', 'Legacy Appeal',
   'contribution', 'open', 'public', 'open_amount', 'one_time', 'draft', 'unlisted', 'community_absorbs',
   'a9410000-0000-4000-8000-000000000001');
insert into public.collection_fields (collection_id, community_id, key, label, type, required, sort_order)
values ('a9460000-0000-4000-8000-000000000001', 'a9420000-0000-4000-8000-00000000000a', 'house', 'House number', 'text', true, 0);
-- What a pre-rule fundraiser draft looks like: absorbing, with a question.
update public.collections set category = 'fundraiser' where id = 'a9460000-0000-4000-8000-000000000001';

select is(pg_temp.fee_mode('a9460000-0000-4000-8000-000000000001'), 'contributor_pays',
  'a fundraiser draft that absorbed fees is brought to contributor_pays on its next save');
select throws_ok(
  $$ update public.collections set status = 'active' where id = 'a9460000-0000-4000-8000-000000000001' $$,
  'P0001', 'FUNDRAISER_QUESTIONS: a fundraiser asks no extra questions. Remove them in Settings, then publish',
  'a fundraiser draft with questions cannot be published');

select pg_temp.as_owner();
select is(app.set_collection_fields('a9460000-0000-4000-8000-000000000001', '[]'::jsonb), 0,
  'the organiser can remove the legacy questions');
select pg_temp.reset_role();
select lives_ok(
  $$ update public.collections set status = 'active' where id = 'a9460000-0000-4000-8000-000000000001' $$,
  'once the questions are gone it can be published');

-- ── 6. A published legacy fundraiser that absorbs fees ──────────────────────

insert into public.collections
  (id, community_id, slug, name, category, participation_mode, audience_mode, amount_model, schedule,
   status, visibility, fee_mode, created_by)
values
  ('a9460000-0000-4000-8000-000000000002', 'a9420000-0000-4000-8000-00000000000a', 'r94-live', 'Live Appeal',
   'fundraiser', 'open', 'public', 'open_amount', 'one_time', 'active', 'unlisted', 'community_absorbs',
   'a9410000-0000-4000-8000-000000000001');
update public.collections set name = 'Live Appeal (renamed)' where id = 'a9460000-0000-4000-8000-000000000002';
select is(pg_temp.fee_mode('a9460000-0000-4000-8000-000000000002'), 'community_absorbs',
  'a published fundraiser that absorbs fees is not changed behind its donors'' backs');

select pg_temp.as_owner();
select lives_ok(
  $$ select app.set_collection_fee_mode('a9460000-0000-4000-8000-000000000002', 'contributor_pays') $$,
  'it can be moved to contributor_pays');
select throws_ok(
  $$ select app.set_collection_fee_mode('a9460000-0000-4000-8000-000000000002', 'community_absorbs') $$,
  'P0001', 'FUNDRAISER_FEES_FIXED: on a fundraiser the donor always pays the fees',
  'and never moved back');

select * from finish();
rollback;
