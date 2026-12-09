-- ─────────────────────────────────────────────────────────────────────────────
-- 103 — Ownership succession and second-approver follow-ups (20261212100100)
--
-- Withdrawal decisions:
--   · a sitting designation that names the main owner no longer decides an
--     owner's withdrawal (it waits for its replacement); the historical rule
--     (withdrawal_approval_basis) still reads it as it was recorded
--   · the main owner still decides a non-owner's withdrawal as owner
--   · a co-owner designated second approver (an earlier designation) no
--     longer decides either, since 20261212100200 (every owner; see 104)
--   · nobody decides their own withdrawal
-- Succession lifecycle:
--   · a decline is audited with both names and queued for the outgoing owner
--   · after a decline the owner nominates again
--   · the pending offer carries its expiry (14 days)
--   · an expired offer is hidden, cannot be accepted, can still be declined,
--     and the next nomination cancels it on the record
--   · a successor removed, suspended or made second approver before
--     accepting: the offer is hidden, acceptance is refused, the next
--     nomination cancels it on the record
--   · ending an already-ended term is refused and the recorded end stays
--   · the community always has exactly one owner
-- Grants and classification.
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
set constraints all immediate;
select plan(49);

-- Community M (decisions): 1 Mo (main owner) · 2 Nk (co-owner, invited) ·
-- 3 Ola (admin). Mo sits as second approver (a designation made before
-- 20261212100000). Community K: 4 Pe (main owner) · 5 Qi (co-owner, sitting
-- second approver).
-- Community S (succession): 11 Olu (sole owner) · 12 Pat · 13 Quin · 14 Ray
-- (officials, verified) · 15 Sam (admin, verified).
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at)
select ('b1030000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, '00000000-0000-0000-0000-000000000000',
       'authenticated', 'authenticated', 'u' || n || '@succ103.example.test', now()
from generate_series(1, 15) n where n not between 6 and 10;
insert into public.users (id, full_name, email)
select ('b1030000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid,
       (array['Mo','Nk','Ola','Pe','Qi','','','','','','Olu','Pat','Quin','Ray','Sam'])[n],
       'u' || n || '@succ103.example.test'
from generate_series(1, 15) n where n not between 6 and 10
on conflict (id) do update set full_name = excluded.full_name;

insert into public.communities (id, slug, name, type, is_personal, created_by) values
  ('b1031000-0000-4000-8000-00000000000a', 'succession-103-m', 'Decide Hundred Three', 'social_group', false, 'b1030000-0000-4000-8000-000000000001'),
  ('b1031000-0000-4000-8000-00000000000b', 'succession-103-k', 'Coowner Hundred Three', 'social_group', false, 'b1030000-0000-4000-8000-000000000004'),
  ('b1031000-0000-4000-8000-00000000000c', 'succession-103-s', 'Succession Hundred Three', 'social_group', false, 'b1030000-0000-4000-8000-000000000011');
insert into public.officer_terms (community_id, user_id, role, title, actor_name_snapshot, start_reason) values
  ('b1031000-0000-4000-8000-00000000000a', 'b1030000-0000-4000-8000-000000000001', 'owner',    null,        'Mo',   'created'),
  ('b1031000-0000-4000-8000-00000000000a', 'b1030000-0000-4000-8000-000000000002', 'owner',    null,        'Nk',   'invited'),
  ('b1031000-0000-4000-8000-00000000000a', 'b1030000-0000-4000-8000-000000000003', 'admin',    null,        'Ola',  'invited'),
  ('b1031000-0000-4000-8000-00000000000b', 'b1030000-0000-4000-8000-000000000004', 'owner',    null,        'Pe',   'created'),
  ('b1031000-0000-4000-8000-00000000000b', 'b1030000-0000-4000-8000-000000000005', 'owner',    null,        'Qi',   'invited'),
  ('b1031000-0000-4000-8000-00000000000c', 'b1030000-0000-4000-8000-000000000011', 'owner',    'Chair',     'Olu',  'created'),
  ('b1031000-0000-4000-8000-00000000000c', 'b1030000-0000-4000-8000-000000000012', 'official', 'Treasurer', 'Pat',  'invited'),
  ('b1031000-0000-4000-8000-00000000000c', 'b1030000-0000-4000-8000-000000000013', 'official', 'Clerk',     'Quin', 'invited'),
  ('b1031000-0000-4000-8000-00000000000c', 'b1030000-0000-4000-8000-000000000014', 'official', 'Steward',   'Ray',  'invited'),
  ('b1031000-0000-4000-8000-00000000000c', 'b1030000-0000-4000-8000-000000000015', 'admin',    null,        'Sam',  'invited');
insert into public.community_withdrawal_approvers (community_id, user_id, designated_by) values
  ('b1031000-0000-4000-8000-00000000000a', 'b1030000-0000-4000-8000-000000000001', 'b1030000-0000-4000-8000-000000000002'),
  ('b1031000-0000-4000-8000-00000000000b', 'b1030000-0000-4000-8000-000000000005', 'b1030000-0000-4000-8000-000000000004');

create temp table tmp_r (label text primary key, id uuid);
grant all on tmp_r to authenticated;

create function pg_temp.u(p_n integer) returns uuid language sql as $$
  select ('b1030000-0000-4000-8000-0000000000' || lpad(p_n::text, 2, '0'))::uuid $$;
create function pg_temp.as_user(p_n integer) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(p_n), 'role', 'authenticated')::text, true);
end;
$$;
-- A withdrawal row as the decision functions read it (only the fields they use).
create function pg_temp.w(p_community text, p_requester integer) returns public.withdrawals language sql as $$
  select jsonb_populate_record(null::public.withdrawals, jsonb_build_object(
    'id', 'b1039000-0000-4000-8000-000000000001', 'community_id', p_community,
    'requested_by', pg_temp.u(p_requester), 'requested_at', now() - interval '1 minute')) $$;
