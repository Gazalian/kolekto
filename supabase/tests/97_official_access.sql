-- ─────────────────────────────────────────────────────────────────────────────
-- 97 — Permission-based officials, delegated access management, the second
--      approver as a permission, and community email switches
--      (20261208100000, 20261208100100, 20261208100200)
--
--   · an official is invited with a title and explicit permissions; nothing
--     is granted until acceptance; acceptance grants exactly the list; the
--     title grants nothing
--   · a delegated administrator (officer.delegate + an owner-set scope) can
--     give and remove only what is in their scope, never to themself, never
--     to an owner, never to a peer who also manages access, never set a
--     scope, never give an owner-only permission
--   · acceptance re-checks the inviter's authority at that moment
--   · an owner moves a legacy role onto explicit permissions: the old term
--     ends ('access_changed'), a new 'official' term starts; revocation is
--     immediate
--   · second approver: eligibility is the withdrawal.second_approve
--     permission; one designation; removing the permission does not end the
--     designation (it becomes ineligible); a replacement still needs a
--     request and a different authorised person's approval
--   · community email switches: defaults on, permission-checked, audited,
--     and obeyed by the send-time recheck; essential email unaffected
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
select plan(73);

-- 1 Ola Owner · 2 Ade (to be invited: official who manages access) · 3 Bisi
-- (legacy treasurer) · 4 Chi (to be invited: official titled "Treasurer",
-- no permissions) · 5 Dami (invitee of Ade) · 6 Eze (legacy admin) · 7 Gbenga
-- (owner elsewhere)
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at)
select ('a9710000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'authenticated', 'authenticated', 'o' || n || '@acc97.example.test', now()
from generate_series(1, 7) n;
insert into public.users (id, full_name, email) values
  ('a9710000-0000-4000-8000-000000000001', 'Ola Owner',        'o1@acc97.example.test'),
  ('a9710000-0000-4000-8000-000000000002', 'Ade Secretary',    'o2@acc97.example.test'),
  ('a9710000-0000-4000-8000-000000000003', 'Bisi Treasurer',   'o3@acc97.example.test'),
  ('a9710000-0000-4000-8000-000000000004', 'Chi Official',     'o4@acc97.example.test'),
  ('a9710000-0000-4000-8000-000000000005', 'Dami Invitee',     'o5@acc97.example.test'),
  ('a9710000-0000-4000-8000-000000000006', 'Eze Admin',        'o6@acc97.example.test'),
  ('a9710000-0000-4000-8000-000000000007', 'Gbenga Elsewhere', 'o7@acc97.example.test')
on conflict (id) do update set full_name = excluded.full_name;

insert into public.communities (id, slug, name, type, is_personal, created_by) values
  ('a9720000-0000-4000-8000-00000000000a', 'access-97', 'Access Ninety Seven', 'social_group', false, 'a9710000-0000-4000-8000-000000000001'),
  ('a9720000-0000-4000-8000-00000000000b', 'access-97-other', 'Access Other', 'social_group', false, 'a9710000-0000-4000-8000-000000000007');
insert into public.officer_terms (id, community_id, user_id, role, title, actor_name_snapshot, start_reason) values
  ('a9730000-0000-4000-8000-000000000001', 'a9720000-0000-4000-8000-00000000000a', 'a9710000-0000-4000-8000-000000000001', 'owner',     'President', 'Ola Owner',      'created'),
  ('a9730000-0000-4000-8000-000000000003', 'a9720000-0000-4000-8000-00000000000a', 'a9710000-0000-4000-8000-000000000003', 'treasurer', null,        'Bisi Treasurer', 'invited'),
  ('a9730000-0000-4000-8000-000000000006', 'a9720000-0000-4000-8000-00000000000a', 'a9710000-0000-4000-8000-000000000006', 'admin',     'Secretary General', 'Eze Admin', 'invited'),
  ('a9730000-0000-4000-8000-000000000007', 'a9720000-0000-4000-8000-00000000000b', 'a9710000-0000-4000-8000-000000000007', 'owner',     null,        'Gbenga',         'created');

create temp table tmp_r (label text primary key, id uuid, token text);
grant all on tmp_r to authenticated;

create function pg_temp.as_user(p_n integer) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    format('{"sub":"a9710000-0000-4000-8000-00000000000%s","role":"authenticated"}', p_n), true);
end;
$$;
create function pg_temp.term_of(p_n integer) returns uuid language sql as $$
  select id from public.officer_terms
  where community_id = 'a9720000-0000-4000-8000-00000000000a'
    and user_id = ('a9710000-0000-4000-8000-00000000000' || p_n)::uuid and ended_at is null $$;
