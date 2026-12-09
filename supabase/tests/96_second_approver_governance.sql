-- ─────────────────────────────────────────────────────────────────────────────
-- 96 — Second-approver governance (20261207100100, 20261207100200)
--
--   · the notification contact ("General Secretary" contact): only an owner
--     designates it; any current officer with an active account qualifies;
--     a plain user does not; one active at a time, ended never deleted;
--     owners and admins read it with name and office
--   · exactly one active second approver per community, enforced by the
--     database even against a direct insert
--   · a replacement is REQUESTED by an owner who is not the sitting
--     approver, with a reason; names and offices are snapshotted; one
--     pending at a time
--   · it is DECIDED by a different owner or admin: never the requester,
--     never the proposed approver, never a treasurer or an outsider; a
--     rejection changes nothing
--   · an approval swaps the designation atomically and is audited once
--     with previous / new name and office, who asked, who approved, the
--     reason and the contact to notify; a retry is refused (NOT_PENDING)
--     and adds nothing
--   · approvals and the first designation enqueue ONE notification event;
--     requests, rejections and cancellations enqueue none
--   · cancel: the requester or an owner; requests whose requester lost
--     ownership cannot be approved
--   · request and contact rows are never deleted and their facts never change
--   · grants: anon executes nothing here; clients read neither table
--   · 20261212100200: no current owner is ever the second approver — the
--     co-owner is refused when designated or proposed; an admin sits instead
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
select plan(54);

-- 1 Amina (owner, President) · 2 Bola (owner, Vice President) · 3 Chidi
-- (admin, General Secretary) · 4 Dayo (admin, Financial Secretary) · 5 Efe
-- (treasurer) · 6 Femi (no officer term) · 7 Gbenga (owner of another community)
-- · 8 Halima (admin, Internal Auditor; the first second approver — since
-- 20261212100200 an owner cannot be)
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at)
select ('a9610000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'authenticated', 'authenticated', 'g' || n || '@gov96.example.test', now()
from generate_series(1, 8) n;
insert into public.users (id, full_name, email) values
  ('a9610000-0000-4000-8000-000000000001', 'Amina Owner',     'g1@gov96.example.test'),
  ('a9610000-0000-4000-8000-000000000002', 'Bola CoOwner',    'g2@gov96.example.test'),
  ('a9610000-0000-4000-8000-000000000003', 'Chidi Admin',     'g3@gov96.example.test'),
  ('a9610000-0000-4000-8000-000000000004', 'Dayo Admin',      'g4@gov96.example.test'),
  ('a9610000-0000-4000-8000-000000000005', 'Efe Treasurer',   'g5@gov96.example.test'),
  ('a9610000-0000-4000-8000-000000000006', 'Femi Member',     'g6@gov96.example.test'),
  ('a9610000-0000-4000-8000-000000000007', 'Gbenga Elsewhere','g7@gov96.example.test'),
  ('a9610000-0000-4000-8000-000000000008', 'Halima Admin',    'g8@gov96.example.test')
on conflict (id) do update set full_name = excluded.full_name;

insert into public.communities (id, slug, name, type, is_personal, created_by) values
  ('a9620000-0000-4000-8000-00000000000a', 'governance-96', 'Governance Ninety Six', 'social_group', false, 'a9610000-0000-4000-8000-000000000001'),
  ('a9620000-0000-4000-8000-00000000000b', 'governance-96-other', 'Governance Other', 'social_group', false, 'a9610000-0000-4000-8000-000000000007');
insert into public.officer_terms (community_id, user_id, role, title, actor_name_snapshot, start_reason) values
  ('a9620000-0000-4000-8000-00000000000a', 'a9610000-0000-4000-8000-000000000001', 'owner',     'President',           'Amina Owner',   'created'),
  ('a9620000-0000-4000-8000-00000000000a', 'a9610000-0000-4000-8000-000000000002', 'owner',     'Vice President',      'Bola CoOwner',  'invited'),
  ('a9620000-0000-4000-8000-00000000000a', 'a9610000-0000-4000-8000-000000000003', 'admin',     'General Secretary',   'Chidi Admin',   'invited'),
  ('a9620000-0000-4000-8000-00000000000a', 'a9610000-0000-4000-8000-000000000004', 'admin',     'Financial Secretary', 'Dayo Admin',    'invited'),
  ('a9620000-0000-4000-8000-00000000000a', 'a9610000-0000-4000-8000-000000000005', 'treasurer', null,                  'Efe Treasurer', 'invited'),
  ('a9620000-0000-4000-8000-00000000000a', 'a9610000-0000-4000-8000-000000000008', 'admin',     'Internal Auditor',    'Halima Admin',  'invited'),
  ('a9620000-0000-4000-8000-00000000000b', 'a9610000-0000-4000-8000-000000000007', 'owner',     null,                  'Gbenga',        'created');

create temp table tmp_ledger_before on commit drop as
  select (select count(*) from public.ledger_journals) as journals, (select count(*) from public.ledger_entries) as entries;
create temp table tmp_r (label text primary key, id uuid);
grant select on tmp_ledger_before to authenticated, anon;
grant all on tmp_r to authenticated;

create function pg_temp.as_user(p_n integer) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    format('{"sub":"a9610000-0000-4000-8000-00000000000%s","role":"authenticated"}', p_n), true);
end;
$$;
create function pg_temp.queued(p_action text) returns integer language sql as $$
  select count(*)::integer from pgmq.q_notification_events
  where message ->> 'action' = p_action and message ->> 'community_id' = 'a9620000-0000-4000-8000-00000000000a' $$;