create function pg_temp.audits(p_action text) returns integer language sql as $$
  select count(*)::integer from public.audit_logs
  where community_id = 'b1031000-0000-4000-8000-00000000000c' and action = p_action $$;
create function pg_temp.queued(p_action text) returns integer language sql as $$
  select count(*)::integer from pgmq.q_notification_events
  where message ->> 'action' = p_action and message ->> 'community_id' = 'b1031000-0000-4000-8000-00000000000c' $$;


-- ══ Withdrawal decisions ═════════════════════════════════════════════════════

select is(app.withdrawal_approval_basis(pg_temp.w('b1031000-0000-4000-8000-00000000000a', 2), pg_temp.u(1), now()),
  'second_approver', 'history: the main owner''s old designation still reads as it was recorded (approval_basis untouched)');
select is(app.withdrawal_decider_basis(pg_temp.w('b1031000-0000-4000-8000-00000000000a', 2), pg_temp.u(1), now()),
  null, 'now: the main owner does not decide a co-owner''s withdrawal as second approver');
select is(app.withdrawal_decider_basis(pg_temp.w('b1031000-0000-4000-8000-00000000000a', 2), pg_temp.u(3), now()),
  null, 'nor does anyone undesignated: the owner''s withdrawal waits for a valid second approver');
select is(app.withdrawal_decider_basis(pg_temp.w('b1031000-0000-4000-8000-00000000000a', 3), pg_temp.u(1), now()),
  'owner', 'the main owner still decides a non-owner''s withdrawal as owner');
select is(app.withdrawal_decider_basis(pg_temp.w('b1031000-0000-4000-8000-00000000000a', 1), pg_temp.u(1), now()),
  null, 'nobody decides their own withdrawal');
select is(app.withdrawal_decider_basis(pg_temp.w('b1031000-0000-4000-8000-00000000000b', 4), pg_temp.u(5), now()),
  null, 'since 20261212100200 a co-owner''s earlier designation does not decide the main owner''s withdrawal either');
select is(app.withdrawal_decider_basis(pg_temp.w('b1031000-0000-4000-8000-00000000000b', 5), pg_temp.u(5), now()),
  null, 'and never their own');
update public.users set status = 'suspended' where id = pg_temp.u(5);
select is(app.withdrawal_decider_basis(pg_temp.w('b1031000-0000-4000-8000-00000000000b', 4), pg_temp.u(5), now()),
  null, 'a suspended account decides nothing (unchanged)');
update public.users set status = 'active' where id = pg_temp.u(5);


