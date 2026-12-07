-- ─────────────────────────────────────────────────────────────────────────────
-- 100 — An access-change message carries the previous title, and only that
--       (20261210110000)
--
--   · officer.access_changed forwards before_state = {"title": <previous>}:
--     one key, never the previous permissions or delegation scope
--   · a title-only save is queued with both titles, so the notice can say
--     what changed
--   · an official with no title forwards {"title": null}
--   · a save that changes nothing still queues nothing
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
select plan(9);

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at)
select ('a1010000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'authenticated', 'authenticated', 'o' || n || '@title100.example.test', now()
from generate_series(1, 3) n;
insert into public.users (id, full_name, email) values
  ('a1010000-0000-4000-8000-000000000001', 'Ola Owner',      'o1@title100.example.test'),
  ('a1010000-0000-4000-8000-000000000002', 'Tunde Official', 'o2@title100.example.test'),
  ('a1010000-0000-4000-8000-000000000003', 'Bisi Treasurer', 'o3@title100.example.test')
on conflict (id) do update set full_name = excluded.full_name;
insert into public.communities (id, slug, name, type, is_personal, created_by) values
  ('a1020000-0000-4000-8000-00000000000a', 'title-100', 'Title One Hundred', 'social_group', false, 'a1010000-0000-4000-8000-000000000001');
insert into public.officer_terms (id, community_id, user_id, role, title, actor_name_snapshot, start_reason) values
  ('a1030000-0000-4000-8000-000000000001', 'a1020000-0000-4000-8000-00000000000a', 'a1010000-0000-4000-8000-000000000001', 'owner',     'President', 'Ola Owner',      'created'),
  ('a1030000-0000-4000-8000-000000000002', 'a1020000-0000-4000-8000-00000000000a', 'a1010000-0000-4000-8000-000000000002', 'official',  'Secretary', 'Tunde Official', 'invited'),
  ('a1030000-0000-4000-8000-000000000003', 'a1020000-0000-4000-8000-00000000000a', 'a1010000-0000-4000-8000-000000000003', 'treasurer', null,        'Bisi Treasurer', 'invited');

create function pg_temp.queued() returns integer language sql as $$
  select count(*)::integer from pgmq.q_notification_events
  where message ->> 'action' = 'officer.access_changed' and message ->> 'community_id' = 'a1020000-0000-4000-8000-00000000000a' $$;
create function pg_temp.last_msg() returns jsonb language sql as $$
  select message from pgmq.q_notification_events
  where message ->> 'action' = 'officer.access_changed' and message ->> 'community_id' = 'a1020000-0000-4000-8000-00000000000a'
  order by msg_id desc limit 1 $$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a1010000-0000-4000-8000-000000000001","role":"authenticated"}', true);

-- Permissions and title together.
select app.set_official_access('a1030000-0000-4000-8000-000000000002', 'Financial Secretary', array['collection.draft', 'member.create']);
reset role;
select is(pg_temp.last_msg() -> 'before_state', '{"title": "Secretary"}'::jsonb,
  'the message carries the previous title');
select is((select array_agg(k) from jsonb_object_keys(pg_temp.last_msg() -> 'before_state') k), array['title'],
  'and nothing else from before_state (no previous permissions or scope)');
select is(pg_temp.last_msg() -> 'after_state' ->> 'title', 'Financial Secretary',
  'after_state still carries the new title');

-- Title only.
set local role authenticated;
select app.set_official_access('a1030000-0000-4000-8000-000000000002', 'General Secretary', array['collection.draft', 'member.create']);
reset role;
select is(pg_temp.queued(), 2, 'a title-only save is queued');
select is(pg_temp.last_msg() -> 'before_state' ->> 'title', 'Financial Secretary', 'with the previous title');
select is(pg_temp.last_msg() -> 'after_state' ->> 'title', 'General Secretary', 'and the new one');

-- Nothing changes: nothing queued.
set local role authenticated;
select app.set_official_access('a1030000-0000-4000-8000-000000000002', 'General Secretary', array['member.create', 'collection.draft']);
reset role;
select is(pg_temp.queued(), 2, 'a save that changes nothing queues nothing');

-- An official with no title: the previous title is null, not missing.
set local role authenticated;
select app.set_official_access('a1030000-0000-4000-8000-000000000003', 'Treasurer', array['balance.view']);
reset role;
select is(pg_temp.last_msg() -> 'before_state', '{"title": null}'::jsonb, 'a previous null title is forwarded as null');
select ok(not has_function_privilege('anon', 'app.enqueue_notification_on_audit()', 'execute')
          and not has_function_privilege('authenticated', 'app.enqueue_notification_on_audit()', 'execute'),
  'the recreated trigger function stays closed to clients');

select * from finish();
rollback;
