-- ─────────────────────────────────────────────────────────────────────────────
-- 20261130100000 — Publish readiness, and scheduled collections that open
--
-- Two defects in the collection lifecycle, both found by reading the code:
--
-- 1. AN INCOMPLETE DRAFT COULD BE PUBLISHED.
--    The publish gate (app.publish_collection, and the draft branch of
--    app.transition_collection_status) checked three things: a fixed amount,
--    one visible tier, a deadline not passed. An item collection with no
--    items, a group collection whose groups were all archived, an event with
--    no date and a recurring collection with no schedule all published. The
--    draft page offered "Review and publish" for every draft regardless.
--
--    Now ONE function, app.collection_publish_problems(collection), lists
--    what is missing, per section of the creation flow. Both publish paths
--    refuse with the first problem; the web reads the whole list to decide
--    between "Review and publish" and "Continue editing" and to send the host
--    to the step that needs attention. The rules live here, once.
--
-- 2. A COLLECTION WITH A FUTURE OPENING DATE NEVER OPENED.
--    Publishing with starts_at in the future resolves to 'scheduled'. Nothing
--    ever moved a scheduled collection to 'active': no job, no trigger, no
--    host action ('scheduled' offers only Pause and Close). Payment start
--    requires status = 'active' (app.create_payment_attempt), and the public
--    page served only active/paused/closed — so such a collection 404'd for
--    ever and could never take a contribution.
--
--    Now:
--      · publish decides scheduled vs active by the D-29 window (Lagos
--        calendar date), the same rule the payment start uses, instead of
--        comparing instants — a 09:00 opening "today" is open today;
--      · app.open_due_scheduled_collections(limit) moves every scheduled
--        collection whose opening date has arrived to active, with the same
--        audit action the manual transition writes ('collection.activate').
--        The worker calls it every minute (apps/worker/src/collection-opening.ts),
--        wherever its connection may execute it — the same arrangement as
--        app.release_due_settlements;
--      · the public page serves a scheduled collection (with its opening
--        date) so a contributor sees "opens on …" instead of a 404. Payment
--        is still refused before the opening date by app.create_payment_attempt,
--        which is NOT changed by this migration (status must be 'active', and
--        the D-29 window is checked again).
--
-- What it does NOT do: no table, column, constraint or index is created,
-- changed or dropped. No payment, ledger, settlement, fee, withdrawal or
-- membership-pass function is changed. The only data written is by
-- app.open_due_scheduled_collections when it is called (status
-- scheduled → active plus an audit row), which is the transition a host
-- could already make by hand through app.transition_collection_status.
--
-- Rollback (no data lost; existing rows are not touched by this migration):
--   1. Roll back the web and worker code first.
--   2. Restore app.publish_collection from 20261028100000 and
--      app.transition_collection_status from 20260919120000 verbatim
--      (create or replace — grants are kept).
--   3. drop function app.open_due_scheduled_collections(integer);
--      drop function app.collection_publish_problems(uuid);
--   4. drop function app.get_public_collection(text, text); recreate it
--      verbatim from 20260921190100 with its revoke/grant/comment; restore
--      app.get_public_collection_tiers (20260917121000) and
--      app.get_public_collection_items (20260920160300) verbatim.
--   5. delete from supabase_migrations.schema_migrations where version = '20261130100000';
--   Collections opened by the job while this was live stay 'active', which
--   is the state they should have reached anyway.
-- ─────────────────────────────────────────────────────────────────────────────


