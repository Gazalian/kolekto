-- ─────────────────────────────────────────────────────────────────────────────
-- 89 — Operator review of payments under review (20261205100100)
--
--   · every review function and the resolutions table are server-connection
--     only: no organiser, member or anonymous caller can read or decide
--   · the attempt guard's one new exit (needs_review → captured) opens only
--     for an attempt parked for an unrecognised provider status, and only
--     inside app.resolve_payment_review (transaction-local flag)
--   · every decision except "investigating" must cite a provider statement
--     recorded by T1 for THIS attempt, and the statement must support it:
--       confirmed_unsuccessful ← failed / abandoned / reversed / not found
--       refund_required        ← a success on an attempt parked for a
--                                refundable reason (already paid, mismatch…)
--       settled                ← a success matching provider, reference,
--                                currency and amount; settled by T2 itself
--   · "not found" can close only a closed (expired/failed) attempt
--   · a settled case produces exactly one contribution; a decided case is
--     closed; decisions are append-only and audited (actor = the operator)
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
select plan(37);

-- ── Fixtures ────────────────────────────────────────────────────────────────

insert into auth.users (id, instance_id, aud, role, email) values
  ('e8910000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner@review.example.test'),
  ('e8910000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ops@review.example.test');
insert into public.users (id, full_name, email) values
  ('e8910000-0000-4000-8000-000000000001', 'Review Owner', 'owner@review.example.test'),
  ('e8910000-0000-4000-8000-000000000002', 'Kolekto Ops',  'ops@review.example.test')
on conflict (id) do update set full_name = excluded.full_name;

insert into public.communities (id, slug, name, type, is_personal, created_by) values
  ('e8920000-0000-4000-8000-00000000000a', 'review-tests', 'Review Tests', 'social_group', false, 'e8910000-0000-4000-8000-000000000001');
insert into public.officer_terms (community_id, user_id, role, actor_name_snapshot, start_reason) values
  ('e8920000-0000-4000-8000-00000000000a', 'e8910000-0000-4000-8000-000000000001', 'owner', 'Review Owner', 'created');

insert into public.members (id, community_id, full_name, phone_e164, member_code, status, joined_via)
select ('e8930000-0000-4000-8000-00000000000' || n)::uuid, 'e8920000-0000-4000-8000-00000000000a',
       'Review Member ' || n, '+23480977890' || lpad(n::text, 2, '0'), 'RV/000' || n, 'active', 'manual'
from generate_series(1, 4) n;

insert into public.collections
  (id, community_id, slug, name, category, participation_mode, amount_model, fixed_amount_kobo,
   min_amount_kobo, max_amount_kobo, target_amount_kobo, deadline_at, status, visibility, fee_mode,
   collect_attendee_details, close_when_target_reached, created_by)
values
  ('e8940000-0000-4000-8000-000000000001', 'e8920000-0000-4000-8000-00000000000a', 'review-dues', 'Review Dues',
   'dues', 'managed', 'fixed', 500000, null, null, null, null, 'active', 'unlisted', 'community_absorbs',
   false, false, 'e8910000-0000-4000-8000-000000000001');

insert into public.obligations (id, community_id, collection_id, member_id, expected_amount_kobo)
select ('e8960000-0000-4000-8000-00000000000' || n)::uuid, 'e8920000-0000-4000-8000-00000000000a',
       'e8940000-0000-4000-8000-000000000001', ('e8930000-0000-4000-8000-00000000000' || n)::uuid, 500000
from generate_series(1, 4) n;

create temporary table t_ids (name text primary key, id uuid);

create function pg_temp.member(n integer) returns uuid language sql as $$
  select ('e8930000-0000-4000-8000-00000000000' || n)::uuid
$$;
create function pg_temp.id(p_name text) returns uuid language sql as $$
  select id from t_ids where name = p_name
$$;
create function pg_temp.ref(n integer) returns text language sql as $$
  select 'KLK-' || lpad((890000 + n)::text, 26, '0')
$$;

create function pg_temp.pass_for(p_member uuid) returns text language plpgsql as $$
declare
  v_token  text := encode(extensions.gen_random_bytes(32), 'hex');
  v_mi     uuid;
  v_id     text;