create function pg_temp.audits(p_action text) returns integer language sql as $$
  select count(*)::integer from public.audit_logs
  where community_id = 'a9720000-0000-4000-8000-00000000000a' and action = p_action $$;
grant execute on function pg_temp.term_of(integer) to authenticated;


-- ── A. Catalogue ────────────────────────────────────────────────────────────
select is_empty($$ select role::text from public.role_permissions where role = 'official' $$,
  'A: the official role carries no permission of its own');
select bag_eq($$ select key from public.permissions where owner_grant_only $$,
  $$ values ('officer.delegate'), ('withdrawal.request'), ('withdrawal.second_approve') $$,
  'A: only an owner may give access management, withdrawal initiation and second approval');
select bag_eq($$ select role::text from public.role_permissions where permission = 'withdrawal.second_approve' $$,
  $$ values ('owner'), ('admin') $$,
  'A: second approval belongs to exactly the roles that were eligible before (owner, admin)');


-- ── B. Inviting an official ─────────────────────────────────────────────────
set local role authenticated;
select pg_temp.as_user(6);
select throws_like($$ select * from app.create_official_invitation('a9720000-0000-4000-8000-00000000000a', 'Helper',
     array['member.create'], null, 'X Person', null, 'x@acc97.example.test') $$,
  'OUTSIDE_DELEGATION_SCOPE%', 'B: a legacy admin (officer.invite, no scope) cannot give permissions');
select pg_temp.as_user(1);
select throws_like($$ select * from app.create_official_invitation('a9720000-0000-4000-8000-00000000000a', ' ',
     array['member.create'], null, 'X Person', null, 'x@acc97.example.test') $$,
  'TITLE_REQUIRED%', 'B: an official needs an office or title');
select throws_like($$ select * from app.create_official_invitation('a9720000-0000-4000-8000-00000000000a', 'Helper',
     array['officer.remove_owner'], null, 'X Person', null, 'x@acc97.example.test') $$,
  'OUTSIDE_DELEGATION_SCOPE%', 'B: an ownership power cannot be given, even by an owner');
select throws_like($$ select * from app.create_official_invitation('a9720000-0000-4000-8000-00000000000a', 'Helper',
     array['member.create'], array['collection.draft'], 'X Person', null, 'x@acc97.example.test') $$,
  'SCOPE_WITHOUT_DELEGATE%', 'B: a delegation scope needs the access-management permission');
select throws_like($$ select * from app.create_official_invitation('a9720000-0000-4000-8000-00000000000a', 'Helper',
     array['officer.delegate'], array['withdrawal.request'], 'X Person', null, 'x@acc97.example.test') $$,
  'NOT_DELEGABLE_SCOPE%', 'B: an owner-only permission is never part of a scope');

insert into tmp_r (label, id, token)
select 'inv_ade', i.id, i.token from app.create_official_invitation('a9720000-0000-4000-8000-00000000000a', 'Secretary',
  array['community.view_dashboard', 'collection.draft', 'officer.delegate', 'officer.invite'],
  array['collection.draft', 'member.create'], 'Ade Secretary', null, 'o2@acc97.example.test') i;
