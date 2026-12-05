-- ─────────────────────────────────────────────────────────────────────────────
-- 88 — Late-success re-check of closed payment attempts (20261205100000)
--
--   · the claim and the exception recorder are server-connection only; the
--     exceptions table is invisible to clients and append-only
--   · the claim returns only expired/failed attempts of one provider that
--     reached it (access code set) and closed less than the window ago; it
--     changes no status
--   · bounded backoff: 15 min doubling, capped at 8 h, one look ~5 min before
--     the window ends, then the final look; never again after it
--   · an expired attempt that later succeeds is settled by T1/T2 exactly once;
--     a duplicate webhook/re-check adds nothing
--   · a late success after another payment already settled the period is
--     parked as needs_review (already_paid): one contribution, and no other
--     obligation is touched
--   · a failure reported later leaves a closed attempt closed
--   · a success found on the final look near the end of the window is settled
--   · an unresolved final look is recorded once
--
-- Time: now() does not move inside one transaction and status_changed_at is
-- set by app.guard_payment_attempt_update, so "closed N hours ago" is made by
-- disabling that trigger for one UPDATE inside this rolled-back transaction.
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
select plan(41);

-- ── Fixtures ────────────────────────────────────────────────────────────────

insert into auth.users (id, instance_id, aud, role, email) values
  ('e8810000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner@late.example.test');
insert into public.users (id, full_name, email) values
  ('e8810000-0000-4000-8000-000000000001', 'Late Owner', 'owner@late.example.test')
on conflict (id) do update set full_name = excluded.full_name;

insert into public.communities (id, slug, name, type, is_personal, created_by) values
  ('e8820000-0000-4000-8000-00000000000a', 'late-tests', 'Late Tests', 'social_group', false, 'e8810000-0000-4000-8000-000000000001');
insert into public.officer_terms (community_id, user_id, role, actor_name_snapshot, start_reason) values
  ('e8820000-0000-4000-8000-00000000000a', 'e8810000-0000-4000-8000-000000000001', 'owner', 'Late Owner', 'created');

-- One member per scenario (an obligation each).
insert into public.members (id, community_id, full_name, phone_e164, member_code, status, joined_via)
select ('e8830000-0000-4000-8000-00000000000' || n)::uuid, 'e8820000-0000-4000-8000-00000000000a',
       'Late Member ' || n, '+23480977880' || lpad(n::text, 2, '0'), 'LT/000' || n, 'active', 'manual'
from generate_series(1, 7) n;

insert into public.collections
  (id, community_id, slug, name, category, participation_mode, amount_model, fixed_amount_kobo,
   min_amount_kobo, max_amount_kobo, target_amount_kobo, deadline_at, status, visibility, fee_mode,
   collect_attendee_details, close_when_target_reached, created_by)
values
  ('e8840000-0000-4000-8000-000000000001', 'e8820000-0000-4000-8000-00000000000a', 'late-dues', 'Late Dues',
   'dues', 'managed', 'fixed', 500000, null, null, null, null, 'active', 'unlisted', 'community_absorbs',
   false, false, 'e8810000-0000-4000-8000-000000000001');

insert into public.obligations (id, community_id, collection_id, member_id, expected_amount_kobo)
select ('e8860000-0000-4000-8000-00000000000' || n)::uuid, 'e8820000-0000-4000-8000-00000000000a',
       'e8840000-0000-4000-8000-000000000001', ('e8830000-0000-4000-8000-00000000000' || n)::uuid, 500000
from generate_series(1, 7) n;

create temporary table t_ids (name text primary key, id uuid);

create function pg_temp.member(n integer) returns uuid language sql as $$
  select ('e8830000-0000-4000-8000-00000000000' || n)::uuid
$$;

create function pg_temp.pass_for(p_member uuid) returns text language plpgsql as $$
declare
  v_token  text := encode(extensions.gen_random_bytes(32), 'hex');
  v_mi     uuid;
  v_id     text;
begin
  select id into v_mi from public.membership_ids where member_id = p_member and revoked_at is null;
  if v_mi is null then
    v_id := 'LTE/X' || upper(substr(md5(p_member::text), 1, 4));
    insert into public.membership_ids (community_id, member_id, membership_id, canonical_id, prefix, separator, last2)
    values ('e8820000-0000-4000-8000-00000000000a', p_member, v_id, app.canonical_membership_id(v_id), 'LTE', '/', right(v_id, 2))
    returning id into v_mi;
  end if;
  insert into public.membership_access_grants (token_hash, membership_id_id, member_id, collection_id, community_id, expires_at)
  values (extensions.digest(v_token, 'sha256'), v_mi, p_member, 'e8840000-0000-4000-8000-000000000001',
          'e8820000-0000-4000-8000-00000000000a', now() + interval '30 minutes');
  return v_token;
