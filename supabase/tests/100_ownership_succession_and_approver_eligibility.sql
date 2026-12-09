-- ─────────────────────────────────────────────────────────────────────────────
-- 100 — Ownership succession and second-approver eligibility (20261212100000)
--
-- Second approver (as amended by 20261212100200: no current owner at all):
--   · the candidate list never holds the caller or any owner; a verified
--     admin and an official with the permission are listed; an unconfirmed
--     email and a suspended account are not
--   · an owner — main or co-owner — is refused by name when designated or
--     proposed, even through a direct call; an unconfirmed email is refused
--   · a decision re-checks eligibility at that moment
--   · a sitting designation that names an owner is not ended, but reads as
--     NOT able to approve (it waits for a replacement)
-- Ownership succession:
--   · only an owner sees candidates; the list holds verified current
--     officials only — never the owner, an unverified or suspended account,
--     the sitting second approver, or a non-member
--   · only the LAST owner nominates; a co-owner present → resign directly
--   · every eligibility rule is enforced on a direct call
--   · the same nomination again returns the pending one; another is refused
--   · only the successor answers; anyone else is told it does not exist
--   · acceptance: exactly one owner afterwards (ROLE-02 checked per statement
--     here), the successor's grants revoked, the outgoing owner holds nothing,
--     audited once, one notification each; a replay changes nothing
--   · a failed acceptance changes nothing
--   · decline and cancel change nothing; rows are permanent
--   · grants: anon executes nothing; clients read nothing directly
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
-- ROLE-02 is a deferred constraint trigger; check it after every statement
-- so this file sees every intermediate state, not only the commit.
set constraints all immediate;
select plan(74);