begin
  select id into v_mi from public.membership_ids where member_id = p_member and revoked_at is null;
  if v_mi is null then
    v_id := 'RVW/X' || upper(substr(md5(p_member::text), 1, 4));
    insert into public.membership_ids (community_id, member_id, membership_id, canonical_id, prefix, separator, last2)
    values ('e8920000-0000-4000-8000-00000000000a', p_member, v_id, app.canonical_membership_id(v_id), 'RVW', '/', right(v_id, 2))
    returning id into v_mi;
  end if;
  insert into public.membership_access_grants (token_hash, membership_id_id, member_id, collection_id, community_id, expires_at)
  values (extensions.digest(v_token, 'sha256'), v_mi, p_member, 'e8940000-0000-4000-8000-000000000001',
          'e8920000-0000-4000-8000-00000000000a', now() + interval '30 minutes');
  return v_token;
end;
$$;

create function pg_temp.attempt(p_key text, p_ref integer, p_member uuid) returns uuid language sql as $$
  select attempt_id from app.create_payment_attempt(
    'e8940000-0000-4000-8000-000000000001', p_key, pg_temp.ref(p_ref), 'fake', p_member,
    'Test Payer', 'payer@example.test', '+2348000000000', '{}'::jsonb, '{}'::text[],
    null, null, 500000, 2500, 7500, 0, 10000, 500000, 490000, 5000,
    'community_absorbs', '2026-11-founder', pg_temp.pass_for(p_member))
$$;

create function pg_temp.provider_says(p_ref integer, p_status text, p_txn text, p_amount bigint default 500000)
returns public.payment_attempt_status language sql as $$
  select status from app.record_provider_transaction(
    pg_temp.ref(p_ref), 'fake', p_txn, pg_temp.ref(p_ref), p_status, p_status,
    p_amount, 'NGN', null, case when p_status = 'succeeded' then now() end, 'card', null, '{"__fake": true}'::jsonb)
$$;

create function pg_temp.age(p_id uuid) returns void language plpgsql as $$
begin
  alter table public.payment_attempts disable trigger payment_attempts_guard_update;
  update public.payment_attempts
     set created_at = now() - interval '2 hours', hold_expires_at = now() - interval '90 minutes'
   where id = p_id;
  alter table public.payment_attempts enable trigger payment_attempts_guard_update;
end;
$$;

create function pg_temp.resolve(p_name text, p_outcome text, p_txn text, p_status text,
                                p_operator uuid default 'e8910000-0000-4000-8000-000000000002')
returns text language sql as $$
  select attempt_status::text from app.resolve_payment_review(
    (select reference from public.payment_attempts where id = pg_temp.id(p_name)),
    p_outcome, 'checked the provider dashboard', p_operator, p_txn, p_status)
$$;

-- U: Paystack answered with a status Kolekto does not recognise → needs_review.
insert into t_ids values ('U', pg_temp.attempt('review-key-u-0001', 1, pg_temp.member(1)));
select app.mark_payment_attempt_initialized(pg_temp.id('U'), 'FAKE_ACC_RV1');
select pg_temp.provider_says(1, 'unrecognised', 'FAKE_TXN_RV1_U');

-- R: member 2 paid twice → the second is needs_review (already_paid).
insert into t_ids values ('R1', pg_temp.attempt('review-key-r-0001', 2, pg_temp.member(2)));
select app.mark_payment_attempt_initialized(pg_temp.id('R1'), 'FAKE_ACC_RV2');
select pg_temp.age(pg_temp.id('R1'));
select app.expire_payment_attempt(pg_temp.id('R1'));
insert into t_ids values ('R2', pg_temp.attempt('review-key-r-0002', 3, pg_temp.member(2)));
select app.mark_payment_attempt_initialized(pg_temp.id('R2'), 'FAKE_ACC_RV3');
select pg_temp.provider_says(3, 'succeeded', 'FAKE_TXN_RV3_S');
select app.complete_payment_capture(pg_temp.id('R2'));
select pg_temp.provider_says(2, 'succeeded', 'FAKE_TXN_RV2_S');
select app.complete_payment_capture(pg_temp.id('R1'));   -- → needs_review / already_paid

-- X: expired, the late re-check could not settle it (exception on record).
insert into t_ids values ('X', pg_temp.attempt('review-key-x-0001', 4, pg_temp.member(3)));
select app.mark_payment_attempt_initialized(pg_temp.id('X'), 'FAKE_ACC_RV4');
select pg_temp.age(pg_temp.id('X'));
select app.expire_payment_attempt(pg_temp.id('X'));
select app.record_payment_reconciliation_exception(pg_temp.id('X'), 'late_check_unresolved', 'not_found');

-- Y: expired, no exception: not a case.
insert into t_ids values ('Y', pg_temp.attempt('review-key-y-0001', 5, pg_temp.member(4)));
select app.mark_payment_attempt_initialized(pg_temp.id('Y'), 'FAKE_ACC_RV5');
select pg_temp.age(pg_temp.id('Y'));
select app.expire_payment_attempt(pg_temp.id('Y'));


