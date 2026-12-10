-- ─────────────────────────────────────────────────────────────────────────────
-- 104 — No current owner is ever the withdrawal second approver (20261212100200)
--
-- Invited co-owner (community A):
--   · never in the candidate list, whoever is looking
--   · refused by name when designated or proposed (WITHDRAWAL_APPROVER_OWNER)
--   · a proposed approver who became an owner after the request is refused
--     when the request is decided; the sitting designation is unchanged
--   · owners keep their own approval role: an owner decides a non-owner's
--     withdrawal as owner; a valid non-owner approver decides an owner's
-- Founder resigned, co-owner left (community F) — the gap 20261212100100
-- left open:
--   · the remaining invited co-owner is a current owner but not the "main"
--     owner; a designation naming them (made earlier) is kept but reads as
--     NOT able to approve, and they do not decide another owner's withdrawal
--     as second approver; they still decide a non-owner's withdrawal as owner
--   · as the sitting approver they still cannot request their own
--     replacement (WITHDRAWAL_APPROVER_SELF_REPLACE)
-- Successor who becomes owner (community S):
--   · eligible and listed before the hand-over; after accepting they are a
--     current owner, neither eligible nor designatable
--   · a replacement request proposing them, made before the hand-over,
--     cannot complete afterwards; the sitting approver stays
-- Grants: the new helper is internal. Nothing touches the ledger.
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
set constraints all immediate;
select plan(35);

-- A: 1 Ada (main owner) · 2 Ben (co-owner, invited) · 3 Cy (admin, the
--    notification contact) · 4 Di (official holding withdrawal.second_approve)
--    · 9 Eko (admin)
-- F: 5 Fe (founder, resigns) · 6 Gu (co-owner, invited; sits as second
--    approver from before the rule) · 7 Ho (admin, contact) · 8 Ize (co-owner)
-- S: 11 Olu (sole owner) · 12 Pat (official holding withdrawal.second_approve)
--    · 13 Sam (admin, the sitting second approver and the contact)
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at)
select ('c1040000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, '00000000-0000-0000-0000-000000000000',
       'authenticated', 'authenticated', 'u' || n || '@own104.example.test', now()
from generate_series(1, 13) n where n <> 10;
insert into public.users (id, full_name, email)
select ('c1040000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid,
       (array['Ada','Ben','Cy','Di','Fe','Gu','Ho','Ize','Eko','','Olu','Pat','Sam'])[n],
       'u' || n || '@own104.example.test'
from generate_series(1, 13) n where n <> 10
on conflict (id) do update set full_name = excluded.full_name;

insert into public.communities (id, slug, name, type, is_personal, created_by) values
  ('c1041000-0000-4000-8000-00000000000a', 'owners-104-a', 'Owners Hundred Four', 'social_group', false, 'c1040000-0000-4000-8000-000000000001'),
  ('c1041000-0000-4000-8000-00000000000f', 'owners-104-f', 'Founder Left Hundred Four', 'social_group', false, 'c1040000-0000-4000-8000-000000000005'),
  ('c1041000-0000-4000-8000-00000000000c', 'owners-104-s', 'Successor Hundred Four', 'social_group', false, 'c1040000-0000-4000-8000-000000000011');
insert into public.officer_terms (community_id, user_id, role, title, actor_name_snapshot, start_reason) values
  ('c1041000-0000-4000-8000-00000000000a', 'c1040000-0000-4000-8000-000000000001', 'owner',    null,        'Ada', 'created'),
  ('c1041000-0000-4000-8000-00000000000a', 'c1040000-0000-4000-8000-000000000002', 'owner',    null,        'Ben', 'invited'),
  ('c1041000-0000-4000-8000-00000000000a', 'c1040000-0000-4000-8000-000000000003', 'admin',    null,        'Cy',  'invited'),
  ('c1041000-0000-4000-8000-00000000000a', 'c1040000-0000-4000-8000-000000000004', 'official', 'Auditor',   'Di',  'invited'),
  ('c1041000-0000-4000-8000-00000000000a', 'c1040000-0000-4000-8000-000000000009', 'admin',    null,        'Eko', 'invited'),
  ('c1041000-0000-4000-8000-00000000000f', 'c1040000-0000-4000-8000-000000000005', 'owner',    null,        'Fe',  'created'),
  ('c1041000-0000-4000-8000-00000000000f', 'c1040000-0000-4000-8000-000000000006', 'owner',    null,        'Gu',  'invited'),
  ('c1041000-0000-4000-8000-00000000000f', 'c1040000-0000-4000-8000-000000000007', 'admin',    null,        'Ho',  'invited'),
  ('c1041000-0000-4000-8000-00000000000f', 'c1040000-0000-4000-8000-000000000008', 'owner',    null,        'Ize', 'invited'),
  ('c1041000-0000-4000-8000-00000000000c', 'c1040000-0000-4000-8000-000000000011', 'owner',    'Chair',     'Olu', 'created'),
  ('c1041000-0000-4000-8000-00000000000c', 'c1040000-0000-4000-8000-000000000012', 'official', 'Treasurer', 'Pat', 'invited'),
  ('c1041000-0000-4000-8000-00000000000c', 'c1040000-0000-4000-8000-000000000013', 'admin',    null,        'Sam', 'invited');
insert into public.officer_permission_grants (community_id, officer_term_id, permission, granted_by)
select ot.community_id, ot.id, 'withdrawal.second_approve', ot.user_id
from public.officer_terms ot
where ot.user_id in ('c1040000-0000-4000-8000-000000000004', 'c1040000-0000-4000-8000-000000000012');
insert into public.community_governance_contacts (community_id, user_id, designated_by) values
  ('c1041000-0000-4000-8000-00000000000a', 'c1040000-0000-4000-8000-000000000003', 'c1040000-0000-4000-8000-000000000001'),
  ('c1041000-0000-4000-8000-00000000000f', 'c1040000-0000-4000-8000-000000000007', 'c1040000-0000-4000-8000-000000000005'),
  ('c1041000-0000-4000-8000-00000000000c', 'c1040000-0000-4000-8000-000000000013', 'c1040000-0000-4000-8000-000000000011');
-- Designations made before the rule: Gu (a co-owner) in F; Sam (an admin) in S.
insert into public.community_withdrawal_approvers (community_id, user_id, designated_by) values
  ('c1041000-0000-4000-8000-00000000000f', 'c1040000-0000-4000-8000-000000000006', 'c1040000-0000-4000-8000-000000000005'),
  ('c1041000-0000-4000-8000-00000000000c', 'c1040000-0000-4000-8000-000000000013', 'c1040000-0000-4000-8000-000000000011');

create temp table tmp_ledger_before on commit drop as
  select (select count(*) from public.ledger_journals) as journals, (select count(*) from public.ledger_entries) as entries;
create temp table tmp_r (label text primary key, id uuid);
grant all on tmp_r to authenticated;

create function pg_temp.u(p_n integer) returns uuid language sql as $$
  select ('c1040000-0000-4000-8000-0000000000' || lpad(p_n::text, 2, '0'))::uuid $$;
create function pg_temp.as_user(p_n integer) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(p_n), 'role', 'authenticated')::text, true);
end;
$$;
-- A withdrawal row as the decision functions read it (only the fields they use).
create function pg_temp.w(p_community text, p_requester integer) returns public.withdrawals language sql as $$
  select jsonb_populate_record(null::public.withdrawals, jsonb_build_object(
    'id', 'c1049000-0000-4000-8000-000000000001', 'community_id', p_community,
    'requested_by', pg_temp.u(p_requester), 'requested_at', now() - interval '1 minute')) $$;