insert into tmp_r (label, id, token)
select 'inv_chi', i.id, i.token from app.create_official_invitation('a9720000-0000-4000-8000-00000000000a', 'Treasurer',
  array[]::text[], null, 'Chi Official', null, 'o4@acc97.example.test') i;
reset role;

select is((select role::text || '|' || title || '|' || array_to_string(permissions, ',') || '|' || array_to_string(delegation_scope, ',')
           from public.officer_invitations where id = (select id from tmp_r where label = 'inv_ade')),
  'official|Secretary|collection.draft,community.view_dashboard,officer.delegate,officer.invite|collection.draft,member.create',
  'B: the invitation stores role official, the title and the exact sorted permission set and scope');

set local role authenticated;
select pg_temp.as_user(2);
select ok(not app.has_permission('a9720000-0000-4000-8000-00000000000a', 'collection.draft'),
  'B: an unaccepted invitation grants nothing');
select lives_ok($$ select app.accept_officer_invitation((select token from tmp_r where label = 'inv_ade')) $$,
  'B: Ade accepts');
select ok(app.has_permission('a9720000-0000-4000-8000-00000000000a', 'collection.draft'),
  'B: after acceptance Ade holds what was chosen');
select ok(not app.has_permission('a9720000-0000-4000-8000-00000000000a', 'collection.publish'),
  'B: and nothing that was not chosen');
select pg_temp.as_user(4);
select lives_ok($$ select app.accept_officer_invitation((select token from tmp_r where label = 'inv_chi')) $$,
  'B: Chi accepts an invitation titled Treasurer with no permissions');
select ok(not app.has_permission('a9720000-0000-4000-8000-00000000000a', 'withdrawal.request')
          and not app.has_permission('a9720000-0000-4000-8000-00000000000a', 'balance.view'),
  'B: the title "Treasurer" grants no financial permission');
reset role;
select is((select count(*)::int from public.officer_permission_grants
           where officer_term_id = pg_temp.term_of(2) and revoked_at is null
             and granted_by = 'a9710000-0000-4000-8000-000000000001'), 4,
  'B: four grants recorded on Ade''s term, attributed to the inviting owner');
select is((select count(*)::int from public.officer_delegation_scopes
           where officer_term_id = pg_temp.term_of(2) and revoked_at is null), 2,
  'B: Ade''s two-permission delegation scope is recorded');
insert into tmp_r (label, id) values ('chi_term', pg_temp.term_of(4));
select is((select role::text || '|' || title from public.officer_terms where id = pg_temp.term_of(4)),
  'official|Treasurer', 'B: Chi''s term is an official term carrying the title');


-- ── C. Delegated administrator limits ───────────────────────────────────────
set local role authenticated;
select pg_temp.as_user(2);
select bag_eq($$ select permission from app.my_assignable_permissions('a9720000-0000-4000-8000-00000000000a') $$,
  $$ values ('collection.draft'), ('member.create') $$, 'C: Ade may assign exactly the scope');
select throws_like($$ select app.set_official_access(pg_temp.term_of(2), 'Secretary',
     array['community.view_dashboard', 'collection.draft', 'officer.delegate', 'officer.invite', 'member.create']) $$,
  'SELF_ACCESS%', 'C: a delegated administrator cannot give themself more');
select throws_like($$ select app.set_official_access(pg_temp.term_of(1), 'President', array['collection.draft']) $$,
  'OWNER_ACCESS_FIXED%', 'C: nor touch an owner''s access');
select lives_ok($$ select app.set_official_access(pg_temp.term_of(4), 'Treasurer', array['collection.draft', 'member.create']) $$,
  'C: Ade gives Chi two permissions inside the scope');
select throws_like($$ select app.set_official_access(pg_temp.term_of(4), 'Treasurer', array['collection.draft', 'member.create', 'balance.view']) $$,
  'OUTSIDE_DELEGATION_SCOPE%', 'C: a permission outside the scope is refused');
