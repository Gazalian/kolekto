-- ─────────────────────────────────────────────────────────────────────────────
-- 20261213100000 — Editing a published collection's offer without rewriting
--                  what has already been bought
--
-- WHY. Until now a published collection's options, items and questions were
-- frozen (TIERS_LOCKED / ITEMS_LOCKED / FIELDS_LOCKED) and its target, minimum
-- and maximum were frozen with its price (AMOUNTS_LOCKED). An organiser could
-- only hide a row. Owner decision 2026-12-09: organisers manage the offer for
-- the life of the collection, under these rules:
--
--   · a price edit on a published option or item needs collection.change_amount
--     and applies at once to FUTURE checkouts. Nothing already bought changes:
--     payment_attempt_lines and contribution_lines carry their own unit price
--     and amount, and checkout re-derives the price under a row lock and
--     refuses a stale page (AMOUNT_MISMATCH), so a checkout already started
--     completes at the price it was opened with.
--   · a price edit is refused on an option members are assigned to with an
--     unpaid obligation: the obligation carries the old price, and capture
--     sends a mismatched payment to review (obligation_changed).
--   · a quantity may rise freely, and fall to no less than the units sold plus
--     the units held by a checkout in progress. Edits lock the rows in the
--     order checkout does, so a concurrent purchase cannot slip past.
--   · a row with any purchase, checkout or reference behind it is never
--     deleted; it can be taken off sale (hidden). An unsold row can go.
--   · the fundraising target may change (a goal, not a charge); the smallest
--     and largest open amount may change with collection.change_amount. The
--     fixed amount, amount model, audience mode and payment plan stay locked.
--   · questions may be reworded, reordered and made optional, and new optional
--     ones added. A question's type is fixed once published, and one with
--     answers is never removed.
--
-- ALSO FIXED HERE. `app.stock_remaining` counted only stock reservations, and
-- a reservation is written only for a line whose row had a limit at checkout.
-- Units sold while a row was unlimited were invisible to it, so giving that
-- row a limit later would have let it sell the whole limit again. It now also
-- counts captured lines that have no converted reservation behind them, and
-- lines of a checkout still in progress that has no reservation (it began
-- while the row was unlimited). Without the second, a limit set while such a
-- checkout was open was accepted, and that checkout, once paid, was refused
-- at capture and parked needs_review (stock_exhausted): money taken, nothing
-- sold. Found by scripts/verify/option-stock-concurrency.mjs, scenario U.
--
-- And an omitted `hidden` in a tier or item payload now keeps the stored value
-- instead of meaning false, so re-saving the list never puts an archived row
-- back on sale.
--
-- No table or column is added, changed or dropped. Four indexes are added.
--
-- ROLLBACK: docs/phase-4/published-collection-editing-rollback.sql (tested on a
-- copy of itest). It re-creates the previous bodies — the LAST definition of
-- each in these files, not the whole files:
--   app.stock_remaining      from 20261111100100_payment_functions.sql
--   app.update_collection    from 20261110100000_update_collection_allows_draft_missing_amount.sql
--   app.set_collection_tiers from 20260921180300_set_collection_tiers_keeps_rows.sql
--   app.set_collection_items from 20260921110000_collection_item_image_validation.sql
--   app.set_collection_fields from 20260919120000_collection_and_obligation_functions.sql
-- then
--   drop function app.get_collection_option_stock(uuid);
--   drop function app.collection_option_units(uuid, uuid, timestamptz);
--   drop index public.contribution_lines_tier_idx;
--   drop index public.contribution_lines_item_idx;
--   drop index public.payment_attempt_lines_tier_idx;
--   drop index public.payment_attempt_lines_item_idx;
--   delete from supabase_migrations.schema_migrations where version = '20261213100000';
-- Rows written under these rules stay valid under the old ones. Before rolling
-- back, re-check any option given a limit after it sold while unlimited: the
-- old app.stock_remaining does not count those earlier sales.
-- ─────────────────────────────────────────────────────────────────────────────


-- ── 0. Indexes for counting sold units per option ───────────────────────────

create index if not exists contribution_lines_tier_idx on public.contribution_lines (tier_id)
  where tier_id is not null;
create index if not exists contribution_lines_item_idx on public.contribution_lines (item_id)
  where item_id is not null;
-- For checkouts in progress on an option, and the "has a checkout" removal check.
create index if not exists payment_attempt_lines_tier_idx on public.payment_attempt_lines (tier_id)
  where tier_id is not null;
create index if not exists payment_attempt_lines_item_idx on public.payment_attempt_lines (item_id)
  where item_id is not null;


-- ── 1. Units committed to one option: sold, and held by a live checkout ─────

create or replace function app.collection_option_units(p_tier_id uuid, p_item_id uuid, p_now timestamptz)
returns table (sold integer, held integer)
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce((
      select sum(l.quantity)
      from public.contribution_lines l
      join public.contributions c on c.id = l.contribution_id
      where c.status = 'applied'
        and ((p_tier_id is not null and l.tier_id = p_tier_id)
          or (p_item_id is not null and l.item_id = p_item_id))
    ), 0)::integer,
    (coalesce((
      select sum(r.quantity)
      from public.stock_reservations r
      where r.status = 'reserved'
        and r.expires_at > p_now
        and ((p_tier_id is not null and r.tier_id = p_tier_id)
          or (p_item_id is not null and r.item_id = p_item_id))
    ), 0)
    -- A checkout in progress with no reservation: it began while the row was
    -- unlimited. Held until its hold lapses, exactly like a reservation.
    + coalesce((
      select sum(l.quantity)
      from public.payment_attempt_lines l
      join public.payment_attempts a on a.id = l.attempt_id
      where a.status in ('created', 'initialized', 'captured')
        and a.hold_expires_at > p_now
        and ((p_tier_id is not null and l.tier_id = p_tier_id)
          or (p_item_id is not null and l.item_id = p_item_id))
        and not exists (
          select 1 from public.stock_reservations r where r.attempt_id = l.attempt_id and r.line_no = l.line_no
        )
    ), 0))::integer;
