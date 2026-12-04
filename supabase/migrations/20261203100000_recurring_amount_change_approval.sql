-- ─────────────────────────────────────────────────────────────────────────────
-- 20261203100000 — recurring plans: amount changes need a second approver
--
-- Owner decision 2026-12-01: a recurring plan's amount follows the same
-- financial control as a one-time collection's. The control already exists as
-- data: `collection.change_amount` with `requires_second_approver` (PRD 17.5,
-- 20260917120400). One-time collections refuse the change outright because no
-- approval record existed (ADR 0012). This adds that record — the smallest
-- piece the control was missing — and uses it for recurring plans:
--
--   1. an officer holding collection.change_amount REQUESTS a new amount;
--   2. a DIFFERENT officer holding collection.change_amount APPROVES or
--      REJECTS it (the requester may cancel);
--   3. on approval the plan's amount changes for periods not opened yet. The
--      request records the first period it applies to. Periods already open
--      keep their amount — now snapshotted on the period itself
--      (collection_cycles.amount_kobo), so a member added to an open period
--      later is asked for that period's amount, never the new one.
--
-- Every step writes the audit log (collection.amount_change_requested /
-- _approved / _rejected / _cancelled) with before/after amounts, and the
-- request row keeps requester, decider, times and the decision. Requests are
-- never deleted (no DELETE grant, no delete path).
--
-- app.update_recurring_plan keeps due day, grace and end, but now refuses a
-- different amount on a published plan (APPROVAL_REQUIRED). Drafts are
-- unchanged: a draft's amount is edited with its details.
--
-- Additive only: one new column (nullable, backfilled), one new table, new
-- functions; three functions re-created with a one-line change each
-- (app.assign_obligations, app.sync_collection_obligations — the period's
-- amount; app.update_recurring_plan — the amount refusal).
--
-- Rollback (roll the web code back FIRST):
--   1. recreate app.assign_obligations verbatim from 20260921180200,
--      app.sync_collection_obligations verbatim from 20260920160300 and
--      app.update_recurring_plan verbatim from 20261202100000;
--   2. drop the functions added here and the trigger
--      collection_cycles_fill_amount (function app.collection_cycle_fill_amount);
--   3. the table and column may stay (nothing reads them after 1–2); to
--      remove: drop table public.collection_amount_change_requests;
--      alter table public.collection_cycles drop column amount_kobo;
--   4. delete from supabase_migrations.schema_migrations where version = '20261203100000';
--   Amounts approved while this was live stay on collections.fixed_amount_kobo
--   and on the obligations of periods opened since — correct rows.
-- ─────────────────────────────────────────────────────────────────────────────


-- ── 1. The amount each period opened with ───────────────────────────────────

alter table public.collection_cycles add column amount_kobo bigint;
alter table public.collection_cycles
  add constraint collection_cycles_amount_positive check (amount_kobo is null or amount_kobo > 0);

comment on column public.collection_cycles.amount_kobo is
  '20261203100000: a fixed-amount plan''s amount for this period, snapshotted when the period opened. Null for plans without one amount (per_member).';