-- Community A (approver rules): 1 Amina (main owner) · 2 Bola (co-owner,
-- invited) · 3 Chidi (admin, verified) · 4 Dayo (admin, email NOT confirmed)
-- · 5 Efe (official with withdrawal.second_approve, verified) · 6 Fola
-- (admin, account suspended)
-- Community S (succession): 11 Olu (sole owner) · 12 Pat (official, verified,
-- holds grants) · 13 Quin (official, email NOT confirmed) · 14 Rex (official,
-- suspended) · 15 Sam (admin, the sitting second approver) · 16 Tom (no term
-- here) · 17 Uche (owner of community C, which has a co-owner 18 Vic)
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at)
select ('a1000000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, '00000000-0000-0000-0000-000000000000',
       'authenticated', 'authenticated', 'u' || n || '@succ100.example.test',
       case when n in (4, 13) then null else now() end
from generate_series(1, 18) n;
insert into public.users (id, full_name, email, status)
select ('a1000000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid,
       (array['Amina','Bola','Chidi','Dayo','Efe','Fola','','','','','Olu','Pat','Quin','Rex','Sam','Tom','Uche','Vic'])[n],
       'u' || n || '@succ100.example.test',
       case when n in (6, 14) then 'suspended' else 'active' end::public.user_status
from generate_series(1, 18) n where n not between 7 and 10
on conflict (id) do update set full_name = excluded.full_name, status = excluded.status;

insert into public.communities (id, slug, name, type, is_personal, created_by) values
  ('a1100000-0000-4000-8000-00000000000a', 'succession-100-a', 'Approver Hundred', 'social_group', false, 'a1000000-0000-4000-8000-000000000001'),
  ('a1100000-0000-4000-8000-00000000000b', 'succession-100-s', 'Succession Hundred', 'social_group', false, 'a1000000-0000-4000-8000-000000000011'),
  ('a1100000-0000-4000-8000-00000000000c', 'succession-100-c', 'Co-owned Hundred', 'social_group', false, 'a1000000-0000-4000-8000-000000000017');
insert into public.officer_terms (community_id, user_id, role, title, actor_name_snapshot, start_reason) values
  ('a1100000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000001', 'owner',    'President', 'Amina', 'created'),
  ('a1100000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000002', 'owner',    null,        'Bola',  'invited'),
  ('a1100000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000003', 'admin',    'Secretary', 'Chidi', 'invited'),
  ('a1100000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000004', 'admin',    null,        'Dayo',  'invited'),
  ('a1100000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000005', 'official', 'Auditor',   'Efe',   'invited'),
  ('a1100000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000006', 'admin',    null,        'Fola',  'invited'),
  ('a1100000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000011', 'owner',    'Chair',     'Olu',   'created'),
  ('a1100000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000012', 'official', 'Treasurer', 'Pat',   'invited'),
  ('a1100000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000013', 'official', 'Clerk',     'Quin',  'invited'),
  ('a1100000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000014', 'official', 'Steward',   'Rex',   'invited'),
  ('a1100000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000015', 'admin',    null,        'Sam',   'invited'),
  ('a1100000-0000-4000-8000-00000000000c', 'a1000000-0000-4000-8000-000000000017', 'owner',    null,        'Uche',  'created'),
  ('a1100000-0000-4000-8000-00000000000c', 'a1000000-0000-4000-8000-000000000018', 'owner',    null,        'Vic',   'invited');
insert into public.officer_permission_grants (community_id, officer_term_id, permission, granted_by)
select ot.community_id, ot.id, p, 'a1000000-0000-4000-8000-000000000001'
from public.officer_terms ot, unnest(array['withdrawal.second_approve', 'balance.view']) p
where ot.user_id = 'a1000000-0000-4000-8000-000000000005' and ot.community_id = 'a1100000-0000-4000-8000-00000000000a';
insert into public.officer_permission_grants (community_id, officer_term_id, permission, granted_by)
select ot.community_id, ot.id, p, 'a1000000-0000-4000-8000-000000000011'
from public.officer_terms ot, unnest(array['balance.view', 'member.create']) p
where ot.user_id = 'a1000000-0000-4000-8000-000000000012' and ot.community_id = 'a1100000-0000-4000-8000-00000000000b';
insert into public.community_governance_contacts (community_id, user_id, designated_by) values
  ('a1100000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000003', 'a1000000-0000-4000-8000-000000000001');
insert into public.community_withdrawal_approvers (community_id, user_id, designated_by) values
  ('a1100000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000015', 'a1000000-0000-4000-8000-000000000011');

create temp table tmp_ledger_before on commit drop as
  select (select count(*) from public.ledger_journals) as journals, (select count(*) from public.ledger_entries) as entries;
create temp table tmp_r (label text primary key, id uuid);
grant all on tmp_r to authenticated;

create function pg_temp.as_user(p_n integer) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    format('{"sub":"a1000000-0000-4000-8000-0000000000%s","role":"authenticated"}', lpad(p_n::text, 2, '0')), true);
end;
$$;
create function pg_temp.u(p_n integer) returns uuid language sql as $$
  select ('a1000000-0000-4000-8000-0000000000' || lpad(p_n::text, 2, '0'))::uuid $$;
create function pg_temp.audits(p_community text, p_action text) returns integer language sql as $$
  select count(*)::integer from public.audit_logs where community_id = p_community::uuid and action = p_action $$;
create function pg_temp.queued(p_community text, p_action text) returns integer language sql as $$
  select count(*)::integer from pgmq.q_notification_events
  where message ->> 'action' = p_action and message ->> 'community_id' = p_community $$;


-- ══ Second approver ══════════════════════════════════════════════════════════

set local role authenticated;
select pg_temp.as_user(1);
select is((select string_agg(full_name, ',' order by full_name) from app.withdrawal_approver_candidates('a1100000-0000-4000-8000-00000000000a')),
  'Chidi,Efe', 'the main owner sees a verified admin and an official with the permission — never herself, the co-owner, an unconfirmed email or a suspended account');
select pg_temp.as_user(2);
select is((select string_agg(full_name, ',' order by full_name) from app.withdrawal_approver_candidates('a1100000-0000-4000-8000-00000000000a')),
  'Chidi,Efe', 'a co-owner''s list never holds the main owner (or the co-owner)');
select throws_like($$ select app.set_withdrawal_approver('a1100000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000001', true) $$,
  'WITHDRAWAL_APPROVER_OWNER%', 'a co-owner cannot designate the main owner by a direct call');
select pg_temp.as_user(1);
select throws_like($$ select app.set_withdrawal_approver('a1100000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000001', true) $$,
  'WITHDRAWAL_APPROVER_SELF%', 'the main owner cannot designate herself');
select throws_like($$ select app.set_withdrawal_approver('a1100000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000004', true) $$,
  'WITHDRAWAL_APPROVER_NOT_ELIGIBLE%', 'an admin whose email is not confirmed is refused');
select throws_like($$ select app.set_withdrawal_approver('a1100000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000006', true) $$,
  'WITHDRAWAL_APPROVER_NOT_ELIGIBLE%', 'a suspended admin is refused');
select throws_like($$ select app.set_withdrawal_approver('a1100000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000016', true) $$,
  'WITHDRAWAL_APPROVER_NOT_ELIGIBLE%', 'a non-member is refused');
select throws_like($$ select app.set_withdrawal_approver('a1100000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000002', true) $$,
  'WITHDRAWAL_APPROVER_OWNER%', 'nor the invited co-owner (20261212100200)');
select is(app.set_withdrawal_approver('a1100000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000003', true), true,
  'a verified admin can be designated');
select is((select designated from app.withdrawal_approver_candidates('a1100000-0000-4000-8000-00000000000a') where full_name = 'Chidi'), true,
  'and is listed as the designated approver');
select is(pg_temp.audits('a1100000-0000-4000-8000-00000000000a', 'withdrawal_approver.designated'), 1, 'the designation is audited once');

-- Replacements: the main owner cannot be proposed, and a decision re-checks.
select throws_like($$ select app.request_withdrawal_approver_change('a1100000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000001', 'Handing approvals over now') $$,
  'WITHDRAWAL_APPROVER_SELF%', 'the main owner cannot propose herself');
select throws_like($$ select app.request_withdrawal_approver_change('a1100000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000004', 'Handing approvals over now') $$,
  'WITHDRAWAL_APPROVER_NOT_ELIGIBLE%', 'nor an admin whose email is not confirmed');
select lives_ok($$ insert into tmp_r values ('r1', app.request_withdrawal_approver_change('a1100000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000005', 'Chidi is travelling for months')) $$,
  'the main owner proposes the official who holds the permission');
reset role;
update auth.users set email_confirmed_at = null where id = pg_temp.u(5);
set local role authenticated;
select pg_temp.as_user(2);
select throws_like(format($$ select app.decide_withdrawal_approver_change(%L, true) $$, (select id from tmp_r where label = 'r1')),
  'WITHDRAWAL_APPROVER_NOT_ELIGIBLE%', 'eligibility is re-checked at the decision, not when the list loaded');
select is(app.decide_withdrawal_approver_change((select id from tmp_r where label = 'r1'), false, 'Email not confirmed'), 'rejected',
  'the request can still be rejected');
reset role;
update auth.users set email_confirmed_at = now() where id = pg_temp.u(5);

-- A sitting designation that names the main owner (made before this rule):
-- kept, but since 20261212100200 it reads as NOT able to approve.
update public.community_withdrawal_approvers set ended_at = now(), ended_by = pg_temp.u(1)
where community_id = 'a1100000-0000-4000-8000-00000000000a' and ended_at is null;
insert into public.community_withdrawal_approvers (community_id, user_id, designated_by)
values ('a1100000-0000-4000-8000-00000000000a', pg_temp.u(1), pg_temp.u(2));
select ok(not app.second_approver_eligible('a1100000-0000-4000-8000-00000000000a', pg_temp.u(1))
          and not app.second_approver_designatable('a1100000-0000-4000-8000-00000000000a', pg_temp.u(1)),
  'a sitting main-owner approver is neither eligible to act nor designatable (20261212100200)');
set local role authenticated;
select pg_temp.as_user(2);
select is((select eligible::text from app.withdrawal_approver_history('a1100000-0000-4000-8000-00000000000a') where active), 'false',
  'the history keeps that designation but shows it cannot approve (nothing is ended or rewritten)');
select is((select count(*)::integer from app.withdrawal_approver_candidates('a1100000-0000-4000-8000-00000000000a') where designated), 0,
  'and the candidate list omits it, which the screen reports as needing a replacement');
reset role;


-- ══ Ownership succession ═════════════════════════════════════════════════════

set local role authenticated;
select pg_temp.as_user(12);
select throws_ok($$ select * from app.ownership_successor_candidates('a1100000-0000-4000-8000-00000000000b') $$,
  '42501', null, 'only an owner sees successor candidates');
select pg_temp.as_user(11);
select is((select string_agg(full_name || ':' || office, ',' order by full_name) from app.ownership_successor_candidates('a1100000-0000-4000-8000-00000000000b')),
  'Pat:Treasurer', 'the owner sees only verified current officials who are not the second approver — never herself');

-- The last owner cannot simply resign.
select throws_like(format($$ select app.end_officer_term(%L) $$,
    (select id from public.officer_terms where user_id = pg_temp.u(11) and ended_at is null)),
  'COMMUNITY_WOULD_HAVE_NO_OWNER%', 'the last owner cannot resign without a successor (ROLE-02)');

select pg_temp.as_user(12);
select throws_ok($$ select app.nominate_ownership_successor('a1100000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000012') $$,
  '42501', null, 'a non-owner cannot nominate (even themself)');
select pg_temp.as_user(17);
select throws_ok($$ select app.nominate_ownership_successor('a1100000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000012') $$,
  '42501', null, 'another community''s owner cannot nominate');
select pg_temp.as_user(11);
select throws_like($$ select app.nominate_ownership_successor('a1100000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000011') $$,
  'SUCCESSOR_SELF%', 'the owner cannot appoint herself');
select throws_like($$ select app.nominate_ownership_successor('a1100000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000016') $$,
  'SUCCESSOR_NOT_ELIGIBLE%', 'a non-member cannot be appointed');
select throws_like($$ select app.nominate_ownership_successor('a1100000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000018') $$,
  'SUCCESSOR_NOT_ELIGIBLE%', 'an owner of another community cannot be appointed');
select throws_like($$ select app.nominate_ownership_successor('a1100000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000013') $$,
  'SUCCESSOR_NOT_VERIFIED%', 'an official whose email is not confirmed cannot be appointed');
select throws_like($$ select app.nominate_ownership_successor('a1100000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000014') $$,
  'SUCCESSOR_NOT_VERIFIED%', 'a suspended official cannot be appointed');
select throws_like($$ select app.nominate_ownership_successor('a1100000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000015') $$,
  'SUCCESSOR_IS_SECOND_APPROVER%', 'the sitting second approver cannot be appointed');
select throws_like($$ select app.nominate_ownership_successor('a1100000-0000-4000-8000-00000000000b', null) $$,
  'INVALID_INPUT%', 'a successor must be chosen');

select pg_temp.as_user(17);
select throws_like($$ select app.nominate_ownership_successor('a1100000-0000-4000-8000-00000000000c', 'a1000000-0000-4000-8000-000000000018') $$,
  'COOWNER_PRESENT%', 'with a co-owner present there is no succession: resign directly');
select lives_ok(format($$ select app.end_officer_term(%L, 'Resigned') $$,
    (select id from public.officer_terms where user_id = pg_temp.u(17) and ended_at is null)),
  'and a co-owner can still resign directly, as before');

select pg_temp.as_user(11);
select lives_ok($$ insert into tmp_r values ('s1', app.nominate_ownership_successor('a1100000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000012')) $$,
  'the last owner nominates a verified official');
select is(app.nominate_ownership_successor('a1100000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000012'),
  (select id from tmp_r where label = 's1'), 'the same nomination again returns the pending one (a replay adds nothing)');
reset role;
update auth.users set email_confirmed_at = now() where id = pg_temp.u(13);
set local role authenticated;
select pg_temp.as_user(11);
select throws_like($$ select app.nominate_ownership_successor('a1100000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000013') $$,
  'SUCCESSION_PENDING%', 'a second nomination while one is pending is refused');
reset role;
select is(pg_temp.audits('a1100000-0000-4000-8000-00000000000b', 'ownership.succession_requested'), 1, 'the nomination is audited once');
select is(pg_temp.queued('a1100000-0000-4000-8000-00000000000b', 'ownership.succession_requested'), 1, 'and enqueues one notification');
select is((select message -> 'after_state' ->> 'successor_user_id' from pgmq.q_notification_events
           where message ->> 'action' = 'ownership.succession_requested' and message ->> 'community_id' = 'a1100000-0000-4000-8000-00000000000b'),
  'a1000000-0000-4000-8000-000000000012', 'addressed to the successor');
select ok(exists (select 1 from public.officer_terms where user_id = pg_temp.u(11) and role = 'owner' and ended_at is null),
  'nothing changes until the successor accepts');

set local role authenticated;
select pg_temp.as_user(12);
select is((select viewer_is_successor::text || '|' || outgoing_name from app.ownership_succession_status('a1100000-0000-4000-8000-00000000000b')),
  'true|Olu', 'the successor sees the offer');
select pg_temp.as_user(13);
select is((select count(*)::integer from app.ownership_succession_status('a1100000-0000-4000-8000-00000000000b')), 0,
  'another official does not');
select throws_like(format($$ select app.respond_ownership_succession(%L, true) $$, (select id from tmp_r where label = 's1')),
  'NOT_FOUND%', 'nobody but the successor can accept');
select pg_temp.as_user(11);
select throws_like(format($$ select app.respond_ownership_succession(%L, true) $$, (select id from tmp_r where label = 's1')),
  'NOT_FOUND%', 'not even the outgoing owner');

-- A failed acceptance changes nothing.
reset role;
update public.users set status = 'suspended' where id = pg_temp.u(12);
set local role authenticated;
select pg_temp.as_user(12);
select throws_like(format($$ select app.respond_ownership_succession(%L, true) $$, (select id from tmp_r where label = 's1')),
  'SUCCESSOR_NOT_VERIFIED%', 'eligibility is re-checked at acceptance');
reset role;
select is((select string_agg(u.full_name || ':' || ot.role, ',' order by u.full_name) from public.officer_terms ot join public.users u on u.id = ot.user_id
           where ot.community_id = 'a1100000-0000-4000-8000-00000000000b' and ot.ended_at is null and ot.user_id in (pg_temp.u(11), pg_temp.u(12))),
  'Olu:owner,Pat:official', 'and the refused acceptance changed nothing');
update public.users set status = 'active' where id = pg_temp.u(12);

-- Acceptance.
set local role authenticated;
select pg_temp.as_user(12);
select is(app.respond_ownership_succession((select id from tmp_r where label = 's1'), true), 'accepted', 'the successor accepts');
reset role;
select is((select string_agg(u.full_name, ',') from public.officer_terms ot join public.users u on u.id = ot.user_id
           where ot.community_id = 'a1100000-0000-4000-8000-00000000000b' and ot.role = 'owner' and ot.ended_at is null),
  'Pat', 'the community has exactly one owner: the successor');
select ok(app.is_main_owner('a1100000-0000-4000-8000-00000000000b', pg_temp.u(12)), 'who now holds the main owner seat (handover)');
select is((select count(*)::integer from public.officer_terms where community_id = 'a1100000-0000-4000-8000-00000000000b'
           and user_id = pg_temp.u(11) and ended_at is null), 0, 'the outgoing owner holds no term at all');
select is((select end_reason::text from public.officer_terms where community_id = 'a1100000-0000-4000-8000-00000000000b'
           and user_id = pg_temp.u(11) order by started_at desc limit 1), 'handover', 'their term ended as a handover');
select is((select count(*)::integer from public.officer_permission_grants g join public.officer_terms ot on ot.id = g.officer_term_id
           where ot.user_id = pg_temp.u(12) and ot.community_id = 'a1100000-0000-4000-8000-00000000000b' and g.revoked_at is null), 0,
  'the successor''s official grants are revoked with their old term');
set local role authenticated;
select pg_temp.as_user(12);
select ok(app.has_permission('a1100000-0000-4000-8000-00000000000b', 'officer.remove_owner')
          and app.has_permission('a1100000-0000-4000-8000-00000000000b', 'withdrawal.request'),
  'the new owner holds owner-only permissions');
select pg_temp.as_user(11);
select ok(not app.has_permission('a1100000-0000-4000-8000-00000000000b', 'community.view_dashboard'),
  'the previous owner holds none');
select throws_ok($$ select * from app.ownership_successor_candidates('a1100000-0000-4000-8000-00000000000b') $$,
  '42501', null, 'and can no longer use owner-only functions');
select pg_temp.as_user(12);
select throws_like(format($$ select app.respond_ownership_succession(%L, true) $$, (select id from tmp_r where label = 's1')),
  'NOT_PENDING%', 'replaying the acceptance is refused');
reset role;
select is(pg_temp.audits('a1100000-0000-4000-8000-00000000000b', 'ownership.transferred'), 1, 'the transfer is audited exactly once');
select is((select (after_state ->> 'previous_owner_user_id') || '|' || (after_state ->> 'new_owner_user_id') || '|' || (after_state ->> 'initiated_by') || '|' || actor_user_id::text
           from public.audit_logs where community_id = 'a1100000-0000-4000-8000-00000000000b' and action = 'ownership.transferred'),
  'a1000000-0000-4000-8000-000000000011|a1000000-0000-4000-8000-000000000012|a1000000-0000-4000-8000-000000000011|a1000000-0000-4000-8000-000000000012',
  'with previous owner, new owner, initiator and the accepting actor');
select ok(not exists (select 1 from public.audit_logs where community_id = 'a1100000-0000-4000-8000-00000000000b'
                      and action like 'ownership.%' and (coalesce(before_state::text, '') || after_state::text) ilike '%@%'),
  'no email address reaches the ownership audit rows');
select is(pg_temp.queued('a1100000-0000-4000-8000-00000000000b', 'ownership.transferred') || '/' ||
          pg_temp.queued('a1100000-0000-4000-8000-00000000000b', 'officer_term.end'), '1/1',
  'one notice to the new owner, one term-end notice to the outgoing owner');

-- Decline and cancel change nothing.
set local role authenticated;
select pg_temp.as_user(12);
select lives_ok($$ insert into tmp_r values ('s2', app.nominate_ownership_successor('a1100000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000013')) $$,
  'the new owner can nominate in turn');
select pg_temp.as_user(13);
select is(app.respond_ownership_succession((select id from tmp_r where label = 's2'), false), 'declined', 'the successor declines');
select pg_temp.as_user(12);
select lives_ok($$ insert into tmp_r values ('s3', app.nominate_ownership_successor('a1100000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000013')) $$,
  'a fresh nomination after a decline');
select lives_ok(format($$ select app.cancel_ownership_succession(%L) $$, (select id from tmp_r where label = 's3')), 'the owner withdraws it');
select pg_temp.as_user(13);
select throws_like(format($$ select app.respond_ownership_succession(%L, true) $$, (select id from tmp_r where label = 's3')),
  'NOT_PENDING%', 'a withdrawn offer cannot be accepted');
reset role;
select is((select string_agg(u.full_name, ',') from public.officer_terms ot join public.users u on u.id = ot.user_id
           where ot.community_id = 'a1100000-0000-4000-8000-00000000000b' and ot.role = 'owner' and ot.ended_at is null),
  'Pat', 'after a decline and a cancellation the owner is unchanged');
select is(pg_temp.audits('a1100000-0000-4000-8000-00000000000b', 'ownership.succession_declined') || '/' ||
          pg_temp.audits('a1100000-0000-4000-8000-00000000000b', 'ownership.succession_cancelled'), '1/1', 'each is audited');

-- Permanence, one pending, grants.
insert into tmp_r values ('s4', (select app.nominate_ownership_successor('a1100000-0000-4000-8000-00000000000b', pg_temp.u(13))
                                  from (select set_config('request.jwt.claims', '{"sub":"a1000000-0000-4000-8000-000000000012","role":"authenticated"}', true)) x));
select throws_ok(format($$ insert into public.ownership_successions (community_id, outgoing_user_id, outgoing_term_id, successor_user_id, successor_term_id)
                    select community_id, outgoing_user_id, outgoing_term_id, successor_user_id, successor_term_id from public.ownership_successions where id = %L $$,
                    (select id from tmp_r where label = 's4')),
  '23505', null, 'the database itself refuses a second pending hand-over');
select throws_like($$ delete from public.ownership_successions where community_id = 'a1100000-0000-4000-8000-00000000000b' $$,
  'OWNERSHIP_SUCCESSION_IS_PERMANENT%', 'hand-overs are never deleted');
select throws_like(format($$ update public.ownership_successions set successor_user_id = %L where id = %L $$, pg_temp.u(14), (select id from tmp_r where label = 's4')),
  'OWNERSHIP_SUCCESSION_IS_PERMANENT%', 'a hand-over''s facts never change');
select throws_like(format($$ update public.ownership_successions set status = 'pending', decided_at = null, decided_by = null where id = %L $$, (select id from tmp_r where label = 's2')),
  'OWNERSHIP_SUCCESSION_IS_PERMANENT%', 'a decided hand-over is not decided again');
select ok(not has_function_privilege('anon', 'app.nominate_ownership_successor(uuid, uuid)', 'execute')
          and not has_function_privilege('anon', 'app.respond_ownership_succession(uuid, boolean)', 'execute')
          and not has_function_privilege('anon', 'app.cancel_ownership_succession(uuid)', 'execute')
          and not has_function_privilege('anon', 'app.ownership_successor_candidates(uuid)', 'execute')
          and not has_function_privilege('anon', 'app.ownership_succession_status(uuid)', 'execute')
          and not has_function_privilege('authenticated', 'app.is_main_owner(uuid, uuid)', 'execute')
          and not has_function_privilege('authenticated', 'app.account_email_verified(uuid)', 'execute')
          and not has_function_privilege('authenticated', 'app.second_approver_designatable(uuid, uuid)', 'execute'),
  'anon executes none of the succession functions; the helpers are internal');
set local role authenticated;
select pg_temp.as_user(12);
select throws_ok($$ select count(*) from public.ownership_successions $$, '42501', null, 'clients cannot read hand-overs directly');
reset role;

select ok((select journals = (select count(*) from public.ledger_journals)
             and entries = (select count(*) from public.ledger_entries) from tmp_ledger_before),
  'nothing here wrote to the ledger');

select * from finish();
rollback;
