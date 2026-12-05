-- ─────────────────────────────────────────────────────────────────────────────
-- 20261204100200 — Open the `bulk` email send class with conservative caps
--
-- WHY. Collection emails (announcements) and organiser payment reminders are
-- send class `bulk` (apps/worker/src/communication-policy.ts emailSendClass),
-- so they never use up the transactional quota that receipts, membership
-- confirmations and officer notices depend on. 20261024200000 shipped bulk's
-- L4 (daily) and L5 (per-second) caps at ZERO, "until an operator raises them
-- in a reviewed migration". With a zero cap every bulk reservation defers 24 h
-- at a time and ages out after 72 h: no reminder or announcement email can
-- ever be delivered, in any environment (the value is in this function, not in
-- an environment variable or a flag). This is that reviewed migration.
--
-- WHAT. app.notification_send_limits('bulk') only:
--   l4_daily       0 → 500 per rolling 24 h
--   l5_per_second  0 → 1   per second
-- Everything else for bulk (L1 3 per address per 24 h, L2 100 per community
-- per hour, L3 1000 platform per hour, backlog 500, 3 attempts) and every
-- transactional number is unchanged.
--
-- WHY THESE NUMBERS. Kolekto's caps must sit strictly below the SES account's
-- own quota (M13.2 P9-3/P9-4). Transactional already takes 180/day and 1/s.
-- The worker's SES startup check now compares the SUM of both classes against
-- SES GetAccount (180 + 500 = 680/day, 1 + 1 = 2/s) and refuses to start the
-- sender if SES reports less — so these caps can only take effect on an SES
-- account with production access (SES sandbox is 200/day, 1/s; the existing
-- transactional caps already require more than sandbox's 1/s). 500/day is a
-- deliberately low starting point: one 500-member reminder batch, or several
-- smaller ones, per day across the platform. L1 (3 per address per day) still
-- caps what any one member can receive. Raise it later the same way: a new
-- reviewed migration, checked against GetAccount.
--
-- OPERATIONAL NOTE. Applying this does not send anything by itself: the
-- sender's pause switch (notification_sender_state.email_sending_enabled)
-- stays as it is in each environment.
--
-- Rollback: re-create app.notification_send_limits(text) from
-- 20261024200000_notification_quota_controls.sql (bulk l4_daily 0,
-- l5_per_second 0). Deliveries then defer again; nothing is lost.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function app.notification_send_limits(p_class text)
returns table (
  l1_address        integer,
  l1_window_hours   integer,
  l2_community      integer,
  l2_window_hours   integer,
  l3_platform       integer,
  l3_window_hours   integer,
  l4_daily          integer,
  l4_window_hours   integer,
  l5_per_second     integer,
  l5_window_seconds integer,
  backlog_max       integer,
  max_attempts      integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  -- Numbers live in exactly one place; §10.6.1 convention. A reviewed
  -- migration raises them. The worker refuses to start SES unless the SUM of
  -- both classes' L4/L5 sits strictly below the account's GetAccount quota.
  if p_class = 'transactional' then
    return query select
      3  as l1_address,     24 as l1_window_hours,
      100 as l2_community,  1  as l2_window_hours,
      1000 as l3_platform,  1  as l3_window_hours,
      180 as l4_daily,      24 as l4_window_hours,
      1  as l5_per_second,  1  as l5_window_seconds,
      500 as backlog_max,   3  as max_attempts;
  elsif p_class = 'bulk' then
    -- 20261204100200: opened (was 0 / 0).
    return query select
      3  as l1_address,     24 as l1_window_hours,
      100 as l2_community,  1  as l2_window_hours,
      1000 as l3_platform,  1  as l3_window_hours,
      500 as l4_daily,      24 as l4_window_hours,
      1  as l5_per_second,  1  as l5_window_seconds,
      500 as backlog_max,   3  as max_attempts;
  else
    raise exception 'UNKNOWN_SEND_CLASS: % (expected transactional or bulk)', p_class
      using errcode = '22023';
  end if;
end;
$$;

comment on function app.notification_send_limits(text) is
  'M13.2 P9-3, bulk opened 20261204100200: configured rate-limit, quota and backlog values, one row per send class. Changed ONLY by a reviewed migration (create or replace), never at runtime, by a UI, or by ad-hoc SQL. The worker refuses to start SES unless the SUM of both classes'' L4 / L5 sits strictly below the provider''s GetAccount numbers (P9-4). Operator/worker only.';

revoke all on function app.notification_send_limits(text) from public;
revoke execute on function app.notification_send_limits(text) from anon, authenticated;
