-- ─────────────────────────────────────────────────────────────────────────────
-- 85 — Payment attempt reconciliation: claims, backoff, retry release
--
-- Coverage for 20261204100000_payment_attempt_reconciliation.sql:
--   · the claim and the member reader are server-connection only
--   · the claim returns only attempts past their hold (or captured), for one
--     provider, leases each one with a bounded backoff, and changes no status
--   · an attempt inside its hold is never claimed
--   · an abandoned checkout keeps the member's obligation locked
--     (PAYMENT_IN_PROGRESS — characterisation of 20261111100000) until it is
--     closed through the normal functions; then the member can pay again
--   · a success reported after expiry is still captured, and a second payment
--     for the same obligation is parked as needs_review (already_paid) —
--     never a second contribution
--
-- Time: inside one transaction now() does not move and hold_expires_at is
-- frozen by app.guard_payment_attempt_update, so "past the hold" is made by
-- disabling that trigger for one UPDATE inside this rolled-back transaction.
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
select plan(24);

-- ── Fixtures ────────────────────────────────────────────────────────────────

insert into auth.users (id, instance_id, aud, role, email) values
  ('f8100000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner@recon.example.test');
insert into public.users (id, full_name, email) values
  ('f8100000-0000-4000-8000-000000000001', 'Recon Owner', 'owner@recon.example.test')
on conflict (id) do update set full_name = excluded.full_name;

insert into public.communities (id, slug, name, type, is_personal, created_by) values
  ('f8200000-0000-4000-8000-00000000000a', 'recon-tests', 'Recon Tests', 'social_group', false, 'f8100000-0000-4000-8000-000000000001');
insert into public.officer_terms (community_id, user_id, role, actor_name_snapshot, start_reason) values
  ('f8200000-0000-4000-8000-00000000000a', 'f8100000-0000-4000-8000-000000000001', 'owner', 'Recon Owner', 'created');

insert into public.members (id, community_id, full_name, phone_e164, member_code, status, joined_via) values
  ('f8300000-0000-4000-8000-000000000001', 'f8200000-0000-4000-8000-00000000000a', 'Ada Recon',  '+2348097771001', 'RC/0001', 'active', 'manual'),
  ('f8300000-0000-4000-8000-000000000002', 'f8200000-0000-4000-8000-00000000000a', 'Bola Recon', '+2348097771002', 'RC/0002', 'active', 'manual');

insert into public.collections
  (id, community_id, slug, name, category, participation_mode, amount_model, fixed_amount_kobo,
   min_amount_kobo, max_amount_kobo, target_amount_kobo, deadline_at, status, visibility, fee_mode,
   collect_attendee_details, close_when_target_reached, created_by)
values
  ('f8400000-0000-4000-8000-000000000001', 'f8200000-0000-4000-8000-00000000000a', 'recon-dues', 'Recon Dues',
   'dues', 'managed', 'fixed', 500000, null, null, null, null, 'active', 'unlisted', 'community_absorbs',
   false, false, 'f8100000-0000-4000-8000-000000000001');

insert into public.obligations (id, community_id, collection_id, member_id, expected_amount_kobo) values
  ('f8600000-0000-4000-8000-000000000001', 'f8200000-0000-4000-8000-00000000000a', 'f8400000-0000-4000-8000-000000000001', 'f8300000-0000-4000-8000-000000000001', 500000),
  ('f8600000-0000-4000-8000-000000000002', 'f8200000-0000-4000-8000-00000000000a', 'f8400000-0000-4000-8000-000000000001', 'f8300000-0000-4000-8000-000000000002', 500000);

create function pg_temp.pass_for(p_collection uuid, p_member uuid) returns text language plpgsql as $$
declare
  v_token  text := encode(extensions.gen_random_bytes(32), 'hex');
  v_member public.members%rowtype;
  v_mi     uuid;
  v_id     text;
begin
  select * into v_member from public.members where id = p_member;
  select id into v_mi from public.membership_ids where member_id = p_member and revoked_at is null;
  if v_mi is null then
    v_id := 'RCN/X' || upper(substr(md5(p_member::text), 1, 4));
    insert into public.membership_ids (community_id, member_id, membership_id, canonical_id, prefix, separator, last2)
    values (v_member.community_id, p_member, v_id, app.canonical_membership_id(v_id), 'RCN', '/', right(v_id, 2))
    returning id into v_mi;
  end if;
  insert into public.membership_access_grants (token_hash, membership_id_id, member_id, collection_id, community_id, expires_at)
  values (extensions.digest(v_token, 'sha256'), v_mi, p_member, p_collection, v_member.community_id, now() + interval '30 minutes');
  return v_token;
