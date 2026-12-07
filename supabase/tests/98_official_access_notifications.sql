-- ─────────────────────────────────────────────────────────────────────────────
-- 98 — An official is told when their own access changes (20261209100000)
--
--   · officer.access_changed / grant_permission / revoke_permission are
--     queued by the audit trigger in the same transaction as the change,
--     addressed (by id) to the official whose access changed
--   · a save that changes nothing queues nothing; a refused change queues
--     nothing; removing every permission is announced; removal from the team
--     is still officer_term.end
--   · the three are essential and never suppressible; a single-permission
--     removal forwards exactly two before_state fields
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
select plan(33);

-- 1 Ola Owner · 2 Tunde Official · 3 Bisi (legacy treasurer) · 4 Kemi
-- (official who manages access, scope collection.draft only)
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at)
select ('a9810000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'authenticated', 'authenticated', 'o' || n || '@acc98.example.test', now()
from generate_series(1, 4) n;
insert into public.users (id, full_name, email) values
  ('a9810000-0000-4000-8000-000000000001', 'Ola Owner',      'o1@acc98.example.test'),
  ('a9810000-0000-4000-8000-000000000002', 'Tunde Official', 'o2@acc98.example.test'),
  ('a9810000-0000-4000-8000-000000000003', 'Bisi Treasurer', 'o3@acc98.example.test'),
  ('a9810000-0000-4000-8000-000000000004', 'Kemi Delegate',  'o4@acc98.example.test')
on conflict (id) do update set full_name = excluded.full_name;

insert into public.communities (id, slug, name, type, is_personal, created_by) values
  ('a9820000-0000-4000-8000-00000000000a', 'access-98', 'Access Ninety Eight', 'social_group', false, 'a9810000-0000-4000-8000-000000000001');
insert into public.officer_terms (id, community_id, user_id, role, title, actor_name_snapshot, start_reason) values
  ('a9830000-0000-4000-8000-000000000001', 'a9820000-0000-4000-8000-00000000000a', 'a9810000-0000-4000-8000-000000000001', 'owner',     'President', 'Ola Owner',      'created'),
  ('a9830000-0000-4000-8000-000000000002', 'a9820000-0000-4000-8000-00000000000a', 'a9810000-0000-4000-8000-000000000002', 'official',  'Secretary', 'Tunde Official', 'invited'),
  ('a9830000-0000-4000-8000-000000000003', 'a9820000-0000-4000-8000-00000000000a', 'a9810000-0000-4000-8000-000000000003', 'treasurer', null,        'Bisi Treasurer', 'invited'),
  ('a9830000-0000-4000-8000-000000000004', 'a9820000-0000-4000-8000-00000000000a', 'a9810000-0000-4000-8000-000000000004', 'official',  'Organiser', 'Kemi Delegate',  'invited');
insert into public.officer_permission_grants (community_id, officer_term_id, permission, granted_by) values
  ('a9820000-0000-4000-8000-00000000000a', 'a9830000-0000-4000-8000-000000000004', 'officer.delegate', 'a9810000-0000-4000-8000-000000000001');
insert into public.officer_delegation_scopes (community_id, officer_term_id, permission, granted_by) values
  ('a9820000-0000-4000-8000-00000000000a', 'a9830000-0000-4000-8000-000000000004', 'collection.draft', 'a9810000-0000-4000-8000-000000000001');

create function pg_temp.as_user(p_n integer) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    format('{"sub":"a9810000-0000-4000-8000-00000000000%s","role":"authenticated"}', p_n), true);
end;
$$;
create function pg_temp.queued(p_action text) returns integer language sql as $$
  select count(*)::integer from pgmq.q_notification_events
  where message ->> 'action' = p_action and message ->> 'community_id' = 'a9820000-0000-4000-8000-00000000000a' $$;
create function pg_temp.last_msg(p_action text) returns jsonb language sql as $$
  select message from pgmq.q_notification_events
  where message ->> 'action' = p_action and message ->> 'community_id' = 'a9820000-0000-4000-8000-00000000000a'
  order by msg_id desc limit 1 $$;