select throws_like($$ select app.set_official_access(pg_temp.term_of(4), 'Treasurer', array['collection.draft', 'member.create', 'officer.delegate']) $$,
  'OUTSIDE_DELEGATION_SCOPE%', 'C: access management (owner-only) is refused');
select throws_like($$ select app.set_official_access(pg_temp.term_of(4), 'Treasurer', array['collection.draft', 'member.create'], array['member.create']) $$,
  'OWNER_ONLY%', 'C: a delegated administrator cannot set a scope');
select throws_like($$ select app.set_official_access(pg_temp.term_of(3), 'Treasurer', array['collection.draft']) $$,
  'OUTSIDE_DELEGATION_SCOPE%', 'C: nor convert a legacy treasurer (it would remove permissions outside the scope)');
select throws_like($$ select app.set_official_access(pg_temp.term_of(6), 'Secretary General', array['collection.draft']) $$,
  'PEER_ADMIN%', 'C: nor change a legacy admin');
select throws_like($$ select app.end_officer_term(pg_temp.term_of(6), 'test') $$,
  'PEER_ADMIN%', 'C: nor remove a legacy admin');
select throws_ok($$ select app.end_officer_term(pg_temp.term_of(1), 'test') $$,
  '42501', null, 'C: nor remove the owner');
select throws_like($$ select app.grant_officer_permission(pg_temp.term_of(4), 'balance.view') $$,
  'FORBIDDEN%', 'C: the single-permission grant is owner only');
select lives_ok($$ insert into tmp_r (label, id, token)
     select 'inv_dami', i.id, i.token from app.create_official_invitation('a9720000-0000-4000-8000-00000000000a', 'Assistant',
       array['collection.draft'], null, 'Dami Invitee', null, 'o5@acc97.example.test') i $$,
  'C: Ade invites Dami with a permission inside the scope');
select throws_like($$ select * from app.create_official_invitation('a9720000-0000-4000-8000-00000000000a', 'Assistant',
     array['withdrawal.request'], null, 'Y Person', null, 'y@acc97.example.test') $$,
  'OUTSIDE_DELEGATION_SCOPE%', 'C: but not with withdrawal initiation');
select pg_temp.as_user(7);
select throws_like($$ select app.set_official_access((select id from tmp_r where label = 'chi_term'), 'Treasurer', array['balance.view']) $$,
  'FORBIDDEN%', 'C: another community''s owner cannot change anyone here');
reset role;


-- ── D. Owner converts a legacy role; revocation is immediate ────────────────
set local role authenticated;
select pg_temp.as_user(1);
insert into tmp_r (label, id)
select 'bisi_new', app.set_official_access('a9730000-0000-4000-8000-000000000003', 'Treasurer',
  array['transaction.view', 'balance.view', 'withdrawal.request']);
reset role;
select is((select end_reason::text from public.officer_terms where id = 'a9730000-0000-4000-8000-000000000003'), 'access_changed',
  'D: the legacy treasurer term ended as access_changed (kept, not deleted)');
select is((select role::text || '|' || start_reason::text || '|' || title from public.officer_terms where id = (select id from tmp_r where label = 'bisi_new')),
  'official|access_changed|Treasurer', 'D: a new official term started with the title');
set local role authenticated;
select pg_temp.as_user(3);
select ok(app.has_permission('a9720000-0000-4000-8000-00000000000a', 'withdrawal.request'),
  'D: Bisi keeps withdrawal initiation, now explicitly');
select ok(not app.has_permission('a9720000-0000-4000-8000-00000000000a', 'collection.publish')
          and not app.has_permission('a9720000-0000-4000-8000-00000000000a', 'billing.change'),
  'D: and holds nothing the owner did not choose');
select pg_temp.as_user(1);
select lives_ok($$ select app.set_official_access((select id from tmp_r where label = 'bisi_new'), 'Treasurer',
     array['transaction.view', 'balance.view']) $$, 'D: the owner removes withdrawal initiation');