end;
$$;

create function pg_temp.ref(n integer) returns text language sql as $$
  select 'KLK-' || lpad((850000 + n)::text, 26, '0')
$$;

-- ₦5,000 managed dues, host absorbs (same figures as 52_payments).
create function pg_temp.attempt(p_key text, p_ref integer, p_member uuid) returns uuid language sql as $$
  select attempt_id from app.create_payment_attempt(
    'f8400000-0000-4000-8000-000000000001', p_key, pg_temp.ref(p_ref), 'fake', p_member,
    'Test Payer', 'payer@example.test', '+2348000000000', '{}'::jsonb, '{}'::text[],
    null, null, 500000, 2500, 7500, 0, 10000, 500000, 490000, 5000,
    'community_absorbs', '2026-11-founder', pg_temp.pass_for('f8400000-0000-4000-8000-000000000001', p_member))
$$;

create function pg_temp.provider_says(p_ref integer, p_status text) returns public.payment_attempt_status language sql as $$
  select status from app.record_provider_transaction(
    pg_temp.ref(p_ref), 'fake', 'FAKE_TXN_' || p_ref, pg_temp.ref(p_ref), p_status, p_status,
    500000, 'NGN', null, case when p_status = 'succeeded' then now() end, 'card', null, '{"__fake": true}'::jsonb)
$$;

-- Move an attempt's clock back: created 2 h ago, hold ended 90 min ago.
create function pg_temp.age(p_id uuid) returns void language plpgsql as $$
begin
  alter table public.payment_attempts disable trigger payment_attempts_guard_update;
  update public.payment_attempts
     set created_at = now() - interval '2 hours', hold_expires_at = now() - interval '90 minutes'
   where id = p_id;
  alter table public.payment_attempts enable trigger payment_attempts_guard_update;
end;
$$;

create temporary table t_ids (name text primary key, id uuid);
insert into t_ids values ('ada1', pg_temp.attempt('recon-key-ada-0001', 1, 'f8300000-0000-4000-8000-000000000001'));
insert into t_ids values ('bola1', pg_temp.attempt('recon-key-bola-0001', 2, 'f8300000-0000-4000-8000-000000000002'));
select app.mark_payment_attempt_initialized((select id from t_ids where name = 'ada1'), 'FAKE_ACC_RC1');
select app.mark_payment_attempt_initialized((select id from t_ids where name = 'bola1'), 'FAKE_ACC_RC2');
select pg_temp.age((select id from t_ids where name = 'ada1'));


-- ── Access ──────────────────────────────────────────────────────────────────