create function pg_temp.audits(p_action text) returns integer language sql as $$
  select count(*)::integer from public.audit_logs
  where community_id = 'a9620000-0000-4000-8000-00000000000a' and action = p_action $$;
create function pg_temp.active_approver() returns text language sql as $$
  select string_agg(u.full_name, ',') from public.community_withdrawal_approvers a join public.users u on u.id = a.user_id
  where a.community_id = 'a9620000-0000-4000-8000-00000000000a' and a.ended_at is null $$;


-- ── The notification contact ────────────────────────────────────────────────

set local role authenticated;
select pg_temp.as_user(3);
select throws_ok($$ select app.set_governance_contact('a9620000-0000-4000-8000-00000000000a', 'a9610000-0000-4000-8000-000000000003') $$,
  '42501', null, 'an admin cannot designate the notification contact');
select pg_temp.as_user(7);
select throws_ok($$ select app.set_governance_contact('a9620000-0000-4000-8000-00000000000a', 'a9610000-0000-4000-8000-000000000007') $$,
  '42501', null, 'another community''s owner cannot either');
select pg_temp.as_user(1);
select throws_like($$ select app.set_governance_contact('a9620000-0000-4000-8000-00000000000a', 'a9610000-0000-4000-8000-000000000006') $$,
  'GOVERNANCE_CONTACT_NOT_ELIGIBLE%', 'a person with no officer term cannot be the contact');
select throws_like($$ select app.set_withdrawal_approver('a9620000-0000-4000-8000-00000000000a', 'a9610000-0000-4000-8000-000000000008', true) $$,
  'GOVERNANCE_CONTACT_REQUIRED%', 'no second approver before a notification contact');
select lives_ok($$ select app.set_governance_contact('a9620000-0000-4000-8000-00000000000a', 'a9610000-0000-4000-8000-000000000005') $$,
  'the owner designates the treasurer');
select lives_ok($$ select app.set_governance_contact('a9620000-0000-4000-8000-00000000000a', 'a9610000-0000-4000-8000-000000000003') $$,
  'then changes it to the General Secretary');
select is((select full_name || ' — ' || office || ':' || eligible from app.governance_contact('a9620000-0000-4000-8000-00000000000a')),
  'Chidi Admin — General Secretary:true', 'the contact reads as name and office, never the office alone');
select pg_temp.as_user(5);
select throws_ok($$ select * from app.governance_contact('a9620000-0000-4000-8000-00000000000a') $$,
  '42501', null, 'a treasurer cannot read the contact');
reset role;
select is((select count(*)::text || '/' || count(*) filter (where ended_at is null)
           from public.community_governance_contacts where community_id = 'a9620000-0000-4000-8000-00000000000a'),
  '2/1', 'two designations recorded, exactly one active');
select is(pg_temp.audits('governance_contact.designated'), 2, 'each contact change is audited');


-- ── One approver ────────────────────────────────────────────────────────────

set local role authenticated;
select pg_temp.as_user(1);
select throws_like($$ select app.set_withdrawal_approver('a9620000-0000-4000-8000-00000000000a', 'a9610000-0000-4000-8000-000000000002', true) $$,
  'WITHDRAWAL_APPROVER_OWNER%', 'the co-owner cannot be designated second approver (20261212100200)');