-- ══ Decline, then nominate again ═════════════════════════════════════════════

set local role authenticated;
select pg_temp.as_user(11);
insert into tmp_r select 'first', app.nominate_ownership_successor('b1031000-0000-4000-8000-00000000000c', pg_temp.u(12));
select is((select expires_at from app.ownership_succession_status('b1031000-0000-4000-8000-00000000000c')),
  (select requested_at + interval '14 days' from app.ownership_succession_status('b1031000-0000-4000-8000-00000000000c')),
  'the pending offer carries its expiry: 14 days after it was made');
select pg_temp.as_user(12);
select is(app.respond_ownership_succession((select id from tmp_r where label = 'first'), false), 'declined', 'the successor declines');
reset role;
select is(pg_temp.audits('ownership.succession_declined'), 1, 'the decline is audited once');
select is((select after_state ->> 'outgoing_name' || '/' || (after_state ->> 'successor_name') || '/' || (after_state ->> 'outgoing_user_id')
           from public.audit_logs where community_id = 'b1031000-0000-4000-8000-00000000000c' and action = 'ownership.succession_declined'),
  'Olu/Pat/' || pg_temp.u(11), 'the decline audit names both people and the outgoing owner');
select is(pg_temp.queued('ownership.succession_declined'), 1, 'the decline is queued: the outgoing owner is told');
select is((select category from app.communication_category_for_event('ownership.succession_declined')), 'essential', 'a declined hand-over is essential');
select is((select count(*)::integer from public.officer_terms where community_id = 'b1031000-0000-4000-8000-00000000000c'
           and role = 'owner' and ended_at is null and user_id = pg_temp.u(11)), 1, 'a decline changes nothing: Olu is still the owner');

set local role authenticated;
select pg_temp.as_user(11);
insert into tmp_r select 'second', app.nominate_ownership_successor('b1031000-0000-4000-8000-00000000000c', pg_temp.u(13));
select isnt((select id from tmp_r where label = 'second'), (select id from tmp_r where label = 'first'),
  'after a decline the owner nominates again');
select lives_ok($$ select app.cancel_ownership_succession((select id from tmp_r where label = 'second')) $$, 'and may withdraw it');
reset role;


-- ══ An expired offer ═════════════════════════════════════════════════════════

insert into public.ownership_successions (community_id, outgoing_user_id, outgoing_term_id, successor_user_id, successor_term_id, requested_at)
select 'b1031000-0000-4000-8000-00000000000c', pg_temp.u(11),
       (select id from public.officer_terms where community_id = 'b1031000-0000-4000-8000-00000000000c' and user_id = pg_temp.u(11) and ended_at is null),
       pg_temp.u(12),
       (select id from public.officer_terms where community_id = 'b1031000-0000-4000-8000-00000000000c' and user_id = pg_temp.u(12) and ended_at is null),
       now() - interval '15 days';
insert into tmp_r select 'expired', id from public.ownership_successions
where community_id = 'b1031000-0000-4000-8000-00000000000c' and status = 'pending';
select is(app.ownership_succession_blocker((select s from public.ownership_successions s where id = (select id from tmp_r where label = 'expired'))),
  'SUCCESSION_EXPIRED', 'an offer older than 14 days can no longer complete');

set local role authenticated;
select pg_temp.as_user(11);
select is((select count(*)::integer from app.ownership_succession_status('b1031000-0000-4000-8000-00000000000c')), 0, 'the owner no longer sees the expired offer');
select pg_temp.as_user(12);
select is((select count(*)::integer from app.ownership_succession_status('b1031000-0000-4000-8000-00000000000c')), 0, 'nor does the successor');
select throws_like($$ select app.respond_ownership_succession((select id from tmp_r where label = 'expired'), true) $$,
  'SUCCESSION_EXPIRED%', 'an expired offer cannot be accepted');
select pg_temp.as_user(11);
insert into tmp_r select 'after_expiry', app.nominate_ownership_successor('b1031000-0000-4000-8000-00000000000c', pg_temp.u(12));
reset role;
select is((select status from public.ownership_successions where id = (select id from tmp_r where label = 'expired')),
  'cancelled', 'the next nomination cancels the expired offer');
