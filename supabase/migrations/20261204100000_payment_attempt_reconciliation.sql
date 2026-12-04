-- ─────────────────────────────────────────────────────────────────────────────
-- 20261204100000 — Payment attempt reconciliation: leased, backed-off claims
--
-- WHY. An abandoned Paystack checkout left its attempt `initialized` for ever:
-- the one-live-attempt-per-obligation index (20261111100000) then refused the
-- member's next try with PAYMENT_IN_PROGRESS. Paystack sends no webhook for an
-- abandoned checkout, and the only thing that asks Paystack about such an
-- attempt — the sweep — ran only in `local`, against the in-memory fake, and
-- read payment_attempts directly (owner connection only). It also ordered by
-- hold end with a fixed limit, so 50 slow attempts could starve every newer
-- abandoned one.
--
-- WHAT. Additive only. No status, no transition, no money column changes:
--   1. payment_attempts.reconcile_after / reconcile_checks — when the sweep may
--      look at an attempt again, and how often it has. Not frozen, not money,
--      not audited (the audit trigger fires on status only).
--   2. app.claim_payment_attempts_for_reconciliation(provider, limit): the
--      sweep's read. Picks due attempts FOR UPDATE SKIP LOCKED (two workers
--      never take the same one) and pushes each one's reconcile_after out by a
--      bounded backoff (1, 2, 4, 8, 16, then every 30 minutes) BEFORE the
--      provider is asked, so a crash or a slow provider cannot cause a tight
--      retry loop. Due = (created/initialized past the stock hold) or captured
--      (T2 not finished), and reconcile_after reached.
--   3. app.live_payment_attempts_for_member(collection, member): the attempts
--      that can hold a member's obligation lock, so a retry can ask Paystack
--      about the blocking attempt straight away instead of waiting for the
--      sweep.
--
-- WHAT DOES NOT CHANGE. Every state change still goes through the existing
-- functions: app.record_provider_transaction (T1), app.complete_payment_capture
-- (T2), app.expire_payment_attempt. The hold and the check window still come
-- from payment_limits (30 min / 24 h). A success Paystack reports after an
-- attempt was failed/expired is still captured; a second payment for an
-- already-paid obligation is still parked as needs_review (already_paid).
--
-- Both functions are operator/worker only: SECURITY DEFINER, EXECUTE revoked
-- from public/anon/authenticated, and app.assert_payment_operator_session().
-- Worker grant (operator step, as for the other payment functions; the
-- least-privilege worker role is NOT granted payment functions by default):
--   the sweep runs where app.expire_payment_attempt(uuid),
--   app.complete_payment_capture(uuid), app.record_provider_transaction(…) and
--   app.claim_payment_attempts_for_reconciliation(text, integer) are
--   executable by the worker's connection (the operator connection today).
--
-- Rollback (reversible, no data loss):
--   drop function app.live_payment_attempts_for_member(uuid, uuid);
--   drop function app.claim_payment_attempts_for_reconciliation(text, integer);
--   drop index public.payment_attempts_reconcile_idx;
--   alter table public.payment_attempts drop constraint payment_attempts_reconcile_checks_nonneg,
--     drop column reconcile_checks, drop column reconcile_after;
--   (and revert the code: packages/db listDuePaymentAttempts, packages/payments sweep.)
-- ─────────────────────────────────────────────────────────────────────────────


-- ── 1. Columns ──────────────────────────────────────────────────────────────

alter table public.payment_attempts
  add column reconcile_after  timestamptz,
  add column reconcile_checks integer not null default 0;

alter table public.payment_attempts
  add constraint payment_attempts_reconcile_checks_nonneg check (reconcile_checks >= 0) not valid;
alter table public.payment_attempts validate constraint payment_attempts_reconcile_checks_nonneg;

comment on column public.payment_attempts.reconcile_after is
  '20261204100000: the sweep does not ask the provider about this attempt again before this time (leased claim + bounded backoff). Null = due as soon as its hold ends. Scheduling only; never evidence of anything.';