create function pg_temp.sorted(p jsonb) returns jsonb language sql as $$
  select coalesce(jsonb_agg(x order by x), '[]'::jsonb) from jsonb_array_elements_text(p) x $$;
grant execute on function pg_temp.as_user(integer) to authenticated;


-- ── A. Classification ───────────────────────────────────────────────────────
select bag_eq(
  $$ select a, (select category from app.communication_category_for_event(a))
     from unnest(array['officer.access_changed', 'officer.grant_permission', 'officer.revoke_permission']) a $$,
  $$ values ('officer.access_changed', 'essential'), ('officer.grant_permission', 'essential'), ('officer.revoke_permission', 'essential') $$,
  'A: the three access actions are essential');
select ok(not has_function_privilege('authenticated', 'app.communication_category_for_event(text)', 'execute')
          and not has_function_privilege('anon', 'app.enqueue_notification_on_audit()', 'execute'),
  'A: the recreated functions stay closed to clients');


-- ── B. Granting, changing, retrying ─────────────────────────────────────────
set local role authenticated;
select pg_temp.as_user(1);
select lives_ok($$ select app.set_official_access('a9830000-0000-4000-8000-000000000002', 'Secretary',
                    array['collection.draft', 'member.create']) $$,
  'B: the owner gives Tunde two permissions');
reset role;
select is(pg_temp.queued('officer.access_changed'), 1, 'B: one notification event is queued');
select is(pg_temp.last_msg('officer.access_changed') -> 'after_state' ->> 'officer_user_id',
  'a9810000-0000-4000-8000-000000000002', 'B: addressed to the official whose access changed');
select is(pg_temp.sorted(pg_temp.last_msg('officer.access_changed') -> 'after_state' -> 'granted'),
  '["collection.draft", "member.create"]'::jsonb, 'B: it says what was granted');
select is(pg_temp.last_msg('officer.access_changed') ->> 'actor_user_id',
  'a9810000-0000-4000-8000-000000000001', 'B: and who made the change');

set local role authenticated;
select pg_temp.as_user(1);
select lives_ok($$ select app.set_official_access('a9830000-0000-4000-8000-000000000002', 'Secretary',
                    array['member.create', 'collection.draft']) $$,
  'B: saving the same access again succeeds');
reset role;
select is(pg_temp.queued('officer.access_changed'), 1, 'B: a save that changes nothing queues nothing (no duplicate on retry)');

set local role authenticated;
select pg_temp.as_user(1);
select lives_ok($$ select app.set_official_access('a9830000-0000-4000-8000-000000000002', 'Secretary',
                    array['member.create', 'balance.view', 'audit.view']) $$,
  'B: several permissions are changed at once');
reset role;
select is(pg_temp.queued('officer.access_changed'), 2, 'B: one more event for the whole change, not one per permission');
select is(pg_temp.sorted((pg_temp.last_msg('officer.access_changed') -> 'after_state' -> 'granted') || (pg_temp.last_msg('officer.access_changed') -> 'after_state' -> 'removed')),
  '["audit.view", "balance.view", "collection.draft"]'::jsonb, 'B: it carries both what was added and what was removed');


-- ── C. A refused change announces nothing ───────────────────────────────────
set local role authenticated;
select pg_temp.as_user(4);
select throws_like($$ select app.set_official_access('a9830000-0000-4000-8000-000000000002', 'Secretary',
                      array['member.create', 'balance.view', 'audit.view', 'transaction.view']) $$,
  'OUTSIDE_DELEGATION_SCOPE%', 'C: a delegate cannot give outside their scope');
select pg_temp.as_user(2);
select throws_like($$ select app.set_official_access('a9830000-0000-4000-8000-000000000002', 'Secretary', array[]::text[]) $$,
  '%', 'C: an official cannot change their own access');
reset role;
select is(pg_temp.queued('officer.access_changed'), 2, 'C: refused changes queue nothing');