select is((select after_state ->> 'lapsed' from public.audit_logs where object_id = (select id from tmp_r where label = 'expired')
           and action = 'ownership.succession_cancelled'), 'SUCCESSION_EXPIRED', 'on the record, with the reason');
select isnt((select id from tmp_r where label = 'after_expiry'), (select id from tmp_r where label = 'expired'), 'and records a new offer');


-- ══ The successor stops qualifying before accepting ══════════════════════════

-- Removed: the owner ends Pat's term while Pat's offer waits.
set local role authenticated;
select pg_temp.as_user(11);
select lives_ok($$ select app.end_officer_term((select id from public.officer_terms where community_id = 'b1031000-0000-4000-8000-00000000000c'
                     and user_id = 'b1030000-0000-4000-8000-000000000012' and ended_at is null), 'left the community') $$,
  'the owner removes the nominated successor');
select is((select count(*)::integer from app.ownership_succession_status('b1031000-0000-4000-8000-00000000000c')), 0,
  'the owner no longer sees an offer that cannot complete');
reset role;
select is(app.ownership_succession_blocker((select s from public.ownership_successions s where id = (select id from tmp_r where label = 'after_expiry'))),
  'SUCCESSOR_NOT_ELIGIBLE', 'a removed successor cannot take over');
set local role authenticated;
select pg_temp.as_user(12);
select throws_like($$ select app.respond_ownership_succession((select id from tmp_r where label = 'after_expiry'), true) $$,
  'SUCCESSOR_NOT_ELIGIBLE%', 'and acceptance is refused');
select pg_temp.as_user(11);
insert into tmp_r select 'quin', app.nominate_ownership_successor('b1031000-0000-4000-8000-00000000000c', pg_temp.u(13));
reset role;
select is((select after_state ->> 'lapsed' from public.audit_logs where object_id = (select id from tmp_r where label = 'after_expiry')
           and action = 'ownership.succession_cancelled'), 'SUCCESSOR_NOT_ELIGIBLE', 'the next nomination cancels it on the record');

-- Suspended: Quin's account is suspended while Quin's offer waits.
update public.users set status = 'suspended' where id = pg_temp.u(13);
set local role authenticated;
select pg_temp.as_user(11);
select is((select count(*)::integer from app.ownership_succession_status('b1031000-0000-4000-8000-00000000000c')), 0,
  'a suspended successor''s offer is not shown');
select pg_temp.as_user(13);
select throws_like($$ select app.respond_ownership_succession((select id from tmp_r where label = 'quin'), true) $$,
  'SUCCESSOR_NOT_VERIFIED%', 'a suspended successor cannot accept');
reset role;
update public.users set status = 'active' where id = pg_temp.u(13);
-- Unconfirmed email: same outcome.
update auth.users set email_confirmed_at = null where id = pg_temp.u(13);
select is(app.ownership_succession_blocker((select s from public.ownership_successions s where id = (select id from tmp_r where label = 'quin'))),
  'SUCCESSOR_NOT_VERIFIED', 'an unconfirmed email blocks it too');
update auth.users set email_confirmed_at = now() where id = pg_temp.u(13);
select is(app.ownership_succession_blocker((select s from public.ownership_successions s where id = (select id from tmp_r where label = 'quin'))),
  null, 'once confirmed again, the offer can complete');
-- Made second approver while waiting.
insert into public.community_withdrawal_approvers (community_id, user_id, designated_by)
values ('b1031000-0000-4000-8000-00000000000c', pg_temp.u(13), pg_temp.u(11));
select is(app.ownership_succession_blocker((select s from public.ownership_successions s where id = (select id from tmp_r where label = 'quin'))),
  'SUCCESSOR_IS_SECOND_APPROVER', 'a successor who became second approver cannot take over');
update public.community_withdrawal_approvers set ended_at = now(), ended_by = pg_temp.u(11)
where community_id = 'b1031000-0000-4000-8000-00000000000c' and user_id = pg_temp.u(13) and ended_at is null;