select is(app.set_withdrawal_approver('a9620000-0000-4000-8000-00000000000a', 'a9610000-0000-4000-8000-000000000008', true), true,
  'the owner designates an admin as second approver');
select throws_like($$ select app.set_withdrawal_approver('a9620000-0000-4000-8000-00000000000a', 'a9610000-0000-4000-8000-000000000004', true) $$,
  'WITHDRAWAL_APPROVER_CHANGE_NEEDS_APPROVAL%', 'a second approver cannot be added');
reset role;
select throws_ok($$ insert into public.community_withdrawal_approvers (community_id, user_id, designated_by)
                    values ('a9620000-0000-4000-8000-00000000000a', 'a9610000-0000-4000-8000-000000000004', 'a9610000-0000-4000-8000-000000000001') $$,
  '23505', null, 'the database itself refuses a second active designation');
select is(pg_temp.queued('withdrawal_approver.designated'), 1, 'the first designation enqueues one notification event');
select is((select message -> 'after_state' ->> 'notify_user_id' || '|' || (message -> 'after_state' ->> 'new_name') || '|' || (message -> 'after_state' ->> 'new_office')
           from pgmq.q_notification_events
           where message ->> 'action' = 'withdrawal_approver.designated' and message ->> 'community_id' = 'a9620000-0000-4000-8000-00000000000a'),
  'a9610000-0000-4000-8000-000000000003|Halima Admin|Internal Auditor', 'addressed to the contact, naming the approver and their office');


-- ── Requesting a replacement ────────────────────────────────────────────────

set local role authenticated;
select pg_temp.as_user(3);
select throws_ok($$ select app.request_withdrawal_approver_change('a9620000-0000-4000-8000-00000000000a', 'a9610000-0000-4000-8000-000000000004', 'Halima is travelling for months') $$,
  '42501', null, 'an admin cannot request a replacement');
select pg_temp.as_user(1);
select throws_like($$ select app.request_withdrawal_approver_change('a9620000-0000-4000-8000-00000000000a', 'a9610000-0000-4000-8000-000000000002', 'I would like to hand this over') $$,
  'WITHDRAWAL_APPROVER_OWNER%', 'the co-owner cannot be proposed (20261212100200; the sitting-approver self-replace rule is in 104)');
select throws_like($$ select app.request_withdrawal_approver_change('a9620000-0000-4000-8000-00000000000a', 'a9610000-0000-4000-8000-000000000004', 'because') $$,
  'REASON_REQUIRED%', 'a reason is required');
select throws_like($$ select app.request_withdrawal_approver_change('a9620000-0000-4000-8000-00000000000a', 'a9610000-0000-4000-8000-000000000005', 'The treasurer handles money anyway') $$,
  'WITHDRAWAL_APPROVER_NOT_ELIGIBLE%', 'a treasurer cannot be proposed');
select throws_like($$ select app.request_withdrawal_approver_change('a9620000-0000-4000-8000-00000000000a', 'a9610000-0000-4000-8000-000000000007', 'An outside owner would be neutral') $$,
  'WITHDRAWAL_APPROVER_NOT_ELIGIBLE%', 'another community''s officer cannot be proposed');
insert into tmp_r select 'r1', app.request_withdrawal_approver_change('a9620000-0000-4000-8000-00000000000a',
  'a9610000-0000-4000-8000-000000000004', 'Halima is travelling for six months');
select throws_like($$ select app.request_withdrawal_approver_change('a9620000-0000-4000-8000-00000000000a', 'a9610000-0000-4000-8000-000000000003', 'Another idea while one is pending') $$,
  'CHANGE_PENDING%', 'one pending request at a time');
select is((select current_name || ' — ' || current_office || ' → ' || proposed_name || ' — ' || proposed_office
           from app.withdrawal_approver_change_requests('a9620000-0000-4000-8000-00000000000a') where request_id = (select id from tmp_r where label = 'r1')),
  'Halima Admin — Internal Auditor → Dayo Admin — Financial Secretary', 'the request names both people with their offices');
select is((select requested_by_me || ':' || can_decide || ':' || can_cancel
           from app.withdrawal_approver_change_requests('a9620000-0000-4000-8000-00000000000a') where request_id = (select id from tmp_r where label = 'r1')),
  'true:false:true', 'the requester sees it as theirs: may cancel, may not decide');