select pg_temp.as_user(3);
select ok(not app.has_permission('a9720000-0000-4000-8000-00000000000a', 'withdrawal.request'),
  'D: the removal takes effect at once');
reset role;
select is(pg_temp.audits('officer.access_changed'), 3, 'D: every access change is audited (Ade→Chi, convert, remove)');
select is((select (after_state -> 'removed') ->> 0 from public.audit_logs
           where community_id = 'a9720000-0000-4000-8000-00000000000a' and action = 'officer.access_changed'
           order by created_at desc, id desc limit 1), 'withdrawal.request',
  'D: the audit row names what was removed');


-- ── E. The second approver is a permission ──────────────────────────────────
set local role authenticated;
select pg_temp.as_user(1);
select lives_ok($$ select app.set_governance_contact('a9720000-0000-4000-8000-00000000000a', 'a9710000-0000-4000-8000-000000000002') $$,
  'E: the owner names Ade as the notification contact');
select throws_like($$ select app.set_withdrawal_approver('a9720000-0000-4000-8000-00000000000a', 'a9710000-0000-4000-8000-000000000004', true) $$,
  'WITHDRAWAL_APPROVER_NOT_ELIGIBLE%', 'E: an official without the second-approval permission cannot be designated');
select ok(not exists (select 1 from app.withdrawal_approver_candidates('a9720000-0000-4000-8000-00000000000a')
                      where user_id = 'a9710000-0000-4000-8000-000000000004'),
  'E: and is not offered as a candidate');
select lives_ok($$ select app.set_official_access(pg_temp.term_of(4), 'Treasurer',
     array['collection.draft', 'member.create', 'withdrawal.second_approve']) $$,
  'E: the owner gives Chi the second-approval permission');
select ok(exists (select 1 from app.withdrawal_approver_candidates('a9720000-0000-4000-8000-00000000000a')
                  where user_id = 'a9710000-0000-4000-8000-000000000004'),
  'E: Chi is now a candidate');
select is(app.set_withdrawal_approver('a9720000-0000-4000-8000-00000000000a', 'a9710000-0000-4000-8000-000000000004', true), true,
  'E: Chi is designated');
select throws_like($$ select app.set_withdrawal_approver('a9720000-0000-4000-8000-00000000000a', 'a9710000-0000-4000-8000-000000000006', true) $$,
  'WITHDRAWAL_APPROVER_CHANGE_NEEDS_APPROVAL%', 'E: a second active approver is refused');
select lives_ok($$ select app.set_official_access(pg_temp.term_of(4), 'Treasurer', array['collection.draft', 'member.create']) $$,
  'E: the owner removes the permission from the sitting approver');
select is((select count(*)::int || ':' || bool_and(eligible)::text from app.withdrawal_approvers('a9720000-0000-4000-8000-00000000000a')),
  '1:false', 'E: the designation stays (one) but is no longer eligible — nobody is silently chosen instead');
select throws_like($$ select app.set_withdrawal_approver('a9720000-0000-4000-8000-00000000000a', 'a9710000-0000-4000-8000-000000000006', true) $$,
  'WITHDRAWAL_APPROVER_CHANGE_NEEDS_APPROVAL%', 'E: the ineligible approver still cannot be bypassed by a direct designation');
reset role;
select is((select (after_state ->> 'sitting_second_approver_now_ineligible') from public.audit_logs
           where community_id = 'a9720000-0000-4000-8000-00000000000a' and action = 'officer.access_changed'
           order by created_at desc, id desc limit 1), 'true',
  'E: the audit row flags that the sitting approver lost eligibility');

set local role authenticated;
select pg_temp.as_user(1);
insert into tmp_r (label, id)
select 'req', app.request_withdrawal_approver_change('a9720000-0000-4000-8000-00000000000a',
  'a9710000-0000-4000-8000-000000000006', 'Chi can no longer approve; Eze replaces them.');
