-- ─────────────────────────────────────────────────────────────────────────────
-- 20261205100000 — Late-success re-check of closed payment attempts
--
-- WHY. A payment attempt is closed (`expired` after its check window, or
-- `failed` when Paystack said abandoned/failed past the hold) on the evidence
-- available at that moment. The contributor can still finish the same Paystack
-- checkout afterwards. Paystack then sends `charge.success`, and the callback
-- page also asks, so the success is normally recorded by
-- app.record_provider_transaction (T1 accepts a success for a failed/expired
-- attempt and moves it to captured). But if both the webhook and the callback
-- are lost, nothing asked Paystack again: money Paystack holds would never be
-- recorded.
--
-- WHAT. Additive only. No status, transition, money column or settlement
-- function changes:
--   1. payment_attempts.late_check_after / late_checks — when the re-check may
--      look at a closed attempt again, and how often it has. Scheduling only,
--      never evidence (the guard does not freeze them; the audit trigger fires
--      on status only).
--   2. app.claim_payment_attempts_for_late_check(provider, limit, window_hours):
--      closed attempts that reached the provider (provider_access_code set),
--      closed less than `window_hours` ago (the worker uses 72), and due.
--      FOR UPDATE SKIP LOCKED, so two workers never take the same attempt, and
--      each claimed attempt is pushed out BEFORE the provider is asked by a
--      bounded backoff (15 min, 30 min, 1 h, 2 h, 4 h, then every 8 h). An
--      attempt whose next look would fall past the window is looked at once
--      more about 5 minutes before the window ends, so a success that lands
--      late in the window is still found; that look is reported as `final`.
--   3. public.payment_reconciliation_exceptions — append-only. What the final
--      look could not settle (Paystack still pending, not answering, refusing,
--      or not knowing an attempt that had a checkout) is recorded once per
--      attempt, for a person to investigate (operator review,
--      20261205100100).
--
-- WHAT DOES NOT CHANGE. The re-check settles nothing itself: a success is
-- recorded by app.record_provider_transaction (T1) and settled by
-- app.complete_payment_capture (T2), exactly as for a webhook (the worker
-- calls the same recordAndCapture). T2 settles only the attempt's own
-- obligation, and a second payment for an obligation already paid is parked as
-- needs_review (already_paid) — never a second contribution.
--
-- Operator/worker only: SECURITY DEFINER, EXECUTE revoked from
-- public/anon/authenticated, app.assert_payment_operator_session(). Worker
-- grant (operator step, like the sweep's functions): EXECUTE on
--   app.claim_payment_attempts_for_late_check(text, integer, integer)
--   app.record_payment_reconciliation_exception(uuid, text, text)
-- The worker feature-detects both; without them the existing sweep still runs.
--
-- Rollback (reversible; loses only scheduling data and the exception rows):
--   drop function app.record_payment_reconciliation_exception(uuid, text, text);
--   drop function app.claim_payment_attempts_for_late_check(text, integer, integer);
--   drop table public.payment_reconciliation_exceptions;
--   drop function app.block_payment_review_record_mutation();
--   drop index public.payment_attempts_late_check_idx;
--   alter table public.payment_attempts drop constraint payment_attempts_late_checks_nonneg,
--     drop column late_checks, drop column late_check_after;
--   (and revert the code: packages/db late-check callers, packages/payments
--    late-check.ts, the worker's late-check run.)
-- ─────────────────────────────────────────────────────────────────────────────


-- ── 1. Columns ──────────────────────────────────────────────────────────────

alter table public.payment_attempts
  add column late_check_after timestamptz,
  add column late_checks      integer not null default 0;

alter table public.payment_attempts
  add constraint payment_attempts_late_checks_nonneg check (late_checks >= 0) not valid;
alter table public.payment_attempts validate constraint payment_attempts_late_checks_nonneg;

comment on column public.payment_attempts.late_check_after is
  '20261205100000: the late-success re-check does not ask the provider about this closed (expired/failed) attempt again before this time. Null = due as soon as it closed. Scheduling only; never evidence.';
comment on column public.payment_attempts.late_checks is
  '20261205100000: how many times the late-success re-check has claimed this closed attempt. Drives the backoff; operational only.';

create index payment_attempts_late_check_idx
  on public.payment_attempts ((coalesce(late_check_after, status_changed_at)))
  where status in ('expired', 'failed') and provider_access_code is not null;


-- ── 2. The re-check's claim ─────────────────────────────────────────────────

create or replace function app.claim_payment_attempts_for_late_check(
  p_provider     text,
  p_limit        integer,
  p_window_hours integer
)
returns table (
  attempt_id     uuid,
  reference      text,
  status         public.payment_attempt_status,
  checks         integer,
  final_check    boolean,
  window_ends_at timestamptz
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
  if p_window_hours is null or p_window_hours < 1 or p_window_hours > 168 then
    raise exception 'INVALID_WINDOW: 1..168 hours' using errcode = '22023';
  end if;

  return query
  with due as (
    select a.id
    from public.payment_attempts a
    where a.provider = p_provider
      and a.status in ('expired', 'failed')
      -- Only an attempt that reached the provider can have been paid there.
      and a.provider_access_code is not null
      and now() < a.status_changed_at + make_interval(hours => p_window_hours)
      and coalesce(a.late_check_after, a.status_changed_at) <= now()
    order by coalesce(a.late_check_after, a.status_changed_at), a.id
    limit p_limit
    for update skip locked
  ),
  planned as (
    select a.id,
           a.status_changed_at + make_interval(hours => p_window_hours) as window_end,
           now() + least(interval '8 hours',
                         interval '15 minutes' * power(2, least(a.late_checks, 10))) as next_by_backoff
    from public.payment_attempts a
    join due on due.id = a.id
  ),
  claimed as (
    update public.payment_attempts a
       set late_check_after = case
             when p.next_by_backoff < p.window_end then p.next_by_backoff
             -- One more look shortly before the window closes…
             when p.window_end - now() > interval '10 minutes' then p.window_end - interval '5 minutes'
             -- …and this is the last one: never claimable again.
             else p.window_end
           end,
           late_checks = a.late_checks + 1
      from planned p
     where a.id = p.id
    returning a.id, a.reference, a.status, a.late_checks, a.late_check_after, p.window_end
  )
  select c.id, c.reference, c.status, c.late_checks, c.late_check_after >= c.window_end, c.window_end
  from claimed c
  order by c.window_end, c.id;
end;
$$;
revoke all on function app.claim_payment_attempts_for_late_check(text, integer, integer) from public;
revoke execute on function app.claim_payment_attempts_for_late_check(text, integer, integer) from public, anon, authenticated;

comment on function app.claim_payment_attempts_for_late_check(text, integer, integer) is
  '20261205100000: the late-success re-check''s claim. Expired/failed attempts of one provider that reached it (provider_access_code set) and closed less than p_window_hours ago, locked SKIP LOCKED and pushed out by a bounded backoff (15 min doubling, capped at 8 h, plus one look ~5 min before the window ends) before the provider is asked. final_check = no later look will happen. Changes no status. Server connection only.';


-- ── 3. What the re-check could not settle ───────────────────────────────────

create or replace function app.block_payment_review_record_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'PAYMENT_REVIEW_RECORD_IS_APPEND_ONLY: % rows are never changed or deleted', tg_table_name
    using errcode = 'P0001';
end;
$$;

-- A trigger function: nobody calls it directly.
revoke execute on function app.block_payment_review_record_mutation() from public, anon, authenticated;

create table public.payment_reconciliation_exceptions (
  id           uuid primary key default app.uuid_generate_v7(),
  attempt_id   uuid not null references public.payment_attempts (id) on delete restrict,
  community_id uuid not null references public.communities (id) on delete restrict,
  kind         text not null,
  last_outcome text not null,
  checks       integer not null,
  created_at   timestamptz not null default now(),
  constraint payment_reconciliation_exceptions_kind check (kind in ('late_check_unresolved')),
  constraint payment_reconciliation_exceptions_outcome_format check (last_outcome ~ '^[a-z][a-z0-9_]{2,63}$'),
  constraint payment_reconciliation_exceptions_checks_nonneg check (checks >= 0),
  constraint payment_reconciliation_exceptions_once unique (attempt_id, kind)
);

comment on table public.payment_reconciliation_exceptions is
  '20261205100000: closed payment attempts the late-success re-check could not settle within its window (provider still pending, unavailable, refusing, or not knowing a reference that had a checkout). One row per attempt and kind; append-only; read and resolved by Kolekto operators (20261205100100), never by clients.';

alter table public.payment_reconciliation_exceptions enable row level security;
alter table public.payment_reconciliation_exceptions force row level security;
-- No policy: no client role reads or writes it.
revoke all on public.payment_reconciliation_exceptions from public, anon, authenticated;

create trigger payment_reconciliation_exceptions_no_update
  before update on public.payment_reconciliation_exceptions
  for each row execute function app.block_payment_review_record_mutation();
create trigger payment_reconciliation_exceptions_no_delete
  before delete on public.payment_reconciliation_exceptions
  for each row execute function app.block_payment_review_record_mutation();

create or replace function app.record_payment_reconciliation_exception(
  p_attempt_id   uuid,
  p_kind         text,
  p_last_outcome text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.payment_attempts%rowtype;
  v_id      uuid;
begin
  perform app.assert_payment_operator_session();
  select * into v_attempt from public.payment_attempts a where a.id = p_attempt_id;
  if not found then
    raise exception 'PAYMENT_ATTEMPT_NOT_FOUND: %', p_attempt_id using errcode = 'P0001';
  end if;

  insert into public.payment_reconciliation_exceptions (attempt_id, community_id, kind, last_outcome, checks)
  values (v_attempt.id, v_attempt.community_id, p_kind, p_last_outcome, v_attempt.late_checks)
  on conflict (attempt_id, kind) do nothing
  returning id into v_id;

  return v_id is not null;
end;
$$;
revoke all on function app.record_payment_reconciliation_exception(uuid, text, text) from public;
revoke execute on function app.record_payment_reconciliation_exception(uuid, text, text) from public, anon, authenticated;

comment on function app.record_payment_reconciliation_exception(uuid, text, text) is
  '20261205100000: records once that the late-success re-check could not settle a closed attempt (kind late_check_unresolved, with its last outcome code). Idempotent per attempt and kind. Server connection only.';
