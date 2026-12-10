-- Rollback for supabase/migrations/20261213100000_published_collection_editing.sql
--
-- Recreates the five function bodies exactly as they were before that
-- migration, each from the last migration that defined it:
--   app.stock_remaining       20261111100100_payment_functions.sql
--   app.update_collection     20261110100000_update_collection_allows_draft_missing_amount.sql
--   app.set_collection_tiers  20260921180300_set_collection_tiers_keeps_rows.sql
--   app.set_collection_items  20260921110000_collection_item_image_validation.sql
--   app.set_collection_fields 20260919120000_collection_and_obligation_functions.sql
-- restores their comments, and drops the two functions and four indexes the
-- migration added. CREATE OR REPLACE keeps the EXECUTE grants, which the
-- migration did not change. Writes no row.
--
-- Generated from those files (the last `create ... function` statement for
-- each, verbatim) and tested: applied to a copy of the itest database, the
-- pre-migration pgTAP tests 08 and 13 pass again
-- (scripts/verify/option-stock-concurrency.mjs is not meant to pass after it).
--
-- Rows written while the migration was live stay valid: no table or column
-- changed. Two things to check first, because the old rules cannot see them:
--   · an option or item given a limit after selling while unlimited — the old
--     app.stock_remaining does not count those earlier sales, so it could
--     sell its whole limit again. Re-check such limits by hand.
--   · a published collection's options, items and questions are frozen again
--     (TIERS_LOCKED / ITEMS_LOCKED / FIELDS_LOCKED); the web code that edits
--     them must be rolled back first.
--
-- Run in one transaction, then:
--   delete from supabase_migrations.schema_migrations where version = '20261213100000';

begin;

-- ── app.stock_remaining, from 20261111100100_payment_functions.sql ──

create or replace function app.stock_remaining(p_tier_id uuid, p_item_id uuid, p_exclude_attempt uuid, p_now timestamptz)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit integer;
  v_held  integer;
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

  return v_limit - v_held;
end;
$$;

-- no earlier comment

-- ── app.update_collection, from 20261110100000_update_collection_allows_draft_missing_amount.sql ──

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

  -- The amount lock: once a collection is published, what it asks people to
  -- pay is fixed. `collection.change_amount` is the permission for changing
  -- it, and it requires a second approver (PRD 17.5).
  if v_collection.status <> 'draft' then
    if v_model is distinct from v_collection.amount_model
       or v_mode is distinct from v_collection.participation_mode
       or v_plan is distinct from v_collection.payment_plan
       or p_fixed_amount_kobo  is distinct from v_collection.fixed_amount_kobo
       or p_min_amount_kobo    is distinct from v_collection.min_amount_kobo
       or p_max_amount_kobo    is distinct from v_collection.max_amount_kobo
       or p_target_amount_kobo is distinct from v_collection.target_amount_kobo then
      raise exception 'AMOUNTS_LOCKED: a published collection''s amounts and contribution rules cannot be changed'
        using errcode = 'P0001',
              hint = 'Changing them needs collection.change_amount, which requires a second approver (PRD 17.5). Close this collection and create a new one, or pause it and edit only its wording and deadline.';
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

-- no earlier comment

-- ── app.set_collection_tiers, from 20260921180300_set_collection_tiers_keeps_rows.sql ──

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
  v_collection public.collections%rowtype;
  v_item       jsonb;
  v_id         uuid;
  v_name       text;
  v_price      bigint;
  v_payload_ids uuid[] := '{}';
  v_names      text[] := '{}';
  v_prefixes   text[] := '{}';
  v_prefix     text;
  v_count      integer := 0;
  v_orphan     record;