create function pg_temp.approver(p_community text) returns text language sql as $$
  select string_agg(u.full_name, ',') from public.community_withdrawal_approvers a join public.users u on u.id = a.user_id
  where a.community_id = p_community::uuid and a.ended_at is null $$;


-- ══ A: an invited co-owner ═══════════════════════════════════════════════════

select ok(app.is_current_owner('c1041000-0000-4000-8000-00000000000a', pg_temp.u(2))
          and not app.is_main_owner('c1041000-0000-4000-8000-00000000000a', pg_temp.u(2)),
  'the invited co-owner holds ownership without being the main owner');
select ok(not app.second_approver_eligible('c1041000-0000-4000-8000-00000000000a', pg_temp.u(2))
          and not app.second_approver_designatable('c1041000-0000-4000-8000-00000000000a', pg_temp.u(2)),
  'so they are neither eligible to act as second approver nor designatable');

set local role authenticated;
select pg_temp.as_user(1);
select is((select string_agg(full_name, ',' order by full_name) from app.withdrawal_approver_candidates('c1041000-0000-4000-8000-00000000000a')),
  'Cy,Di,Eko', 'the main owner''s candidate list holds no owner');
select pg_temp.as_user(2);
select is((select string_agg(full_name, ',' order by full_name) from app.withdrawal_approver_candidates('c1041000-0000-4000-8000-00000000000a')),
  'Cy,Di,Eko', 'nor does the co-owner''s');
select pg_temp.as_user(1);
select throws_like($$ select app.set_withdrawal_approver('c1041000-0000-4000-8000-00000000000a', 'c1040000-0000-4000-8000-000000000002', true) $$,
  'WITHDRAWAL_APPROVER_OWNER%', 'the main owner cannot designate the co-owner');
