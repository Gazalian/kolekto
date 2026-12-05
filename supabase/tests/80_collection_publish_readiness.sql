-- ─────────────────────────────────────────────────────────────────────────────
-- 80 — Publish readiness, and scheduled collections that open
--
-- Coverage for 20261130100000:
--   · app.collection_publish_problems lists what an incomplete draft lacks,
--     per creation-flow section, and both publish paths refuse it;
--   · publish resolves scheduled vs active by the D-29 Lagos calendar day;
--   · app.open_due_scheduled_collections opens a scheduled collection on its
--     opening day, once, with an audit row, and no client role may call it;
--   · the public page serves a scheduled collection with its opening date.
-- ─────────────────────────────────────────────────────────────────────────────
begin;
set local search_path to extensions, public, app, pg_catalog;
select plan(19);

-- ── Fixtures ─────────────────────────────────────────────────────────────────
insert into auth.users (id, instance_id, aud, role, email) values
  ('a8000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner@ready.example.test');

insert into public.users (id, full_name, email) values
  ('a8000000-0000-4000-8000-000000000001', 'Ready Owner', 'owner@ready.example.test')
on conflict (id) do update set full_name = excluded.full_name;

insert into public.communities (id, slug, name, type, is_personal, created_by) values
  ('a8100000-0000-4000-8000-00000000000a', 'ready-tests', 'Ready Tests', 'social_group', false, 'a8000000-0000-4000-8000-000000000001');

insert into public.officer_terms (community_id, user_id, role, actor_name_snapshot, start_reason) values
  ('a8100000-0000-4000-8000-00000000000a', 'a8000000-0000-4000-8000-000000000001', 'owner', 'Ready Owner', 'created');

insert into public.member_groups (id, community_id, name, sort_order) values
  ('a8200000-0000-4000-8000-000000000001', 'a8100000-0000-4000-8000-00000000000a', 'Choir', 0);

set local role authenticated;
set local request.jwt.claims = '{"sub":"a8000000-0000-4000-8000-000000000001","role":"authenticated"}';

create temporary table tmp_items as
  select app.create_collection('a8100000-0000-4000-8000-00000000000a', 'Empty Catalogue', 'items', 'open', 'items') as id;
create temporary table tmp_fixed as
  select app.create_collection('a8100000-0000-4000-8000-00000000000a', 'Choir Dues', 'dues', 'managed', 'fixed') as id;
create temporary table tmp_later as
  select app.create_collection(
    'a8100000-0000-4000-8000-00000000000a', 'Opens Later', 'contribution', 'open', 'fixed',
    p_fixed_amount_kobo => 500000,
    -- Two Lagos calendar days ahead, at 00:00 Lagos: what the date-only form stores.
    p_starts_at => (((now() at time zone 'Africa/Lagos')::date + 2)::timestamp at time zone 'Africa/Lagos')
  ) as id;
create temporary table tmp_today as
  select app.create_collection(
    'a8100000-0000-4000-8000-00000000000a', 'Opens Today', 'contribution', 'open', 'fixed',
    p_fixed_amount_kobo => 500000,
    -- Today in Lagos, at 00:00: the window is open today.
    p_starts_at => (((now() at time zone 'Africa/Lagos')::date)::timestamp at time zone 'Africa/Lagos')
  ) as id;

-- ── What is missing ──────────────────────────────────────────────────────────
select is(
  (select array_agg(code order by code) from app.collection_publish_problems((select id from tmp_items))),
  array['ITEMS_MISSING'],
  'an item collection with no items is missing its items'
);

select is(
  (select section from app.collection_publish_problems((select id from tmp_items)) limit 1),
  'items',
  'and the host is sent to the items section'
);

select is(
  (select array_agg(code order by code) from app.collection_publish_problems((select id from tmp_fixed))),
  array['AMOUNT_MISSING'],
  'a fixed collection with no amount is missing its amount'
);

select throws_like(
  format($$ select app.publish_collection(%L, 'draft', null, 'none') $$, (select id from tmp_items)),
  '%NOT_PUBLISHABLE%',
  'publish_collection refuses an incomplete draft'
);