begin
  select * into v_collection from public.collections where id = p_collection_id;
  if v_collection.id is null then
    raise exception 'NOT_FOUND: collection % does not exist', p_collection_id using errcode = 'P0002';
  end if;

  perform app.require_permission(v_collection.community_id, 'collection.draft');

  if v_collection.status <> 'draft' then
    raise exception 'TIERS_LOCKED: options can only be changed while the collection is a draft'
      using errcode = 'P0001',
            hint = 'Hide an option instead — a sold option is hidden, never removed (PRD 4.7).';
  end if;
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

  -- Pass one validates the whole payload and collects the IDs it claims. An
  -- ID in the payload must already belong to THIS collection: a tier ID from
  -- somewhere else is not adopted, it is refused (SEC-18).
  for v_item in select * from jsonb_array_elements(p_tiers)
  loop
    v_name  := nullif(trim(v_item ->> 'name'), '');
    v_price := (v_item ->> 'price_kobo')::bigint;

    if v_name is null or char_length(v_name) > 60 then
      raise exception 'INVALID_TIERS: every option needs a name of 60 characters or fewer' using errcode = 'P0001';
    end if;
    if v_price is null or v_price <= 0 then
      raise exception 'INVALID_TIERS: option "%" needs a price above zero', v_name using errcode = 'P0001';
    end if;

    -- The duplicate-name refusal, raised here with the offending name rather
    -- than left to collection_tiers_unique_name's index violation. Both hold;
    -- only one of them is a sentence an organiser can act on.
    if lower(v_name) = any (v_names) then
      raise exception 'DUPLICATE_TIER_NAME: two options are both called "%" — give each a distinct name', v_name
        using errcode = 'P0001',
              hint = 'Duplicate option names are what made the 2026-08-06 tier incident possible.';
    end if;
    v_names := v_names || lower(v_name);

    -- M7.6 part K: the prefix an option's references are numbered under. Two
    -- options sharing one would merge two series that are supposed to be
    -- separate, so it is refused in the same breath as a duplicate name.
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
      if not exists (
        select 1 from public.collection_tiers
        where id = v_id and collection_id = p_collection_id
      ) then
        raise exception 'NOT_FOUND: option % does not belong to this collection', v_id using errcode = 'P0002';
      end if;
      if v_id = any (v_payload_ids) then
        raise exception 'DUPLICATE_TIER_ID: option % appears twice in the same list', v_id using errcode = 'P0001';
      end if;
      v_payload_ids := v_payload_ids || v_id;
    end if;
  end loop;

  -- An option somebody is already assigned to cannot be dropped. The foreign
  -- key would stop it anyway; this stops it with a sentence that names the
  -- option rather than the constraint.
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

  -- Step 1: park EVERY existing row somewhere nothing collides, so a two-way
  -- rename has room to happen. `__t:<uuid>` is 39 characters, inside the
  -- 1..60 the name constraint allows, and unique by construction.
  --
  -- Every row, not only the survivors: an option being dropped still holds
  -- its name and its prefix until step 3 deletes it, and a survivor taking
  -- over that name — "VIP" moving from the option you removed to the one you
  -- kept — would collide against a row that is on its way out.
  update public.collection_tiers
  set name = '__t:' || id::text, code_prefix = null
  where collection_id = p_collection_id;

  -- Step 2: the real values, on the rows that already exist.
  v_count := 0;
  for v_item in select * from jsonb_array_elements(p_tiers)
  loop
    v_id := nullif(v_item ->> 'id', '')::uuid;
    if v_id is not null then
      update public.collection_tiers
      set name            = trim(v_item ->> 'name'),
          description     = nullif(trim(v_item ->> 'description'), ''),
          price_kobo      = (v_item ->> 'price_kobo')::bigint,
          quantity_limit  = nullif(v_item ->> 'quantity_limit', '')::integer,
          per_order_limit = nullif(v_item ->> 'per_order_limit', '')::integer,
          code_prefix     = nullif(upper(trim(coalesce(v_item ->> 'code_prefix', ''))), ''),
          hidden          = coalesce((v_item ->> 'hidden')::boolean, false),
          sort_order      = coalesce(nullif(v_item ->> 'sort_order', '')::smallint, v_count::smallint)
      where id = v_id;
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
        v_count::smallint
      );
    end if;
    v_count := v_count + 1;
  end loop;

  perform app.write_audit_log(
    v_collection.community_id, 'officer', auth.uid(), 'collection.set_tiers', 'collection', p_collection_id,
    null, jsonb_build_object('option_count', v_count)
  );

  return v_count;