-- ── 1. What a draft still needs before it can be published ──────────────────
--
-- `section` is the creation-flow section the host must revisit, in the web's
-- vocabulary (apps/web/app/c/[slug]/collections/new/flows.ts SectionKind):
-- basics, amount, tiers, items, event, audience, schedule, timing.
-- `code` is stable for programs; `message` is what a host reads.
--
-- Order is the order of the creation flow, so "the first problem" is the
-- earliest step that needs attention.
create or replace function app.collection_publish_problems(p_collection_id uuid)
returns table (code text, section text, message text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_collection public.collections%rowtype;
begin
  select * into v_collection from public.collections where id = p_collection_id;
  if v_collection.id is null then
    raise exception 'NOT_FOUND: collection % does not exist', p_collection_id using errcode = 'P0002';
  end if;

  -- A client session needs to be able to work on the collection. A server
  -- session (no client role: tests, operator tooling) may read the list.
  if coalesce(nullif(current_setting('role', true), ''), 'none') in ('anon', 'authenticated')
     and not (app.has_permission(v_collection.community_id, 'collection.draft')
              or app.has_permission(v_collection.community_id, 'collection.publish')) then
    raise exception 'FORBIDDEN: missing permission collection.draft in community %', v_collection.community_id
      using errcode = '42501';
  end if;

  if length(btrim(coalesce(v_collection.name, ''))) < 3 then
    return query select 'NAME_MISSING'::text, 'basics'::text, 'Give it a name of at least 3 characters.'::text;
  end if;

  if v_collection.category = 'event' and v_collection.event_starts_at is null then
    return query select 'EVENT_DATE_MISSING'::text, 'event'::text, 'Say when the event starts.'::text;
  end if;

  if v_collection.amount_model = 'fixed' and coalesce(v_collection.fixed_amount_kobo, 0) <= 0 then
    return query select 'AMOUNT_MISSING'::text, 'amount'::text, 'Set the amount each person pays.'::text;
  end if;

  if v_collection.amount_model = 'tiers' and not exists (
    select 1 from public.collection_tiers t where t.collection_id = p_collection_id and not t.hidden
  ) then
    return query select 'TIERS_MISSING'::text, 'tiers'::text, 'Add at least one option people can choose.'::text;
  end if;

  if v_collection.amount_model = 'items' and not exists (
    select 1 from public.collection_items i where i.collection_id = p_collection_id and not i.hidden
  ) then
    return query select 'ITEMS_MISSING'::text, 'items'::text, 'Add at least one item people can order.'::text;
  end if;

  if v_collection.schedule = 'recurring' and not exists (
    select 1 from public.collection_recurrences r where r.collection_id = p_collection_id
  ) then
    return query select 'SCHEDULE_MISSING'::text, 'schedule'::text, 'Say how often it repeats.'::text;
  end if;

  if v_collection.audience_mode = 'groups' and not exists (
    select 1
    from public.collection_audience_groups ag
    join public.member_groups g on g.id = ag.group_id
    where ag.collection_id = p_collection_id and g.archived_at is null
  ) then
    return query select 'GROUPS_MISSING'::text, 'audience'::text, 'Choose at least one group it is for.'::text;
  end if;

  if app.collection_window_state(v_collection.starts_at, v_collection.deadline_at, now()) = 'closed' then
    return query select 'CLOSING_DATE_PASSED'::text, 'timing'::text,
      'The closing date has already passed. Choose a later one, or remove it.'::text;
  end if;

  return;
end;
$$;

comment on function app.collection_publish_problems(uuid) is
  'What a collection still needs before it can be published, one row per problem, in creation-flow order '
  '(code, section, message). Empty = publishable. Both publish paths refuse with the first row; the web uses the '
  'list to offer "Continue editing" instead of "Review and publish". Needs collection.draft or collection.publish.';

revoke all on function app.collection_publish_problems(uuid) from public, anon;
grant execute on function app.collection_publish_problems(uuid) to authenticated;


-- ── 2. app.publish_collection — 20261028100000, with the gate above ─────────
-- Changed from 20261028100000: the three inline preconditions are replaced
-- by app.collection_publish_problems, and scheduled-vs-active is decided by
-- the D-29 window. Everything else is verbatim.
create or replace function app.publish_collection(
  p_collection_id uuid,
  p_expected      public.collection_status,
  p_reason        text default null,
  p_notify_target text default 'all'
)
returns public.collection_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_collection public.collections%rowtype;
  v_resolved   public.collection_status;
  v_problem    record;
  v_action     text;
begin
  if p_notify_target is null or p_notify_target not in ('all', 'unpaid', 'none') then
    raise exception 'INVALID_NOTIFY_TARGET: p_notify_target must be one of all, unpaid, none; got %', p_notify_target
      using errcode = '22023';
  end if;

  select * into v_collection from public.collections where id = p_collection_id;
  if v_collection.id is null then
    raise exception 'NOT_FOUND: collection % does not exist', p_collection_id using errcode = 'P0002';
  end if;

  perform app.require_permission(v_collection.community_id, 'collection.publish');

  if v_collection.status <> p_expected then
    raise exception 'STATUS_CONFLICT: collection % is %, not %', p_collection_id, v_collection.status, p_expected
      using errcode = 'P0001',
            hint = 'Someone else changed this collection. Reload and try again.';
  end if;

  if v_collection.status <> 'draft' then
    raise exception 'INVALID_TRANSITION: a % collection cannot be published, use app.transition_collection_status',
                    v_collection.status
      using errcode = 'P0001';
  end if;

  -- Publish preconditions: one list, shared with the transition path and the web.
  select * into v_problem from app.collection_publish_problems(p_collection_id) limit 1;
  if v_problem.code is not null then
    raise exception 'NOT_PUBLISHABLE: %', v_problem.message
      using errcode = 'P0001', hint = v_problem.section;
  end if;

  -- D-29: the opening date is a Lagos calendar day. Not yet that day →
  -- scheduled (app.open_due_scheduled_collections opens it); otherwise active.
  if app.collection_window_state(v_collection.starts_at, v_collection.deadline_at, now()) = 'not_yet_open' then
    v_resolved := 'scheduled';
  else
    v_resolved := 'active';
  end if;

  -- The audit action is what tells the audit trigger whether (and how) to
  -- enqueue: `collection.publish` fans out to the whole audience,
  -- `collection.publish_remind_unpaid` fans out only to members with an
  -- outstanding obligation on this collection (the filter lives in the
  -- worker's resolveRecipients code — the trigger is dumb about which plan
  -- applies, it just enqueues the message), `collection.publish_silent` is
  -- not watched by the trigger at all.
  v_action := case p_notify_target
    when 'all'    then 'collection.publish'
    when 'unpaid' then 'collection.publish_remind_unpaid'
    else               'collection.publish_silent'
  end;

  update public.collections set
    status       = v_resolved,
    published_at = now(),
    published_by = auth.uid()
  where id = p_collection_id;

  perform app.write_audit_log(
    v_collection.community_id,
    'officer',
    auth.uid(),
    v_action,
    'collection',
    p_collection_id,
    jsonb_build_object('status', v_collection.status),
    jsonb_build_object('status', v_resolved, 'notify_target', p_notify_target),
    p_reason
  );

  return v_resolved;
end;
$$;


-- ── 3. app.transition_collection_status — 20260919120000, same gate ─────────
-- Changed: the draft → published branch uses app.collection_publish_problems
-- and the D-29 window. Every other transition is verbatim.
create or replace function app.transition_collection_status(
  p_collection_id uuid,
  p_expected      public.collection_status,
  p_target        public.collection_status,
  p_reason        text default null
)
returns public.collection_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_collection public.collections%rowtype;
  v_resolved   public.collection_status := p_target;
  v_action     text;
  v_problem    record;
begin
  select * into v_collection from public.collections where id = p_collection_id;
  if v_collection.id is null then
    raise exception 'NOT_FOUND: collection % does not exist', p_collection_id using errcode = 'P0002';
  end if;

  perform app.require_permission(v_collection.community_id, 'collection.publish');

  if v_collection.status <> p_expected then
    raise exception 'STATUS_CONFLICT: collection % is %, not %', p_collection_id, v_collection.status, p_expected
      using errcode = 'P0001',
            hint = 'Someone else changed this collection. Reload and try again.';
  end if;

  if p_target = 'suspended' or v_collection.status = 'suspended' then
    raise exception 'STAFF_ONLY: suspension is a Kolekto risk action, not a community one'
      using errcode = '42501';
  end if;

  -- Publishing is the one transition with preconditions of its own: the
  -- shared list in app.collection_publish_problems.
  if v_collection.status = 'draft' and p_target in ('active', 'scheduled') then
    select * into v_problem from app.collection_publish_problems(p_collection_id) limit 1;
    if v_problem.code is not null then
      raise exception 'NOT_PUBLISHABLE: %', v_problem.message
        using errcode = 'P0001', hint = v_problem.section;
    end if;

    -- PRD 4.8 + D-29: an opening date still ahead (Lagos calendar day)
    -- publishes as scheduled. The caller asks to publish; the database
    -- decides which of the two published states that means.
    if app.collection_window_state(v_collection.starts_at, v_collection.deadline_at, now()) = 'not_yet_open' then
      v_resolved := 'scheduled';
    else
      v_resolved := 'active';
    end if;

    v_action := 'collection.publish';

  elsif v_collection.status = 'scheduled' and p_target = 'active' then
    v_action := 'collection.activate';
  elsif v_collection.status in ('scheduled', 'active') and p_target = 'paused' then
    v_action := 'collection.pause';
  elsif v_collection.status = 'paused' and p_target = 'active' then
    v_action := 'collection.resume';
  elsif v_collection.status in ('scheduled', 'active', 'paused') and p_target = 'closed' then
    v_action := 'collection.close';
  elsif v_collection.status = 'closed' and p_target = 'archived' then
    v_action := 'collection.archive';
  else
    raise exception 'INVALID_TRANSITION: a % collection cannot become %', v_collection.status, p_target
      using errcode = 'P0001';
  end if;

  update public.collections set
    status       = v_resolved,
    published_at = case when v_action = 'collection.publish' then now() else published_at end,
    published_by = case when v_action = 'collection.publish' then auth.uid() else published_by end,
    closed_at    = case when v_resolved = 'closed'   then now() else closed_at end,
    archived_at  = case when v_resolved = 'archived' then now() else archived_at end
  where id = p_collection_id;

  perform app.write_audit_log(
    v_collection.community_id, 'officer', auth.uid(), v_action, 'collection', p_collection_id,
    jsonb_build_object('status', v_collection.status),
    jsonb_build_object('status', v_resolved),
    p_reason
  );

  return v_resolved;
end;
$$;


-- ── 4. Opening scheduled collections on their opening date ──────────────────
--
-- Moves scheduled → active for every collection whose D-29 window is no
-- longer 'not_yet_open'. Locks with SKIP LOCKED so two workers never open
-- the same row twice; re-checks status under the lock. Writes the audit row
-- the manual transition writes, as the system actor. Returns how many opened.
--
-- Operator-only, like app.release_due_settlements: no client role may call
-- it. The worker calls it with the server connection.
create or replace function app.open_due_scheduled_collections(p_limit integer default 200)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row   record;
  v_count integer := 0;
begin
  if coalesce(nullif(current_setting('role', true), ''), 'none') in ('anon', 'authenticated') then
    raise exception 'FORBIDDEN: opening scheduled collections is a server job' using errcode = '42501';
  end if;

  for v_row in
    select c.id, c.community_id
    from public.collections c
    where c.status = 'scheduled'
      and app.collection_window_state(c.starts_at, c.deadline_at, now()) <> 'not_yet_open'
    order by c.starts_at nulls first, c.id
    limit greatest(coalesce(p_limit, 200), 1)
    for update skip locked
  loop
    update public.collections set status = 'active'
    where id = v_row.id and status = 'scheduled';
    if found then
      v_count := v_count + 1;
      perform app.write_audit_log(
        v_row.community_id, 'system', null, 'collection.activate', 'collection', v_row.id,
        jsonb_build_object('status', 'scheduled'),
        jsonb_build_object('status', 'active'),
        'opening date reached'
      );
    end if;
  end loop;

  return v_count;
end;
$$;

comment on function app.open_due_scheduled_collections(integer) is
  'D-29: moves scheduled collections whose Lagos opening date has arrived to active (audit collection.activate, '
  'actor system). Idempotent, SKIP LOCKED. Server job only — revoked from every client role.';

revoke all on function app.open_due_scheduled_collections(integer) from public, anon, authenticated;


-- ── 5. The public page serves a scheduled collection, with its opening date ─
-- Changed from 20260921190100: 'scheduled' is served, and starts_at is
-- returned so the page can say when it opens. The return type changes, so
-- the function is dropped and recreated in this transaction.
drop function app.get_public_collection(text, text);

create function app.get_public_collection(p_community_slug text, p_collection_slug text)
returns table (
  collection_id            uuid,
  collection_name          text,
  description              text,
  cover_image_url          text,
  category                 public.collection_category,
  participation_mode       public.participation_mode,
  audience_mode            public.collection_audience_mode,
  amount_model             public.amount_model,
  schedule                 public.collection_schedule,
  payment_plan             public.payment_plan,
  fixed_amount_kobo        bigint,
  min_amount_kobo          bigint,
  max_amount_kobo          bigint,
  target_amount_kobo       bigint,
  suggested_amounts_kobo   bigint[],
  deadline_at              timestamptz,
  event_starts_at          timestamptz,
  event_ends_at            timestamptz,
  venue                    text,
  collect_attendee_details boolean,
  story_what               text,
  story_why                text,
  story_impact             text,
  status                   public.collection_status,
  display_options          jsonb,
  fee_mode                 public.fee_mode,
  thank_you_message        text,
  community_name           text,
  community_logo_url       text,
  community_verified       public.verification_status,
  recurrence_frequency     public.recurrence_frequency,
  recurrence_interval      integer,
  recurrence_due_after_days integer,
  starts_at                timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    c.id, c.name, c.description, c.cover_image_url, c.category,
    c.participation_mode, c.audience_mode, c.amount_model, c.schedule, c.payment_plan,
    c.fixed_amount_kobo, c.min_amount_kobo, c.max_amount_kobo, c.target_amount_kobo,
    c.suggested_amounts_kobo,
    c.deadline_at, c.event_starts_at, c.event_ends_at, c.venue, c.collect_attendee_details,
    c.story_what, c.story_why, c.story_impact,
    c.status, c.display_options, c.fee_mode, c.thank_you_message,
    com.name, com.logo_url, com.verification_status,
    r.frequency, r.interval_count, r.due_after_days,
    c.starts_at
  from public.collections c
  join public.communities com on com.id = c.community_id
  left join public.collection_recurrences r on r.collection_id = c.id
  where com.slug = p_community_slug
    and c.slug   = p_collection_slug
    -- CON-08: closed, paused and suspended pages still resolve, so a contributor
    -- sees a clear state instead of a 404. A scheduled one resolves too, so it
    -- can say when it opens. Drafts never resolve.
    and c.status in ('scheduled', 'active', 'paused', 'closed')
    and c.visibility in ('public', 'unlisted')
    and com.status = 'active';
$$;

comment on function app.get_public_collection(text, text) is
  'SEC-12: the whitelisted public view of a published collection. Drafts never resolve. A scheduled collection '
  'resolves with starts_at so the page can say when it opens; payment stays refused until then '
  '(app.create_payment_attempt). Includes how often a recurring collection repeats (M7.6 part V).';

revoke all     on function app.get_public_collection(text, text) from public;
grant  execute on function app.get_public_collection(text, text) to anon, authenticated;


-- Tiers and items of a scheduled collection, so its page shows what will be on
-- sale. Changed only in the status list; verbatim otherwise.
create or replace function app.get_public_collection_tiers(p_collection_id uuid)
returns table (
  tier_id         uuid,
  name            text,
  description     text,
  price_kobo      bigint,
  quantity_limit  integer,
  per_order_limit integer,
  sort_order      smallint
)
language sql
stable
security definer
set search_path = ''
as $$
  select t.id, t.name, t.description, t.price_kobo,
         t.quantity_limit, t.per_order_limit, t.sort_order
  from public.collection_tiers t
  join public.collections c on c.id = t.collection_id
  where t.collection_id = p_collection_id
    and not t.hidden
    and c.status in ('scheduled', 'active', 'paused', 'closed')
    and c.visibility in ('public', 'unlisted')
  order by t.sort_order, t.name;
$$;

create or replace function app.get_public_collection_items(p_collection_id uuid)
returns table (
  item_id            uuid,
  name               text,
  description        text,
  price_kobo         bigint,
  quantity_available integer,
  max_per_order      integer,
  image_url          text,
  sort_order         smallint
)
language sql
stable
security definer
set search_path = ''
as $$
  select i.id, i.name, i.description, i.price_kobo,
         i.quantity_available, i.max_per_order, i.image_url, i.sort_order
  from public.collection_items i
  join public.collections c on c.id = i.collection_id
  where i.collection_id = p_collection_id
    and not i.hidden
    and c.status in ('scheduled', 'active', 'paused', 'closed')
    and c.visibility in ('public', 'unlisted')
  order by i.sort_order, i.name;
$$;