select pg_temp.as_user(2);
select throws_like($$ select app.set_withdrawal_approver('c1041000-0000-4000-8000-00000000000a', 'c1040000-0000-4000-8000-000000000001', true) $$,
  'WITHDRAWAL_APPROVER_OWNER%', 'nor the co-owner the main owner');
select pg_temp.as_user(1);
select is(app.set_withdrawal_approver('c1041000-0000-4000-8000-00000000000a', 'c1040000-0000-4000-8000-000000000004', true), true,
  'a non-owner official holding the permission is designated');
select throws_like($$ select app.request_withdrawal_approver_change('c1041000-0000-4000-8000-00000000000a', 'c1040000-0000-4000-8000-000000000002', 'Ben would like to take this over') $$,
  'WITHDRAWAL_APPROVER_OWNER%', 'the co-owner cannot be proposed as a replacement');
select lives_ok($$ insert into tmp_r values ('a1', app.request_withdrawal_approver_change('c1041000-0000-4000-8000-00000000000a', 'c1040000-0000-4000-8000-000000000009', 'Di is moving abroad soon')) $$,
  'an admin is proposed');
reset role;

-- Eko becomes a co-owner after the request (simulated directly: an official
-- cannot accept an invitation while holding a term).
update public.officer_terms set ended_at = now(), end_reason = 'removed'
 where community_id = 'c1041000-0000-4000-8000-00000000000a' and user_id = pg_temp.u(9) and ended_at is null;
insert into public.officer_terms (community_id, user_id, role, actor_name_snapshot, start_reason)
values ('c1041000-0000-4000-8000-00000000000a', pg_temp.u(9), 'owner', 'Eko', 'invited');
set local role authenticated;
select pg_temp.as_user(2);
select throws_like(format($$ select app.decide_withdrawal_approver_change(%L, true) $$, (select id from tmp_r where label = 'a1')),
  'WITHDRAWAL_APPROVER_OWNER%', 'a proposed approver who has since become an owner is refused when the request is decided');
reset role;
select is(pg_temp.approver('c1041000-0000-4000-8000-00000000000a'), 'Di', 'and the sitting approver is unchanged');

select is(app.withdrawal_decider_basis(pg_temp.w('c1041000-0000-4000-8000-00000000000a', 1), pg_temp.u(4), now()),
  'second_approver', 'the non-owner approver decides an owner''s withdrawal');
select is(app.withdrawal_decider_basis(pg_temp.w('c1041000-0000-4000-8000-00000000000a', 1), pg_temp.u(2), now()),
  null, 'another owner does not');
select is(app.withdrawal_decider_basis(pg_temp.w('c1041000-0000-4000-8000-00000000000a', 3), pg_temp.u(2), now()),
  'owner', 'an owner still decides a non-owner''s withdrawal as owner');
select is(app.withdrawal_decider_basis(pg_temp.w('c1041000-0000-4000-8000-00000000000a', 4), pg_temp.u(1), now()),
  'owner', 'including the approver''s own withdrawal');
select is(app.withdrawal_decider_basis(pg_temp.w('c1041000-0000-4000-8000-00000000000a', 4), pg_temp.u(4), now()),
  null, 'which the approver never decides');


-- ══ F: the founder resigns, an invited co-owner sits as approver ═════════════

update public.officer_terms set ended_at = now(), end_reason = 'resigned'
 where community_id = 'c1041000-0000-4000-8000-00000000000f' and user_id = pg_temp.u(5) and ended_at is null;
select ok(not exists (select 1 from public.officer_terms where community_id = 'c1041000-0000-4000-8000-00000000000f'
                        and ended_at is null and app.is_main_owner(community_id, user_id)),
  'the community now has no "main" owner: both remaining owners were invited');
select is(app.withdrawal_approval_basis(pg_temp.w('c1041000-0000-4000-8000-00000000000f', 8), pg_temp.u(6), now()),
  'second_approver', 'history: the earlier designation still reads as it was recorded (approval_basis untouched)');
select is(app.withdrawal_decider_basis(pg_temp.w('c1041000-0000-4000-8000-00000000000f', 8), pg_temp.u(6), now()),
  null, 'now: the co-owner approver does not decide the other owner''s withdrawal — the gap is closed');
select is(app.withdrawal_decider_basis(pg_temp.w('c1041000-0000-4000-8000-00000000000f', 7), pg_temp.u(6), now()),
  'owner', 'they still decide a non-owner''s withdrawal as owner');
select is(app.withdrawal_decider_basis(pg_temp.w('c1041000-0000-4000-8000-00000000000f', 8), pg_temp.u(7), now()),
  null, 'nobody undesignated decides it either: the owner''s withdrawal waits for a valid approver');