end;
$$;

-- comment from 20260921180300_set_collection_tiers_keeps_rows.sql
comment on function app.set_collection_tiers(uuid, jsonb) is
  'ADR 0010. Matched by tier ID, never by display name, and now updated in place rather than replaced — an option a member is assigned to keeps its row (M7.6). Draft only: after publication a price is part of the published offer. Returns the number of options.';

-- ── app.set_collection_items, from 20260921110000_collection_item_image_validation.sql ──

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
  v_collection public.collections%rowtype;
  v_item       jsonb;
  v_id         uuid;
  v_name       text;
  v_price      bigint;
  v_image      text;
  v_payload_ids uuid[] := '{}';
  v_names      text[] := '{}';
  v_created_at jsonb   := '{}'::jsonb;
  v_count      integer := 0;
begin
  select * into v_collection from public.collections where id = p_collection_id;
  if v_collection.id is null then
    raise exception 'NOT_FOUND: collection % does not exist', p_collection_id using errcode = 'P0002';
  end if;

  perform app.require_permission(v_collection.community_id, 'collection.draft');

  if v_collection.status <> 'draft' then
    raise exception 'ITEMS_LOCKED: items can only be changed while the collection is a draft'
      using errcode = 'P0001',
            hint = 'Hide an item instead — a sold item is hidden, never removed.';
  end if;
  if v_collection.amount_model <> 'items' then
    raise exception 'NOT_ITEM_BASED: this collection does not sell items' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'INVALID_ITEMS: an item collection needs at least one item' using errcode = 'P0001';
  end if;
  if jsonb_array_length(p_items) > 50 then
    raise exception 'INVALID_ITEMS: a collection can offer at most 50 items' using errcode = 'P0001';
  end if;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_name  := nullif(trim(v_item ->> 'name'), '');
    v_price := (v_item ->> 'price_kobo')::bigint;
    v_image := nullif(trim(v_item ->> 'image_url'), '');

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

    -- Same rule as a collection's own flyer: an image must be an object this
    -- collection's own upload path produced, not an arbitrary URL rendered on
    -- a page anyone with the link can open.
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
      if not exists (select 1 from public.collection_items where id = v_id and collection_id = p_collection_id) then
        raise exception 'NOT_FOUND: item % does not belong to this collection', v_id using errcode = 'P0002';
      end if;
      v_payload_ids := v_payload_ids || v_id;
    end if;
  end loop;

  -- Delete-then-insert, carrying created_at across, for the reason
  -- set_collection_tiers states: a unique name index makes a row-by-row rename
  -- of two items into each other's names fail halfway.
  select coalesce(jsonb_object_agg(id::text, to_jsonb(created_at)), '{}'::jsonb)
    into v_created_at
  from public.collection_items where collection_id = p_collection_id;

  delete from public.collection_items where collection_id = p_collection_id;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_id := coalesce(nullif(v_item ->> 'id', '')::uuid, app.uuid_generate_v7());

    insert into public.collection_items (
      id, collection_id, community_id, name, description, price_kobo,
      quantity_available, max_per_order, image_url, hidden, sort_order, created_at
    ) values (
      v_id, p_collection_id, v_collection.community_id,
      trim(v_item ->> 'name'),
      nullif(trim(v_item ->> 'description'), ''),
      (v_item ->> 'price_kobo')::bigint,
      nullif(v_item ->> 'quantity_available', '')::integer,
      nullif(v_item ->> 'max_per_order', '')::integer,
      nullif(trim(v_item ->> 'image_url'), ''),
      coalesce((v_item ->> 'hidden')::boolean, false),
      coalesce(nullif(v_item ->> 'sort_order', '')::smallint, v_count::smallint),
      coalesce((v_created_at ->> v_id::text)::timestamptz, now())
    );

    v_count := v_count + 1;
  end loop;

  perform app.write_audit_log(
    v_collection.community_id, 'officer', auth.uid(), 'collection.set_items', 'collection', p_collection_id,
    null, jsonb_build_object('item_count', v_count)
  );

  return v_count;