-- A stale offer can still be declined (it tidies it away).
insert into public.ownership_successions (community_id, outgoing_user_id, outgoing_term_id, successor_user_id, successor_term_id, requested_at)
select 'b1031000-0000-4000-8000-00000000000a', pg_temp.u(1),
       (select id from public.officer_terms where community_id = 'b1031000-0000-4000-8000-00000000000a' and user_id = pg_temp.u(1) and ended_at is null),
       pg_temp.u(3),
       (select id from public.officer_terms where community_id = 'b1031000-0000-4000-8000-00000000000a' and user_id = pg_temp.u(3) and ended_at is null),
       now() - interval '20 days';
insert into tmp_r select 'stale_m', id from public.ownership_successions
where community_id = 'b1031000-0000-4000-8000-00000000000a' and status = 'pending';
set local role authenticated;
select pg_temp.as_user(3);
select is(app.respond_ownership_succession((select id from tmp_r where label = 'stale_m'), false), 'declined', 'an expired offer can still be declined');


-- ══ Acceptance, and the recorded end of a term cannot be overwritten ═════════

select pg_temp.as_user(13);
select is(app.respond_ownership_succession((select id from tmp_r where label = 'quin'), true), 'accepted', 'Quin accepts');
reset role;
select is((select string_agg(user_id::text, ',') from public.officer_terms
           where community_id = 'b1031000-0000-4000-8000-00000000000c' and role = 'owner' and ended_at is null),
  pg_temp.u(13)::text, 'exactly one owner afterwards: Quin');
select is((select end_reason::text from public.officer_terms where community_id = 'b1031000-0000-4000-8000-00000000000c'
           and user_id = pg_temp.u(11) and role = 'owner'), 'handover', 'Olu''s owner term ended by hand-over');

-- The sequential form of the race: a removal arriving after the hand-over
-- finds the term already ended and changes nothing.
set local role authenticated;
select pg_temp.as_user(13);
select throws_like($$ select app.end_officer_term((select id from public.officer_terms where community_id = 'b1031000-0000-4000-8000-00000000000c'
                       and user_id = 'b1030000-0000-4000-8000-000000000011' and role = 'owner')) $$,
  'NOT_FOUND%', 'ending an already-ended term is refused');
reset role;
select is((select end_reason::text from public.officer_terms where community_id = 'b1031000-0000-4000-8000-00000000000c'
           and user_id = pg_temp.u(11) and role = 'owner'), 'handover', 'and its recorded end stays');
select is((select count(*)::integer from public.audit_logs where community_id = 'b1031000-0000-4000-8000-00000000000c'
           and action = 'officer_term.end' and object_id = (select id from public.officer_terms where community_id = 'b1031000-0000-4000-8000-00000000000c'
           and user_id = pg_temp.u(11) and role = 'owner')), 1, 'with one term-end audit row');
select ok(position('for update' in (select prosrc from pg_proc where oid = 'app.end_officer_term(uuid, text)'::regprocedure)) > 0,
  'end_officer_term locks the term before ending it');

-- The new (main) owner cannot be designated second approver; Ray can.
set local role authenticated;
select pg_temp.as_user(13);
select is((select string_agg(full_name, ',' order by full_name) from app.withdrawal_approver_candidates('b1031000-0000-4000-8000-00000000000c')),
  'Sam', 'the new main owner never appears among second-approver candidates');
reset role;


-- ══ Grants ═══════════════════════════════════════════════════════════════════

select ok(not has_function_privilege('authenticated', 'app.ownership_succession_blocker(public.ownership_successions)', 'execute'),
  'the blocker is internal');
select ok(not has_function_privilege('authenticated', 'app.ownership_succession_expires_at(timestamptz)', 'execute'),
  'the expiry helper is internal');
select ok(has_function_privilege('authenticated', 'app.ownership_succession_status(uuid)', 'execute')
          and not has_function_privilege('anon', 'app.ownership_succession_status(uuid)', 'execute'),
  'the re-created status function: authenticated yes, anon no');
select ok(not has_function_privilege('authenticated', 'app.withdrawal_decider_basis(public.withdrawals, uuid, timestamptz)', 'execute'),
  'the decision basis stays internal');
select is((select prosecdef from pg_proc where oid = 'app.ownership_succession_status(uuid)'::regprocedure), true,
  'the re-created status function is SECURITY DEFINER');
select is((select proconfig from pg_proc where oid = 'app.ownership_succession_status(uuid)'::regprocedure), array['search_path=""'],
  'with an empty search_path');

select * from finish();
rollback;