end;
$$;

create function pg_temp.ref(n integer) returns text language sql as $$
  select 'KLK-' || lpad((880000 + n)::text, 26, '0')
$$;

-- ₦5,000 managed dues, host absorbs (same figures as 85).
create function pg_temp.attempt(p_key text, p_ref integer, p_member uuid) returns uuid language sql as $$
  select attempt_id from app.create_payment_attempt(
    'e8840000-0000-4000-8000-000000000001', p_key, pg_temp.ref(p_ref), 'fake', p_member,
    'Test Payer', 'payer@example.test', '+2348000000000', '{}'::jsonb, '{}'::text[],
    null, null, 500000, 2500, 7500, 0, 10000, 500000, 490000, 5000,
    'community_absorbs', '2026-11-founder', pg_temp.pass_for(p_member))
$$;

create function pg_temp.provider_says(p_ref integer, p_status text, p_txn text) returns public.payment_attempt_status language sql as $$
  select status from app.record_provider_transaction(
    pg_temp.ref(p_ref), 'fake', p_txn, pg_temp.ref(p_ref), p_status, p_status,
    500000, 'NGN', null, case when p_status = 'succeeded' then now() end, 'card', null, '{"__fake": true}'::jsonb)
$$;

-- Hold ended 90 min ago, so the attempt can be closed.
create function pg_temp.age(p_id uuid) returns void language plpgsql as $$
begin
  alter table public.payment_attempts disable trigger payment_attempts_guard_update;
  update public.payment_attempts
     set created_at = now() - interval '2 hours', hold_expires_at = now() - interval '90 minutes'
   where id = p_id;
  alter table public.payment_attempts enable trigger payment_attempts_guard_update;
end;
$$;

-- Move when an attempt closed (and reset its re-check schedule).
create function pg_temp.closed_ago(p_id uuid, p_ago interval, p_checks integer default 0) returns void language plpgsql as $$
begin
  alter table public.payment_attempts disable trigger payment_attempts_guard_update;
  update public.payment_attempts
     set status_changed_at = now() - p_ago, late_check_after = null, late_checks = p_checks
   where id = p_id;
  alter table public.payment_attempts enable trigger payment_attempts_guard_update;
end;
$$;

create function pg_temp.id(p_name text) returns uuid language sql as $$
  select id from t_ids where name = p_name
$$;

create function pg_temp.claim() returns table (attempt_id uuid, reference text, status public.payment_attempt_status, checks integer, final_check boolean, window_ends_at timestamptz) language sql as $$
  select * from app.claim_payment_attempts_for_late_check('fake', 50, 72) where attempt_id in (select id from t_ids)
$$;

-- A: reached Paystack, abandoned, swept to expired.
insert into t_ids values ('A', pg_temp.attempt('late-key-a-00001', 1, pg_temp.member(1)));
select app.mark_payment_attempt_initialized(pg_temp.id('A'), 'FAKE_ACC_LT1');
select pg_temp.age(pg_temp.id('A'));
select app.expire_payment_attempt(pg_temp.id('A'));
-- B: never reached the provider (no access code), expired.
insert into t_ids values ('B', pg_temp.attempt('late-key-b-00001', 2, pg_temp.member(2)));
select pg_temp.age(pg_temp.id('B'));
select app.expire_payment_attempt(pg_temp.id('B'));
-- C: expired 80 h ago (outside the 72 h window).
insert into t_ids values ('C', pg_temp.attempt('late-key-c-00001', 3, pg_temp.member(3)));
select app.mark_payment_attempt_initialized(pg_temp.id('C'), 'FAKE_ACC_LT3');
select pg_temp.age(pg_temp.id('C'));
select app.expire_payment_attempt(pg_temp.id('C'));
select pg_temp.closed_ago(pg_temp.id('C'), interval '80 hours');
-- D: still live (initialized).
insert into t_ids values ('D', pg_temp.attempt('late-key-d-00001', 4, pg_temp.member(4)));
select app.mark_payment_attempt_initialized(pg_temp.id('D'), 'FAKE_ACC_LT4');
-- E: Paystack said abandoned → failed.
insert into t_ids values ('E', pg_temp.attempt('late-key-e-00001', 5, pg_temp.member(5)));
select app.mark_payment_attempt_initialized(pg_temp.id('E'), 'FAKE_ACC_LT5');
select pg_temp.age(pg_temp.id('E'));
select pg_temp.provider_says(5, 'abandoned', 'FAKE_TXN_LT5_A');


-- ── Access ──────────────────────────────────────────────────────────────────

select ok(
  not has_function_privilege('authenticated', 'app.claim_payment_attempts_for_late_check(text, integer, integer)', 'EXECUTE')
  and not has_function_privilege('anon', 'app.claim_payment_attempts_for_late_check(text, integer, integer)', 'EXECUTE'),
  'no client role can claim closed attempts');