select throws_like($$ select app.decide_withdrawal_approver_change((select id from tmp_r where label = 'req'), true) $$,
  'SECOND_APPROVER_REQUIRED%', 'E: the requester cannot approve their own replacement request');
select pg_temp.as_user(3);
select throws_ok($$ select app.decide_withdrawal_approver_change((select id from tmp_r where label = 'req'), true) $$,
  '42501', null, 'E: an official without access management cannot decide it');
select pg_temp.as_user(2);
select is(app.decide_withdrawal_approver_change((select id from tmp_r where label = 'req'), true, 'Agreed'), 'approved',
  'E: an official who manages access (and is neither requester nor proposed) approves it');
reset role;
select is((select string_agg(u.full_name, ',') from public.community_withdrawal_approvers a join public.users u on u.id = a.user_id
           where a.community_id = 'a9720000-0000-4000-8000-00000000000a' and a.ended_at is null),
  'Eze Admin', 'E: exactly one approver, the replacement');


-- ── F. Acceptance re-checks the inviter ─────────────────────────────────────
set local role authenticated;
select pg_temp.as_user(1);
select lives_ok($$ select app.end_officer_term(pg_temp.term_of(2), 'Stepped down') $$,
  'F: the owner removes Ade (who manages access)');
select pg_temp.as_user(5);
select throws_like($$ select app.accept_officer_invitation((select token from tmp_r where label = 'inv_dami')) $$,
  'INVITE_NO_LONGER_VALID%', 'F: Ade''s pending invitation cannot be accepted once Ade lost the authority to give it');
reset role;
select is((select count(*)::int from public.officer_terms where user_id = 'a9710000-0000-4000-8000-000000000005'), 0,
  'F: and nothing was granted');


-- ── G. The team list ────────────────────────────────────────────────────────
set local role authenticated;
select pg_temp.as_user(4);
select is((select count(*)::int from app.community_officials('a9720000-0000-4000-8000-00000000000a') where email is not null), 1,
  'G: an official without invite/access rights sees only their own email');
select pg_temp.as_user(1);
select is((select string_agg(full_name || ':' || can_manage::text, ',' order by full_name)
           from app.community_officials('a9720000-0000-4000-8000-00000000000a')),
  'Bisi Treasurer:true,Chi Official:true,Eze Admin:true,Ola Owner:false',
  'G: the owner may manage every official but not themself');
select pg_temp.as_user(7);
select throws_ok($$ select * from app.community_officials('a9720000-0000-4000-8000-00000000000a') $$,
  '42501', null, 'G: an outsider cannot list the team');
reset role;


-- ── H. Community email switches ─────────────────────────────────────────────
insert into public.collections (id, community_id, slug, name, category, participation_mode, amount_model, fixed_amount_kobo, status, visibility, created_by, published_at, published_by) values
  ('a9740000-0000-4000-8000-000000000001', 'a9720000-0000-4000-8000-00000000000a', 'acc97-dues', 'Dues', 'dues', 'managed', 'fixed', 500000, 'active', 'unlisted',
   'a9710000-0000-4000-8000-000000000001', now(), 'a9710000-0000-4000-8000-000000000001');
insert into public.members (id, community_id, full_name, email, status) values
  ('a9750000-0000-4000-8000-000000000001', 'a9720000-0000-4000-8000-00000000000a', 'Member One', 'm1@acc97.example.test', 'unclaimed');
set local role authenticated;
select pg_temp.as_user(1);
create temporary table fx_attest as
  select app.attest_community_communication_notice('a9720000-0000-4000-8000-00000000000a', 'community-notice-v1') as id;
