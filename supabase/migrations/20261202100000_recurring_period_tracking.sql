-- ─────────────────────────────────────────────────────────────────────────────
-- 20261202100000 — Recurring collections: periods that open themselves,
--                  per-period tracking, defaulters, reminders, and paying an
--                  earlier period
--
-- Owner decisions 2026-12-01 (session 77):
--   1. Periods open automatically on their Lagos start date, and each opened
--      period creates that period's obligations for the collection's
--      audience. Publishing the plan is the organiser's consent. This
--      supersedes §38 ("never create debt while nobody is looking") for
--      recurring plans only. One mechanism: app.open_due_collection_cycles,
--      run by the existing 60-second opening job in the worker.
--   2. A member chooses which of their own unpaid periods a payment is for.
--      app.create_payment_attempt gains p_cycle_key (default null = the
--      newest open period, the old behaviour). Nothing is ever applied to a
--      period the member did not choose.
--   3. A published plan may change its amount, due day, grace days and end —
--      for periods not opened yet only. Frequency and start stay locked.
--      Opened periods and their obligations never change.
--
-- WHAT ALREADY EXISTED AND IS REUSED (no second mechanism):
--   · collection_cycles — one row per period, stable cycle_key (2027-01,
--     2027-Q1, 2027-W02, 2027), unique per collection.
--   · obligations — one row per member per period (unique on collection,
--     member, cycle_key). Payments carry obligation_id + cycle_key; an
--     obligation becomes 'paid' only through a matching applied contribution
--     (app.block_manual_paid_status). Pending/failed attempts never mark a
--     period paid; a second payment of a paid period parks as needs_review
--     (already_paid). None of that changes here.
--   · payment_reminder_batches / payment_reminders and the
--     collection.remind_unpaid notification pipeline.
--
-- WHAT IS ADDED:
--   1. collection_recurrences: grace_days, ends_on, period_count.
--      collection_cycles: due_on (the due DATE) and grace_days, snapshotted
--      when the period opens so a later plan edit never changes an opened
--      period. Backfilled for existing cycles from due_at (Lagos date).
--      payment_reminder_batches: cycle_key (the period a batch was about).
--   2. Period arithmetic in SQL, mirrored by packages/domain
--      recurring-periods.ts: period n starts at starts_on + n × step, computed
--      from the first start every time (no month-end drift).
--   3. app.open_recurring_cycle (internal), app.open_collection_cycle
--      (officer, same signature, now also creates the obligations and refuses
--      past the plan's end), app.open_due_collection_cycles (server job).
--   4. Reads, transaction.view: app.recurring_period_overview,
--      app.recurring_period_roster, app.recurring_member_history.
--      Status per member per period is derived from records only:
--        paid        obligation status 'paid' (verified contribution)
--        exempt      obligation exempt;  waived  nothing left after a waiver
--        review      a captured / needs_review attempt (money seen, parked)
--        processing  a live checkout (created/initialized, hold not expired)
--        not_yet_due today (Lagos) before the period starts
--        due         started, not past due date + grace
--        overdue     today after due date + grace
--      Partial payments are deferred (D-19): there is no partial state.
--   5. Reminders: app.send_recurring_payment_reminders and
--      app.recurring_reminder_member_state; app.payment_reminder_batch_recipients
--      is cycle-aware; app.reminder_delivery_outstanding gives the worker each
--      recipient's outstanding periods AT SEND TIME, so an email never names a
--      period paid since.
--   6. app.update_recurring_plan — future periods only.
--   7. app.get_member_payable_periods — the identified member's own open
--      periods on the public page (same exposure as
--      app.get_collection_member_context).
--   8. app.create_payment_attempt + p_cycle_key (dropped and recreated, as
--      M10 did; EXECUTE revoked again).
--
-- Joining midway: a member is expected from the first period that opens
-- after they are in the audience. Earlier periods are not owed unless an
-- officer adds them to that period (existing "Add members" for an open
-- period). A paused collection opens no periods; on resume the periods that
-- started meanwhile open (they are owed — exempt individuals to forgive one).
--
-- Worker grants (operator step, as for every worker-facing function):
--   grant execute on function app.open_due_collection_cycles(integer) to <worker role>;
--   grant execute on function app.reminder_delivery_outstanding(uuid) to <worker role>;
--
-- Rollback (newest first; roll the web/worker code back FIRST):
--   1. drop the 24-argument app.create_payment_attempt and recreate the
--      23-argument one verbatim from 20261125100000 (with its revoke and
--      comment);
--   2. recreate app.payment_reminder_batch_recipients and
--      app.open_collection_cycle verbatim from 20261117100500 /
--      20260920160200;
--   3. drop the functions added here;
--   4. columns may stay (all nullable or defaulted, nothing reads them after
--      step 1–3); to remove: alter table … drop column grace_days, ends_on,
--      period_count / due_on, grace_days / cycle_key;
--   5. delete from supabase_migrations.schema_migrations where version = '20261202100000';
--   Cycles and obligations opened by the job while this was live stay valid
--   rows (an officer could have opened them by hand).
-- ─────────────────────────────────────────────────────────────────────────────


-- ── 1. Columns ───────────────────────────────────────────────────────────────

alter table public.collection_recurrences
  add column grace_days   smallint not null default 0,
  add column ends_on      date,
  add column period_count smallint;

alter table public.collection_recurrences
  add constraint collection_recurrences_grace_sane check (grace_days between 0 and 60),
  add constraint collection_recurrences_count_sane check (period_count is null or period_count between 1 and 520),
  add constraint collection_recurrences_one_end    check (ends_on is null or period_count is null),
  add constraint collection_recurrences_end_after_start check (ends_on is null or ends_on >= starts_on);

comment on column public.collection_recurrences.due_after_days is
  'Days after a period starts that its payment is due (0 = the first day). Shown to organisers as the payment due date, never as this number.';
comment on column public.collection_recurrences.grace_days is
  'Days after the due date before an unpaid period counts as overdue.';
comment on column public.collection_recurrences.ends_on is
  'The plan''s last period is the last one starting on or before this date. Null = no end date.';
comment on column public.collection_recurrences.period_count is
  'The plan runs for this many periods. Null = no fixed number. At most one of ends_on / period_count.';

alter table public.collection_cycles
  add column due_on     date,
  add column grace_days smallint not null default 0;

alter table public.collection_cycles
  add constraint collection_cycles_grace_sane check (grace_days between 0 and 60);

-- Existing cycles: due_at was (period_start + due_after_days)::timestamptz at
-- midnight in the session zone (UTC), i.e. 01:00 Lagos on the due date.
update public.collection_cycles
   set due_on = coalesce((due_at at time zone 'Africa/Lagos')::date, period_start)
 where due_on is null;

alter table public.collection_cycles alter column due_on set not null;

-- Any writer that does not state due_on (older code, fixtures) gets the same
-- value the backfill gave: the Lagos date of due_at, else the period start.
create or replace function app.collection_cycle_fill_due_on()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.due_on := coalesce(new.due_on, (new.due_at at time zone 'Africa/Lagos')::date, new.period_start);
  return new;
end;
$$;
revoke all on function app.collection_cycle_fill_due_on() from public, anon, authenticated;

create trigger collection_cycles_fill_due_on
  before insert on public.collection_cycles
  for each row execute function app.collection_cycle_fill_due_on();

comment on column public.collection_cycles.due_on is
  'The Lagos calendar date this period''s payment is due. Snapshotted when the period opens.';
comment on column public.collection_cycles.grace_days is
  'Days after due_on before an unpaid obligation in this period is overdue. Snapshotted when the period opens.';

alter table public.payment_reminder_batches
  add column cycle_key text;
comment on column public.payment_reminder_batches.cycle_key is
  'Recurring collections: the period the organiser was reminding about (null = any outstanding period).';

create index if not exists obligations_collection_cycle_idx
  on public.obligations (collection_id, cycle_key) where cycle_key is not null;
create index if not exists payment_attempts_obligation_idx
  on public.payment_attempts (obligation_id, created_at desc) where obligation_id is not null;


-- ── 2. Period arithmetic (mirrors packages/domain recurring-periods.ts) ──────

create or replace function app.recurring_period_start(
  p_frequency public.recurrence_frequency, p_interval integer, p_starts_on date, p_index integer
)
returns date
language sql
immutable
set search_path = ''
as $$
  select case p_frequency
    when 'weekly' then p_starts_on + p_index * 7 * p_interval
    else (p_starts_on + make_interval(months => p_index * p_interval *
            case p_frequency when 'monthly' then 1 when 'quarterly' then 3 else 12 end))::date
  end;
$$;

create or replace function app.recurring_period_key(p_frequency public.recurrence_frequency, p_start date)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_frequency
    when 'weekly'    then to_char(p_start, 'IYYY-"W"IW')
    when 'monthly'   then to_char(p_start, 'YYYY-MM')
    when 'quarterly' then to_char(p_start, 'YYYY-"Q"Q')
    when 'yearly'    then to_char(p_start, 'YYYY')
  end;
$$;

-- "January 2027", "Q1 2027", "2027", "Week of 4 Jan 2027", "31 Jan – 27 Feb 2027".
create or replace function app.recurring_period_label(
  p_frequency public.recurrence_frequency, p_interval integer, p_start date, p_end date
)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_interval = 1 and extract(day from p_start) = 1 and extract(day from p_end + 1) = 1
         and p_frequency = 'monthly'
      then to_char(p_start, 'FMMonth YYYY')
    when p_interval = 1 and extract(day from p_start) = 1 and extract(day from p_end + 1) = 1
         and p_frequency = 'quarterly' and extract(month from p_start) in (1, 4, 7, 10)
      then 'Q' || to_char(p_start, 'Q YYYY')
    when p_interval = 1 and extract(day from p_start) = 1 and extract(day from p_end + 1) = 1
         and p_frequency = 'yearly' and extract(month from p_start) = 1
      then to_char(p_start, 'YYYY')
    when p_frequency = 'weekly' and p_interval = 1
      then 'Week of ' || to_char(p_start, 'FMDD Mon YYYY')
    when extract(year from p_start) = extract(year from p_end)
      then to_char(p_start, 'FMDD Mon') || ' – ' || to_char(p_end, 'FMDD Mon YYYY')
    else to_char(p_start, 'FMDD Mon YYYY') || ' – ' || to_char(p_end, 'FMDD Mon YYYY')
  end;
$$;

-- Pure helpers. Used inside the definer functions below; no client role needs them.
revoke all on function app.recurring_period_start(public.recurrence_frequency, integer, date, integer) from public, anon, authenticated;
revoke all on function app.recurring_period_key(public.recurrence_frequency, date) from public, anon, authenticated;
revoke all on function app.recurring_period_label(public.recurrence_frequency, integer, date, date) from public, anon, authenticated;

-- The next period a collection would open, and whether the plan has ended.
-- Period n = the number of periods already opened. When older cycles were
-- opened by the previous chaining rule (last end + 1), the next start never
-- overlaps them.
create or replace function app.recurring_next_period(p_collection_id uuid)
returns table (period_index integer, period_start date, period_end date, cycle_key text, plan_ended boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_r     public.collection_recurrences%rowtype;
  v_count integer;
  v_last  date;
  v_start date;
  v_end   date;
begin
  select * into v_r from public.collection_recurrences r where r.collection_id = p_collection_id;
  if v_r.collection_id is null then
    return;
  end if;

  select count(*)::integer, max(cy.period_end) into v_count, v_last
  from public.collection_cycles cy where cy.collection_id = p_collection_id;

  v_start := app.recurring_period_start(v_r.frequency, v_r.interval_count, v_r.starts_on, v_count);
  if v_last is not null and v_start <= v_last then
    v_start := v_last + 1;
  end if;
  v_end := greatest(app.recurring_period_start(v_r.frequency, v_r.interval_count, v_r.starts_on, v_count + 1) - 1, v_start);

  return query select
    v_count, v_start, v_end, app.recurring_period_key(v_r.frequency, v_start),
    (v_r.period_count is not null and v_count >= v_r.period_count)
      or (v_r.ends_on is not null and v_start > v_r.ends_on);
end;
$$;
revoke all on function app.recurring_next_period(uuid) from public, anon, authenticated;


-- ── 3. Opening a period ──────────────────────────────────────────────────────

-- Internal. The caller has checked permission (or is the server job) and
-- holds the collection row lock. Opens the next period and creates that
-- period's obligations for the audience:
--   · all_members / groups → app.resolve_collection_audience, now;
--   · selected_members     → the members on the previous period's list
--                            (non-cancelled), still active;
--   · only on a fixed-amount plan (the amount is the collection's, SEC-18).
create or replace function app.open_recurring_cycle(p_collection_id uuid, p_actor uuid)
returns public.collection_cycles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c       public.collections%rowtype;
  v_r       public.collection_recurrences%rowtype;
  v_next    record;
  v_prev    public.collection_cycles%rowtype;
  v_cycle   public.collection_cycles%rowtype;
  v_member  uuid;
  v_obl_id  uuid;
  v_created integer := 0;
  v_actor_type public.audit_actor_type := case when p_actor is null then 'system' else 'officer' end;
begin
  select * into v_c from public.collections where id = p_collection_id;
  select * into v_r from public.collection_recurrences where collection_id = p_collection_id;
  if v_r.collection_id is null then
    raise exception 'NOT_RECURRING: this collection has no repeat schedule' using errcode = 'P0001';
  end if;

  select * into v_next from app.recurring_next_period(p_collection_id);
  if v_next.plan_ended then
    raise exception 'PLAN_ENDED: every period of this plan has already been opened' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.collection_cycles cy
             where cy.collection_id = p_collection_id and cy.cycle_key = v_next.cycle_key) then
    raise exception 'CYCLE_EXISTS: % has already been opened for this collection', v_next.cycle_key using errcode = 'P0001';
  end if;

  select * into v_prev from public.collection_cycles
  where collection_id = p_collection_id order by period_start desc limit 1;

  insert into public.collection_cycles (
    id, collection_id, community_id, cycle_key, period_start, period_end, due_at, due_on, grace_days, opened_by
  ) values (
    app.uuid_generate_v7(), p_collection_id, v_c.community_id, v_next.cycle_key, v_next.period_start, v_next.period_end,
    -- due_at keeps its original meaning (start + due days, as a timestamp).
    (v_next.period_start + make_interval(days => v_r.due_after_days))::timestamptz,
    v_next.period_start + v_r.due_after_days, v_r.grace_days, p_actor
  )
  returning * into v_cycle;

  if v_c.amount_model = 'fixed' and coalesce(v_c.fixed_amount_kobo, 0) > 0 and v_c.audience_mode <> 'public' then
    for v_member in
      select a.member_id from app.resolve_collection_audience(p_collection_id) a
      where v_c.audience_mode in ('all_members', 'groups')
      union
      select o.member_id
      from public.obligations o
      join public.members m on m.id = o.member_id and m.status in ('active', 'unclaimed', 'invited')
      where v_c.audience_mode = 'selected_members'
        and v_prev.id is not null
        and o.collection_id = p_collection_id
        and o.cycle_key = v_prev.cycle_key
        and o.status <> 'cancelled'
    loop
      v_obl_id := app.uuid_generate_v7();
      insert into public.obligations (
        id, community_id, collection_id, member_id, cycle_key, expected_amount_kobo, due_at, assigned_by
      ) values (
        v_obl_id, v_c.community_id, p_collection_id, v_member, v_cycle.cycle_key,
        v_c.fixed_amount_kobo, v_cycle.due_at, p_actor
      )
      on conflict (collection_id, member_id, cycle_key) do nothing;
      if found then
        v_created := v_created + 1;
        perform app.write_audit_log(
          v_c.community_id, v_actor_type, p_actor, 'obligation.assign', 'obligation', v_obl_id, null,
          jsonb_build_object('member_id', v_member, 'expected_amount_kobo', v_c.fixed_amount_kobo,
                             'cycle_key', v_cycle.cycle_key, 'via', 'period_open'));
      end if;
    end loop;
  end if;

  perform app.write_audit_log(
    v_c.community_id, v_actor_type, p_actor, 'collection.open_cycle', 'collection', p_collection_id, null,
    jsonb_build_object('cycle_key', v_cycle.cycle_key, 'period_start', v_cycle.period_start,
                       'period_end', v_cycle.period_end, 'due_on', v_cycle.due_on,
                       'obligations_created', v_created,
                       'via', case when p_actor is null then 'schedule' else 'officer' end));

  return v_cycle;
end;
$$;
revoke all on function app.open_recurring_cycle(uuid, uuid) from public, anon, authenticated;

-- The officer's "open the next period now" (same signature as 20260920160200).
-- Now also asks the audience for that period, and refuses past the plan's end.
create or replace function app.open_collection_cycle(p_collection_id uuid)
returns table (cycle_id uuid, cycle_key text, period_start date, period_end date)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_collection public.collections%rowtype;
  v_cycle      public.collection_cycles%rowtype;
begin
  select * into v_collection from public.collections where id = p_collection_id for update;
  if v_collection.id is null then
    raise exception 'NOT_FOUND: collection % does not exist', p_collection_id using errcode = 'P0002';
  end if;

  perform app.require_permission(v_collection.community_id, 'obligation.assign');

  if v_collection.status not in ('active', 'scheduled', 'paused') then
    raise exception 'COLLECTION_NOT_OPEN: a % collection does not open new periods', v_collection.status
      using errcode = 'P0001';
  end if;

  v_cycle := app.open_recurring_cycle(p_collection_id, auth.uid());
  return query select v_cycle.id, v_cycle.cycle_key, v_cycle.period_start, v_cycle.period_end;
end;
$$;

comment on function app.open_collection_cycle(uuid) is
  'obligation.assign: opens the next period of a recurring collection now (ahead of its start date if need be) and asks the audience for it. Periods also open by themselves on their start date (app.open_due_collection_cycles, 20261202100000).';

-- The server job: open every period whose Lagos start date has arrived, on
-- active recurring collections. Catches up at most 24 periods per collection
-- per call. Idempotent (CYCLE_EXISTS cannot happen: the next period is always
-- computed from what exists, under the collection row lock), SKIP LOCKED.
create or replace function app.open_due_collection_cycles(p_limit integer default 200)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today  date := (now() at time zone 'Africa/Lagos')::date;
  v_row    record;
  v_next   record;
  v_count  integer := 0;
  v_here   integer;
begin
  if coalesce(nullif(current_setting('role', true), ''), 'none') in ('anon', 'authenticated') then
    raise exception 'FORBIDDEN: opening collection periods is a server job' using errcode = '42501';
  end if;

  for v_row in
    select c.id
    from public.collections c
    join public.collection_recurrences r on r.collection_id = c.id
    where c.status = 'active'
      and c.schedule = 'recurring'
      and r.starts_on <= v_today
    order by c.id
    limit greatest(coalesce(p_limit, 200), 1)
    for update of c skip locked
  loop
    v_here := 0;
    loop
      exit when v_here >= 24;
      select * into v_next from app.recurring_next_period(v_row.id);
      exit when v_next.period_start is null or v_next.plan_ended or v_next.period_start > v_today;
      perform app.open_recurring_cycle(v_row.id, null);
      v_here := v_here + 1;
      v_count := v_count + 1;
    end loop;
  end loop;

  return v_count;
end;
$$;
comment on function app.open_due_collection_cycles(integer) is
  '20261202100000: opens each recurring period on its Lagos start date (active collections only) and creates its obligations for the audience (audit collection.open_cycle, actor system). Idempotent, SKIP LOCKED, at most 24 periods per collection per call. Server job only.';
revoke all on function app.open_due_collection_cycles(integer) from public, anon, authenticated;


-- ── 4. What each member owes for each period (derived, never stored) ────────

create or replace function app.recurring_obligation_states(p_collection_id uuid)
returns table (
  obligation_id       uuid,
  member_id           uuid,
  cycle_key           text,
  period_start        date,
  period_end          date,
  due_on              date,
  overdue_after       date,
  payable_kobo        bigint,
  paid_kobo           bigint,
  paid_at             timestamptz,
  state               text,
  last_attempt_failed boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with today as (select (now() at time zone 'Africa/Lagos')::date as d),
  ob as (
    select o.id, o.member_id, o.cycle_key, o.status, o.exempt,
           (o.expected_amount_kobo - o.waived_amount_kobo)::bigint as payable,
           cy.period_start, cy.period_end, cy.due_on, cy.due_on + cy.grace_days as overdue_after
    from public.obligations o
    join public.collection_cycles cy on cy.collection_id = o.collection_id and cy.cycle_key = o.cycle_key
    where o.collection_id = p_collection_id and o.status <> 'cancelled'
  ),
  paid as (
    select c.obligation_id, sum(c.contribution_kobo)::bigint as kobo, max(c.captured_at) as at
    from public.contributions c
    where c.collection_id = p_collection_id and c.status = 'applied' and c.obligation_id is not null
    group by c.obligation_id
  ),
  att as (
    select a.obligation_id,
           bool_or(a.status in ('captured', 'needs_review')) as review,
           bool_or(a.status in ('created', 'initialized') and a.hold_expires_at > now()) as live,
           (array_agg(a.status order by a.created_at desc))[1]::text as last_status
    from public.payment_attempts a
    where a.collection_id = p_collection_id and a.obligation_id is not null
    group by a.obligation_id
  )
  select ob.id, ob.member_id, ob.cycle_key, ob.period_start, ob.period_end, ob.due_on, ob.overdue_after,
         ob.payable, coalesce(p.kobo, 0), p.at,
         case
           when ob.status = 'exempt' or ob.exempt then 'exempt'
           when ob.status = 'paid' then 'paid'
           when ob.payable <= 0 then 'waived'
           when coalesce(a.review, false) then 'review'
           when coalesce(a.live, false) then 'processing'
           when (select d from today) < ob.period_start then 'not_yet_due'
           when (select d from today) > ob.overdue_after then 'overdue'
           else 'due'
         end,
         ob.status <> 'paid' and coalesce(a.last_status in ('failed', 'expired'), false)
  from ob
  left join paid p on p.obligation_id = ob.id
  left join att  a on a.obligation_id = ob.id;
$$;
revoke all on function app.recurring_obligation_states(uuid) from public, anon, authenticated;

comment on function app.recurring_obligation_states(uuid) is
  'Internal: one row per non-cancelled obligation of a recurring collection, with its state derived from obligation status, applied contributions and payment attempts, and the Lagos date. Never from totals.';

create or replace function app.assert_recurring_reader(p_collection_id uuid)
returns public.collections
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_c public.collections%rowtype;
begin
  select * into v_c from public.collections c where c.id = p_collection_id;
  if v_c.id is null then
    raise exception 'NOT_FOUND: collection % does not exist', p_collection_id using errcode = 'P0002';
  end if;
  if not app.has_permission_for_collection(p_collection_id, 'transaction.view') then
    raise exception 'FORBIDDEN: missing permission transaction.view for collection %', p_collection_id using errcode = '42501';
  end if;
  if v_c.schedule <> 'recurring' then
    raise exception 'NOT_RECURRING: this collection has no periods' using errcode = 'P0001';
  end if;
  return v_c;
end;
$$;
revoke all on function app.assert_recurring_reader(uuid) from public, anon, authenticated;

-- Every period: the opened ones, then up to three still to come.
create or replace function app.recurring_period_overview(p_collection_id uuid)
returns table (
  cycle_key        text,
  label            text,
  period_start     date,
  period_end       date,
  due_on           date,
  overdue_after    date,
  opened           boolean,
  phase            text,
  expected_count   integer,
  paid_count       integer,
  due_count        integer,
  overdue_count    integer,
  pending_count    integer,
  exempt_count     integer,
  expected_kobo    bigint,
  collected_kobo   bigint,
  outstanding_kobo bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_c     public.collections%rowtype;
  v_r     public.collection_recurrences%rowtype;
  v_today date := (now() at time zone 'Africa/Lagos')::date;
  v_next  record;
  v_i     integer;
  v_start date;
  v_end   date;
begin
  v_c := app.assert_recurring_reader(p_collection_id);
  select * into v_r from public.collection_recurrences r where r.collection_id = p_collection_id;

  return query
  with st as (select * from app.recurring_obligation_states(p_collection_id)),
  agg as (
    select st.cycle_key as k,
           count(*) filter (where st.state not in ('exempt', 'waived'))::integer as expected_n,
           count(*) filter (where st.state = 'paid')::integer as paid_n,
           count(*) filter (where st.state in ('due', 'not_yet_due'))::integer as due_n,
           count(*) filter (where st.state = 'overdue')::integer as overdue_n,
           count(*) filter (where st.state in ('processing', 'review'))::integer as pending_n,
           count(*) filter (where st.state in ('exempt', 'waived'))::integer as exempt_n,
           coalesce(sum(st.payable_kobo) filter (where st.state not in ('exempt', 'waived')), 0)::bigint as expected_k,
           coalesce(sum(st.payable_kobo) filter (where st.state in ('due', 'not_yet_due', 'overdue', 'processing', 'review')), 0)::bigint as outstanding_k
    from st group by st.cycle_key
  ),
  money as (
    select c.cycle_key as k, sum(c.contribution_kobo)::bigint as collected
    from public.contributions c
    where c.collection_id = p_collection_id and c.status = 'applied' and c.cycle_key is not null
    group by c.cycle_key
  )
  select cy.cycle_key,
         app.recurring_period_label(v_r.frequency, v_r.interval_count, cy.period_start, cy.period_end),
         cy.period_start, cy.period_end, cy.due_on, cy.due_on + cy.grace_days, true,
         case when v_today > cy.period_end then 'previous'
              when v_today < cy.period_start then 'upcoming'
              else 'current' end,
         coalesce(a.expected_n, 0), coalesce(a.paid_n, 0), coalesce(a.due_n, 0), coalesce(a.overdue_n, 0),
         coalesce(a.pending_n, 0), coalesce(a.exempt_n, 0),
         coalesce(a.expected_k, 0), coalesce(m.collected, 0), coalesce(a.outstanding_k, 0)
  from public.collection_cycles cy
  left join agg a on a.k = cy.cycle_key
  left join money m on m.k = cy.cycle_key
  where cy.collection_id = p_collection_id
  order by cy.period_start;

  -- Upcoming periods not opened yet: computed, nothing stored.
  select * into v_next from app.recurring_next_period(p_collection_id);
  if v_next.period_start is null then
    return;
  end if;
  for v_i in 0..2 loop
    v_start := case when v_i = 0 then v_next.period_start
                    else app.recurring_period_start(v_r.frequency, v_r.interval_count, v_r.starts_on, v_next.period_index + v_i) end;
    v_end := case when v_i = 0 then v_next.period_end
                  else app.recurring_period_start(v_r.frequency, v_r.interval_count, v_r.starts_on, v_next.period_index + v_i + 1) - 1 end;
    exit when (v_r.period_count is not null and v_next.period_index + v_i >= v_r.period_count)
           or (v_r.ends_on is not null and v_start > v_r.ends_on);
    return query select
      app.recurring_period_key(v_r.frequency, v_start),
      app.recurring_period_label(v_r.frequency, v_r.interval_count, v_start, v_end),
      v_start, v_end, v_start + v_r.due_after_days, v_start + v_r.due_after_days + v_r.grace_days, false,
      case when v_today >= v_start then 'current' else 'upcoming' end,
      0, 0, 0, 0, 0, 0, 0::bigint, 0::bigint, 0::bigint;
  end loop;
end;
$$;

-- Who owes what for one period, with each member's standing across the plan.
create or replace function app.recurring_period_roster(
  p_collection_id uuid,
  p_cycle_key     text,
  p_filter        text default 'all',
  p_search        text default null,
  p_limit         integer default 50,
  p_offset        integer default 0
)
returns table (
  member_id           uuid,
  full_name           text,
  member_code         text,
  obligation_id       uuid,
  expected_kobo       bigint,
  paid_kobo           bigint,
  state               text,
  paid_at             timestamptz,
  last_attempt_failed boolean,
  missed_count        integer,
  outstanding_count   integer,
  outstanding_kobo    bigint,
  last_reminded_at    timestamptz,
  can_remind          boolean,
  blocked_reason      text,
  total_count         bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_c       public.collections%rowtype;
  v_pattern text;
begin
  v_c := app.assert_recurring_reader(p_collection_id);
  if p_filter not in ('all', 'paid', 'unpaid', 'overdue', 'pending', 'exempt', 'missed_2') then
    raise exception 'INVALID_FILTER: all, paid, unpaid, overdue, pending, exempt or missed_2' using errcode = '22023';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 200 or p_offset is null or p_offset < 0 then
    raise exception 'INVALID_PAGE: limit 1..200, offset ≥ 0' using errcode = '22023';
  end if;

  v_pattern := case when nullif(btrim(p_search), '') is null then null
                    else '%' || replace(replace(replace(lower(btrim(p_search)), '\', '\\'), '%', '\%'), '_', '\_') || '%' end;

  return query
  with st as (select * from app.recurring_obligation_states(p_collection_id)),
  standing as (
    select st.member_id as s_member,
           count(*) filter (where st.state = 'overdue')::integer as missed,
           count(*) filter (where st.state in ('due', 'overdue'))::integer as owing_n,
           coalesce(sum(st.payable_kobo) filter (where st.state in ('due', 'overdue')), 0)::bigint as owing_k
    from st group by st.member_id
  ),
  contact as (select * from app.payment_reminder_member_state(p_collection_id)),
  rows as (
    select st.*, m.full_name as r_name, m.member_code as r_code,
           coalesce(s.missed, 0) as r_missed, coalesce(s.owing_n, 0) as r_owing_n, coalesce(s.owing_k, 0) as r_owing_k,
           ct.last_reminded_at as r_reminded,
           case
             when s.owing_n is null or s.owing_n = 0 then 'nothing_owed'
             when ct.member_id is null then 'member_unavailable'
             when ct.user_id is null and not (ct.email_usable and not ct.email_opted_out)
               then case when ct.email_opted_out then 'opted_out' else 'no_contact' end
             when ct.last_reminded_at is not null and ct.last_reminded_at > now() - interval '24 hours' then 'cooldown'
             else null
           end as r_blocked
    from st
    join public.members m on m.id = st.member_id
    left join standing s on s.s_member = st.member_id
    left join contact ct on ct.member_id = st.member_id
    where st.cycle_key = p_cycle_key
  ),
  f as (
    select r.*, count(*) over () as total
    from rows r
    where (p_filter = 'all'
           or (p_filter = 'paid' and r.state = 'paid')
           or (p_filter = 'unpaid' and r.state in ('due', 'overdue', 'not_yet_due', 'processing', 'review'))
           or (p_filter = 'overdue' and r.state = 'overdue')
           or (p_filter = 'pending' and r.state in ('processing', 'review'))
           or (p_filter = 'exempt' and r.state in ('exempt', 'waived'))
           or (p_filter = 'missed_2' and r.r_missed >= 2))
      and (v_pattern is null
           or lower(r.r_name) like v_pattern escape '\'
           or lower(coalesce(r.r_code, '')) like v_pattern escape '\')
  )
  select f.member_id, f.r_name, f.r_code, f.obligation_id, f.payable_kobo, f.paid_kobo, f.state, f.paid_at,
         f.last_attempt_failed, f.r_missed, f.r_owing_n, f.r_owing_k, f.r_reminded,
         f.r_blocked is null, f.r_blocked, f.total
  from f
  order by case f.state when 'overdue' then 0 when 'due' then 1 when 'review' then 2 when 'processing' then 3
                        when 'not_yet_due' then 4 when 'paid' then 5 else 6 end,
           f.r_name, f.member_id
  limit p_limit offset p_offset;
end;
$$;

-- One member across every opened period.
create or replace function app.recurring_member_history(p_collection_id uuid, p_member_id uuid)
returns table (
  cycle_key         text,
  label             text,
  period_start      date,
  period_end        date,
  due_on            date,
  overdue_after     date,
  included          boolean,
  expected_kobo     bigint,
  paid_kobo         bigint,
  state             text,
  paid_at           timestamptz,
  payment_reference text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_c public.collections%rowtype;
  v_r public.collection_recurrences%rowtype;
begin
  v_c := app.assert_recurring_reader(p_collection_id);
  select * into v_r from public.collection_recurrences r where r.collection_id = p_collection_id;

  return query
  with st as (select * from app.recurring_obligation_states(p_collection_id) s where s.member_id = p_member_id)
  select cy.cycle_key,
         app.recurring_period_label(v_r.frequency, v_r.interval_count, cy.period_start, cy.period_end),
         cy.period_start, cy.period_end, cy.due_on, cy.due_on + cy.grace_days,
         st.obligation_id is not null,
         coalesce(st.payable_kobo, 0), coalesce(st.paid_kobo, 0),
         coalesce(st.state, 'not_included'), st.paid_at,
         (select a.reference
            from public.contributions c
            join public.payment_attempts a on a.id = c.attempt_id
           where c.obligation_id = st.obligation_id and c.status = 'applied'
           order by c.captured_at desc limit 1)
  from public.collection_cycles cy
  left join st on st.cycle_key = cy.cycle_key
  where cy.collection_id = p_collection_id
  order by cy.period_start;
end;
$$;

revoke all on function app.recurring_period_overview(uuid) from public;
revoke all on function app.recurring_period_roster(uuid, text, text, text, integer, integer) from public;
revoke all on function app.recurring_member_history(uuid, uuid) from public;
grant execute on function app.recurring_period_overview(uuid) to authenticated;
grant execute on function app.recurring_period_roster(uuid, text, text, text, integer, integer) to authenticated;
grant execute on function app.recurring_member_history(uuid, uuid) to authenticated;


-- ── 5. Reminders ─────────────────────────────────────────────────────────────

-- Same columns as app.payment_reminder_member_state, judged per period:
-- "paid" = nothing due or overdue (for p_cycle_key when given). Members are
-- the audience who have at least one obligation on this plan.
create or replace function app.recurring_reminder_member_state(p_collection_id uuid, p_cycle_key text)
returns table (
  member_id        uuid,
  user_id          uuid,
  full_name        text,
  member_code      text,
  paid             boolean,
  payment_count    integer,
  exempt           boolean,
  last_reminded_at timestamptz,
  reminder_count   integer,
  email_usable     boolean,
  email_opted_out  boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with st as (select * from app.recurring_obligation_states(p_collection_id)),
  per as (
    select st.member_id as p_member,
           bool_or(st.state in ('due', 'overdue') and (p_cycle_key is null or st.cycle_key = p_cycle_key)) as owing,
           count(*) filter (where st.state = 'paid')::integer as n_paid
    from st group by st.member_id
  ),
  rem as (
    select r.member_id, max(r.created_at) as last_at, count(*)::integer as n
    from public.payment_reminders r
    where r.collection_id = p_collection_id
    group by r.member_id
  )
  select
    m.id, m.user_id, m.full_name, m.member_code,
    not per.owing, per.n_paid, false,
    r.last_at, coalesce(r.n, 0),
    case when m.user_id is not null
         then exists (select 1 from auth.users u where u.id = m.user_id and u.email_confirmed_at is not null
                      and app.email_address_usable(u.email::text))
         else m.email is not null and app.email_address_usable(m.email::text) end,
    app.member_communication_opted_out(m.id, 'payment', 'email')
      or coalesce((select np.email_enabled is false or np.reminders_enabled is false
                   from public.notification_preferences np
                   where np.member_id = m.id and np.community_id = m.community_id), false)
  from per
  join public.members m on m.id = per.p_member
  join app.resolve_collection_audience(p_collection_id) a on a.member_id = m.id
  left join rem r on r.member_id = m.id;
$$;
revoke all on function app.recurring_reminder_member_state(uuid, text) from public, anon, authenticated;

create or replace function app.send_recurring_payment_reminders(
  p_collection_id   uuid,
  p_member_ids      uuid[],
  p_cycle_key       text,
  p_idempotency_key text
)
returns table (
  batch_id            uuid,
  sent_count          integer,
  skipped_paid        integer,
  skipped_cooldown    integer,
  skipped_ineligible  integer,
  skipped_unreachable integer,
  reused              boolean
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid      uuid := auth.uid();
  v_c        public.collections%rowtype;
  v_existing public.payment_reminder_batches%rowtype;
  v_ids      uuid[];
  v_send     uuid[];
  v_paid     integer;
  v_cool     integer;
  v_inel     integer;
  v_unreach  integer;
  v_batch    uuid;
  v_audit    uuid;
begin
  select * into v_c from public.collections c where c.id = p_collection_id;
  if v_c.id is null then
    raise exception 'NOT_FOUND: collection % does not exist', p_collection_id using errcode = 'P0002';
  end if;
  if v_uid is null or not app.has_permission_for_collection(p_collection_id, 'reminder.send') then
    raise exception 'FORBIDDEN: missing permission reminder.send for collection %', p_collection_id using errcode = '42501';
  end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 120 then
    raise exception 'INVALID_IDEMPOTENCY_KEY: 8 to 120 characters' using errcode = '22023';
  end if;

  select * into v_existing from public.payment_reminder_batches b
  where b.collection_id = p_collection_id and b.sent_by = v_uid and b.idempotency_key = p_idempotency_key;
  if v_existing.id is not null then
    return query select v_existing.id, v_existing.member_count, 0, 0, 0, 0, true;
    return;
  end if;

  if v_c.schedule <> 'recurring' then
    raise exception 'NOT_RECURRING: use the one-time reminder for this collection' using errcode = 'P0001';
  end if;
  if v_c.audience_mode = 'public' then
    raise exception 'REMINDERS_NOT_SUPPORTED: an open-link collection has no member list to remind' using errcode = 'P0001';
  end if;
  if v_c.status <> 'active' then
    raise exception 'COLLECTION_NOT_ACTIVE: reminders can only be sent while the collection is taking payments'
      using errcode = 'P0001';
  end if;
  if p_cycle_key is not null and not exists (
    select 1 from public.collection_cycles cy where cy.collection_id = p_collection_id and cy.cycle_key = p_cycle_key
  ) then
    raise exception 'NOT_FOUND: this collection has no open period called %', p_cycle_key using errcode = 'P0002';
  end if;

  select array_agg(distinct x) into v_ids from unnest(p_member_ids) x where x is not null;
  if v_ids is null or cardinality(v_ids) = 0 then
    raise exception 'NO_MEMBERS: choose at least one member' using errcode = '22023';
  end if;
  if cardinality(v_ids) > 500 then
    raise exception 'TOO_MANY_MEMBERS: at most 500 members per send' using errcode = '22023';
  end if;

  -- Two clicks (or two officers) cannot both pass the cooldown.
  perform pg_advisory_xact_lock(hashtextextended('payment_reminders:' || p_collection_id::text, 0));

  -- Re-checked now against the latest payment records: anyone with nothing
  -- due or overdue (for this period, when one is named) is skipped as paid.
  with st as (select * from app.recurring_reminder_member_state(p_collection_id, p_cycle_key)),
  classified as (
    select ch.id as x_member_id, case
      when st.member_id is null or st.exempt then 'ineligible'
      when st.paid then 'paid'
      when st.user_id is null and not (st.email_usable and not st.email_opted_out) then 'unreachable'
      when st.last_reminded_at is not null and st.last_reminded_at > now() - interval '24 hours' then 'cooldown'
      else 'send' end as verdict
    from unnest(v_ids) ch(id)
    left join st on st.member_id = ch.id
  )
  select array_agg(x_member_id) filter (where verdict = 'send'),
         (count(*) filter (where verdict = 'paid'))::integer,
         (count(*) filter (where verdict = 'cooldown'))::integer,
         (count(*) filter (where verdict = 'ineligible'))::integer,
         (count(*) filter (where verdict = 'unreachable'))::integer
    into v_send, v_paid, v_cool, v_inel, v_unreach
  from classified;

  if v_send is null or cardinality(v_send) = 0 then
    return query select null::uuid, 0, v_paid, v_cool, v_inel, v_unreach, false;
    return;
  end if;

  insert into public.payment_reminder_batches (community_id, collection_id, sent_by, idempotency_key, member_count, cycle_key)
  values (v_c.community_id, p_collection_id, v_uid, p_idempotency_key, cardinality(v_send), p_cycle_key)
  returning id into v_batch;

  insert into public.payment_reminders (batch_id, community_id, collection_id, member_id, sent_by)
  select v_batch, v_c.community_id, p_collection_id, x, v_uid from unnest(v_send) x;

  v_audit := app.write_audit_log(
    v_c.community_id, 'officer', v_uid, 'collection.remind_unpaid', 'collection', p_collection_id, null,
    jsonb_build_object('reminder_batch_id', v_batch, 'member_count', cardinality(v_send), 'cycle_key', p_cycle_key));

  update public.payment_reminder_batches set audit_log_id = v_audit where id = v_batch;

  return query select v_batch, cardinality(v_send), v_paid, v_cool, v_inel, v_unreach, false;
end;
$$;
revoke all on function app.send_recurring_payment_reminders(uuid, uuid[], text, text) from public;
grant execute on function app.send_recurring_payment_reminders(uuid, uuid[], text, text) to authenticated;

comment on function app.send_recurring_payment_reminders(uuid, uuid[], text, text) is
  'reminder.send: remind chosen members of an active recurring collection about what they owe. Re-checks each member against the latest payment records: skips anyone with nothing due or overdue (for p_cycle_key when given), anyone outside the audience, unreachable, or reminded in the last 24 hours. Same batch tables and collection.remind_unpaid pipeline as one-time reminders. Idempotent per (collection, sender, key).';

-- Worker, at send time: what this delivery's member owes now. Null for a
-- one-time collection. {"recurring": true, "count": 0} when nothing is owed
-- any more (or the batch's period has been paid) — the worker then does not
-- send. Amounts in integer kobo; dates as Lagos calendar dates.
create or replace function app.reminder_delivery_outstanding(p_delivery_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid;
  v_b      public.payment_reminder_batches%rowtype;
  v_c      public.collections%rowtype;
  v_r      public.collection_recurrences%rowtype;
  v_out    jsonb;
begin
  if coalesce(nullif(current_setting('role', true), ''), 'none') in ('anon', 'authenticated') then
    raise exception 'FORBIDDEN: reminder content is read by the worker only' using errcode = '42501';
  end if;

  select d.recipient_member_id into v_member
  from public.notification_deliveries d where d.id = p_delivery_id;

  select b.* into v_b
  from public.notification_deliveries d
  join public.notification_events e on e.id = d.notification_event_id
  join public.payment_reminder_batches b on e.event_key = 'collection.remind_unpaid:' || b.audit_log_id::text
  where d.id = p_delivery_id;

  if v_b.id is null or v_member is null then
    return null;
  end if;
  select * into v_c from public.collections c where c.id = v_b.collection_id;
  if v_c.schedule <> 'recurring' then
    return null;
  end if;
  select * into v_r from public.collection_recurrences r where r.collection_id = v_c.id;

  if v_b.cycle_key is not null and not exists (
    select 1 from app.recurring_obligation_states(v_c.id) s
    where s.member_id = v_member and s.cycle_key = v_b.cycle_key and s.state in ('due', 'overdue')
  ) then
    return jsonb_build_object('recurring', true, 'count', 0, 'total_kobo', 0, 'periods', '[]'::jsonb);
  end if;

  select jsonb_build_object(
           'recurring', true,
           'count', count(*),
           'total_kobo', coalesce(sum(s.payable_kobo), 0),
           'periods', coalesce(jsonb_agg(jsonb_build_object(
               'label', app.recurring_period_label(v_r.frequency, v_r.interval_count, s.period_start, s.period_end),
               'amount_kobo', s.payable_kobo,
               'due_on', s.due_on,
               'overdue', s.state = 'overdue') order by s.period_start), '[]'::jsonb))
    into v_out
  from app.recurring_obligation_states(v_c.id) s
  where s.member_id = v_member and s.state in ('due', 'overdue');

  return v_out;
end;
$$;
revoke all on function app.reminder_delivery_outstanding(uuid) from public, anon, authenticated;


-- ── 6. Changing a plan: future periods only ─────────────────────────────────

create or replace function app.update_recurring_plan(
  p_collection_id  uuid,
  p_amount_kobo    bigint,    -- published fixed plans only; null = unchanged
  p_due_after_days smallint,
  p_grace_days     smallint,
  p_ends_on        date,
  p_period_count   smallint
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c        public.collections%rowtype;
  v_r        public.collection_recurrences%rowtype;
  v_opened   integer;
  v_last     date;
  v_shortest integer;
  v_before   jsonb;
begin
  select * into v_c from public.collections where id = p_collection_id for update;
  if v_c.id is null then
    raise exception 'NOT_FOUND: collection % does not exist', p_collection_id using errcode = 'P0002';
  end if;
  perform app.require_permission(v_c.community_id,
    case when v_c.status = 'draft' then 'collection.draft' else 'collection.publish' end);

  if v_c.schedule <> 'recurring' then
    raise exception 'NOT_RECURRING: this collection does not repeat' using errcode = 'P0001';
  end if;
  if v_c.status in ('closed', 'archived', 'suspended') then
    raise exception 'COLLECTION_NOT_EDITABLE: a % collection cannot be edited', v_c.status using errcode = 'P0001';
  end if;

  select * into v_r from public.collection_recurrences where collection_id = p_collection_id for update;
  if v_r.collection_id is null then
    raise exception 'SCHEDULE_MISSING: say how often it repeats first' using errcode = 'P0001';
  end if;

  v_shortest := case v_r.frequency when 'weekly' then 7 * v_r.interval_count
                                   when 'monthly' then 28 * v_r.interval_count
                                   when 'quarterly' then 84 * v_r.interval_count
                                   else 365 * v_r.interval_count end;
  if p_due_after_days is null or p_due_after_days < 0 or p_due_after_days >= v_shortest then
    raise exception 'INVALID_DUE_DATE: the due date must fall inside the period (0 to % days after it starts)', v_shortest - 1
      using errcode = 'P0001';
  end if;
  if p_grace_days is null or p_grace_days not between 0 and 60 then
    raise exception 'INVALID_GRACE: grace is 0 to 60 days' using errcode = 'P0001';
  end if;
  if p_ends_on is not null and p_period_count is not null then
    raise exception 'INVALID_END: choose an end date or a number of payments, not both' using errcode = 'P0001';
  end if;
  if p_period_count is not null and p_period_count not between 1 and 520 then
    raise exception 'INVALID_END: 1 to 520 payments' using errcode = 'P0001';
  end if;
  if p_ends_on is not null and p_ends_on < v_r.starts_on then
    raise exception 'INVALID_END: the end date is before the first period starts' using errcode = 'P0001';
  end if;

  select count(*)::integer, max(period_start) into v_opened, v_last
  from public.collection_cycles where collection_id = p_collection_id;
  if p_period_count is not null and p_period_count < v_opened then
    raise exception 'INVALID_END: % periods are already open; the plan cannot be shorter than that', v_opened
      using errcode = 'P0001';
  end if;
  if p_ends_on is not null and v_last is not null and p_ends_on < v_last then
    raise exception 'INVALID_END: a period starting % is already open; end on or after that date', v_last
      using errcode = 'P0001';
  end if;

  if p_amount_kobo is not null and p_amount_kobo is distinct from v_c.fixed_amount_kobo then
    if v_c.status = 'draft' then
      raise exception 'USE_DRAFT_EDIT: set a draft''s amount with the collection details' using errcode = 'P0001';
    end if;
    if v_c.amount_model <> 'fixed' or p_amount_kobo <= 0 then
      raise exception 'INVALID_AMOUNT: a positive amount is required' using errcode = 'P0001';
    end if;
  end if;

  v_before := jsonb_build_object('amount_kobo', v_c.fixed_amount_kobo, 'due_after_days', v_r.due_after_days,
                                 'grace_days', v_r.grace_days, 'ends_on', v_r.ends_on, 'period_count', v_r.period_count);

  update public.collection_recurrences
     set due_after_days = p_due_after_days, grace_days = p_grace_days,
         ends_on = p_ends_on, period_count = p_period_count
   where collection_id = p_collection_id;

  -- Opened periods keep their obligations (amount snapshotted per row) and
  -- their due_on / grace_days (snapshotted per cycle). Only periods opened
  -- from now on read the new values.
  if p_amount_kobo is not null and p_amount_kobo is distinct from v_c.fixed_amount_kobo then
    update public.collections set fixed_amount_kobo = p_amount_kobo where id = p_collection_id;
  end if;

  perform app.write_audit_log(
    v_c.community_id, 'officer', auth.uid(), 'collection.update_recurring_plan', 'collection', p_collection_id,
    v_before,
    jsonb_build_object('amount_kobo', coalesce(p_amount_kobo, v_c.fixed_amount_kobo), 'due_after_days', p_due_after_days,
                       'grace_days', p_grace_days, 'ends_on', p_ends_on, 'period_count', p_period_count,
                       'applies_from_period', v_opened));
end;
$$;
revoke all on function app.update_recurring_plan(uuid, bigint, smallint, smallint, date, smallint) from public;
grant execute on function app.update_recurring_plan(uuid, bigint, smallint, smallint, date, smallint) to authenticated;

comment on function app.update_recurring_plan(uuid, bigint, smallint, smallint, date, smallint) is
  'Recurring plan terms: due day, grace, end (date or number of payments) and, once published, the amount. collection.draft on a draft, collection.publish after. Applies to periods not opened yet only — opened periods and their obligations never change. Frequency and start stay locked after publish (app.set_collection_recurrence).';


-- ── 7. The member's own periods on the public page ──────────────────────────

-- Same gate as app.get_collection_member_context: rows only once the
-- collection accepts identification and the member is still in its audience.
create or replace function app.get_member_payable_periods(p_collection_id uuid, p_member_id uuid)
returns table (
  obligation_id        uuid,
  cycle_key            text,
  label                text,
  period_start         date,
  period_end           date,
  due_on               date,
  overdue_after        date,
  expected_amount_kobo bigint,
  waived_amount_kobo   bigint,
  state                text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_r public.collection_recurrences%rowtype;
begin
  if not app.collection_accepts_identification(p_collection_id) then
    return;
  end if;
  if not exists (select 1 from app.resolve_collection_audience(p_collection_id) a where a.member_id = p_member_id) then
    return;
  end if;
  select * into v_r from public.collection_recurrences r where r.collection_id = p_collection_id;
  if v_r.collection_id is null then
    return;
  end if;

  return query
  select s.obligation_id, s.cycle_key,
         app.recurring_period_label(v_r.frequency, v_r.interval_count, s.period_start, s.period_end),
         s.period_start, s.period_end, s.due_on, s.overdue_after,
         o.expected_amount_kobo::bigint, o.waived_amount_kobo::bigint, s.state
  from app.recurring_obligation_states(p_collection_id) s
  join public.obligations o on o.id = s.obligation_id
  join public.collection_cycles cy on cy.collection_id = p_collection_id and cy.cycle_key = s.cycle_key
  where s.member_id = p_member_id and cy.closed_at is null
  order by s.period_start;
end;
$$;
revoke all on function app.get_member_payable_periods(uuid, uuid) from public;
grant execute on function app.get_member_payable_periods(uuid, uuid) to anon, authenticated;

comment on function app.get_member_payable_periods(uuid, uuid) is
  'The identified member''s own periods on a recurring collection (open periods only), each with its derived state. Same gate and exposure as app.get_collection_member_context. Paying a period is still decided by app.create_payment_attempt.';


-- ── 8. Checkout: the member may pay a period they choose ────────────────────

drop function app.create_payment_attempt(
  uuid, text, text, text, uuid, text, text, text, jsonb, text[], jsonb, bigint,
  bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, public.fee_mode, text, text
);

create function app.create_payment_attempt(
  p_collection_id               uuid,
  p_checkout_key                text,
  p_reference                   text,
  p_provider                    text,
  p_member_id                   uuid,
  p_contributor_name            text,
  p_contributor_email           text,
  p_contributor_phone           text,
  p_answers                     jsonb,
  p_attendee_names              text[],
  p_lines                       jsonb,      -- [{"tier_id": uuid, "quantity": n}] or [{"item_id": …}]; null otherwise
  p_open_amount_kobo            bigint,     -- open_amount only
  p_contribution_kobo           bigint,
  p_platform_fee_kobo           bigint,
  p_gateway_fee_kobo            bigint,
  p_vat_kobo                    bigint,
  p_total_fees_kobo             bigint,
  p_total_payable_kobo          bigint,
  p_net_kobo                    bigint,
  p_provider_cost_estimate_kobo bigint,
  p_fee_bearer                  public.fee_mode,
  p_fee_schedule_version        text,
  p_access_token                text default null, -- M10: the raw membership-pass token, from the server's httpOnly cookie only
  p_cycle_key                   text default null  -- recurring only: the period this pays; null = the newest open period
)
returns table (
  attempt_id            uuid,
  reference             text,
  status                public.payment_attempt_status,
  amount_kobo           bigint,
  provider_access_code  text,
  reused                boolean
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_now          timestamptz := now();
  v_collection   public.collections%rowtype;
  v_community_ok boolean;
  v_limits       public.payment_limits;
  v_member       record;
  v_obligation   public.obligations%rowtype;
  v_base         bigint := 0;
  v_line         jsonb;
  v_line_no      integer := 0;
  v_tier         public.collection_tiers%rowtype;
  v_item         public.collection_items%rowtype;
  v_qty          integer;
  v_remaining    integer;
  v_units        integer := 0;
  v_seen         uuid[] := '{}';
  v_target_ids   uuid[] := '{}';
  v_lines        jsonb := '[]'::jsonb;
  v_raised       bigint;
  v_intent_id    uuid;
  v_attempt      public.payment_attempts%rowtype;
  v_attendees    text[] := coalesce(p_attendee_names, '{}');
  v_member_id    uuid;   -- M10: the member as resolved from the pass here; the only member id written below
begin
  perform app.assert_payment_operator_session();

  -- ── The collection, read under a share lock so its status cannot change
  --    underneath this transaction.
  select * into v_collection from public.collections where id = p_collection_id for share;
  if not found then
    raise exception 'COLLECTION_NOT_FOUND: %', p_collection_id using errcode = 'P0001';
  end if;

  select exists (select 1 from public.communities c where c.id = v_collection.community_id and c.status = 'active')
    into v_community_ok;
  if not v_community_ok or v_collection.visibility not in ('public', 'unlisted') then
    raise exception 'COLLECTION_NOT_FOUND: %', p_collection_id using errcode = 'P0001';
  end if;
  if v_collection.status <> 'active' then
    raise exception 'COLLECTION_NOT_ACTIVE: collection % is %', p_collection_id, v_collection.status using errcode = 'P0001';
  end if;
  -- F5 / D-23: a collection imported from the previous system finishes there.
  -- No collection takes money in both systems.
  if v_collection.is_imported then
    raise exception 'COLLECTION_IMPORTED: collection % was imported from the previous system and takes no payments here',
      p_collection_id using errcode = 'P0001';
  end if;

  case app.collection_window_state(v_collection.starts_at, v_collection.deadline_at, v_now)
    when 'not_yet_open' then
      raise exception 'COLLECTION_NOT_YET_OPEN: contributions open on %',
        (v_collection.starts_at at time zone 'Africa/Lagos')::date using errcode = 'P0001';
    when 'closed' then
      raise exception 'COLLECTION_WINDOW_CLOSED: contributions closed at the end of %',
        (v_collection.deadline_at at time zone 'Africa/Lagos')::date using errcode = 'P0001';
    else null;
  end case;

  if v_collection.close_when_target_reached then
    select coalesce(sum(c.contribution_kobo), 0) into v_raised
    from public.contributions c where c.collection_id = p_collection_id and c.status = 'applied';
    if v_raised >= v_collection.target_amount_kobo then
      raise exception 'TARGET_REACHED: this fundraiser has reached its goal' using errcode = 'P0001';
    end if;
  end if;

  -- Partial payments are DEFERRED (D-19): whatever payment_plan says, the
  -- amount below is always the full amount owed, and nothing here ever writes
  -- in_installments.

  -- ── Who is paying. A managed collection names its members. The id came
  --    from the server's signed contributor-session cookie and is re-checked
  --    here, now. M10: the membership pass (p_access_token) is then resolved
  --    independently and must name the same member; only that pass-resolved
  --    id is written below.
  if v_collection.audience_mode <> 'public' then
    if p_member_id is null then
      raise exception 'MEMBER_REQUIRED: this collection asks named members' using errcode = 'P0001';
    end if;

    -- M10: serialise with suspend / revoke / rotate / archive / merge. Each of
    -- them locks or updates this member row before it revokes grants or
    -- changes status, so taking the member row first keeps one lock order
    -- (members, then grants) and cannot deadlock against them. A change that
    -- commits first is seen by every check below (READ COMMITTED: each
    -- statement takes a new snapshot); a later one waits for this transaction.
    perform 1 from public.members where id = p_member_id for share;

    select * into v_member from app.get_collection_member_context(p_collection_id, p_member_id) limit 1;
    if v_member.member_id is null then
      raise exception 'MEMBER_NOT_ELIGIBLE: member cannot contribute to this collection' using errcode = 'P0001';
    end if;

    -- M10: the pass, resolved here and not taken from the confirm step, the
    -- cookie or the caller. The resolver re-checks expiry, grant revocation,
    -- the membership ID still live, good standing, audience, and collection and
    -- community active, for this collection only. No ids or token in messages.
    v_member_id := app.resolve_membership_access_grant(p_collection_id, p_access_token);
    if v_member_id is null then
      raise exception 'MEMBER_PROOF_EXPIRED: no live membership pass for this collection' using errcode = 'P0001';
    end if;
    if v_member_id is distinct from p_member_id then
      raise exception 'MEMBER_PROOF_MISMATCH: the membership pass and the contributor session name different members'
        using errcode = 'P0001';
    end if;

    if v_member.obligation_id is not null then
      select * into v_obligation from public.obligations where id = v_member.obligation_id;
    end if;
  elsif p_member_id is not null or p_access_token is not null then
    raise exception 'MEMBER_NOT_EXPECTED: an open collection does not identify members' using errcode = 'P0001';
  end if;

  -- Recurring: the member chooses which of their own periods this pays
  -- (owner decision 2026-12-01). The period must be open (not closed), the
  -- obligation must be this pass-resolved member's, and it is re-judged
  -- below exactly like the default one (paid, exempt, cancelled, waived).
  -- Nothing is applied to any other period.
  if p_cycle_key is not null then
    if v_collection.schedule <> 'recurring' then
      raise exception 'NOT_RECURRING: this collection has no periods' using errcode = 'P0001';
    end if;
    v_obligation := null;
    select o.* into v_obligation
    from public.obligations o
    join public.collection_cycles cy on cy.collection_id = o.collection_id and cy.cycle_key = o.cycle_key
    where o.collection_id = p_collection_id
      and o.member_id = v_member_id
      and o.cycle_key = p_cycle_key
      and o.status <> 'cancelled'
      and cy.closed_at is null;
    if v_obligation.id is null then
      raise exception 'PERIOD_NOT_OWED: there is nothing to pay for that period' using errcode = 'P0001';
    end if;
  end if;

  if v_collection.schedule = 'recurring' and v_obligation.id is null then
    raise exception 'NOTHING_OWED: there is no open period to pay for' using errcode = 'P0001';
  end if;

  -- ── The base amount, re-derived from rows. The server's figure is only
  --    compared against this, never used in its place.
  if v_collection.amount_model in ('tiers', 'items') then
    if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
      raise exception 'LINES_REQUIRED: choose at least one option' using errcode = 'P0001';
    end if;
    if jsonb_array_length(p_lines) > 50 then
      raise exception 'TOO_MANY_LINES: at most 50 lines in one order' using errcode = 'P0001';
    end if;
  elsif p_lines is not null and jsonb_typeof(p_lines) = 'array' and jsonb_array_length(p_lines) > 0 then
    raise exception 'LINES_NOT_EXPECTED: this collection does not sell options or items' using errcode = 'P0001';
  end if;

  if v_collection.amount_model = 'open_amount' then
    if p_open_amount_kobo is null or p_open_amount_kobo <= 0 then
      raise exception 'AMOUNT_REQUIRED: enter an amount' using errcode = 'P0001';
    end if;
    if v_collection.min_amount_kobo is not null and p_open_amount_kobo < v_collection.min_amount_kobo then
      raise exception 'AMOUNT_BELOW_MINIMUM: the minimum is % kobo', v_collection.min_amount_kobo using errcode = 'P0001';
    end if;
    if v_collection.max_amount_kobo is not null and p_open_amount_kobo > v_collection.max_amount_kobo then
      raise exception 'AMOUNT_ABOVE_MAXIMUM: the maximum is % kobo', v_collection.max_amount_kobo using errcode = 'P0001';
    end if;
    v_base := p_open_amount_kobo;
  elsif p_open_amount_kobo is not null then
    raise exception 'AMOUNT_NOT_EXPECTED: this collection sets its own amount' using errcode = 'P0001';
  end if;

  if v_collection.amount_model in ('fixed', 'per_member') then
    if v_obligation.id is not null then
      if v_obligation.status = 'paid' then
        raise exception 'ALREADY_PAID: this has already been paid in full' using errcode = 'P0001';
      elsif v_obligation.status = 'exempt' then
        raise exception 'OBLIGATION_EXEMPT: there is nothing to pay' using errcode = 'P0001';
      elsif v_obligation.status = 'cancelled' then
        raise exception 'NOTHING_OWED: this is no longer being asked' using errcode = 'P0001';
      elsif v_obligation.status = 'in_installments' then
        raise exception 'INSTALLMENTS_NOT_SUPPORTED: partial payments are not available (D-19)' using errcode = 'P0001';
      end if;
      v_base := v_obligation.expected_amount_kobo - v_obligation.waived_amount_kobo;
      if v_base <= 0 then
        raise exception 'NOTHING_OWED: the balance has been fully waived' using errcode = 'P0001';
      end if;
    elsif v_collection.amount_model = 'per_member' then
      raise exception 'NOTHING_OWED: no amount has been set for you on this collection' using errcode = 'P0001';
    else
      if coalesce(v_collection.fixed_amount_kobo, 0) <= 0 then
        raise exception 'MISCONFIGURED: this collection has no contribution amount set' using errcode = 'P0001';
      end if;
      v_base := v_collection.fixed_amount_kobo;
    end if;
  end if;

  if v_collection.amount_model in ('tiers', 'items') then
    -- Collect ids first and lock their rows in id order, so two baskets that
    -- share tiers cannot deadlock against each other.
    for v_line in select * from jsonb_array_elements(p_lines) loop
      if v_collection.amount_model = 'tiers' then
        v_target_ids := v_target_ids || (v_line ->> 'tier_id')::uuid;
      else
        v_target_ids := v_target_ids || (v_line ->> 'item_id')::uuid;
      end if;
    end loop;
    if array_position(v_target_ids, null) is not null then
      raise exception 'LINE_INVALID: every line needs a % id',
        case when v_collection.amount_model = 'tiers' then 'tier' else 'item' end using errcode = 'P0001';
    end if;
    if v_collection.amount_model = 'tiers' then
      perform 1 from public.collection_tiers where id = any (v_target_ids) order by id for update;
    else
      perform 1 from public.collection_items where id = any (v_target_ids) order by id for update;
    end if;

    for v_line in select * from jsonb_array_elements(p_lines) loop
      v_line_no := v_line_no + 1;
      if coalesce(jsonb_typeof(v_line -> 'quantity'), 'missing') <> 'number'
         or coalesce(v_line ->> 'quantity', '') !~ '^[0-9]{1,4}$' then
        raise exception 'QUANTITY_INVALID: line % quantity must be a whole number', v_line_no using errcode = 'P0001';
      end if;
      v_qty := (v_line ->> 'quantity')::integer;
      if v_qty < 1 or v_qty > 1000 then
        raise exception 'QUANTITY_INVALID: line % quantity must be between 1 and 1000', v_line_no using errcode = 'P0001';
      end if;

      if v_collection.amount_model = 'tiers' then
        select * into v_tier from public.collection_tiers
        where id = (v_line ->> 'tier_id')::uuid and collection_id = p_collection_id;
        if not found or v_tier.hidden then
          raise exception 'TIER_NOT_AVAILABLE: line % names an option this collection does not offer', v_line_no
            using errcode = 'P0001';
        end if;
        if v_tier.id = any (v_seen) then
          raise exception 'DUPLICATE_LINE: an option appears twice' using errcode = 'P0001';
        end if;
        v_seen := v_seen || v_tier.id;
        if v_tier.per_order_limit is not null and v_qty > v_tier.per_order_limit then
          raise exception 'PER_ORDER_LIMIT: at most % of "%" in one order', v_tier.per_order_limit, v_tier.name
            using errcode = 'P0001';
        end if;
        v_remaining := app.stock_remaining(v_tier.id, null, null, v_now);
        if v_remaining is not null and v_qty > v_remaining then
          raise exception 'SOLD_OUT: only % of "%" left', greatest(v_remaining, 0), v_tier.name using errcode = 'P0001';
        end if;
        v_lines := v_lines || jsonb_build_object(
          'line_no', v_line_no, 'tier_id', v_tier.id, 'item_id', null, 'quantity', v_qty,
          'unit_price_kobo', v_tier.price_kobo, 'limited', v_tier.quantity_limit is not null);
        v_base := v_base + v_tier.price_kobo * v_qty;
      else
        select * into v_item from public.collection_items
        where id = (v_line ->> 'item_id')::uuid and collection_id = p_collection_id;
        if not found or v_item.hidden then
          raise exception 'ITEM_NOT_AVAILABLE: line % names an item this collection does not sell', v_line_no
            using errcode = 'P0001';
        end if;
        if v_item.id = any (v_seen) then
          raise exception 'DUPLICATE_LINE: an item appears twice' using errcode = 'P0001';
        end if;
        v_seen := v_seen || v_item.id;
        if v_item.max_per_order is not null and v_qty > v_item.max_per_order then
          raise exception 'PER_ORDER_LIMIT: at most % of "%" in one order', v_item.max_per_order, v_item.name
            using errcode = 'P0001';
        end if;
        v_remaining := app.stock_remaining(null, v_item.id, null, v_now);
        if v_remaining is not null and v_qty > v_remaining then
          raise exception 'SOLD_OUT: only % of "%" left', greatest(v_remaining, 0), v_item.name using errcode = 'P0001';
        end if;
        v_lines := v_lines || jsonb_build_object(
          'line_no', v_line_no, 'tier_id', null, 'item_id', v_item.id, 'quantity', v_qty,
          'unit_price_kobo', v_item.price_kobo, 'limited', v_item.quantity_available is not null);
        v_base := v_base + v_item.price_kobo * v_qty;
      end if;
      v_units := v_units + v_qty;
    end loop;
  end if;

  -- Attendee names: one per ticket unit, only when the event asks (§18).
  if v_collection.collect_attendee_details and v_collection.amount_model = 'tiers' then
    if coalesce(array_length(v_attendees, 1), 0) <> v_units
       or exists (select 1 from unnest(v_attendees) n where n is null or char_length(btrim(n)) not between 1 and 120) then
      raise exception 'ATTENDEE_COUNT_MISMATCH: % names needed, % given', v_units, coalesce(array_length(v_attendees, 1), 0)
        using errcode = 'P0001';
    end if;
  elsif coalesce(array_length(v_attendees, 1), 0) > 0 then
    raise exception 'ATTENDEES_NOT_EXPECTED: this collection does not collect attendee names' using errcode = 'P0001';
  end if;

  -- ── The impossible-state guard (legacy pricingService, kept): the server's
  --    belief must equal the database's, to the kobo.
  if p_contribution_kobo is distinct from v_base then
    raise exception 'AMOUNT_MISMATCH: expected % kobo, was asked for % kobo — the page is stale', v_base, p_contribution_kobo
      using errcode = 'P0001';
  end if;

  -- ── The frozen fee breakdown: right bearer, right schedule, consistent
  --    arithmetic. Rates are fees.ts's alone (D-12).
  if p_fee_bearer is distinct from v_collection.fee_mode then
    raise exception 'FEE_BEARER_MISMATCH: collection is %, breakdown says %', v_collection.fee_mode, p_fee_bearer
      using errcode = 'P0001';
  end if;
  if p_fee_schedule_version is distinct from app.current_fee_schedule_version() then
    raise exception 'FEE_SCHEDULE_NOT_CURRENT: % is not the schedule in force (%)', p_fee_schedule_version,
      app.current_fee_schedule_version() using errcode = 'P0001';
  end if;
  if p_platform_fee_kobo is null or p_gateway_fee_kobo is null or p_vat_kobo is null
     or p_total_fees_kobo is null or p_total_payable_kobo is null or p_net_kobo is null
     or p_provider_cost_estimate_kobo is null
     or p_platform_fee_kobo < 0 or p_gateway_fee_kobo < 0 or p_vat_kobo < 0 or p_provider_cost_estimate_kobo < 0
     or p_total_fees_kobo <> p_platform_fee_kobo + p_gateway_fee_kobo + p_vat_kobo
     or (p_fee_bearer = 'contributor_pays'
         and (p_total_payable_kobo <> v_base + p_total_fees_kobo or p_net_kobo <> v_base))
     or (p_fee_bearer = 'community_absorbs'
         and (p_total_payable_kobo <> v_base or p_net_kobo <> v_base - p_total_fees_kobo or p_net_kobo < 0)) then
    raise exception 'FEE_BREAKDOWN_INVALID: the fee breakdown does not add up' using errcode = 'P0001';
  end if;

  v_limits := app.current_payment_limits();
  if v_limits.version is null then
    raise exception 'PAYMENT_LIMITS_MISSING: no payment limits are in force' using errcode = 'P0001';
  end if;
  if p_total_payable_kobo > v_limits.max_payment_kobo then
    raise exception 'PAYMENT_ABOVE_CEILING: % kobo exceeds the % kobo per-payment limit',
      p_total_payable_kobo, v_limits.max_payment_kobo using errcode = 'P0001';
  end if;

  -- Name, email and phone are all required (owner decision 2026-11-11). The
  -- table enforces it too; this gives the caller a code instead of a raw
  -- not-null violation.
  if nullif(btrim(p_contributor_name), '') is null
     or nullif(btrim(p_contributor_email), '') is null
     or nullif(btrim(p_contributor_phone), '') is null then
    raise exception 'CONTACT_REQUIRED: name, email address and phone number are all required' using errcode = 'P0001';
  end if;

  -- ── Idempotency: the unique index decides (D-25). A double-click returns
  --    the attempt the first click created.
  insert into public.contribution_intents (
    community_id, collection_id, checkout_idempotency_key, member_id,
    contributor_name, contributor_email, contributor_phone, answers, attendee_names
  ) values (
    v_collection.community_id, p_collection_id, p_checkout_key, v_member_id,
    btrim(p_contributor_name), nullif(btrim(p_contributor_email), ''), nullif(btrim(p_contributor_phone), ''),
    coalesce(p_answers, '{}'::jsonb), v_attendees
  )
  on conflict (collection_id, checkout_idempotency_key) do nothing
  returning id into v_intent_id;

  if v_intent_id is null then
    select a.* into v_attempt
    from public.contribution_intents i
    join public.payment_attempts a on a.intent_id = i.id
    where i.collection_id = p_collection_id and i.checkout_idempotency_key = p_checkout_key;

    if v_attempt.id is null
       or v_attempt.contribution_kobo <> v_base
       or v_attempt.amount_kobo <> p_total_payable_kobo
       or v_attempt.member_id is distinct from v_member_id
       or (v_collection.schedule = 'recurring' and v_attempt.obligation_id is distinct from v_obligation.id) then
      raise exception 'CHECKOUT_KEY_REUSED: this checkout key was used for a different payment' using errcode = 'P0001';
    end if;

    return query select v_attempt.id, v_attempt.reference, v_attempt.status, v_attempt.amount_kobo::bigint,
                        v_attempt.provider_access_code, true;
    return;
  end if;

  begin
    insert into public.payment_attempts (
      intent_id, community_id, collection_id, reference, provider,
      amount_kobo, contribution_kobo, platform_fee_kobo, gateway_fee_kobo, vat_kobo,
      total_fees_kobo, net_kobo, provider_cost_estimate_kobo, fee_bearer, fee_schedule_version,
      payment_limits_version, member_id, obligation_id, cycle_key,
      hold_expires_at, check_until
    ) values (
      v_intent_id, v_collection.community_id, p_collection_id, p_reference, p_provider,
      p_total_payable_kobo, v_base, p_platform_fee_kobo, p_gateway_fee_kobo, p_vat_kobo,
      p_total_fees_kobo, p_net_kobo, p_provider_cost_estimate_kobo, p_fee_bearer, p_fee_schedule_version,
      v_limits.version, v_member_id, v_obligation.id, v_obligation.cycle_key,
      v_now + make_interval(mins => v_limits.hold_minutes),
      v_now + make_interval(hours => v_limits.check_window_hours)
    )
    returning * into v_attempt;
  exception when unique_violation then
    if sqlerrm like '%payment_attempts_one_live_per_obligation%' then
      raise exception 'PAYMENT_IN_PROGRESS: a payment for this is already in progress' using errcode = 'P0001';
    elsif sqlerrm like '%payment_attempts_reference_key%' then
      raise exception 'REFERENCE_COLLISION: generate a new reference' using errcode = 'P0001';
    end if;
    raise;
  end;

  insert into public.payment_attempt_lines (attempt_id, line_no, tier_id, item_id, quantity, unit_price_kobo, amount_kobo)
  select v_attempt.id, (l ->> 'line_no')::smallint, (l ->> 'tier_id')::uuid, (l ->> 'item_id')::uuid,
         (l ->> 'quantity')::integer, (l ->> 'unit_price_kobo')::bigint,
         (l ->> 'unit_price_kobo')::bigint * (l ->> 'quantity')::integer
  from jsonb_array_elements(v_lines) l;

  insert into public.stock_reservations (attempt_id, line_no, tier_id, item_id, quantity, expires_at)
  select v_attempt.id, (l ->> 'line_no')::smallint, (l ->> 'tier_id')::uuid, (l ->> 'item_id')::uuid,
         (l ->> 'quantity')::integer, v_attempt.hold_expires_at
  from jsonb_array_elements(v_lines) l
  where (l ->> 'limited')::boolean;

  return query select v_attempt.id, v_attempt.reference, v_attempt.status, v_attempt.amount_kobo::bigint,
                      v_attempt.provider_access_code, false;
end;
$$;

revoke execute on function app.create_payment_attempt(
  uuid, text, text, text, uuid, text, text, text, jsonb, text[], jsonb, bigint,
  bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, public.fee_mode, text, text, text
) from public, anon, authenticated;

comment on function app.create_payment_attempt(
  uuid, text, text, text, uuid, text, text, text, jsonb, text[], jsonb, bigint,
  bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, public.fee_mode, text, text, text
) is
  'Plan §4.3 step 8. One transaction: collection share-locked and re-checked (status, D-29 window, D-30 target); member and obligation re-resolved; base amount re-derived by id and compared to the kobo; fee breakdown checked (bearer, current schedule, arithmetic, ceiling); stock locked and reserved; intent + attempt + lines written. Idempotent on (collection, checkout key). Server connection only. M10: on a managed collection the member row is share-locked, eligibility re-checked, and the membership pass (p_access_token) re-resolved here; it must name the same member as p_member_id (the contributor session), and only the pass-resolved id is written. Recurring (20261202100000): p_cycle_key names the member''s own open period to pay; null keeps the newest open period.';



-- ── 9. Reminder recipients are judged per period on a recurring collection ──
-- Unchanged from 20261117100500 except the member-state source (see inline).

create or replace function app.payment_reminder_batch_recipients(p_batch_id uuid)
returns table (
  member_id   uuid,
  user_id     uuid,
  eligible    boolean,
  address     text,
  assurance   text,
  skip_reason text,
  in_app      boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_b         public.payment_reminder_batches%rowtype;
  v_c         public.collections%rowtype;
  v_reachable boolean;
  v_req       text;
  v_detail    text;
  v_attested  boolean;
begin
  select * into v_b from public.payment_reminder_batches b where b.id = p_batch_id;
  if v_b.id is null then
    return;
  end if;
  select * into v_c from public.collections c where c.id = v_b.collection_id;

  select exists (select 1 from public.communities cm where cm.id = v_c.community_id and cm.status = 'active')
         and v_c.visibility in ('public', 'unlisted') and v_c.status in ('active', 'paused', 'closed')
    into v_reachable;
  select r.requirement, r.detail into v_req, v_detail
  from app.communication_requirement('payment', 'email', 'targeted_reminder') r;
  v_attested := app.community_communication_notice_attested(v_c.community_id);

  return query
  -- 20261202100000: a recurring collection is judged per period — "paid"
  -- means nothing is outstanding (for the batch's period when it names one).
  with st as (
    select * from app.payment_reminder_member_state(v_b.collection_id) where v_c.schedule <> 'recurring'
    union all
    select * from app.recurring_reminder_member_state(v_b.collection_id, v_b.cycle_key) where v_c.schedule = 'recurring'
  ),
  facts as (
    select r.member_id as f_member_id, m.user_id as f_user_id, m.email::text as f_member_email,
           m.status::text as f_status, m.archived_at as f_archived_at, m.merged_into_id as f_merged,
           st.member_id is not null as f_in_audience, coalesce(st.paid, false) as f_paid,
           coalesce(st.exempt, false) as f_exempt, coalesce(st.email_opted_out, false) as f_opted_out,
           u.email::text as f_auth_email, u.email_confirmed_at as f_auth_confirmed
    from public.payment_reminders r
    join public.members m on m.id = r.member_id
    left join st on st.member_id = r.member_id
    left join auth.users u on u.id = m.user_id
    where r.batch_id = p_batch_id
  ),
  decided as (
    select f.*,
      case
        when f.f_status in ('archived', 'merged') or f.f_archived_at is not null or f.f_merged is not null then 'member_unavailable'
        when not f.f_in_audience or f.f_exempt then 'member_unavailable'
        when f.f_paid then 'already_paid'
        when not v_reachable then 'collection_not_reachable'
        when v_req = 'disabled' then coalesce(v_detail, 'category_not_on_channel')
        when v_req is distinct from 'default_on' then 'category_not_on_channel'
        when f.f_opted_out then 'opted_out'
        when v_detail = 'community_notice' and not coalesce(v_attested, false) then 'community_notice_missing'
        when f.f_user_id is not null and (f.f_auth_email is null or f.f_auth_confirmed is null) then 'unverified_account_email'
        when f.f_user_id is not null and not app.email_address_usable(f.f_auth_email) then 'invalid_recipient_address'
        when f.f_user_id is null and f.f_member_email is null then 'no_recipient'
        when f.f_user_id is null and not app.email_address_usable(f.f_member_email) then 'invalid_recipient_address'
        else null
      end as d_skip,
      case when f.f_user_id is not null then f.f_auth_email else f.f_member_email end as d_candidate,
      case when f.f_user_id is not null then 'verified_account' else 'unverified_supplied' end as d_assurance
    from facts f
  )
  select d.f_member_id, d.f_user_id, d.d_skip is null,
         case when d.d_skip is null then d.d_candidate end,
         case when d.d_skip is null then d.d_assurance end,
         d.d_skip,
         -- In-app: linked account, still unpaid, still in the audience.
         d.f_user_id is not null and d.f_in_audience and not d.f_paid and not d.f_exempt
           and d.f_status not in ('archived', 'merged') and d.f_archived_at is null and d.f_merged is null
  from decided d
  order by d.f_member_id;
end;
$$;
revoke all on function app.payment_reminder_batch_recipients(uuid) from public;
revoke execute on function app.payment_reminder_batch_recipients(uuid) from public, anon, authenticated;

comment on function app.payment_reminder_batch_recipients(uuid) is
  'Worker: for each member in a reminder batch, re-checked now — email address and assurance, or a skip reason (member_unavailable, already_paid, collection_not_reachable, opted_out, community_notice_missing, unverified_account_email, invalid_recipient_address, no_recipient, or a policy-matrix reason), and whether an in-app row is due. No client role may execute it.';