select pg_temp.as_user(4);
select is((select can_decide from app.withdrawal_approver_change_requests('a9620000-0000-4000-8000-00000000000a') where request_id = (select id from tmp_r where label = 'r1')),
  false, 'the proposed approver is not offered the decision');
reset role;
select is(pg_temp.active_approver(), 'Halima Admin', 'a request alone changes nothing');
set local role authenticated;


-- ── Deciding ────────────────────────────────────────────────────────────────

select pg_temp.as_user(1);
select throws_like(format($$ select app.decide_withdrawal_approver_change(%L, true) $$, (select id from tmp_r where label = 'r1')),
  'SECOND_APPROVER_REQUIRED%', 'the requester cannot approve their own request');
select pg_temp.as_user(4);
select throws_like(format($$ select app.decide_withdrawal_approver_change(%L, true) $$, (select id from tmp_r where label = 'r1')),
  'INDEPENDENT_APPROVER_REQUIRED%', 'the proposed approver cannot approve their own appointment');
select pg_temp.as_user(5);
select throws_ok(format($$ select app.decide_withdrawal_approver_change(%L, true) $$, (select id from tmp_r where label = 'r1')),
  '42501', null, 'a treasurer cannot decide');
select pg_temp.as_user(7);
select throws_ok(format($$ select app.decide_withdrawal_approver_change(%L, true) $$, (select id from tmp_r where label = 'r1')),
  '42501', null, 'another community''s owner cannot decide');
select pg_temp.as_user(3);
select is(app.decide_withdrawal_approver_change((select id from tmp_r where label = 'r1'), false, 'Halima can still approve remotely'), 'rejected',
  'a different admin rejects it');
reset role;
select is(pg_temp.active_approver(), 'Halima Admin', 'a rejection changes nothing');
set local role authenticated;

select pg_temp.as_user(1);
insert into tmp_r select 'r2', app.request_withdrawal_approver_change('a9620000-0000-4000-8000-00000000000a',
  'a9610000-0000-4000-8000-000000000004', 'Halima has resigned from the committee');
select pg_temp.as_user(8);
select is(app.decide_withdrawal_approver_change((select id from tmp_r where label = 'r2'), true), 'approved',
  'the sitting approver may approve their own replacement (independent of the requester)');
reset role;
select is(pg_temp.active_approver(), 'Dayo Admin', 'the new approver is in place, alone');
select is((select (ended_by = 'a9610000-0000-4000-8000-000000000008')::text from public.community_withdrawal_approvers
           where community_id = 'a9620000-0000-4000-8000-00000000000a' and user_id = 'a9610000-0000-4000-8000-000000000008'),
  'true', 'the previous designation is ended by whoever approved, and kept');
select is((select status || ':' || (new_designation_id is not null) || ':' || (notified_user_id = 'a9610000-0000-4000-8000-000000000003')
           from public.withdrawal_approver_change_requests where id = (select id from tmp_r where label = 'r2')),
  'approved:true:true', 'the request records the decision, the new designation and who was notified');
select is((select concat_ws('|', after_state ->> 'previous_name', after_state ->> 'previous_office', after_state ->> 'new_name',
                            after_state ->> 'new_office', after_state ->> 'requested_by_name', after_state ->> 'approved_by_name',
                            (after_state ? 'change_reason')::text, after_state ->> 'notify_user_id', (after_state ? 'changed_at')::text, reason)
           from public.audit_logs where community_id = 'a9620000-0000-4000-8000-00000000000a' and action = 'withdrawal_approver.change_approved'),
  'Halima Admin|Internal Auditor|Dayo Admin|Financial Secretary|Amina Owner|Halima Admin|false|a9610000-0000-4000-8000-000000000003|true|Halima has resigned from the committee',
  'the approval is audited once with both people, offices, who asked, who approved, when, why (the reason column, never after_state, which reaches the queue) and whom to tell');

set local role authenticated;
select pg_temp.as_user(3);
select throws_like(format($$ select app.decide_withdrawal_approver_change(%L, true) $$, (select id from tmp_r where label = 'r2')),
  'NOT_PENDING%', 'a retried approval is refused');
reset role;
select is(pg_temp.audits('withdrawal_approver.change_approved'), 1, 'and adds no second audit row');
select is(pg_temp.queued('withdrawal_approver.change_approved'), 1, 'one approval, one notification event');
select is(pg_temp.queued('withdrawal_approver.change_requested') + pg_temp.queued('withdrawal_approver.change_rejected'), 0,
  'requests and rejections notify nobody');