end;
$$;

-- comment from 20260921110000_collection_item_image_validation.sql
comment on function app.set_collection_items(uuid, jsonb) is
  'Full replace matched by item id, never by display name (ADR 0010 applied to items). Draft only: a published price is part of the offer. Each item''s image_url, if set, must be an object this collection''s own upload path produced (SEC-18).';

-- ── app.set_collection_fields, from 20260919120000_collection_and_obligation_functions.sql ──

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
  v_item       jsonb;
  v_key        text;
  v_label      text;
  v_type       public.member_attribute_type;
  v_options    text[];
  v_keys       text[] := '{}';
  v_count      integer := 0;
begin
  select * into v_collection from public.collections where id = p_collection_id;
  if v_collection.id is null then
    raise exception 'NOT_FOUND: collection % does not exist', p_collection_id using errcode = 'P0002';
  end if;

  perform app.require_permission(v_collection.community_id, 'collection.draft');

  if v_collection.status <> 'draft' then
    raise exception 'FIELDS_LOCKED: questions can only be changed while the collection is a draft'
      using errcode = 'P0001',
            hint = 'A question key identifies the answers already given against it, so it is fixed once contributors can see the page.';
  end if;
  if jsonb_typeof(p_fields) <> 'array' then
    raise exception 'INVALID_FIELDS: expected a list of questions' using errcode = 'P0001';
  end if;
  if jsonb_array_length(p_fields) > 10 then
    raise exception 'INVALID_FIELDS: a collection can ask at most 10 questions' using errcode = 'P0001';
  end if;

  delete from public.collection_fields where collection_id = p_collection_id;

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

    if v_type = 'single_select' then
      select array_agg(trim(value)) into v_options
      from jsonb_array_elements_text(coalesce(v_item -> 'options', '[]'::jsonb))
      where trim(value) <> '';

      if v_options is null or array_length(v_options, 1) is null then
        raise exception 'INVALID_FIELDS: question "%" is a choice, so it needs at least one option', v_label
          using errcode = 'P0001';
      end if;
    else
      v_options := null;
    end if;

    insert into public.collection_fields (
      collection_id, community_id, key, label, type, options, required, sort_order
    ) values (
      p_collection_id, v_collection.community_id, v_key, v_label, v_type, v_options,
      coalesce((v_item ->> 'required')::boolean, false),
      coalesce(nullif(v_item ->> 'sort_order', '')::smallint, v_count::smallint)
    );

    v_count := v_count + 1;
  end loop;

  perform app.write_audit_log(
    v_collection.community_id, 'officer', auth.uid(), 'collection.set_fields', 'collection', p_collection_id,
    null, jsonb_build_object('question_count', v_count)
  );

  return v_count;
end;
$$;

-- comment from 20260919120000_collection_and_obligation_functions.sql
comment on function app.set_collection_fields(uuid, jsonb) is
  'PRD 4.3: up to ten collection-specific questions, separate from the payment contact details every contributor gives. Draft only — a key identifies the answers stored against it.';

-- ── What the migration added ──

drop function app.get_collection_option_stock(uuid);
drop function app.collection_option_units(uuid, uuid, timestamptz);
drop index public.contribution_lines_tier_idx;
drop index public.contribution_lines_item_idx;
drop index public.payment_attempt_lines_tier_idx;
drop index public.payment_attempt_lines_item_idx;

commit;