set local role authenticated;
select pg_temp.as_user(8);
select is((select eligible::text || ':' || officer_role from app.withdrawal_approver_history('c1041000-0000-4000-8000-00000000000f') where active),
  'false:owner', 'the screen sees the designation kept but unable to approve');
select pg_temp.as_user(6);
select throws_like($$ select app.request_withdrawal_approver_change('c1041000-0000-4000-8000-00000000000f', 'c1040000-0000-4000-8000-000000000007', 'Handing approvals to the admin') $$,
  'WITHDRAWAL_APPROVER_SELF_REPLACE%', 'the sitting approver (an owner) cannot request their own replacement');
select pg_temp.as_user(8);
select lives_ok($$ insert into tmp_r values ('f1', app.request_withdrawal_approver_change('c1041000-0000-4000-8000-00000000000f', 'c1040000-0000-4000-8000-000000000007', 'Gu is an owner and cannot approve')) $$,
  'the other owner requests the replacement');
reset role;


-- ══ S: a successor who becomes the owner ═════════════════════════════════════

set local role authenticated;
select pg_temp.as_user(11);
select is((select string_agg(full_name, ',' order by full_name) from app.withdrawal_approver_candidates('c1041000-0000-4000-8000-00000000000c')),
  'Pat,Sam', 'before the hand-over the official is a candidate');
select lives_ok($$ insert into tmp_r values ('s1', app.request_withdrawal_approver_change('c1041000-0000-4000-8000-00000000000c', 'c1040000-0000-4000-8000-000000000012', 'Sam is stepping back from finance')) $$,
  'the owner proposes the official as approver');
select lives_ok($$ select app.nominate_ownership_successor('c1041000-0000-4000-8000-00000000000c', 'c1040000-0000-4000-8000-000000000012') $$,
  'and nominates them as successor');
select pg_temp.as_user(12);
select lives_ok($$ select app.respond_ownership_succession(
                     (select succession_id from app.ownership_succession_status('c1041000-0000-4000-8000-00000000000c')), true) $$,
  'the successor accepts');
reset role;
select ok(app.is_current_owner('c1041000-0000-4000-8000-00000000000c', pg_temp.u(12))
          and not app.second_approver_eligible('c1041000-0000-4000-8000-00000000000c', pg_temp.u(12))
          and not app.second_approver_designatable('c1041000-0000-4000-8000-00000000000c', pg_temp.u(12)),
  'the new owner is neither eligible nor designatable as second approver');
set local role authenticated;
select pg_temp.as_user(13);
select throws_like(format($$ select app.decide_withdrawal_approver_change(%L, true) $$, (select id from tmp_r where label = 's1')),
  'REQUESTER_NO_LONGER_OWNER%', 'the request made before the hand-over cannot complete');
reset role;
select is(pg_temp.approver('c1041000-0000-4000-8000-00000000000c'), 'Sam', 'the sitting approver stays');
select is(app.withdrawal_decider_basis(pg_temp.w('c1041000-0000-4000-8000-00000000000c', 12), pg_temp.u(13), now()),
  'second_approver', 'and decides the new owner''s withdrawal');


-- ══ Grants; the ledger ═══════════════════════════════════════════════════════

select ok(not has_function_privilege('authenticated', 'app.is_current_owner(uuid, uuid)', 'execute')
          and not has_function_privilege('anon', 'app.is_current_owner(uuid, uuid)', 'execute')
          and not has_function_privilege('authenticated', 'app.second_approver_eligible(uuid, uuid)', 'execute')
          and not has_function_privilege('authenticated', 'app.withdrawal_decider_basis(public.withdrawals, uuid, timestamptz)', 'execute'),
  'the helpers are internal');
select ok(has_function_privilege('authenticated', 'app.set_withdrawal_approver(uuid, uuid, boolean)', 'execute')
          and has_function_privilege('authenticated', 'app.request_withdrawal_approver_change(uuid, uuid, text)', 'execute')
          and has_function_privilege('authenticated', 'app.decide_withdrawal_approver_change(uuid, boolean, text)', 'execute')
          and not has_function_privilege('anon', 'app.set_withdrawal_approver(uuid, uuid, boolean)', 'execute')
          and not has_function_privilege('anon', 'app.request_withdrawal_approver_change(uuid, uuid, text)', 'execute')
          and not has_function_privilege('anon', 'app.decide_withdrawal_approver_change(uuid, boolean, text)', 'execute'),
  'the re-created functions keep their grants');
select ok((select journals = (select count(*) from public.ledger_journals)
             and entries = (select count(*) from public.ledger_entries) from tmp_ledger_before),
  'nothing here wrote to the ledger');

select * from finish();
rollback;