select ok(
  not has_function_privilege('authenticated', 'app.claim_payment_attempts_for_reconciliation(text, integer)', 'EXECUTE')
  and not has_function_privilege('anon', 'app.claim_payment_attempts_for_reconciliation(text, integer)', 'EXECUTE'),
  'no client role can claim payment attempts'
);
select ok(
  not has_function_privilege('authenticated', 'app.live_payment_attempts_for_member(uuid, uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'app.live_payment_attempts_for_member(uuid, uuid)', 'EXECUTE'),
  'no client role can list a member''s live attempts'
);
select throws_like(
  $$ select * from app.claim_payment_attempts_for_reconciliation('carrier-pigeon', 10) $$,
  'INVALID_PROVIDER:%',
  'an unknown provider is refused'
);


-- ── Characterisation: the abandoned checkout holds the obligation ───────────

select throws_like(
  $$ select pg_temp.attempt('recon-key-ada-0002', 3, 'f8300000-0000-4000-8000-000000000001') $$,
  'PAYMENT_IN_PROGRESS:%',
  'before reconciliation, an abandoned checkout blocks the member''s retry'
);


-- ── The claim ───────────────────────────────────────────────────────────────

create temporary table t_claim1 as select * from app.claim_payment_attempts_for_reconciliation('fake', 50)
  where attempt_id in (select id from t_ids);

select is((select count(*)::integer from t_claim1), 1, 'only the attempt past its hold is claimed');
select is((select attempt_id from t_claim1), (select id from t_ids where name = 'ada1'), 'it is Ada''s abandoned checkout');
select ok((select past_hold and not past_check_window from t_claim1), 'past its hold, inside its 24 h check window');
select is(
  (select reconcile_checks from public.payment_attempts where id = (select id from t_ids where name = 'ada1')), 1,
  'the claim counts the check');
select is(
  (select reconcile_after from public.payment_attempts where id = (select id from t_ids where name = 'ada1')),
  now() + interval '1 minute',
  'first backoff: 1 minute');
select is(
  (select status from public.payment_attempts where id = (select id from t_ids where name = 'ada1')),
  'initialized'::public.payment_attempt_status,
  'claiming changes no status');
select is(
  (select count(*)::integer from app.claim_payment_attempts_for_reconciliation('fake', 50) where attempt_id in (select id from t_ids)),
  0,
  'a claimed attempt is not handed out again before its backoff ends');

update public.payment_attempts set reconcile_after = now() - interval '1 second'
 where id = (select id from t_ids where name = 'ada1');
select is(
  (select count(*)::integer from app.claim_payment_attempts_for_reconciliation('fake', 50) where attempt_id in (select id from t_ids)),
  1, 'due again once its backoff has passed');
select is(
  (select reconcile_after from public.payment_attempts where id = (select id from t_ids where name = 'ada1')),
  now() + interval '2 minutes',
  'second backoff: 2 minutes');

update public.payment_attempts set reconcile_after = now() - interval '1 second', reconcile_checks = 9
 where id = (select id from t_ids where name = 'ada1');
select is(
  (select count(*)::integer from app.claim_payment_attempts_for_reconciliation('fake', 50) where attempt_id in (select id from t_ids)),
  1, 'still claimable after many checks');
select is(
  (select reconcile_after from public.payment_attempts where id = (select id from t_ids where name = 'ada1')),
  now() + interval '30 minutes',
  'the backoff is capped at 30 minutes');
select is(
  (select count(*)::integer from app.claim_payment_attempts_for_reconciliation('paystack', 50) where attempt_id in (select id from t_ids)),
  0, 'a sweep for another provider never claims these attempts');


-- ── The member reader ───────────────────────────────────────────────────────

select is(
  (select count(*)::integer from app.live_payment_attempts_for_member('f8400000-0000-4000-8000-000000000001', 'f8300000-0000-4000-8000-000000000001')),
  1, 'Ada has one live attempt');
select ok(
  (select past_hold from app.live_payment_attempts_for_member('f8400000-0000-4000-8000-000000000001', 'f8300000-0000-4000-8000-000000000001')),
  'and it is past its hold');


-- ── Abandoned, confirmed by the provider → closed → the member can retry ────

select is(pg_temp.provider_says(1, 'abandoned'), 'failed'::public.payment_attempt_status,
  'an abandoned checkout past its hold is recorded failed (T1)');
select is(
  (select count(*)::integer from app.live_payment_attempts_for_member('f8400000-0000-4000-8000-000000000001', 'f8300000-0000-4000-8000-000000000001')),
  0, 'nothing holds Ada''s obligation any more');
insert into t_ids values ('ada2', pg_temp.attempt('recon-key-ada-0003', 4, 'f8300000-0000-4000-8000-000000000001'));
select isnt((select id from t_ids where name = 'ada2'), null::uuid, 'Ada can start a new payment');


-- ── Paid late on the old checkout AND on the new one: one contribution ──────

select app.mark_payment_attempt_initialized((select id from t_ids where name = 'ada2'), 'FAKE_ACC_RC3');
select pg_temp.provider_says(4, 'succeeded');
select app.complete_payment_capture((select id from t_ids where name = 'ada2'));
select is(pg_temp.provider_says(1, 'succeeded'), 'captured'::public.payment_attempt_status,
  'a success reported later for the closed checkout is still recorded (money is never lost)');
select is(
  (select status from app.complete_payment_capture((select id from t_ids where name = 'ada1'))),
  'needs_review'::public.payment_attempt_status,
  'the second payment for a paid obligation is parked for review');
select is(
  (select count(*)::integer from public.contributions where obligation_id = 'f8600000-0000-4000-8000-000000000001'),
  1, 'exactly one contribution settles Ada''s obligation');

select * from finish();
rollback;