$$;
revoke execute on function app.collection_option_units(uuid, uuid, timestamptz) from public, anon, authenticated;

comment on function app.collection_option_units(uuid, uuid, timestamptz) is
  '20261213100000: units of one tier or item SOLD (lines of applied contributions) and HELD (reserved and unexpired, or in a live checkout that has no reservation because it began while the row was unlimited, until its hold lapses). Pending or failed payments are never sold. The floor a quantity edit may not go below is sold + held.';


-- ── 2. stock_remaining: also count units sold while the row was unlimited ───

create or replace function app.stock_remaining(p_tier_id uuid, p_item_id uuid, p_exclude_attempt uuid, p_now timestamptz)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit    integer;
  v_held     integer;
  v_unbacked integer;
  v_open     integer;
begin
  if p_tier_id is not null then
    select quantity_limit into v_limit from public.collection_tiers where id = p_tier_id;
  else
    select quantity_available into v_limit from public.collection_items where id = p_item_id;
  end if;
  if v_limit is null then
    return null;  -- unlimited
  end if;

  select coalesce(sum(r.quantity), 0) into v_held
  from public.stock_reservations r
  where (r.tier_id = p_tier_id or r.item_id = p_item_id)
    and r.attempt_id is distinct from p_exclude_attempt
    and (r.status = 'converted' or (r.status = 'reserved' and r.expires_at > p_now));

  -- 20261213100000: units captured with no converted reservation behind them —
  -- sold while the row had no limit, or accepted after their hold lapsed.
  -- Each unit sold is counted exactly once: by its converted reservation, or
  -- here.
  select coalesce(sum(l.quantity), 0) into v_unbacked
  from public.contribution_lines l
  join public.contributions c on c.id = l.contribution_id
  where (l.tier_id = p_tier_id or l.item_id = p_item_id)
    and c.attempt_id is distinct from p_exclude_attempt
    and not exists (
      select 1 from public.stock_reservations r
      where r.attempt_id = c.attempt_id and r.line_no = l.line_no and r.status = 'converted'
    );

  -- 20261213100000: units in a checkout still in progress that has no
  -- reservation (it began while the row was unlimited), until its hold
  -- lapses, exactly as a reservation is counted above. Never the same unit as
  -- above: these lines have no reservation, and no contribution yet.
  select coalesce(sum(l.quantity), 0) into v_open
  from public.payment_attempt_lines l
  join public.payment_attempts a on a.id = l.attempt_id
  where (l.tier_id = p_tier_id or l.item_id = p_item_id)
    and a.id is distinct from p_exclude_attempt
    and a.status in ('created', 'initialized', 'captured')
    and a.hold_expires_at > p_now
    and not exists (
      select 1 from public.stock_reservations r where r.attempt_id = l.attempt_id and r.line_no = l.line_no
    );

  return v_limit - v_held - v_unbacked - v_open;
end;
$$;
revoke execute on function app.stock_remaining(uuid, uuid, uuid, timestamptz) from public, anon, authenticated;


-- ── 3. What Settings shows beside each option ───────────────────────────────

create or replace function app.get_collection_option_stock(p_collection_id uuid)
returns table (tier_id uuid, item_id uuid, quantity_limit integer, sold integer, held integer)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_community uuid;
  v_now       timestamptz := now();
begin
  select c.community_id into v_community from public.collections c where c.id = p_collection_id;
  if v_community is null then
    raise exception 'NOT_FOUND: collection % does not exist', p_collection_id using errcode = 'P0002';
  end if;
  perform app.require_permission(v_community, 'collection.draft');

  return query
    select t.id, null::uuid, t.quantity_limit, u.sold, u.held
    from public.collection_tiers t
    cross join lateral app.collection_option_units(t.id, null, v_now) u
    where t.collection_id = p_collection_id
    union all
    select null::uuid, i.id, i.quantity_available, u.sold, u.held
    from public.collection_items i
    cross join lateral app.collection_option_units(null, i.id, v_now) u
    where i.collection_id = p_collection_id;
end;
$$;
revoke execute on function app.get_collection_option_stock(uuid) from public, anon;
grant  execute on function app.get_collection_option_stock(uuid) to authenticated;

comment on function app.get_collection_option_stock(uuid) is
  '20261213100000: per tier/item of one collection, its configured limit, units sold and units held by a live checkout. collection.draft. Read-only.';


-- ── 4. update_collection: target, and open min/max, after publication ───────