-- Existing periods: the amount their own obligations were created with (all
-- equal on a fixed plan), else the plan's amount, which has not changed since
-- (changing it after publish was not possible before 20261202100000, and that
-- migration's amount path is closed below).
update public.collection_cycles cy
   set amount_kobo = coalesce(
         (select max(o.expected_amount_kobo) from public.obligations o
           where o.collection_id = cy.collection_id and o.cycle_key = cy.cycle_key),
         c.fixed_amount_kobo)
  from public.collections c
 where c.id = cy.collection_id
   and c.amount_model = 'fixed'
   and coalesce(c.fixed_amount_kobo, 0) > 0;

create or replace function app.collection_cycle_fill_amount()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.amount_kobo is null then
    select case when c.amount_model = 'fixed' and coalesce(c.fixed_amount_kobo, 0) > 0 then c.fixed_amount_kobo end
      into new.amount_kobo
    from public.collections c where c.id = new.collection_id;
  end if;
  return new;
end;
$$;
revoke all on function app.collection_cycle_fill_amount() from public, anon, authenticated;

create trigger collection_cycles_fill_amount
  before insert on public.collection_cycles
  for each row execute function app.collection_cycle_fill_amount();


-- ── 2. A member added to an open period pays that period's amount ─────────

create or replace function app.assign_obligations(
  p_collection_id        uuid,
  p_member_ids           uuid[],
  p_expected_amount_kobo bigint      default null,
  p_due_at               timestamptz default null,
  p_cycle_key            text        default null,
  p_tier_id              uuid        default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_collection public.collections%rowtype;
  v_cycle      public.collection_cycles%rowtype;
  v_tier       public.collection_tiers%rowtype;
  v_expected   bigint;
  v_due_at     timestamptz;
  v_cycle_key  text;
  v_member_id  uuid;
  v_created    integer := 0;
  v_obligation_id uuid;
begin
  select * into v_collection from public.collections where id = p_collection_id;
  if v_collection.id is null then
    raise exception 'NOT_FOUND: collection % does not exist', p_collection_id using errcode = 'P0002';
  end if;

  perform app.require_permission(v_collection.community_id, 'obligation.assign');

  if v_collection.participation_mode <> 'managed' then
    raise exception 'NOT_MANAGED: only a managed collection has a list of who is expected to pay'
      using errcode = 'P0001',
            hint = 'An open collection accepts anyone with the link, so there is nobody to assign.';
  end if;
  if v_collection.status in ('closed', 'archived', 'suspended') then
    raise exception 'COLLECTION_NOT_EDITABLE: a % collection cannot take new assignments', v_collection.status
      using errcode = 'P0001';
  end if;
  if array_length(p_member_ids, 1) is null then
    raise exception 'NO_MEMBERS: select at least one member' using errcode = 'P0001';
  end if;
  if array_length(p_member_ids, 1) > 500 then
    raise exception 'TOO_MANY_MEMBERS: assign at most 500 members per call' using errcode = 'P0001';
  end if;

  -- The period, under the same rule sync_collection_obligations follows.
  if v_collection.schedule = 'recurring' then
    if p_cycle_key is null then
      raise exception 'CYCLE_REQUIRED: say which period these members are being charged for'
        using errcode = 'P0001',
              hint = 'Open a period first — a recurring charge is owed for a month, not in general.';
    end if;

    select * into v_cycle
    from public.collection_cycles
    where collection_id = p_collection_id and cycle_key = p_cycle_key;

    if v_cycle.id is null then
      raise exception 'NOT_FOUND: this collection has no period called %', p_cycle_key using errcode = 'P0002';
    end if;
    if v_cycle.closed_at is not null then
      raise exception 'CYCLE_CLOSED: % has been closed', p_cycle_key using errcode = 'P0001';
    end if;

    v_cycle_key := v_cycle.cycle_key;
    v_due_at    := coalesce(p_due_at, v_cycle.due_at, v_collection.deadline_at);
  else
    if p_cycle_key is not null then
      raise exception 'NOT_RECURRING: this collection has no periods' using errcode = 'P0001';
    end if;
    v_cycle_key := null;
    v_due_at    := coalesce(p_due_at, v_collection.deadline_at);
  end if;

  -- The tier, if one was named. Resolved against THIS collection, so a tier
  -- id from another collection matches nothing and is refused (SEC-18).
  if p_tier_id is not null then
    select * into v_tier
    from public.collection_tiers
    where id = p_tier_id and collection_id = p_collection_id;

    if v_tier.id is null then
      raise exception 'NOT_FOUND: that option does not belong to this collection' using errcode = 'P0002';
    end if;
    if v_collection.amount_model <> 'tiers' then
      raise exception 'NOT_TIERED: this collection does not have options to assign people to'
        using errcode = 'P0001';
    end if;
  end if;

  if v_tier.id is not null then
    -- The tier's price, not the caller's. ADR 0010.
    v_expected := v_tier.price_kobo;
  elsif v_collection.amount_model = 'fixed' then
    -- 20261203100000: a period keeps the amount it opened with. A member added
    -- to an already-open period is asked for that period's amount, not an
    -- amount approved later for future periods.
    v_expected := coalesce(v_cycle.amount_kobo, v_collection.fixed_amount_kobo);
    if p_expected_amount_kobo is not null and p_expected_amount_kobo <> v_expected then
      raise exception 'AMOUNT_NOT_YOURS_TO_SET: this collection charges everyone the same amount'
        using errcode = 'P0001';
    end if;
  else
    v_expected := p_expected_amount_kobo;
    if v_expected is null or v_expected <= 0 then
      raise exception 'INVALID_AMOUNT: say how much these members are expected to pay' using errcode = 'P0001';
    end if;
  end if;

  -- The member list is filtered against the collection's own community rather
  -- than trusted (SEC-18). A member id from another community is not an error
  -- to report back — reporting it would confirm the id exists — it simply
  -- matches nothing.
  for v_member_id in
    select m.id
    from public.members m
    where m.id = any (p_member_ids)
      and m.community_id = v_collection.community_id
      and m.status <> 'merged'
  loop
    v_obligation_id := app.uuid_generate_v7();

    insert into public.obligations (
      id, community_id, collection_id, member_id, cycle_key, expected_amount_kobo, due_at, assigned_by, tier_id
    ) values (
      v_obligation_id, v_collection.community_id, p_collection_id, v_member_id, v_cycle_key,
      v_expected, v_due_at, auth.uid(), p_tier_id
    )
    on conflict (collection_id, member_id, cycle_key) do nothing;

    if found then
      v_created := v_created + 1;
      perform app.write_audit_log(
        v_collection.community_id, 'officer', auth.uid(), 'obligation.assign', 'obligation', v_obligation_id,
        null,
        jsonb_build_object(
          'member_id', v_member_id, 'expected_amount_kobo', v_expected,
          'cycle_key', v_cycle_key, 'tier_id', p_tier_id
        )
      );

      -- A collection that issues references issues them as the roll is built,
      -- not as a separate chore somebody has to remember. Cheap, idempotent,
      -- and it means the reference exists by the time anyone looks.
      if v_collection.codes_enabled then
        perform app.issue_contributor_reference(v_obligation_id);
      end if;
    end if;
  end loop;

  return v_created;
end;
$$;



create or replace function app.sync_collection_obligations(
  p_collection_id        uuid,
  p_expected_amount_kobo bigint default null,
  p_due_at               timestamptz default null,
  p_cycle_key            text default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_collection public.collections%rowtype;
  v_cycle      public.collection_cycles%rowtype;
  v_expected   bigint;
  v_due_at     timestamptz;
  v_cycle_key  text;
  v_member_id  uuid;
  v_created    integer := 0;
  v_obligation_id uuid;
begin
  select * into v_collection from public.collections where id = p_collection_id;
  if v_collection.id is null then
    raise exception 'NOT_FOUND: collection % does not exist', p_collection_id using errcode = 'P0002';
  end if;

  perform app.require_permission(v_collection.community_id, 'obligation.assign');

  if v_collection.audience_mode = 'public' then
    raise exception 'NOT_MANAGED: an open collection has no member list to assign from'
      using errcode = 'P0001',
            hint = 'Anyone with the link can contribute, so there is nobody to expect.';
  end if;
  if v_collection.audience_mode = 'selected_members' then
    raise exception 'AUDIENCE_IS_SELECTION: this collection is for named members, so add them directly'
      using errcode = 'P0001',
            hint = 'Use Add members — for a hand-picked audience, choosing someone and expecting them to pay are the same act.';
  end if;
  if v_collection.status in ('closed', 'archived', 'suspended') then
    raise exception 'COLLECTION_NOT_EDITABLE: a % collection cannot take new assignments', v_collection.status
      using errcode = 'P0001';
  end if;

  -- A recurring collection charges per period, so an obligation without a cycle
  -- would be a debt for no particular month.
  if v_collection.schedule = 'recurring' then
    if p_cycle_key is null then
      raise exception 'CYCLE_REQUIRED: say which period these obligations are for'
        using errcode = 'P0001',
              hint = 'Open a period first — a recurring charge is owed for a month, not in general.';
    end if;

    select * into v_cycle
    from public.collection_cycles
    where collection_id = p_collection_id and cycle_key = p_cycle_key;

    if v_cycle.id is null then
      raise exception 'NOT_FOUND: this collection has no period called %', p_cycle_key using errcode = 'P0002';
    end if;
    if v_cycle.closed_at is not null then
      raise exception 'CYCLE_CLOSED: % has been closed', p_cycle_key using errcode = 'P0001';
    end if;

    v_cycle_key := v_cycle.cycle_key;
    v_due_at    := coalesce(p_due_at, v_cycle.due_at, v_collection.deadline_at);
  else
    if p_cycle_key is not null then
      raise exception 'NOT_RECURRING: this collection has no periods' using errcode = 'P0001';
    end if;
    v_cycle_key := null;
    v_due_at    := coalesce(p_due_at, v_collection.deadline_at);
  end if;

  -- The amount comes from the collection wherever the collection states it
  -- (SEC-18 applied to money); only per_member reads the caller's figure.
  if v_collection.amount_model = 'fixed' then
    -- 20261203100000: a period keeps the amount it opened with. A member added
    -- to an already-open period is asked for that period's amount, not an
    -- amount approved later for future periods.
    v_expected := coalesce(v_cycle.amount_kobo, v_collection.fixed_amount_kobo);
  else
    v_expected := p_expected_amount_kobo;
    if v_expected is null or v_expected <= 0 then
      raise exception 'INVALID_AMOUNT: say how much these members are expected to pay' using errcode = 'P0001';
    end if;
  end if;

  for v_member_id in
    select a.member_id
    from app.resolve_collection_audience(p_collection_id) a
    where not exists (
      select 1 from public.obligations o
      where o.collection_id = p_collection_id
        and o.member_id = a.member_id
        and o.cycle_key is not distinct from v_cycle_key
    )
  loop
    v_obligation_id := app.uuid_generate_v7();

    insert into public.obligations (
      id, community_id, collection_id, member_id, cycle_key, expected_amount_kobo, due_at, assigned_by
    ) values (
      v_obligation_id, v_collection.community_id, p_collection_id, v_member_id, v_cycle_key,
      v_expected, v_due_at, auth.uid()
    )
    on conflict (collection_id, member_id, cycle_key) do nothing;

    if found then
      v_created := v_created + 1;
      perform app.write_audit_log(
        v_collection.community_id, 'officer', auth.uid(), 'obligation.assign', 'obligation', v_obligation_id,
        null,
        jsonb_build_object('member_id', v_member_id, 'expected_amount_kobo', v_expected,
                           'cycle_key', v_cycle_key, 'via', 'audience_sync')
      );
    end if;
  end loop;

  return v_created;
end;
$$;


-- ── 3. Plan terms: the amount is no longer changed here after publishing ───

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
    -- 20261203100000: after publishing, the amount changes only through a
    -- second approver (collection.change_amount, PRD 17.5):
    -- app.request_collection_amount_change, then app.decide_collection_amount_change.
    raise exception 'APPROVAL_REQUIRED: changing the amount needs a second approver; request the change instead'
      using errcode = 'P0001';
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

  perform app.write_audit_log(
    v_c.community_id, 'officer', auth.uid(), 'collection.update_recurring_plan', 'collection', p_collection_id,
    v_before,
    jsonb_build_object('amount_kobo', coalesce(p_amount_kobo, v_c.fixed_amount_kobo), 'due_after_days', p_due_after_days,
                       'grace_days', p_grace_days, 'ends_on', p_ends_on, 'period_count', p_period_count,
                       'applies_from_period', v_opened));
end;
$$;

comment on function app.update_recurring_plan(uuid, bigint, smallint, smallint, date, smallint) is
  'Recurring plan terms: due day, grace, end (date or number of payments). collection.draft on a draft, collection.publish after. Applies to periods not opened yet only. The amount of a published plan changes only through a second approver (app.request_collection_amount_change / app.decide_collection_amount_change, 20261203100000); a different amount here raises APPROVAL_REQUIRED. Frequency and start stay locked after publish.';


-- ── 4. The approval record ──────────────────────────────────────────────────

create table public.collection_amount_change_requests (
  id                    uuid primary key default app.uuid_generate_v7(),
  community_id          uuid not null references public.communities (id) on delete restrict,
  collection_id         uuid not null references public.collections (id) on delete restrict,
  current_amount_kobo   bigint not null check (current_amount_kobo > 0),
  proposed_amount_kobo  bigint not null check (proposed_amount_kobo > 0),
  reason                text check (reason is null or char_length(reason) <= 500),
  status                text not null default 'pending'
                          check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  requested_by          uuid not null references public.users (id) on delete restrict,
  requested_at          timestamptz not null default now(),
  decided_by            uuid references public.users (id) on delete restrict,
  decided_at            timestamptz,
  decision_note         text check (decision_note is null or char_length(decision_note) <= 500),
  -- The first period the approved amount applies to (the next period not yet open at approval).
  applies_from_cycle_key text,
  constraint amount_change_differs   check (proposed_amount_kobo <> current_amount_kobo),
  constraint amount_change_decided   check ((status = 'pending') = (decided_at is null) and (decided_at is null) = (decided_by is null)),
  constraint amount_change_two_people check (decided_by is null or status = 'cancelled' or decided_by <> requested_by)
);

comment on table public.collection_amount_change_requests is
  '20261203100000: a requested change to a published plan''s amount and its decision (collection.change_amount, second approver, PRD 17.5). Read and written only through app.*_collection_amount_change functions; never deleted.';

create unique index collection_amount_change_one_pending
  on public.collection_amount_change_requests (collection_id) where status = 'pending';
create index collection_amount_change_history
  on public.collection_amount_change_requests (collection_id, requested_at desc);

alter table public.collection_amount_change_requests enable row level security;
alter table public.collection_amount_change_requests force row level security;
revoke all on public.collection_amount_change_requests from public, anon, authenticated;


-- ── 5. Request, decide, cancel, list ────────────────────────────────────────

create or replace function app.request_collection_amount_change(
  p_collection_id uuid,
  p_amount_kobo   bigint,
  p_reason        text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c  public.collections%rowtype;
  v_id uuid;
begin
  select * into v_c from public.collections where id = p_collection_id for update;
  if v_c.id is null then
    raise exception 'NOT_FOUND: collection % does not exist', p_collection_id using errcode = 'P0002';
  end if;
  if not app.has_permission(v_c.community_id, 'collection.change_amount') then
    raise exception 'FORBIDDEN: changing an amount needs the change-amount permission' using errcode = '42501';
  end if;
  if v_c.schedule <> 'recurring' then
    raise exception 'NOT_RECURRING: only a recurring plan''s amount can be changed this way' using errcode = 'P0001';
  end if;
  if v_c.status = 'draft' then
    raise exception 'USE_DRAFT_EDIT: set a draft''s amount with the collection details' using errcode = 'P0001';
  end if;
  if v_c.status not in ('scheduled', 'active', 'paused') then
    raise exception 'COLLECTION_NOT_EDITABLE: a % collection cannot be changed', v_c.status using errcode = 'P0001';
  end if;
  if v_c.amount_model <> 'fixed' or coalesce(v_c.fixed_amount_kobo, 0) <= 0 then
    raise exception 'INVALID_AMOUNT: this plan has no single amount to change' using errcode = 'P0001';
  end if;
  if p_amount_kobo is null or p_amount_kobo <= 0 then
    raise exception 'INVALID_AMOUNT: a positive amount is required' using errcode = 'P0001';
  end if;
  if p_amount_kobo = v_c.fixed_amount_kobo then
    raise exception 'INVALID_AMOUNT: that is already the amount' using errcode = 'P0001';
  end if;
  if (select r.plan_ended from app.recurring_next_period(p_collection_id) r) then
    raise exception 'PLAN_ENDED: no period is left for a new amount to apply to' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.collection_amount_change_requests
             where collection_id = p_collection_id and status = 'pending') then
    raise exception 'CHANGE_PENDING: a change to this amount is already waiting for approval' using errcode = 'P0001';
  end if;

  insert into public.collection_amount_change_requests (
    community_id, collection_id, current_amount_kobo, proposed_amount_kobo, reason, requested_by
  ) values (
    v_c.community_id, p_collection_id, v_c.fixed_amount_kobo, p_amount_kobo,
    nullif(btrim(coalesce(p_reason, '')), ''), auth.uid()
  ) returning id into v_id;

  perform app.write_audit_log(
    v_c.community_id, 'officer', auth.uid(), 'collection.amount_change_requested', 'collection', p_collection_id,
    jsonb_build_object('amount_kobo', v_c.fixed_amount_kobo),
    jsonb_build_object('request_id', v_id, 'proposed_amount_kobo', p_amount_kobo),
    nullif(btrim(coalesce(p_reason, '')), '')
  );
  return v_id;
end;
$$;
comment on function app.request_collection_amount_change(uuid, bigint, text) is
  '20261203100000: collection.change_amount. Asks for a published recurring plan''s amount to change for periods not opened yet. Nothing changes until a different officer holding collection.change_amount approves (app.decide_collection_amount_change). One pending request per plan.';
revoke all on function app.request_collection_amount_change(uuid, bigint, text) from public, anon;
grant execute on function app.request_collection_amount_change(uuid, bigint, text) to authenticated;


create or replace function app.decide_collection_amount_change(
  p_request_id uuid,
  p_approve    boolean,
  p_note       text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req  public.collection_amount_change_requests%rowtype;
  v_c    public.collections%rowtype;
  v_next record;
begin
  select * into v_req from public.collection_amount_change_requests where id = p_request_id;
  if v_req.id is null then
    raise exception 'NOT_FOUND: that request does not exist' using errcode = 'P0002';
  end if;
  -- The collection first, then the request: the same order as the request
  -- path, and the lock the period-opening job and app.open_collection_cycle
  -- take, so an approval and an opening never interleave.
  select * into v_c from public.collections where id = v_req.collection_id for update;
  select * into v_req from public.collection_amount_change_requests where id = p_request_id for update;

  if not app.has_permission(v_c.community_id, 'collection.change_amount') then
    raise exception 'FORBIDDEN: approving an amount change needs the change-amount permission' using errcode = '42501';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'NOT_PENDING: this request was already %', v_req.status using errcode = 'P0001';
  end if;
  if v_req.requested_by = auth.uid() then
    raise exception 'SECOND_APPROVER_REQUIRED: someone other than the person who asked must decide' using errcode = '42501';
  end if;

  if not p_approve then
    update public.collection_amount_change_requests
       set status = 'rejected', decided_by = auth.uid(), decided_at = now(),
           decision_note = nullif(btrim(coalesce(p_note, '')), '')
     where id = p_request_id;
    perform app.write_audit_log(
      v_c.community_id, 'officer', auth.uid(), 'collection.amount_change_rejected', 'collection', v_c.id,
      jsonb_build_object('amount_kobo', v_c.fixed_amount_kobo),
      jsonb_build_object('request_id', p_request_id, 'proposed_amount_kobo', v_req.proposed_amount_kobo,
                         'requested_by', v_req.requested_by),
      nullif(btrim(coalesce(p_note, '')), '')
    );
    return 'rejected';
  end if;

  if v_c.status not in ('scheduled', 'active', 'paused') then
    raise exception 'COLLECTION_NOT_EDITABLE: a % collection cannot be changed', v_c.status using errcode = 'P0001';
  end if;
  if v_c.fixed_amount_kobo is distinct from v_req.current_amount_kobo then
    raise exception 'AMOUNT_CHANGED: the amount has changed since this was requested; ask again' using errcode = 'P0001';
  end if;
  select * into v_next from app.recurring_next_period(v_c.id);
  if v_next.plan_ended or v_next.cycle_key is null then
    raise exception 'PLAN_ENDED: no period is left for a new amount to apply to' using errcode = 'P0001';
  end if;

  -- Periods already open keep their amount (collection_cycles.amount_kobo and
  -- each obligation); the next period to open reads this one.
  update public.collections set fixed_amount_kobo = v_req.proposed_amount_kobo where id = v_c.id;
  update public.collection_amount_change_requests
     set status = 'approved', decided_by = auth.uid(), decided_at = now(),
         decision_note = nullif(btrim(coalesce(p_note, '')), ''),
         applies_from_cycle_key = v_next.cycle_key
   where id = p_request_id;

  perform app.write_audit_log(
    v_c.community_id, 'officer', auth.uid(), 'collection.amount_change_approved', 'collection', v_c.id,
    jsonb_build_object('amount_kobo', v_req.current_amount_kobo),
    jsonb_build_object('amount_kobo', v_req.proposed_amount_kobo, 'request_id', p_request_id,
                       'requested_by', v_req.requested_by, 'applies_from_cycle_key', v_next.cycle_key),
    nullif(btrim(coalesce(p_note, '')), '')
  );
  return 'approved';
end;
$$;
comment on function app.decide_collection_amount_change(uuid, boolean, text) is
  '20261203100000: collection.change_amount, held by someone OTHER than the requester (PRD 17.5 second approver). Approve: the plan''s amount changes for periods not opened yet; records the first period it applies to. Reject: nothing changes. Audited either way.';
revoke all on function app.decide_collection_amount_change(uuid, boolean, text) from public, anon;
grant execute on function app.decide_collection_amount_change(uuid, boolean, text) to authenticated;


create or replace function app.cancel_collection_amount_change(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req public.collection_amount_change_requests%rowtype;
begin
  select * into v_req from public.collection_amount_change_requests where id = p_request_id for update;
  if v_req.id is null then
    raise exception 'NOT_FOUND: that request does not exist' using errcode = 'P0002';
  end if;
  if v_req.requested_by is distinct from auth.uid() then
    raise exception 'FORBIDDEN: only the person who asked can withdraw the request' using errcode = '42501';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'NOT_PENDING: this request was already %', v_req.status using errcode = 'P0001';
  end if;
  update public.collection_amount_change_requests
     set status = 'cancelled', decided_by = auth.uid(), decided_at = now()
   where id = p_request_id;
  perform app.write_audit_log(
    v_req.community_id, 'officer', auth.uid(), 'collection.amount_change_cancelled', 'collection', v_req.collection_id,
    null, jsonb_build_object('request_id', p_request_id, 'proposed_amount_kobo', v_req.proposed_amount_kobo)
  );
end;
$$;
comment on function app.cancel_collection_amount_change(uuid) is
  '20261203100000: the requester withdraws their own pending amount change. Audited.';
revoke all on function app.cancel_collection_amount_change(uuid) from public, anon;
grant execute on function app.cancel_collection_amount_change(uuid) to authenticated;


create or replace function app.list_collection_amount_changes(p_collection_id uuid)
returns table (
  request_id             uuid,
  status                 text,
  current_amount_kobo    bigint,
  proposed_amount_kobo   bigint,
  reason                 text,
  requested_by_name      text,
  requested_at           timestamptz,
  decided_by_name        text,
  decided_at             timestamptz,
  decision_note          text,
  applies_from_cycle_key text,
  requested_by_me        boolean,
  can_decide             boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_community uuid;
  v_can       boolean;
begin
  select community_id into v_community from public.collections where id = p_collection_id;
  if v_community is null then
    raise exception 'NOT_FOUND: collection % does not exist', p_collection_id using errcode = 'P0002';
  end if;
  if not (app.has_permission(v_community, 'collection.change_amount')
          or app.has_permission(v_community, 'collection.publish')
          or app.has_permission(v_community, 'audit.view')) then
    raise exception 'FORBIDDEN: you cannot see this plan''s amount changes' using errcode = '42501';
  end if;
  v_can := app.has_permission(v_community, 'collection.change_amount');

  return query
  select r.id, r.status, r.current_amount_kobo, r.proposed_amount_kobo, r.reason,
         ru.full_name, r.requested_at, du.full_name, r.decided_at, r.decision_note, r.applies_from_cycle_key,
         r.requested_by = auth.uid(),
         r.status = 'pending' and v_can and r.requested_by <> auth.uid()
  from public.collection_amount_change_requests r
  left join public.users ru on ru.id = r.requested_by
  left join public.users du on du.id = r.decided_by
  where r.collection_id = p_collection_id
  order by r.requested_at desc
  limit 20;
end;
$$;
comment on function app.list_collection_amount_changes(uuid) is
  '20261203100000: a plan''s amount-change requests, newest first, for officers who can change amounts, publish, or view the audit log. can_decide = pending, caller holds collection.change_amount, and did not ask.';
revoke all on function app.list_collection_amount_changes(uuid) from public, anon;
grant execute on function app.list_collection_amount_changes(uuid) to authenticated;