reset role;
insert into public.notification_events (id, community_id, event_type, event_key, actor_type, actor_user_id, object_type, object_id, payload) values
  ('a9760000-0000-4000-8000-000000000001', 'a9720000-0000-4000-8000-00000000000a', 'collection.remind',  'acc97-remind', 'officer', 'a9710000-0000-4000-8000-000000000001', 'collection', 'a9740000-0000-4000-8000-000000000001', '{}'),
  ('a9760000-0000-4000-8000-000000000002', 'a9720000-0000-4000-8000-00000000000a', 'collection.publish', 'acc97-pub',    'officer', 'a9710000-0000-4000-8000-000000000001', 'collection', 'a9740000-0000-4000-8000-000000000001', '{}'),
  ('a9760000-0000-4000-8000-000000000003', 'a9720000-0000-4000-8000-00000000000a', 'member.create',      'acc97-ess',    'officer', 'a9710000-0000-4000-8000-000000000001', 'member',     'a9750000-0000-4000-8000-000000000001', '{}');
insert into public.notification_deliveries
  (id, notification_event_id, community_id, recipient_member_id, recipient_address, recipient_address_assurance, channel, status, send_class, communication_category)
values
  ('a9770000-0000-4000-8000-000000000001', 'a9760000-0000-4000-8000-000000000001', 'a9720000-0000-4000-8000-00000000000a', 'a9750000-0000-4000-8000-000000000001', 'm1@acc97.example.test', 'unverified_supplied', 'email', 'pending', 'bulk', 'community_operational'),
  ('a9770000-0000-4000-8000-000000000002', 'a9760000-0000-4000-8000-000000000002', 'a9720000-0000-4000-8000-00000000000a', 'a9750000-0000-4000-8000-000000000001', 'm1@acc97.example.test', 'unverified_supplied', 'email', 'pending', 'bulk', 'community_operational'),
  ('a9770000-0000-4000-8000-000000000003', 'a9760000-0000-4000-8000-000000000003', 'a9720000-0000-4000-8000-00000000000a', 'a9750000-0000-4000-8000-000000000001', 'm1@acc97.example.test', 'unverified_supplied', 'email', 'pending', 'transactional', 'essential');

select is(app.recheck_delivery_eligibility('a9770000-0000-4000-8000-000000000001'), null,
  'H: with every switch on (the default), a queued reminder may be sent');

set local role authenticated;
select pg_temp.as_user(1);
select is((select announcements_email::text || updates_email::text || reminders_email::text || member_emails_on::text || can_manage::text
           from app.community_notification_settings('a9720000-0000-4000-8000-00000000000a')),
  'truetruetruetruetrue', 'H: defaults are on, member emails are on (attested), the owner may manage');
select pg_temp.as_user(4);
select throws_ok($$ select app.set_community_email_topic('a9720000-0000-4000-8000-00000000000a', 'reminders', false) $$,
  '42501', null, 'H: an official without the notification permission cannot switch a topic');
select pg_temp.as_user(1);
select throws_like($$ select app.set_community_email_topic('a9720000-0000-4000-8000-00000000000a', 'marketing', false) $$,
  'INVALID_TOPIC%', 'H: only the three real topics exist');
select is(app.set_community_email_topic('a9720000-0000-4000-8000-00000000000a', 'reminders', false), false,
  'H: the owner turns reminders off');
select is(app.set_community_email_topic('a9720000-0000-4000-8000-00000000000a', 'reminders', false), false,
  'H: turning it off again changes nothing');
select is((select reminders_email from app.community_notification_settings('a9720000-0000-4000-8000-00000000000a')), false,
  'H: the saved value reads back');
reset role;
select is(pg_temp.audits('community.email_topic_changed'), 1, 'H: one audit row for one change');
select is(app.recheck_delivery_eligibility('a9770000-0000-4000-8000-000000000001'), 'community_topic_off',
  'H: the queued reminder is now refused at send time');
select is(app.recheck_delivery_eligibility('a9770000-0000-4000-8000-000000000002'), null,
  'H: an announcement (still on) is unaffected');
select is(app.recheck_delivery_eligibility('a9770000-0000-4000-8000-000000000003'), null,
  'H: an essential membership email cannot be switched off');

select * from finish();
rollback;