create or replace function app.update_collection(
  p_collection_id       uuid,
  p_name                text,
  p_category            public.collection_category,
  p_description         text default null,
  p_amount_model        public.amount_model default null,
  p_participation_mode  public.participation_mode default null,
  p_payment_plan        public.payment_plan default null,
  p_fixed_amount_kobo   bigint default null,
  p_min_amount_kobo     bigint default null,
  p_max_amount_kobo     bigint default null,
  p_target_amount_kobo  bigint default null,
  p_starts_at           timestamptz default null,
  p_deadline_at         timestamptz default null,
  p_visibility          public.collection_visibility default 'unlisted',
  p_allow_non_members   boolean default false,
  p_allow_anonymous     boolean default false,
  p_thank_you_message   text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before     jsonb;
  v_collection public.collections%rowtype;
  v_model      public.amount_model;
  v_mode       public.participation_mode;
  v_plan       public.payment_plan;
begin
  select * into v_collection from public.collections where id = p_collection_id;
  if v_collection.id is null then
    raise exception 'NOT_FOUND: collection % does not exist', p_collection_id using errcode = 'P0002';
  end if;

  perform app.require_permission(v_collection.community_id, 'collection.draft');

  if v_collection.status in ('closed', 'archived', 'suspended') then
    raise exception 'COLLECTION_NOT_EDITABLE: a % collection cannot be edited', v_collection.status
      using errcode = 'P0001',
            hint = 'Reopening is not supported. Create a new collection instead; the closed one keeps its record.';
  end if;

  if char_length(coalesce(p_name, '')) < 3 or char_length(p_name) > 80 then
    raise exception 'INVALID_NAME: collection name must be 3 to 80 characters' using errcode = 'P0001';
  end if;

  v_model := coalesce(p_amount_model, v_collection.amount_model);
  v_mode  := coalesce(p_participation_mode, v_collection.participation_mode);
  v_plan  := coalesce(p_payment_plan, v_collection.payment_plan);

  -- The amount lock: once a collection is published, what it asks each person
  -- to pay and how it is paid stay fixed (PRD 17.5). 20261213100000: the
  -- target is a goal, not a charge, so it is no longer part of the lock; the
  -- smallest and largest open amount bound only future gifts, so they may
  -- change with collection.change_amount.
  if v_collection.status <> 'draft' then
    if v_model is distinct from v_collection.amount_model
       or v_mode is distinct from v_collection.participation_mode
       or v_plan is distinct from v_collection.payment_plan
       or p_fixed_amount_kobo is distinct from v_collection.fixed_amount_kobo then
      raise exception 'AMOUNTS_LOCKED: a published collection''s amount and contribution rules cannot be changed'
        using errcode = 'P0001',
              hint = 'Changing them needs collection.change_amount, which requires a second approver (PRD 17.5). Close this collection and create a new one, or pause it and edit only its wording and deadline.';
    end if;
    if (p_min_amount_kobo is distinct from v_collection.min_amount_kobo
        or p_max_amount_kobo is distinct from v_collection.max_amount_kobo)
       and not app.has_permission(v_collection.community_id, 'collection.change_amount') then
      raise exception 'AMOUNT_CHANGE_NOT_PERMITTED: changing the smallest or largest amount on a published collection needs permission to change amounts'
        using errcode = 'P0001';
    end if;
  end if;

  if v_model = 'per_member' and v_mode <> 'managed' then
    raise exception 'INVALID_CONFIGURATION: a per-member amount needs a managed collection with a member list'
      using errcode = 'P0001';
  end if;
  if v_collection.schedule = 'recurring' and v_mode <> 'managed' then
    raise exception 'INVALID_CONFIGURATION: a recurring collection needs a managed collection with a member list'
      using errcode = 'P0001';
  end if;
  if p_starts_at is not null and p_deadline_at is not null and p_deadline_at <= p_starts_at then
    raise exception 'INVALID_DEADLINE: the deadline must be after the start date' using errcode = 'P0001';
  end if;
  if v_plan = 'installments_allowed' and p_deadline_at is null then
    raise exception 'INVALID_DEADLINE: a collection that allows installments needs a deadline (COL-03)'
      using errcode = 'P0001';
  end if;

  -- Draft rows may not yet have reached the amount step. The publish gate
  -- (`app.transition_collection_status`) still enforces the rule where it
  -- matters: a published fixed collection carries an amount.
  perform app.assert_amount_model_config(
    v_model, p_fixed_amount_kobo, p_min_amount_kobo, p_max_amount_kobo, p_target_amount_kobo,
    v_collection.status = 'draft'
  );

  -- Switching away from tiers while tier rows exist would leave rows the
  -- collection_tiers trigger forbids. Say so rather than letting the trigger
  -- raise TIER_ON_NON_TIERED_COLLECTION from under an unrelated action.
  if v_model <> 'tiers' and v_collection.amount_model = 'tiers'
     and exists (select 1 from public.collection_tiers where collection_id = p_collection_id) then
    raise exception 'TIERS_EXIST: remove the tiers before changing how contributors pay'
      using errcode = 'P0001';
  end if;

  v_before := to_jsonb(v_collection);

  update public.collections set
    name               = p_name,
    description        = p_description,
    category           = p_category,
    amount_model       = v_model,
    participation_mode = v_mode,
    payment_plan       = v_plan,
    fixed_amount_kobo  = p_fixed_amount_kobo,
    min_amount_kobo    = p_min_amount_kobo,
    max_amount_kobo    = p_max_amount_kobo,
    target_amount_kobo = p_target_amount_kobo,
    starts_at          = p_starts_at,
    deadline_at        = p_deadline_at,
    visibility         = p_visibility,
    allow_non_members  = p_allow_non_members,
    allow_anonymous    = p_allow_anonymous,
    thank_you_message  = p_thank_you_message
  where id = p_collection_id;

  perform app.write_audit_log(
    v_collection.community_id, 'officer', auth.uid(), 'collection.update', 'collection', p_collection_id,
    v_before, (select to_jsonb(c) from public.collections c where c.id = p_collection_id)
  );
end;
$$;


-- ── 5. set_collection_tiers: any editable status, matched by id ─────────────

create or replace function app.set_collection_tiers(
  p_collection_id uuid,
  p_tiers         jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_collection  public.collections%rowtype;
  v_published   boolean;
  v_now         timestamptz := now();
  v_item        jsonb;
  v_id          uuid;
  v_name        text;
  v_price       bigint;
  v_limit       integer;
  v_old         public.collection_tiers%rowtype;
  v_units       record;
  v_payload_ids uuid[] := '{}';
  v_names       text[] := '{}';
  v_prefixes    text[] := '{}';
  v_prefix      text;
  v_count       integer := 0;
  v_orphan      record;
  v_before      jsonb;
begin
  -- FOR SHARE matches checkout's lock on the collection: neither waits on the
  -- other's read, but a status change cannot happen underneath either.
  select * into v_collection from public.collections where id = p_collection_id for share;
  if v_collection.id is null then
    raise exception 'NOT_FOUND: collection % does not exist', p_collection_id using errcode = 'P0002';
  end if;

  perform app.require_permission(v_collection.community_id, 'collection.draft');

  if v_collection.status in ('closed', 'archived', 'suspended') then
    raise exception 'COLLECTION_NOT_EDITABLE: a % collection''s options cannot be changed', v_collection.status
      using errcode = 'P0001';
  end if;
  v_published := v_collection.status <> 'draft';

  if v_collection.amount_model <> 'tiers' then
    raise exception 'NOT_TIERED: this collection does not offer options to choose between'
      using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_tiers) <> 'array' then
    raise exception 'INVALID_TIERS: expected a list of options' using errcode = 'P0001';
  end if;
  if jsonb_array_length(p_tiers) = 0 then
    raise exception 'INVALID_TIERS: a tiered collection needs at least one option' using errcode = 'P0001';
  end if;
  if jsonb_array_length(p_tiers) > 50 then
    raise exception 'INVALID_TIERS: a collection can offer at most 50 options' using errcode = 'P0001';
  end if;

  -- Lock every existing row in id order — checkout's order — so a purchase in
  -- flight and this edit cannot both act on a stale count.
  perform 1 from public.collection_tiers where collection_id = p_collection_id order by id for update;

  select coalesce(jsonb_agg(to_jsonb(t) order by t.sort_order, t.name), '[]'::jsonb) into v_before
  from public.collection_tiers t where t.collection_id = p_collection_id;

  -- Pass one validates the whole payload and collects the IDs it claims. An
  -- ID in the payload must already belong to THIS collection: a tier ID from
  -- somewhere else is not adopted, it is refused (SEC-18).
  for v_item in select * from jsonb_array_elements(p_tiers)
  loop
    v_name  := nullif(trim(v_item ->> 'name'), '');
    v_price := (v_item ->> 'price_kobo')::bigint;
    v_limit := nullif(v_item ->> 'quantity_limit', '')::integer;

    if v_name is null or char_length(v_name) > 60 then
      raise exception 'INVALID_TIERS: every option needs a name of 60 characters or fewer' using errcode = 'P0001';
    end if;
    if v_price is null or v_price <= 0 then
      raise exception 'INVALID_TIERS: option "%" needs a price above zero', v_name using errcode = 'P0001';
    end if;

    if lower(v_name) = any (v_names) then
      raise exception 'DUPLICATE_TIER_NAME: two options are both called "%" — give each a distinct name', v_name
        using errcode = 'P0001',
              hint = 'Duplicate option names are what made the 2026-08-06 tier incident possible.';
    end if;
    v_names := v_names || lower(v_name);

    v_prefix := nullif(upper(trim(coalesce(v_item ->> 'code_prefix', ''))), '');
    if v_prefix is not null then
      if v_prefix !~ '^[A-Z0-9]{1,8}$' then
        raise exception 'INVALID_TIER_PREFIX: "%" must be 1 to 8 letters or digits', v_prefix
          using errcode = 'P0001';
      end if;
      if v_prefix = any (v_prefixes) then
        raise exception 'DUPLICATE_TIER_PREFIX: two options both use the prefix "%"', v_prefix
          using errcode = 'P0001',
                hint = 'Each option needs its own prefix, or references from different options would share a series.';
      end if;
      v_prefixes := v_prefixes || v_prefix;
    end if;

    v_id := nullif(v_item ->> 'id', '')::uuid;
    if v_id is not null then
      select * into v_old from public.collection_tiers
      where id = v_id and collection_id = p_collection_id;
      if v_old.id is null then
        raise exception 'NOT_FOUND: option % does not belong to this collection', v_id using errcode = 'P0002';
      end if;
      if v_id = any (v_payload_ids) then
        raise exception 'DUPLICATE_TIER_ID: option % appears twice in the same list', v_id using errcode = 'P0001';
      end if;
      v_payload_ids := v_payload_ids || v_id;

      -- A published price: future checkouts only, and only with the right.
      if v_published and v_price <> v_old.price_kobo then
        if not app.has_permission(v_collection.community_id, 'collection.change_amount') then
          raise exception 'PRICE_CHANGE_NOT_PERMITTED: changing the price of "%" needs permission to change amounts', v_old.name
            using errcode = 'P0001',
                  hint = 'Ask an officer who can change amounts. Payments already made keep the price they were made at.';
        end if;
        if exists (
          select 1 from public.obligations o
          where o.tier_id = v_id and o.status in ('unpaid', 'overdue')
        ) then
          raise exception 'TIER_PRICE_ASSIGNED: "%" has members assigned to it at its current price, so its price cannot change', v_old.name
            using errcode = 'P0001',
                  hint = 'Each assigned member owes the amount set when they were assigned. Add a new option at the new price instead.';
        end if;
      end if;

      -- A quantity never below what is sold plus what checkouts hold now.
      if v_limit is not null then
        select * into v_units from app.collection_option_units(v_id, null, v_now);
        if v_limit < v_units.sold + v_units.held then
          if v_units.held > 0 then
            raise exception 'QUANTITY_BELOW_SOLD: "%" has % sold and % in checkout right now, so it needs at least %', v_old.name,
              v_units.sold, v_units.held, v_units.sold + v_units.held
              using errcode = 'P0001',
                    hint = 'Units in checkout are released if the payment is not completed. Try again shortly, or stop selling this option instead.';
          end if;
          raise exception 'QUANTITY_BELOW_SOLD: "%" has already sold %, so its quantity cannot be lower than that', v_old.name, v_units.sold
            using errcode = 'P0001',
                  hint = 'Set it to at least the number sold, or stop selling this option instead.';
        end if;
      end if;
    elsif v_limit is not null and v_limit < 1 then
      raise exception 'INVALID_TIERS: option "%" needs a quantity of at least 1', v_name using errcode = 'P0001';
    end if;
  end loop;

  -- An option somebody is already assigned to cannot be dropped.
  for v_orphan in
    select t.id, t.name, count(o.id) as assigned
    from public.collection_tiers t
    join public.obligations o on o.tier_id = t.id
    where t.collection_id = p_collection_id
      and not (t.id = any (v_payload_ids))
    group by t.id, t.name
  loop
    raise exception
      'TIER_IN_USE: "%" cannot be removed — % member(s) are assigned to it', v_orphan.name, v_orphan.assigned
      using errcode = 'P0001',
            hint = 'Move those members to another option first, or hide this one instead of removing it.';
  end loop;

  -- An option anybody has bought, started paying for or been given a
  -- reference under is never deleted. The foreign keys would refuse it too;
  -- this names the option and says what to do instead.
  for v_orphan in
    select t.id, t.name
    from public.collection_tiers t
    where t.collection_id = p_collection_id
      and not (t.id = any (v_payload_ids))
      and (exists (select 1 from public.payment_attempt_lines l where l.tier_id = t.id)
        or exists (select 1 from public.contributor_references r where r.tier_id = t.id))
  loop
    raise exception 'TIER_HAS_PURCHASES: "%" has payments recorded against it, so it cannot be removed', v_orphan.name
      using errcode = 'P0001',
            hint = 'Stop selling it instead: it leaves the public page and stays in your records.';
  end loop;

  -- Step 1: park every existing row where nothing collides, so a two-way
  -- rename has room to happen (20260921180300).
  update public.collection_tiers
  set name = '__t:' || id::text, code_prefix = null
  where collection_id = p_collection_id;

  -- Step 2: the real values, on the rows that already exist. An omitted
  -- `hidden` keeps the stored value: re-saving the list never puts an option
  -- that was taken off sale back on it.
  v_count := 0;
  for v_item in select * from jsonb_array_elements(p_tiers)
  loop
    v_id := nullif(v_item ->> 'id', '')::uuid;
    if v_id is not null then
      update public.collection_tiers t
      set name            = trim(v_item ->> 'name'),
          description     = nullif(trim(v_item ->> 'description'), ''),
          price_kobo      = (v_item ->> 'price_kobo')::bigint,
          quantity_limit  = nullif(v_item ->> 'quantity_limit', '')::integer,
          per_order_limit = nullif(v_item ->> 'per_order_limit', '')::integer,
          code_prefix     = nullif(upper(trim(coalesce(v_item ->> 'code_prefix', ''))), ''),
          hidden          = coalesce((v_item ->> 'hidden')::boolean, t.hidden),
          sort_order      = coalesce(nullif(v_item ->> 'sort_order', '')::smallint, v_count::smallint)
      where t.id = v_id;
    end if;
    v_count := v_count + 1;
  end loop;

  -- Step 3: the rows the payload dropped, and the ones it added.
  delete from public.collection_tiers
  where collection_id = p_collection_id
    and not (id = any (v_payload_ids));

  v_count := 0;
  for v_item in select * from jsonb_array_elements(p_tiers)
  loop
    if nullif(v_item ->> 'id', '') is null then
      insert into public.collection_tiers (
        id, collection_id, community_id, name, description, price_kobo,
        quantity_limit, per_order_limit, code_prefix, hidden, sort_order
      ) values (
        app.uuid_generate_v7(), p_collection_id, v_collection.community_id,
        trim(v_item ->> 'name'),
        nullif(trim(v_item ->> 'description'), ''),
        (v_item ->> 'price_kobo')::bigint,
        nullif(v_item ->> 'quantity_limit', '')::integer,
        nullif(v_item ->> 'per_order_limit', '')::integer,
        nullif(upper(trim(coalesce(v_item ->> 'code_prefix', ''))), ''),
        coalesce((v_item ->> 'hidden')::boolean, false),
        coalesce(nullif(v_item ->> 'sort_order', '')::smallint, v_count::smallint)
      );
    end if;
    v_count := v_count + 1;
  end loop;

  perform app.write_audit_log(
    v_collection.community_id, 'officer', auth.uid(), 'collection.set_tiers', 'collection', p_collection_id,
    jsonb_build_object('tiers', v_before),
    jsonb_build_object(
      'option_count', v_count,
      'published', v_published,
      'tiers', (select coalesce(jsonb_agg(to_jsonb(t) order by t.sort_order, t.name), '[]'::jsonb)
                from public.collection_tiers t where t.collection_id = p_collection_id))
  );

  return v_count;
end;
$$;

comment on function app.set_collection_tiers(uuid, jsonb) is
  'ADR 0010. Matched by tier ID, never by display name; updated in place. 20261213100000: also after publication — a price change needs collection.change_amount and is refused while members are assigned at the old price; a quantity never goes below sold + held; a row with payments or references is never removed; omitted hidden keeps the stored value. Returns the number of options.';


-- ── 6. set_collection_items: the same rules, updated in place ───────────────
--
-- Was delete-then-insert. Every purchase line references its item with ON
-- DELETE RESTRICT, so that shape cannot survive a single sale: it now updates
-- in place, as set_collection_tiers has since 20260921180300.

create or replace function app.set_collection_items(
  p_collection_id uuid,
  p_items         jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_collection  public.collections%rowtype;
  v_published   boolean;
  v_now         timestamptz := now();
  v_item        jsonb;
  v_id          uuid;
  v_name        text;
  v_price       bigint;
  v_image       text;
  v_limit       integer;
  v_old         public.collection_items%rowtype;
  v_units       record;
  v_payload_ids uuid[] := '{}';
  v_names       text[] := '{}';
  v_count       integer := 0;
  v_orphan      record;
  v_before      jsonb;
begin
  select * into v_collection from public.collections where id = p_collection_id for share;
  if v_collection.id is null then
    raise exception 'NOT_FOUND: collection % does not exist', p_collection_id using errcode = 'P0002';
  end if;

  perform app.require_permission(v_collection.community_id, 'collection.draft');

  if v_collection.status in ('closed', 'archived', 'suspended') then
    raise exception 'COLLECTION_NOT_EDITABLE: a % collection''s items cannot be changed', v_collection.status
      using errcode = 'P0001';
  end if;
  v_published := v_collection.status <> 'draft';

  if v_collection.amount_model <> 'items' then
    raise exception 'NOT_ITEM_BASED: this collection does not sell items' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'INVALID_ITEMS: an item collection needs at least one item' using errcode = 'P0001';
  end if;
  if jsonb_array_length(p_items) > 50 then
    raise exception 'INVALID_ITEMS: a collection can offer at most 50 items' using errcode = 'P0001';
  end if;

  perform 1 from public.collection_items where collection_id = p_collection_id order by id for update;

  select coalesce(jsonb_agg(to_jsonb(i) order by i.sort_order, i.name), '[]'::jsonb) into v_before
  from public.collection_items i where i.collection_id = p_collection_id;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_name  := nullif(trim(v_item ->> 'name'), '');
    v_price := (v_item ->> 'price_kobo')::bigint;
    v_image := nullif(trim(v_item ->> 'image_url'), '');
    v_limit := nullif(v_item ->> 'quantity_available', '')::integer;

    if v_name is null or char_length(v_name) > 80 then
      raise exception 'INVALID_ITEMS: every item needs a name of 80 characters or fewer' using errcode = 'P0001';
    end if;
    if v_price is null or v_price <= 0 then
      raise exception 'INVALID_ITEMS: item "%" needs a price above zero', v_name using errcode = 'P0001';
    end if;
    if lower(v_name) = any (v_names) then
      raise exception 'DUPLICATE_ITEM_NAME: two items are both called "%" — give each a distinct name', v_name
        using errcode = 'P0001',
              hint = 'Two items with one name cannot be told apart on an order or a receipt.';
    end if;
    v_names := v_names || lower(v_name);

    -- SEC-18 (20260921110000): an image must be an object this collection's
    -- own upload path produced.
    if v_image is not null
       and v_image !~ (
         '^https?://[^/]+/storage/v1/object/public/collection-covers/'
         || v_collection.community_id::text || '/' || p_collection_id::text || '/items/'
       ) then
      raise exception 'INVALID_IMAGE: item "%" image must be uploaded to this collection', v_name
        using errcode = 'P0001',
              hint = 'The image is uploaded first; only the object it produced can be attached.';
    end if;

    v_id := nullif(v_item ->> 'id', '')::uuid;
    if v_id is not null then
      select * into v_old from public.collection_items where id = v_id and collection_id = p_collection_id;
      if v_old.id is null then
        raise exception 'NOT_FOUND: item % does not belong to this collection', v_id using errcode = 'P0002';
      end if;
      if v_id = any (v_payload_ids) then
        raise exception 'DUPLICATE_ITEM_ID: item % appears twice in the same list', v_id using errcode = 'P0001';
      end if;
      v_payload_ids := v_payload_ids || v_id;

      if v_published and v_price <> v_old.price_kobo
         and not app.has_permission(v_collection.community_id, 'collection.change_amount') then
        raise exception 'PRICE_CHANGE_NOT_PERMITTED: changing the price of "%" needs permission to change amounts', v_old.name
          using errcode = 'P0001',
                hint = 'Ask an officer who can change amounts. Orders already placed keep the price they were placed at.';
      end if;

      if v_limit is not null then
        select * into v_units from app.collection_option_units(null, v_id, v_now);
        if v_limit < v_units.sold + v_units.held then
          if v_units.held > 0 then
            raise exception 'QUANTITY_BELOW_SOLD: "%" has % sold and % in checkout right now, so it needs at least %', v_old.name,
              v_units.sold, v_units.held, v_units.sold + v_units.held
              using errcode = 'P0001',
                    hint = 'Units in checkout are released if the payment is not completed. Try again shortly, or stop selling this item instead.';
          end if;
          raise exception 'QUANTITY_BELOW_SOLD: "%" has already sold %, so its quantity cannot be lower than that', v_old.name, v_units.sold
            using errcode = 'P0001',
                  hint = 'Set it to at least the number sold, or stop selling this item instead.';
        end if;
      end if;
    end if;
  end loop;

  for v_orphan in
    select i.id, i.name
    from public.collection_items i
    where i.collection_id = p_collection_id
      and not (i.id = any (v_payload_ids))
      and exists (select 1 from public.payment_attempt_lines l where l.item_id = i.id)
  loop
    raise exception 'ITEM_HAS_PURCHASES: "%" has payments recorded against it, so it cannot be removed', v_orphan.name
      using errcode = 'P0001',
            hint = 'Stop selling it instead: it leaves the public page and stays in your records.';
  end loop;

  -- Park, write, then delete and insert — the order set_collection_tiers uses,
  -- for the reason it gives: two items swapping names must not collide.
  update public.collection_items
  set name = '__i:' || id::text
  where collection_id = p_collection_id;

  v_count := 0;
  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_id := nullif(v_item ->> 'id', '')::uuid;
    if v_id is not null then
      update public.collection_items i
      set name               = trim(v_item ->> 'name'),
          description        = nullif(trim(v_item ->> 'description'), ''),
          price_kobo         = (v_item ->> 'price_kobo')::bigint,
          quantity_available = nullif(v_item ->> 'quantity_available', '')::integer,
          max_per_order      = nullif(v_item ->> 'max_per_order', '')::integer,
          image_url          = nullif(trim(v_item ->> 'image_url'), ''),
          hidden             = coalesce((v_item ->> 'hidden')::boolean, i.hidden),
          sort_order         = coalesce(nullif(v_item ->> 'sort_order', '')::smallint, v_count::smallint)
      where i.id = v_id;
    end if;
    v_count := v_count + 1;
  end loop;

  delete from public.collection_items
  where collection_id = p_collection_id
    and not (id = any (v_payload_ids));

  v_count := 0;
  for v_item in select * from jsonb_array_elements(p_items)
  loop
    if nullif(v_item ->> 'id', '') is null then
      insert into public.collection_items (
        id, collection_id, community_id, name, description, price_kobo,
        quantity_available, max_per_order, image_url, hidden, sort_order
      ) values (
        app.uuid_generate_v7(), p_collection_id, v_collection.community_id,
        trim(v_item ->> 'name'),
        nullif(trim(v_item ->> 'description'), ''),
        (v_item ->> 'price_kobo')::bigint,
        nullif(v_item ->> 'quantity_available', '')::integer,
        nullif(v_item ->> 'max_per_order', '')::integer,
        nullif(trim(v_item ->> 'image_url'), ''),
        coalesce((v_item ->> 'hidden')::boolean, false),
        coalesce(nullif(v_item ->> 'sort_order', '')::smallint, v_count::smallint)
      );
    end if;
    v_count := v_count + 1;
  end loop;

  perform app.write_audit_log(
    v_collection.community_id, 'officer', auth.uid(), 'collection.set_items', 'collection', p_collection_id,
    jsonb_build_object('items', v_before),
    jsonb_build_object(
      'item_count', v_count,
      'published', v_published,
      'items', (select coalesce(jsonb_agg(to_jsonb(i) order by i.sort_order, i.name), '[]'::jsonb)
                from public.collection_items i where i.collection_id = p_collection_id))
  );

  return v_count;
end;
$$;

comment on function app.set_collection_items(uuid, jsonb) is
  'Matched by item id, never by display name (ADR 0010), updated in place. 20261213100000: also after publication — a price change needs collection.change_amount; a quantity never goes below sold + held; an item with payments is never removed; omitted hidden keeps the stored value. Each image_url must be an object this collection''s own upload path produced (SEC-18).';


-- ── 7. set_collection_fields: reword and add after publication ──────────────

create or replace function app.set_collection_fields(
  p_collection_id uuid,
  p_fields        jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_collection public.collections%rowtype;
  v_published  boolean;
  v_item       jsonb;
  v_key        text;
  v_label      text;
  v_type       public.member_attribute_type;
  v_options    text[];
  v_required   boolean;
  v_old        public.collection_fields%rowtype;
  v_keys       text[] := '{}';
  v_dropped    record;
  v_count      integer := 0;
  v_before     jsonb;
begin
  select * into v_collection from public.collections where id = p_collection_id;
  if v_collection.id is null then
    raise exception 'NOT_FOUND: collection % does not exist', p_collection_id using errcode = 'P0002';
  end if;

  perform app.require_permission(v_collection.community_id, 'collection.draft');

  if v_collection.status in ('closed', 'archived', 'suspended') then
    raise exception 'COLLECTION_NOT_EDITABLE: a % collection''s questions cannot be changed', v_collection.status
      using errcode = 'P0001';
  end if;
  v_published := v_collection.status <> 'draft';

  if jsonb_typeof(p_fields) <> 'array' then
    raise exception 'INVALID_FIELDS: expected a list of questions' using errcode = 'P0001';
  end if;
  if jsonb_array_length(p_fields) > 10 then
    raise exception 'INVALID_FIELDS: a collection can ask at most 10 questions' using errcode = 'P0001';
  end if;

  select coalesce(jsonb_agg(to_jsonb(f) order by f.sort_order), '[]'::jsonb) into v_before
  from public.collection_fields f where f.collection_id = p_collection_id;

  -- Validate the whole payload before anything is written.
  for v_item in select * from jsonb_array_elements(p_fields)
  loop
    v_key   := lower(nullif(trim(v_item ->> 'key'), ''));
    v_label := nullif(trim(v_item ->> 'label'), '');
    v_type  := (v_item ->> 'type')::public.member_attribute_type;

    if v_key is null or v_key !~ '^[a-z][a-z0-9_]{0,38}$' then
      raise exception 'INVALID_FIELDS: question key "%" must start with a letter and use only letters, numbers and underscores', coalesce(v_key, '')
        using errcode = 'P0001';
    end if;
    if v_label is null or char_length(v_label) > 80 then
      raise exception 'INVALID_FIELDS: every question needs a label of 80 characters or fewer' using errcode = 'P0001';
    end if;
    if v_key = any (v_keys) then
      raise exception 'DUPLICATE_FIELD_KEY: two questions share the key "%"', v_key using errcode = 'P0001';
    end if;
    v_keys := v_keys || v_key;

    if v_type = 'single_select' and not exists (
      select 1 from jsonb_array_elements_text(coalesce(v_item -> 'options', '[]'::jsonb)) o where trim(o) <> ''
    ) then
      raise exception 'INVALID_FIELDS: question "%" is a choice, so it needs at least one option', v_label
        using errcode = 'P0001';
    end if;

    if v_published then
      select * into v_old from public.collection_fields where collection_id = p_collection_id and key = v_key;
      if v_old.id is not null then
        if v_old.type <> v_type then
          raise exception 'FIELD_TYPE_LOCKED: "%" already collects answers as %, so its type cannot change', v_old.label, v_old.type
            using errcode = 'P0001',
                  hint = 'Add a new question of the type you need instead.';
        end if;
      elsif coalesce((v_item ->> 'required')::boolean, false) then
        raise exception 'NEW_FIELD_MUST_BE_OPTIONAL: "%" is new, so it must be optional — people have already contributed without answering it', v_label
          using errcode = 'P0001';
      end if;
    end if;
  end loop;

  if v_published then
    -- A question with answers is never removed: each answer is stored against
    -- its key, and the records need its label to be read.
    for v_dropped in
      select f.key, f.label
      from public.collection_fields f
      where f.collection_id = p_collection_id
        and not (f.key = any (v_keys))
        and exists (
          select 1 from public.contribution_intents i
          where i.collection_id = p_collection_id and i.answers ? f.key
        )
    loop
      raise exception 'FIELD_HAS_ANSWERS: "%" has answers recorded, so it cannot be removed', v_dropped.label
        using errcode = 'P0001',
              hint = 'Make it optional instead.';
    end loop;

    delete from public.collection_fields
    where collection_id = p_collection_id and not (key = any (v_keys));
  else
    delete from public.collection_fields where collection_id = p_collection_id;
  end if;

  v_count := 0;
  for v_item in select * from jsonb_array_elements(p_fields)
  loop
    v_key      := lower(nullif(trim(v_item ->> 'key'), ''));
    v_label    := nullif(trim(v_item ->> 'label'), '');
    v_type     := (v_item ->> 'type')::public.member_attribute_type;
    v_required := coalesce((v_item ->> 'required')::boolean, false);

    if v_type = 'single_select' then
      select array_agg(trim(value)) into v_options
      from jsonb_array_elements_text(coalesce(v_item -> 'options', '[]'::jsonb))
      where trim(value) <> '';
    else
      v_options := null;
    end if;

    if v_published and exists (
      select 1 from public.collection_fields where collection_id = p_collection_id and key = v_key
    ) then
      update public.collection_fields
      set label      = v_label,
          options    = v_options,
          required   = v_required,
          sort_order = coalesce(nullif(v_item ->> 'sort_order', '')::smallint, v_count::smallint)
      where collection_id = p_collection_id and key = v_key;
    else
      insert into public.collection_fields (
        collection_id, community_id, key, label, type, options, required, sort_order
      ) values (
        p_collection_id, v_collection.community_id, v_key, v_label, v_type, v_options, v_required,
        coalesce(nullif(v_item ->> 'sort_order', '')::smallint, v_count::smallint)
      );
    end if;

    v_count := v_count + 1;
  end loop;

  perform app.write_audit_log(
    v_collection.community_id, 'officer', auth.uid(), 'collection.set_fields', 'collection', p_collection_id,
    jsonb_build_object('fields', v_before),
    jsonb_build_object('question_count', v_count, 'published', v_published)
  );

  return v_count;
end;
$$;

comment on function app.set_collection_fields(uuid, jsonb) is
  '20261213100000: a draft''s questions are replaced wholesale. A published collection''s are matched by key: labels, choices, order and whether required may change; a new question must be optional; a type never changes; a question with answers is never removed.';
