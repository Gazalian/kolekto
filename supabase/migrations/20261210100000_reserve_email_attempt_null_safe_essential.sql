-- ─────────────────────────────────────────────────────────────────────────────
-- 20261210100000 — re-apply the NULL-safe essential check in
--                  app.reserve_email_attempt (migration drift)
--
-- Why: 20261116120000 was first committed (c046c41) with
--   if v_delivery.communication_category <> 'essential' then … L1 … end if;
-- and edited in place 24 minutes later (e6b2a59) to
--   if v_delivery.communication_category is distinct from 'essential' then
-- Both commits reached main together (PR #34), so a database migrated from
-- main has the NULL-safe body. A database that applied the first version
-- before the edit (found: the local development stack) kept "<>", and
-- Supabase never re-runs an applied migration. With "<>" a delivery whose
-- communication_category is NULL evaluates the condition to NULL, so the L1
-- per-address limit (rolling 24 h) is skipped for it.
--
-- What: re-create the function from the current text of 20261116120000,
-- byte for byte. The only behavioural difference from a drifted database is
-- that NULL-category deliveries are counted against L1 again; on a database
-- that already has the NULL-safe body this migration changes nothing.
-- Security definer, search_path = '', owner, comment and grants are unchanged
-- (create or replace keeps existing grants; the revokes are restated as in
-- 20261116120000 and revoke nothing that migration did not).
--
-- Note for review: account-addressed essential notices (officer access
-- changes, appointments, approver designation, the publisher notice) are
-- written with communication_category NULL by the worker, so under this
-- body they are subject to L1 (3 per address per 24 h, then skipped as
-- recipient_rate_limited). That is the behaviour CI and every environment
-- migrated from main already have; whether those notices should be exempt
-- is a separate product decision and is not changed here.
--
-- Verify (read-only) on any environment before and after:
--   select pg_get_functiondef('app.reserve_email_attempt(uuid)'::regprocedure)
--          ~ 'communication_category is distinct from ''essential''';
--
-- Rollback: none needed for correctness (the body equals 20261116120000).
-- To restore the drifted behaviour exactly, re-create the function with
-- "<> 'essential'" in place of "is distinct from 'essential'"; then delete
-- this version from supabase_migrations.schema_migrations.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function app.reserve_email_attempt(
  p_delivery_id uuid
)
returns table (
  reservation text,
  retry_at    timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_delivery        public.notification_deliveries%rowtype;
  v_limits          record;
  v_address         text;
  v_class           text;
  v_address_count   bigint;
  v_community_count bigint;
  v_platform_count  bigint;
  v_class_daily     bigint;
  v_class_second    bigint;
  v_deferred_count  bigint;
  v_oldest_at       timestamptz;
  v_l5_delay_ms     integer;
  v_ineligible      text;     -- M13.3 R3
begin
  -- ── Precondition ─────────────────────────────────────────────────────
  select * into v_delivery
  from public.notification_deliveries
  where id = p_delivery_id;

  if v_delivery.id is null or v_delivery.status <> 'sending' then
    raise exception
      'RESERVE_PRECONDITION: delivery % must be in sending state',
      p_delivery_id
      using errcode = 'P0001';
  end if;

  -- ── M13.3 R3: send-time eligibility recheck (BEFORE suppression and limits) ──
  v_ineligible := app.recheck_delivery_eligibility(p_delivery_id);
  if v_ineligible is not null then
    update public.notification_deliveries
    set status              = 'skipped',
        error_code          = v_ineligible,
        recipient_address   = null,
        recipient_address_assurance = null,
        send_lease_token    = null,
        send_lease_expires_at = null,
        attempt_count       = v_delivery.attempt_count - 1
    where id = p_delivery_id;

    reservation := 'ineligible';
    retry_at    := null;
    return next; return;
  end if;

  v_class := v_delivery.send_class;
  select * into v_limits from app.notification_send_limits(v_class);
  v_address := lower(v_delivery.recipient_address);

  -- ── Lock order: address, community, platform, class, class-daily ─────
  perform pg_advisory_xact_lock(1, hashtext(v_address));
  perform pg_advisory_xact_lock(2, hashtext(v_delivery.community_id::text));
  perform pg_advisory_xact_lock(3, 0);
  perform pg_advisory_xact_lock(4, hashtext(v_class));
  perform pg_advisory_xact_lock(5, hashtext(v_class || '|daily'));


  -- ── P9-1: suppression check (BEFORE any rate limit) ──────────────────
  if app.is_address_suppressed(v_delivery.recipient_address) then
    update public.notification_deliveries
    set status              = 'skipped',
        error_code          = 'address_suppressed',
        recipient_address   = null,
        recipient_address_assurance = null,
        send_lease_token    = null,
        send_lease_expires_at = null,
        attempt_count       = v_delivery.attempt_count - 1
    where id = p_delivery_id;

    reservation := 'address_suppressed';
    retry_at    := null;
    return next; return;
  end if;


  -- ── L1: per-address limit (rolling 24 h) ─────────────────────────────
  -- Essential emails (receipts, transaction confirmations) skip L1: a payer
  -- who makes two payments in one day must receive both receipts. L1 is
  -- designed for marketing/reminder emails, not for the payer's own
  -- transaction messages.
  if v_delivery.communication_category is distinct from 'essential' then
    select count(*) into v_address_count
    from public.notification_send_attempts a
    where a.address_key = v_address
      and a.attempted_at > now() - make_interval(hours => v_limits.l1_window_hours);

    if v_address_count >= v_limits.l1_address then
      update public.notification_deliveries
      set status              = 'skipped',
          error_code          = 'recipient_rate_limited',
          recipient_address   = null,
          recipient_address_assurance = null,
          send_lease_token    = null,
          send_lease_expires_at = null,
          attempt_count       = v_delivery.attempt_count - 1
      where id = p_delivery_id;

      reservation := 'address_limited';
      retry_at    := null;
      return next; return;
    end if;
  end if;


  -- ── L2: per-community limit (rolling 1 h) ────────────────────────────
  select count(*) into v_community_count
  from public.notification_send_attempts a
  where a.community_id = v_delivery.community_id
    and a.attempted_at > now() - make_interval(hours => v_limits.l2_window_hours);

  if v_community_count >= v_limits.l2_community then
    select count(*) into v_deferred_count
    from public.notification_deliveries d
    where d.community_id = v_delivery.community_id
      and d.channel = 'email'
      and d.status  = 'pending'
      and d.next_retry_at is not null;

    if v_deferred_count >= v_limits.backlog_max then
      update public.notification_deliveries
      set status              = 'skipped',
          error_code          = 'community_backlog_full',
          recipient_address   = null,
          recipient_address_assurance = null,
          send_lease_token    = null,
          send_lease_expires_at = null,
          attempt_count       = v_delivery.attempt_count - 1
      where id = p_delivery_id;

      reservation := 'backlog_full';
      retry_at    := null;
      return next; return;
    end if;

    select min(a.attempted_at) + make_interval(hours => v_limits.l2_window_hours)
    into v_oldest_at
    from public.notification_send_attempts a
    where a.community_id = v_delivery.community_id
      and a.attempted_at > now() - make_interval(hours => v_limits.l2_window_hours);

    update public.notification_deliveries
    set status              = 'pending',
        next_retry_at       = v_oldest_at,
        send_lease_token    = null,
        send_lease_expires_at = null,
        attempt_count       = v_delivery.attempt_count - 1
    where id = p_delivery_id;

    reservation := 'community_deferred';
    retry_at    := v_oldest_at;
    return next; return;
  end if;


  -- ── L3: platform-wide limit (rolling 1 h) ────────────────────────────
  select count(*) into v_platform_count
  from public.notification_send_attempts a
  where a.attempted_at > now() - make_interval(hours => v_limits.l3_window_hours);

  if v_platform_count >= v_limits.l3_platform then
    select count(*) into v_deferred_count
    from public.notification_deliveries d
    where d.community_id = v_delivery.community_id
      and d.channel = 'email'
      and d.status  = 'pending'
      and d.next_retry_at is not null;

    if v_deferred_count >= v_limits.backlog_max then
      update public.notification_deliveries
      set status              = 'skipped',
          error_code          = 'community_backlog_full',
          recipient_address   = null,
          recipient_address_assurance = null,
          send_lease_token    = null,
          send_lease_expires_at = null,
          attempt_count       = v_delivery.attempt_count - 1
      where id = p_delivery_id;

      reservation := 'backlog_full';
      retry_at    := null;
      return next; return;
    end if;

    select min(a.attempted_at) + make_interval(hours => v_limits.l3_window_hours)
    into v_oldest_at
    from public.notification_send_attempts a
    where a.attempted_at > now() - make_interval(hours => v_limits.l3_window_hours);

    update public.notification_deliveries
    set status              = 'pending',
        next_retry_at       = v_oldest_at,
        send_lease_token    = null,
        send_lease_expires_at = null,
        attempt_count       = v_delivery.attempt_count - 1
    where id = p_delivery_id;

    reservation := 'community_deferred';
    retry_at    := v_oldest_at;
    return next; return;
  end if;


  -- ── L4: per-class daily cap (rolling 24 h) ───────────────────────────
  select count(*) into v_class_daily
  from public.notification_send_attempts a
  where a.send_class = v_class
    and a.attempted_at > now() - make_interval(hours => v_limits.l4_window_hours);

  if v_class_daily >= v_limits.l4_daily then
    select min(a.attempted_at) + make_interval(hours => v_limits.l4_window_hours)
    into v_oldest_at
    from public.notification_send_attempts a
    where a.send_class = v_class
      and a.attempted_at > now() - make_interval(hours => v_limits.l4_window_hours);

    if v_oldest_at is null then
      v_oldest_at := now() + make_interval(hours => v_limits.l4_window_hours);
    end if;

    update public.notification_deliveries
    set status              = 'pending',
        next_retry_at       = v_oldest_at,
        send_lease_token    = null,
        send_lease_expires_at = null,
        attempt_count       = v_delivery.attempt_count - 1
    where id = p_delivery_id;

    reservation := 'provider_daily_limited';
    retry_at    := v_oldest_at;
    return next; return;
  end if;


  -- ── L5: per-class per-second cap (rolling 1 s) ───────────────────────
  select count(*) into v_class_second
  from public.notification_send_attempts a
  where a.send_class = v_class
    and a.attempted_at > now() - make_interval(secs => v_limits.l5_window_seconds);

  if v_class_second >= v_limits.l5_per_second then
    v_l5_delay_ms := v_limits.l5_window_seconds * 1000 + (pg_catalog.random() * 200)::integer;
    v_oldest_at   := now() + make_interval(secs => v_l5_delay_ms / 1000.0);

    update public.notification_deliveries
    set status              = 'pending',
        next_retry_at       = v_oldest_at,
        send_lease_token    = null,
        send_lease_expires_at = null,
        attempt_count       = v_delivery.attempt_count - 1
    where id = p_delivery_id;

    reservation := 'provider_rate_limited';
    retry_at    := v_oldest_at;
    return next; return;
  end if;


  -- ── All limits OK: insert ledger row ──────────────────────────────────
  insert into public.notification_send_attempts
    (delivery_id, community_id, address_key, send_class)
  values
    (p_delivery_id, v_delivery.community_id, v_address, v_class);

  reservation := 'granted';
  retry_at    := null;
  return next; return;
end;
$$;

comment on function app.reserve_email_attempt(uuid) is
  'M13.2 P5-2 + P9-1 + P9-3 + M13.3 R3 + 20261116120000: essential emails skip L1 (per-address rate limit). A payer who makes two payments in one day must receive both receipts. L1 is designed for marketing/reminder emails, not for the payer''s own transaction messages. All other limits (suppression, L2–L5) still apply. 20261210100000: NULL-safe check re-applied where the first version of 20261116120000 had been applied.';

revoke all on function app.reserve_email_attempt(uuid) from public;
revoke execute on function app.reserve_email_attempt(uuid) from anon, authenticated;