-- ── D. Removing every permission ────────────────────────────────────────────
set local role authenticated;
select pg_temp.as_user(1);
select lives_ok($$ select app.set_official_access('a9830000-0000-4000-8000-000000000002', 'Secretary', array[]::text[]) $$,
  'D: the owner removes all of Tunde''s permissions');
reset role;
select is(pg_temp.queued('officer.access_changed'), 3, 'D: the removal is announced');
select is(pg_temp.last_msg('officer.access_changed') -> 'after_state' -> 'permissions', '[]'::jsonb,
  'D: and says nothing is left');


-- ── E. Single grant and revoke (legacy role) ────────────────────────────────
set local role authenticated;
select pg_temp.as_user(1);
select lives_ok($$ select app.grant_officer_permission('a9830000-0000-4000-8000-000000000003', 'member.edit') $$,
  'E: the owner grants Bisi one permission');
select lives_ok($$ select app.revoke_officer_permission('a9830000-0000-4000-8000-000000000003', 'member.edit') $$,
  'E: and revokes it');
reset role;
select is(pg_temp.queued('officer.grant_permission') || '|' || (pg_temp.last_msg('officer.grant_permission') -> 'after_state' ->> 'officer_user_id'),
  '1|a9810000-0000-4000-8000-000000000003', 'E: the grant is queued for Bisi');
select is(pg_temp.last_msg('officer.revoke_permission') -> 'before_state',
  '{"permission": "member.edit", "officer_user_id": "a9810000-0000-4000-8000-000000000003"}'::jsonb,
  'E: the revocation forwards exactly the permission and the official, nothing else');


-- ── G. Delegation boundaries (Part 4) ───────────────────────────────────────
set local role authenticated;
select pg_temp.as_user(4);
select lives_ok($$ select app.set_official_access('a9830000-0000-4000-8000-000000000002', 'Secretary', array['collection.draft']) $$,
  'G: Kemi, who manages access, gives Tunde a permission inside her scope');
reset role;
select is(pg_temp.queued('officer.access_changed'), 4, 'G: Tunde is told, whoever made the change');

set local role authenticated;
select pg_temp.as_user(1);
select lives_ok($$ select app.set_official_access('a9830000-0000-4000-8000-000000000002', 'Secretary', array['collection.draft', 'officer.delegate']) $$,
  'G: the owner lets Tunde manage access too');
select pg_temp.as_user(4);
select throws_like($$ select app.set_official_access('a9830000-0000-4000-8000-000000000002', 'Secretary', array['officer.delegate']) $$,
  'PEER_ADMIN%', 'G: an official who manages access cannot change a peer who also does');
select pg_temp.as_user(1);
select lives_ok($$ select app.set_official_access('a9830000-0000-4000-8000-000000000002', 'Secretary', array['collection.draft']) $$,
  'G: the owner takes it back from Tunde');
select lives_ok($$ select app.set_official_access('a9830000-0000-4000-8000-000000000004', 'Organiser', array[]::text[]) $$,
  'G: the owner takes access management away from Kemi (she stays on the team)');
reset role;
select is(pg_temp.queued('officer.access_changed'), 7, 'G: every committed change was announced once; the refused one was not');
set local role authenticated;
select pg_temp.as_user(4);
select throws_like($$ select app.set_official_access('a9830000-0000-4000-8000-000000000002', 'Secretary', array[]::text[]) $$,
  '%', 'G: Kemi can no longer make the change she made minutes ago, immediately');
select ok(not app.has_permission('a9820000-0000-4000-8000-00000000000a', 'officer.delegate'),
  'G: and no longer holds access management');
reset role;


-- ── F. Removal from the team ────────────────────────────────────────────────
set local role authenticated;
select pg_temp.as_user(1);
select lives_ok($$ select app.end_officer_term('a9830000-0000-4000-8000-000000000002', 'No longer serving') $$,
  'F: the owner removes Tunde from the team');
reset role;
select is(pg_temp.queued('officer_term.end'), 1, 'F: removal is still announced to them as officer_term.end');

select * from finish();
rollback;