select ok(
  not has_function_privilege('authenticated', 'app.record_payment_reconciliation_exception(uuid, text, text)', 'EXECUTE')
  and not has_function_privilege('anon', 'app.record_payment_reconciliation_exception(uuid, text, text)', 'EXECUTE'),
  'no client role can record a reconciliation exception');
select ok(
  not has_table_privilege('authenticated', 'public.payment_reconciliation_exceptions', 'SELECT')
  and not has_table_privilege('anon', 'public.payment_reconciliation_exceptions', 'SELECT'),
  'no client role can read reconciliation exceptions');
select throws_like(
  $$ select * from app.claim_payment_attempts_for_late_check('carrier-pigeon', 10, 72) $$,
  'INVALID_PROVIDER:%', 'an unknown provider is refused');
select throws_like(
  $$ select * from app.claim_payment_attempts_for_late_check('fake', 10, 0) $$,
  'INVALID_WINDOW:%', 'a zero window is refused');
select throws_like(
  $$ select * from app.claim_payment_attempts_for_late_check('fake', 10, 169) $$,
  'INVALID_WINDOW:%', 'a window over a week is refused');


-- ── The claim ───────────────────────────────────────────────────────────────

create temporary table t_claim1 as select * from pg_temp.claim();

select set_eq(
  $$ select attempt_id from t_claim1 $$,
  $$ select id from t_ids where name in ('A', 'E') $$,
  'only closed attempts that reached the provider and closed inside the window are claimed');
select is(
  (select status from public.payment_attempts where id = pg_temp.id('A')),
  'expired'::public.payment_attempt_status, 'claiming changes no status');
select is((select late_checks from public.payment_attempts where id = pg_temp.id('A')), 1, 'the claim counts the look');
select is(
  (select late_check_after from public.payment_attempts where id = pg_temp.id('A')),
  now() + interval '15 minutes', 'first backoff: 15 minutes');
select ok(not (select final_check from t_claim1 where attempt_id = pg_temp.id('A')), 'not the final look');
select is((select count(*)::integer from pg_temp.claim()), 0, 'a claimed attempt is not handed out again before its backoff ends');
select is(
  (select count(*)::integer from app.claim_payment_attempts_for_late_check('paystack', 50, 72) where attempt_id in (select id from t_ids)),
  0, 'a re-check for another provider never claims these attempts');

-- Doubling.
select pg_temp.closed_ago(pg_temp.id('A'), interval '1 hour', 3);
select is((select count(*)::integer from pg_temp.claim() where attempt_id = pg_temp.id('A')), 1, 'due again once its backoff has passed');
select is(
  (select late_check_after from public.payment_attempts where id = pg_temp.id('A')),
  now() + interval '2 hours', 'after three looks the backoff is 2 hours (15 min × 2³)');

-- Cap.
select pg_temp.closed_ago(pg_temp.id('A'), interval '1 hour', 10);
select pg_temp.claim();
select is(
  (select late_check_after from public.payment_attempts where id = pg_temp.id('A')),
  now() + interval '8 hours', 'the backoff is capped at 8 hours');

-- Near the end: the next backoff would pass the window, so one look ~5 min before it ends.
select pg_temp.closed_ago(pg_temp.id('A'), interval '71 hours', 6);
create temporary table t_claim2 as select * from pg_temp.claim() where attempt_id = pg_temp.id('A');
select is(
  (select late_check_after from public.payment_attempts where id = pg_temp.id('A')),
  now() + interval '55 minutes', 'the look before the window ends is scheduled 5 minutes before it');
select ok(not (select final_check from t_claim2), 'that scheduling look is not yet the final one');

-- The final look: less than 10 minutes remain.
select pg_temp.closed_ago(pg_temp.id('A'), interval '72 hours' - interval '8 minutes', 7);
create temporary table t_claim3 as select * from pg_temp.claim() where attempt_id = pg_temp.id('A');
select ok((select final_check from t_claim3), 'with under 10 minutes left the look is the final one');
select is(
  (select late_check_after from public.payment_attempts where id = pg_temp.id('A')),
  (select window_ends_at from t_claim3), 'after the final look it is parked at the window end');
select is((select count(*)::integer from pg_temp.claim() where attempt_id = pg_temp.id('A')), 0, 'and never claimed again');


-- ── Unresolved on the final look: recorded once ─────────────────────────────

select ok(app.record_payment_reconciliation_exception(pg_temp.id('A'), 'late_check_unresolved', 'provider_unavailable'),
  'an unresolved final look is recorded for an operator');
select ok(not app.record_payment_reconciliation_exception(pg_temp.id('A'), 'late_check_unresolved', 'not_found'),
  'a second record of the same attempt does nothing');