-- ── Access: operators only ──────────────────────────────────────────────────

select ok(
  not has_function_privilege('authenticated', 'app.resolve_payment_review(text, text, text, uuid, text, text)', 'EXECUTE')
  and not has_function_privilege('anon', 'app.resolve_payment_review(text, text, text, uuid, text, text)', 'EXECUTE'),
  'no client role (organisers included) can resolve a review');
select ok(
  not has_function_privilege('authenticated', 'app.payment_review_case(text)', 'EXECUTE')
  and not has_function_privilege('anon', 'app.payment_review_case(text)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'app.payment_review_queue(integer)', 'EXECUTE')
  and not has_function_privilege('anon', 'app.payment_review_queue(integer)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'app.payment_review_case_open(uuid)', 'EXECUTE'),
  'no client role can read the review queue or a case');
select ok(
  not has_table_privilege('authenticated', 'public.payment_review_resolutions', 'SELECT')
  and not has_table_privilege('authenticated', 'public.payment_review_resolutions', 'INSERT')
  and not has_table_privilege('anon', 'public.payment_review_resolutions', 'SELECT'),
  'no client role can read or write review decisions');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e8910000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(
  $$ select * from app.resolve_payment_review('KLK-00000000000000000000890001', 'settled', 'mine', 'e8910000-0000-4000-8000-000000000001', null, 'succeeded') $$,
  '42501', null, 'the collection''s own owner cannot call the resolver');
reset role;


-- ── The guard's new exit is closed outside the resolver ─────────────────────

select throws_like(
  $$ update public.payment_attempts set status = 'captured' where id = (select id from t_ids where name = 'U') $$,
  'PAYMENT_ATTEMPT_TRANSITION_REFUSED:%', 'needs_review → captured is refused without the resolver''s flag');
select set_config('app.payment_review_settlement', (select id::text from t_ids where name = 'R1'), true);
select throws_like(
  $$ update public.payment_attempts set status = 'captured' where id = (select id from t_ids where name = 'R1') $$,
  'PAYMENT_ATTEMPT_TRANSITION_REFUSED:%', 'and refused even with the flag for an attempt parked as already paid');
select set_config('app.payment_review_settlement', (select id::text from t_ids where name = 'R1'), true);
select throws_like(
  $$ update public.payment_attempts set status = 'captured' where id = (select id from t_ids where name = 'U') $$,
  'PAYMENT_ATTEMPT_TRANSITION_REFUSED:%', 'and refused when the flag names a different attempt');
select set_config('app.payment_review_settlement', '', true);


-- ── The queue and a case ────────────────────────────────────────────────────

select set_eq(
  $$ select reference from app.payment_review_queue(500) where reference like 'KLK-%89000%' $$,
  $$ select reference from public.payment_attempts where id in (select id from t_ids where name in ('U', 'R1', 'X')) $$,
  'the queue holds the two needs_review attempts and the unresolved closed one — not the closed one without an exception');
select is(
  (select app.payment_review_case(pg_temp.ref(2)) -> 'attempt' ->> 'reference'), pg_temp.ref(2),
  'a case names its attempt');
select ok(
  (select jsonb_array_length(app.payment_review_case(pg_temp.ref(2)) -> 'provider_statements') >= 1),
  'a case carries the recorded provider statements');
select ok(
  (select jsonb_array_length(app.payment_review_case(pg_temp.ref(2)) -> 'other_attempts_same_obligation') >= 1),
  'a case shows the other attempts on the same obligation (the payment that already settled it)');


-- ── Input validation ────────────────────────────────────────────────────────

select throws_like($$ select pg_temp.resolve('U', 'paid', null, null) $$, 'INVALID_OUTCOME:%', 'an unknown outcome is refused');
select throws_like($$ select pg_temp.resolve('U', 'settled', 'FAKE_TXN_RV1_U', 'unrecognised', 'e8910000-0000-4000-8000-0000000000ff') $$,
  'OPERATOR_REQUIRED:%', 'the deciding operator must be an existing Kolekto user');
select throws_like($$ select pg_temp.resolve('Y', 'investigating', null, null) $$,
  'REVIEW_CASE_NOT_OPEN:%', 'an attempt that is not under review is not a case');
select throws_like($$ select pg_temp.resolve('U', 'settled', null, null) $$,
  'EVIDENCE_REQUIRED:%', 'no decision without evidence (except investigating)');
select throws_like($$ select pg_temp.resolve('U', 'settled', 'FAKE_TXN_MADE_UP', 'succeeded') $$,
  'EVIDENCE_NOT_RECORDED:%', 'evidence must be a statement T1 actually recorded for this attempt');
select throws_like($$ select pg_temp.resolve('U', 'settled', 'FAKE_TXN_RV3_S', 'succeeded') $$,
  'EVIDENCE_NOT_RECORDED:%', 'another attempt''s success is not evidence for this one');


-- ── U: unrecognised status → the provider later confirms success → settled ──

select throws_like($$ select pg_temp.resolve('U', 'settled', 'FAKE_TXN_RV1_U', 'unrecognised') $$,
  'EVIDENCE_REFUSED:%', 'an unrecognised statement cannot settle anything');
select throws_like($$ select pg_temp.resolve('U', 'confirmed_unsuccessful', null, 'not_found') $$,
  'EVIDENCE_REFUSED:%', '"not found" cannot close an attempt whose money is unknown');

-- Paystack now says success: T1 records it on the parked attempt (evidence only).
select is(pg_temp.provider_says(1, 'succeeded', 'FAKE_TXN_RV1_S'), 'needs_review'::public.payment_attempt_status,
  'T1 records the success on the parked attempt as evidence only');
select is(pg_temp.resolve('U', 'investigating', null, null), 'needs_review', 'investigating is a note: nothing moves');
select is(pg_temp.resolve('U', 'settled', 'FAKE_TXN_RV1_S', 'succeeded'), 'completed',
  'a recorded, matching success settles it through T2');
select is((select count(*)::integer from public.contributions where attempt_id = pg_temp.id('U')), 1, 'exactly one contribution');
select is((select count(*)::integer from public.payment_review_resolutions where attempt_id = pg_temp.id('U')), 2,
  'both decisions are on record');
select throws_like($$ select pg_temp.resolve('U', 'settled', 'FAKE_TXN_RV1_S', 'succeeded') $$,
  'REVIEW_CASE_NOT_OPEN:%', 'a settled case is closed: no second settlement');
select is((select count(*)::integer from public.contributions where attempt_id = pg_temp.id('U')), 1, 'still exactly one contribution');
select is(
  (select count(*)::integer from public.audit_logs
    where action = 'payment.review_resolved' and object_id = pg_temp.id('U')
      and actor_type = 'staff' and actor_user_id = 'e8910000-0000-4000-8000-000000000002' and reason is not null),
  2, 'each decision is audited with the operator as the actor and the note as the reason');


-- ── R1: a second payment for a paid obligation → refund required ────────────

select throws_like($$ select pg_temp.resolve('R1', 'settled', 'FAKE_TXN_RV2_S', 'succeeded') $$,
  'EVIDENCE_REFUSED:%', 'a payment parked as already paid can never be settled through review');
select throws_like($$ select pg_temp.resolve('R1', 'confirmed_unsuccessful', 'FAKE_TXN_RV2_S', 'succeeded') $$,
  'EVIDENCE_REFUSED:%', 'a recorded success cannot be called unsuccessful');
select is(pg_temp.resolve('R1', 'refund_required', 'FAKE_TXN_RV2_S', 'succeeded'), 'needs_review',
  'a success on an already-paid obligation is handed to refunds; the attempt stays parked');
select is((select count(*)::integer from public.contributions where obligation_id = 'e8960000-0000-4000-8000-000000000002'), 1,
  'no second contribution for that obligation');
select ok(not app.payment_review_case_open(pg_temp.id('R1')), 'the case is closed');


-- ── X: closed, the provider has no such payment → confirmed unsuccessful ────

select is(pg_temp.resolve('X', 'confirmed_unsuccessful', null, 'not_found'), 'expired',
  'a closed attempt the provider has never heard of is confirmed unsuccessful');
select ok(not app.payment_review_case_open(pg_temp.id('X')), 'the case is closed');
select is((select count(*)::integer from public.contributions where attempt_id = pg_temp.id('X')), 0, 'and nothing is recorded as paid');


-- ── Append-only ─────────────────────────────────────────────────────────────

select throws_like(
  $$ update public.payment_review_resolutions set note = 'rewritten' where attempt_id = (select id from t_ids where name = 'U') $$,
  'PAYMENT_REVIEW_RECORD_IS_APPEND_ONLY:%', 'a decision is never changed');
select throws_like(
  $$ delete from public.payment_review_resolutions where attempt_id = (select id from t_ids where name = 'U') $$,
  'PAYMENT_REVIEW_RECORD_IS_APPEND_ONLY:%', 'or deleted');

select * from finish();
rollback;