comment on column public.payment_attempts.reconcile_checks is
  '20261204100000: how many times the sweep has claimed this attempt. Drives the backoff; operational only.';

create index payment_attempts_reconcile_idx
  on public.payment_attempts ((coalesce(reconcile_after, hold_expires_at)))
  where status in ('created', 'initialized', 'captured');


-- ── 2. The sweep's claim ────────────────────────────────────────────────────

create or replace function app.claim_payment_attempts_for_reconciliation(p_provider text, p_limit integer)
returns table (
  attempt_id        uuid,
  reference         text,
  status            public.payment_attempt_status,
  past_hold         boolean,
  past_check_window boolean,
  checks            integer
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.assert_payment_operator_session();
  if p_provider is null or p_provider not in ('paystack', 'fake') then
    raise exception 'INVALID_PROVIDER: %', p_provider using errcode = '22023';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 500 then
    raise exception 'INVALID_LIMIT: 1..500' using errcode = '22023';
  end if;

  return query
  with due as (
    select a.id
    from public.payment_attempts a
    where a.provider = p_provider
      and a.status in ('created', 'initialized', 'captured')
      and (a.status = 'captured' or a.hold_expires_at <= now())
      and (a.reconcile_after is null or a.reconcile_after <= now())
    order by coalesce(a.reconcile_after, a.hold_expires_at), a.id
    limit p_limit
    for update skip locked
  ),
  claimed as (
    update public.payment_attempts a
       set reconcile_after  = now() + least(interval '30 minutes',
                                            interval '1 minute' * power(2, least(a.reconcile_checks, 10))),
           reconcile_checks = a.reconcile_checks + 1
      from due
     where a.id = due.id
    returning a.id, a.reference, a.status, a.hold_expires_at, a.check_until, a.reconcile_checks
  )
  select c.id, c.reference, c.status, now() >= c.hold_expires_at, now() >= c.check_until, c.reconcile_checks
  from claimed c
  order by c.hold_expires_at;
end;
$$;
revoke all on function app.claim_payment_attempts_for_reconciliation(text, integer) from public;
revoke execute on function app.claim_payment_attempts_for_reconciliation(text, integer) from public, anon, authenticated;

comment on function app.claim_payment_attempts_for_reconciliation(text, integer) is
  '20261204100000: the payment sweep''s claim. Due attempts (created/initialized past their stock hold, or captured with T2 unfinished) for one provider, locked SKIP LOCKED so concurrent sweeps never share one, each pushed out by a bounded backoff (1→30 min) before the provider is asked. Changes no status. Server connection only.';


-- ── 3. A member's live attempts (retry path) ────────────────────────────────

create or replace function app.live_payment_attempts_for_member(p_collection_id uuid, p_member_id uuid)
returns table (
  attempt_id        uuid,
  reference         text,
  status            public.payment_attempt_status,
  cycle_key         text,
  hold_expires_at   timestamptz,
  check_until       timestamptz,
  past_hold         boolean,
  past_check_window boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.assert_payment_operator_session();
  return query
  select a.id, a.reference, a.status, a.cycle_key, a.hold_expires_at, a.check_until,
         now() >= a.hold_expires_at, now() >= a.check_until
  from public.payment_attempts a
  where a.collection_id = p_collection_id
    and a.member_id = p_member_id
    and a.obligation_id is not null
    and a.status in ('created', 'initialized')
  order by a.created_at desc
  limit 20;
end;
$$;
revoke all on function app.live_payment_attempts_for_member(uuid, uuid) from public;
revoke execute on function app.live_payment_attempts_for_member(uuid, uuid) from public, anon, authenticated;

comment on function app.live_payment_attempts_for_member(uuid, uuid) is
  '20261204100000: the created/initialized attempts that can hold this member''s obligation lock on this collection (newest first, at most 20), with their hold end and check-window end, and whether each is past them. Read by the checkout retry path, which then asks the provider through the normal T1/T2/expire functions. Server connection only.';