select is((select count(*)::integer from public.payment_reconciliation_exceptions where attempt_id = pg_temp.id('A')), 1,
  'exactly one exception row');
select throws_like(
  $$ update public.payment_reconciliation_exceptions set last_outcome = 'x' where attempt_id = (select id from t_ids where name = 'A') $$,
  'PAYMENT_REVIEW_RECORD_IS_APPEND_ONLY:%', 'an exception is never changed');
select throws_like(
  $$ delete from public.payment_reconciliation_exceptions where attempt_id = (select id from t_ids where name = 'A') $$,
  'PAYMENT_REVIEW_RECORD_IS_APPEND_ONLY:%', 'or deleted');


-- ── Still unsuccessful: a closed attempt stays closed ───────────────────────

select is(pg_temp.provider_says(5, 'failed', 'FAKE_TXN_LT5_F'), 'failed'::public.payment_attempt_status,
  'a later failure leaves the failed attempt failed');
select is((select count(*)::integer from public.contributions where obligation_id = 'e8860000-0000-4000-8000-000000000005'), 0,
  'and records no contribution');


-- ── Late success: settled through T1/T2 exactly once ────────────────────────

select is(pg_temp.provider_says(5, 'succeeded', 'FAKE_TXN_LT5_S'), 'captured'::public.payment_attempt_status,
  'a success reported after the attempt failed is recorded (failed → captured)');
create temporary table t_cap1 as select * from app.complete_payment_capture(pg_temp.id('E'));
select is((select status from t_cap1), 'completed'::public.payment_attempt_status, 'T2 settles it');
select is((select count(*)::integer from public.contributions where obligation_id = 'e8860000-0000-4000-8000-000000000005'), 1,
  'one contribution settles that member''s obligation');

-- Duplicate webhook and duplicate re-check of the same success.
select pg_temp.provider_says(5, 'succeeded', 'FAKE_TXN_LT5_S');
select is((select contribution_id from app.complete_payment_capture(pg_temp.id('E'))), (select contribution_id from t_cap1),
  'a duplicate statement and capture return the same contribution');
select is((select count(*)::integer from public.contributions where attempt_id = pg_temp.id('E')), 1,
  'still exactly one contribution');
select is((select count(*)::integer from pg_temp.claim() where attempt_id = pg_temp.id('E')), 0,
  'a completed attempt is never claimed for a late look');


-- ── Late success after another payment already settled the period ───────────

-- Member 6 abandons F, pays G, then F's success arrives late.
insert into t_ids values ('F', pg_temp.attempt('late-key-f-00001', 6, pg_temp.member(6)));
select app.mark_payment_attempt_initialized(pg_temp.id('F'), 'FAKE_ACC_LT6');
select pg_temp.age(pg_temp.id('F'));
select app.expire_payment_attempt(pg_temp.id('F'));
insert into t_ids values ('G', pg_temp.attempt('late-key-g-00001', 7, pg_temp.member(6)));
select app.mark_payment_attempt_initialized(pg_temp.id('G'), 'FAKE_ACC_LT7');
select pg_temp.provider_says(7, 'succeeded', 'FAKE_TXN_LT7_S');
select app.complete_payment_capture(pg_temp.id('G'));

select is(pg_temp.provider_says(6, 'succeeded', 'FAKE_TXN_LT6_S'), 'captured'::public.payment_attempt_status,
  'the late success on the expired checkout is recorded (money is never lost)');
select is(
  (select status || ':' || coalesce(review_reason, '') from app.complete_payment_capture(pg_temp.id('F'))),
  'needs_review:already_paid', 'it is parked for review as already paid, not applied');
select is((select count(*)::integer from public.contributions where obligation_id = 'e8860000-0000-4000-8000-000000000006'), 1,
  'exactly one contribution settles that member''s obligation');
select is(
  (select string_agg(t.name, ',' order by t.name) from public.contributions c join t_ids t on t.id = c.attempt_id),
  'E,G', 'the only contributions are E''s and G''s: no other member''s obligation is settled by F');


-- ── A success on the final look near the end of the window ──────────────────

select pg_temp.closed_ago(pg_temp.id('B'), interval '1 hour');
-- B never reached the provider, so even a success could not be its: not claimable.
select is((select count(*)::integer from pg_temp.claim() where attempt_id = pg_temp.id('B')), 0,
  'an attempt that never reached the provider is never claimed');

update t_ids set name = 'A-final' where name = 'A';
select is(pg_temp.provider_says(1, 'succeeded', 'FAKE_TXN_LT1_S'), 'captured'::public.payment_attempt_status,
  'a success found on the final look is recorded');
select is((select status from app.complete_payment_capture(pg_temp.id('A-final'))), 'completed'::public.payment_attempt_status,
  'and settled, even with its exception on record');

select * from finish();
rollback;