-- ── Cancelling; a requester who lost ownership ──────────────────────────────

set local role authenticated;
select pg_temp.as_user(1);
insert into tmp_r select 'r3', app.request_withdrawal_approver_change('a9620000-0000-4000-8000-00000000000a',
  'a9610000-0000-4000-8000-000000000003', 'Chidi offered to take this on');
select pg_temp.as_user(4);
select throws_ok(format($$ select app.cancel_withdrawal_approver_change(%L) $$, (select id from tmp_r where label = 'r3')),
  '42501', null, 'an admin who did not ask cannot cancel');
select pg_temp.as_user(2);
select lives_ok(format($$ select app.cancel_withdrawal_approver_change(%L) $$, (select id from tmp_r where label = 'r3')),
  'another owner cancels it');
select pg_temp.as_user(1);
insert into tmp_r select 'r4', app.request_withdrawal_approver_change('a9620000-0000-4000-8000-00000000000a',
  'a9610000-0000-4000-8000-000000000003', 'Chidi offered to take this on again');
reset role;
update public.officer_terms set ended_at = now(), end_reason = 'removed'
  where community_id = 'a9620000-0000-4000-8000-00000000000a' and user_id = 'a9610000-0000-4000-8000-000000000001' and ended_at is null;
set local role authenticated;
select pg_temp.as_user(4);
select throws_like(format($$ select app.decide_withdrawal_approver_change(%L, true) $$, (select id from tmp_r where label = 'r4')),
  'REQUESTER_NO_LONGER_OWNER%', 'a request whose requester is no longer an owner cannot be approved');
reset role;
select is(pg_temp.active_approver(), 'Dayo Admin', 'and nothing changed');


-- ── Permanence and grants ───────────────────────────────────────────────────

select throws_like($$ update public.withdrawal_approver_change_requests set reason = 'edited afterwards' where community_id = 'a9620000-0000-4000-8000-00000000000a' $$,
  'APPROVER_CHANGE_IS_PERMANENT%', 'a request''s facts never change');
select throws_like(format($$ update public.withdrawal_approver_change_requests set status = 'rejected' where id = %L $$, (select id from tmp_r where label = 'r2')),
  'APPROVER_CHANGE_IS_PERMANENT%', 'a decided request is not decided again');
select throws_like($$ delete from public.withdrawal_approver_change_requests where community_id = 'a9620000-0000-4000-8000-00000000000a' $$,
  'APPROVER_CHANGE_IS_PERMANENT%', 'requests are never deleted');
select throws_like($$ delete from public.community_governance_contacts where community_id = 'a9620000-0000-4000-8000-00000000000a' $$,
  'GOVERNANCE_CONTACT_IS_PERMANENT%', 'contact designations are never deleted');
select ok(not has_function_privilege('anon', 'app.request_withdrawal_approver_change(uuid, uuid, text)', 'execute')
          and not has_function_privilege('anon', 'app.decide_withdrawal_approver_change(uuid, boolean, text)', 'execute')
          and not has_function_privilege('anon', 'app.cancel_withdrawal_approver_change(uuid)', 'execute')
          and not has_function_privilege('anon', 'app.withdrawal_approver_change_requests(uuid)', 'execute')
          and not has_function_privilege('anon', 'app.set_governance_contact(uuid, uuid)', 'execute')
          and not has_function_privilege('anon', 'app.governance_contact(uuid)', 'execute')
          and not has_function_privilege('authenticated', 'app.is_active_community_officer(uuid, uuid, text[])', 'execute')
          and not has_function_privilege('authenticated', 'app.officer_office_label(uuid, uuid)', 'execute'),
  'anon executes none of the governance functions; the helpers are internal');
set local role authenticated;
select pg_temp.as_user(1);
select throws_ok($$ select count(*) from public.withdrawal_approver_change_requests $$, '42501', null, 'clients cannot read requests directly');
select throws_ok($$ select count(*) from public.community_governance_contacts $$, '42501', null, 'nor contact designations');
select pg_temp.as_user(2);
select is((select full_name || ' — ' || office from app.withdrawal_approver_history('a9620000-0000-4000-8000-00000000000a') where active),
  'Dayo Admin — Financial Secretary', 'the designation history names the approver with their office');

reset role;
select ok((select journals = (select count(*) from public.ledger_journals)
             and entries = (select count(*) from public.ledger_entries) from tmp_ledger_before),
  'nothing here wrote to the ledger');

select * from finish();
rollback;