select throws_like(
  format($$ select app.transition_collection_status(%L, 'draft', 'active') $$, (select id from tmp_items)),
  '%NOT_PUBLISHABLE%',
  'transition_collection_status refuses it too — there is no second way round the gate'
);

select is(
  (select status::text from public.collections where id = (select id from tmp_items)),
  'draft',
  'the refused draft is still a draft'
);

-- A group audience whose only group has been archived is for nobody.
-- The amount, as the wizard's amount step would save it.
reset role;
update public.collections set fixed_amount_kobo = 200000 where id = (select id from tmp_fixed);
grant select on tmp_items to anon;
set local role authenticated;
set local request.jwt.claims = '{"sub":"a8000000-0000-4000-8000-000000000001","role":"authenticated"}';

select lives_ok(
  format($$ select app.set_collection_audience(%L, 'groups', array['a8200000-0000-4000-8000-000000000001']::uuid[]) $$, (select id from tmp_fixed)),
  'the dues are for the choir'
);
select is(
  (select count(*)::int from app.collection_publish_problems((select id from tmp_fixed))),
  0,
  'a complete draft has nothing missing'
);

reset role;
update public.member_groups set archived_at = now() where id = 'a8200000-0000-4000-8000-000000000001';
set local role authenticated;
set local request.jwt.claims = '{"sub":"a8000000-0000-4000-8000-000000000001","role":"authenticated"}';

select is(
  (select array_agg(code) from app.collection_publish_problems((select id from tmp_fixed))),
  array['GROUPS_MISSING'],
  'a group audience whose groups were all archived cannot publish'
);

-- ── Scheduled vs active, by the Lagos calendar day ───────────────────────────
select is(
  app.publish_collection((select id from tmp_later), 'draft', null, 'none')::text,
  'scheduled',
  'an opening date still ahead publishes as scheduled'
);

select is(
  app.publish_collection((select id from tmp_today), 'draft', null, 'none')::text,
  'active',
  'an opening date of today publishes as active'
);

-- ── Who may ask ──────────────────────────────────────────────────────────────
select throws_ok(
  $$ select app.open_due_scheduled_collections(10) $$,
  '42501', null,
  'a signed-in user cannot run the opening job'
);

reset role;
set local role anon;
select throws_ok(
  $$ select app.open_due_scheduled_collections(10) $$,
  '42501', null,
  'nor can an anonymous one'
);
select throws_ok(
  format($$ select * from app.collection_publish_problems(%L) $$, (select id from tmp_items)),
  '42501', null,
  'an anonymous caller cannot read what a draft lacks'
);
reset role;

-- ── The public page says when it opens ───────────────────────────────────────
select is(
  (select status::text || '|' || (starts_at is not null)::text
   from app.get_public_collection('ready-tests', (select slug from public.collections where id = (select id from tmp_later)))),
  'scheduled|true',
  'the public page serves a scheduled collection, with its opening date'
);

-- ── The opening job ──────────────────────────────────────────────────────────
select is(
  app.open_due_scheduled_collections(500) >= 0,
  true,
  'the job runs on the server connection'
);
select is(
  (select status::text from public.collections where id = (select id from tmp_later)),
  'scheduled',
  'a collection whose opening day has not come stays scheduled'
);

-- Its opening day arrives.
update public.collections
set starts_at = (((now() at time zone 'Africa/Lagos')::date)::timestamp at time zone 'Africa/Lagos')
where id = (select id from tmp_later);

select is(
  app.open_due_scheduled_collections(500) >= 1,
  true,
  'on its opening day the job opens it'
);

-- Run again: nothing is opened twice. (A separate statement, so the reads
-- below see what the job wrote.)
do $$ begin perform app.open_due_scheduled_collections(500); end $$;

select is(
  (select status::text from public.collections where id = (select id from tmp_later))
    || '|' ||
  (select count(*)::text from public.audit_logs
   where object_id = (select id from tmp_later) and action = 'collection.activate' and actor_type = 'system'),
  'active|1',
  'it is active, with one system audit row — running the job again opens nothing twice'
);

select * from finish();
rollback;
