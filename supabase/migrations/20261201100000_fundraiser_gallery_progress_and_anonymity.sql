-- ─────────────────────────────────────────────────────────────────────────────
-- 20261201100000 — Fundraiser gallery, live stock, progress, activity and
--                  anonymous giving
--
-- What the public collection page could not do, and why:
--
-- 1. "N LEFT" WAS THE CONFIGURED STOCK, NOT WHAT IS LEFT.
--    app.get_public_collection_items/tiers return quantity_available /
--    quantity_limit — the number the host typed. Checkout already computes the
--    real remainder (app.stock_remaining: limit − converted − live holds,
--    under a row lock), so an oversell was never possible, but the page kept
--    offering units that had sold. app.get_public_collection_stock returns the
--    same remainder checkout uses, so the quantity selector can stop there.
--    Checkout is NOT changed: it stays the authority.
--
-- 2. A FUNDRAISER HAD ONE IMAGE.
--    public.collection_images holds an ordered gallery (fundraisers only, up to
--    10). app.set_collection_gallery replaces it in one statement and keeps
--    collections.cover_image_url = the first image, so every existing reader of
--    the cover (community page, metadata, emails) keeps working unchanged. An
--    existing fundraiser with only a cover has no gallery rows; the web treats
--    its cover as a one-image gallery until the host saves one.
--
-- 3. NOTHING ABOUT MONEY RAISED WAS SHOWN.
--    app.get_public_collection_progress returns what a fundraiser has raised —
--    sum(contributions.contribution_kobo) where status = 'applied', the exact
--    rule app.create_payment_attempt uses for TARGET_REACHED. A contribution is
--    written once per captured attempt (unique attempt_id), so a repeated
--    verification cannot count twice; pending, failed and expired attempts
--    have no contribution row and are never counted. Refunds are not built
--    (D-31); contribution_status has only 'applied'. Every figure honours the
--    collection's existing display_options toggles.
--
-- 4. NO DONATION ACTIVITY, NO ANONYMOUS GIVING.
--    collections.allow_anonymous existed with nothing behind it.
--    public.contribution_display_choices records, per contribution intent,
--    whether the giver asked to be anonymous. It is written by
--    app.set_contribution_display_choice on the server's own payment
--    connection, refuses "anonymous" where the collection does not allow it,
--    and is frozen once the contribution exists. contribution_intents is NOT
--    changed (it is append-only evidence).
--    app.get_public_collection_activity lists recent applied contributions of
--    a fundraiser: amount, time, and a short display name ("Ada O.") ONLY when
--    the giver explicitly chose to be named. No choice recorded — every
--    contribution made before this migration — reads as anonymous. Contributor
--    email, phone and full name never leave the database through it. Shown
--    only when display_options.show_recent_contributors is true, which the
--    host sets with app.set_collection_activity_visibility.
--
-- What it does NOT do: no payment, ledger, settlement, fee, withdrawal,
-- capture or membership function is created or changed; no existing row of
-- any table is updated; no column is added to an existing table.
--
-- Rollback (no financial data involved):
--   1. Roll back the web code first.
--   2. drop function app.get_public_collection_activity(uuid, integer);
--      drop function app.get_public_collection_progress(uuid);
--      drop function app.get_public_collection_stock(uuid);
--      drop function app.get_public_collection_images(uuid);
--      drop function app.set_collection_gallery(uuid, text[]);
--      drop function app.set_collection_activity_visibility(uuid, boolean);
--      drop function app.set_contribution_display_choice(text, boolean);
--   3. drop table public.contribution_display_choices;
--      drop table public.collection_images;
--      (cover_image_url keeps whatever the gallery last set — a valid image.)
--   4. delete from supabase_migrations.schema_migrations where version = '20261201100000';
--   Gallery objects stay in the collection-covers bucket under
--   <community>/<collection>/gallery/ and can be removed by path.
-- ─────────────────────────────────────────────────────────────────────────────


-- ── 1. The gallery ──────────────────────────────────────────────────────────

create table public.collection_images (
  id             uuid        primary key default app.uuid_generate_v7(),
  collection_id  uuid        not null references public.collections (id) on delete cascade,
  community_id   uuid        not null references public.communities (id) on delete restrict,
  url            text        not null,
  sort_order     smallint    not null,
  created_at     timestamptz not null default now(),
  constraint collection_images_url_length  check (char_length(url) between 1 and 500),
  constraint collection_images_sort_range  check (sort_order between 0 and 9)
);

comment on table public.collection_images is
  'A fundraiser''s ordered gallery. Presentation only. Row 0 is the cover (collections.cover_image_url is kept equal to it by app.set_collection_gallery). Every url is an object this collection''s own upload produced.';

create unique index collection_images_order_key on public.collection_images (collection_id, sort_order);
create unique index collection_images_url_key   on public.collection_images (collection_id, url);

alter table public.collection_images enable row level security;
alter table public.collection_images force row level security;

create policy collection_images_select_officer
  on public.collection_images for select to authenticated
  using (app.has_permission(community_id, 'community.view_dashboard'));

grant select on table public.collection_images to authenticated;


create or replace function app.set_collection_gallery(p_collection_id uuid, p_urls text[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_collection public.collections%rowtype;
  v_prefix     text;
  v_url        text;
  v_count      integer := coalesce(cardinality(p_urls), 0);
  v_before     integer;
begin
  select * into v_collection from public.collections where id = p_collection_id for update;
  if v_collection.id is null then
    raise exception 'NOT_FOUND: collection % does not exist', p_collection_id using errcode = 'P0002';
  end if;

  perform app.require_permission(v_collection.community_id, 'collection.draft');

  if v_collection.status in ('closed', 'archived', 'suspended') then
    raise exception 'COLLECTION_NOT_EDITABLE: a % collection cannot be edited', v_collection.status
      using errcode = 'P0001';
  end if;
  if v_collection.category <> 'fundraiser' then
    raise exception 'GALLERY_NOT_SUPPORTED: only a fundraiser has an image gallery' using errcode = 'P0001';
  end if;
  if v_count > 10 then
    raise exception 'GALLERY_TOO_LARGE: at most 10 images' using errcode = 'P0001';
  end if;
  if array_position(p_urls, null) is not null then
    raise exception 'INVALID_IMAGE: an image is missing' using errcode = 'P0001';
  end if;
  if v_count > 0 and (select count(distinct u) from unnest(p_urls) u) <> v_count then
    raise exception 'DUPLICATE_IMAGE: the same image appears twice' using errcode = 'P0001';
  end if;

  -- Same rule app.set_collection_cover applies: only an object in this
  -- collection's own folder of the collection-covers bucket (SEC-18).
  v_prefix := '^https?://[^/]+/storage/v1/object/public/collection-covers/'
              || v_collection.community_id::text || '/' || p_collection_id::text || '/';
  foreach v_url in array coalesce(p_urls, '{}'::text[]) loop
    if char_length(v_url) > 500 or v_url !~ v_prefix then
      raise exception 'INVALID_IMAGE: every image must be one uploaded to this collection'
        using errcode = 'P0001';
    end if;
  end loop;

  select count(*) into v_before from public.collection_images where collection_id = p_collection_id;

  delete from public.collection_images where collection_id = p_collection_id;
  insert into public.collection_images (collection_id, community_id, url, sort_order)
  select p_collection_id, v_collection.community_id, u.url, (u.ord - 1)::smallint
  from unnest(coalesce(p_urls, '{}'::text[])) with ordinality as u (url, ord);

  update public.collections
     set cover_image_url = case when v_count > 0 then p_urls[1] else null end
   where id = p_collection_id;

  perform app.write_audit_log(
    v_collection.community_id, 'officer', auth.uid(), 'collection.set_gallery', 'collection', p_collection_id,
    jsonb_build_object('images', v_before, 'had_cover', v_collection.cover_image_url is not null),
    jsonb_build_object('images', v_count)
  );

  return v_count;
end;
$$;

comment on function app.set_collection_gallery(uuid, text[]) is
  'Full replace of a fundraiser''s gallery, in order. Keeps cover_image_url = the first image (null when empty). Each url must be an object this collection''s upload produced. collection.draft; not on closed/archived/suspended.';

revoke all     on function app.set_collection_gallery(uuid, text[]) from public, anon, authenticated;
grant  execute on function app.set_collection_gallery(uuid, text[]) to authenticated;


-- ── 2. Whether the page lists recent donations ──────────────────────────────

create or replace function app.set_collection_activity_visibility(p_collection_id uuid, p_show boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_collection public.collections%rowtype;
begin
  if p_show is null then
    raise exception 'INVALID_VALUE: say whether to show recent donations' using errcode = 'P0001';
  end if;

  select * into v_collection from public.collections where id = p_collection_id;
  if v_collection.id is null then
    raise exception 'NOT_FOUND: collection % does not exist', p_collection_id using errcode = 'P0002';
  end if;

  perform app.require_permission(v_collection.community_id, 'collection.draft');

  if v_collection.status in ('closed', 'archived', 'suspended') then
    raise exception 'COLLECTION_NOT_EDITABLE: a % collection cannot be edited', v_collection.status
      using errcode = 'P0001';
  end if;

  update public.collections
     set display_options = display_options || jsonb_build_object('show_recent_contributors', p_show)
   where id = p_collection_id;

  perform app.write_audit_log(
    v_collection.community_id, 'officer', auth.uid(), 'collection.set_activity_visibility', 'collection', p_collection_id,
    jsonb_build_object('show_recent_contributors', v_collection.display_options -> 'show_recent_contributors'),
    jsonb_build_object('show_recent_contributors', p_show)
  );
end;
$$;

revoke all     on function app.set_collection_activity_visibility(uuid, boolean) from public, anon, authenticated;
grant  execute on function app.set_collection_activity_visibility(uuid, boolean) to authenticated;


-- ── 3. The giver's display choice ───────────────────────────────────────────

create table public.contribution_display_choices (
  intent_id           uuid        primary key references public.contribution_intents (id) on delete restrict,
  collection_id       uuid        not null references public.collections (id) on delete restrict,
  display_anonymously boolean     not null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

comment on table public.contribution_display_choices is
  'Whether a giver asked not to be named publicly. Public display only: the host''s records keep the name (financial records are unchanged). No row = never named publicly. Written only by app.set_contribution_display_choice; frozen once the contribution exists. No client role can read it.';

alter table public.contribution_display_choices enable row level security;
alter table public.contribution_display_choices force row level security;
revoke all on table public.contribution_display_choices from public, anon, authenticated;

create trigger contribution_display_choices_set_updated_at
  before update on public.contribution_display_choices
  for each row execute function app.set_updated_at();


create or replace function app.set_contribution_display_choice(p_reference text, p_anonymous boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt    public.payment_attempts%rowtype;
  v_allow      boolean;
  v_current    boolean;
begin
  perform app.assert_payment_operator_session();

  if p_anonymous is null then
    raise exception 'INVALID_VALUE: say whether the contribution is anonymous' using errcode = 'P0001';
  end if;

  select * into v_attempt from public.payment_attempts where reference = p_reference for update;
  if v_attempt.id is null then
    raise exception 'ATTEMPT_NOT_FOUND: no payment attempt with that reference' using errcode = 'P0002';
  end if;

  select c.allow_anonymous into v_allow from public.collections c where c.id = v_attempt.collection_id;
  if p_anonymous and not v_allow then
    raise exception 'ANONYMITY_NOT_ALLOWED: this collection does not accept anonymous contributions'
      using errcode = 'P0001';
  end if;

  select d.display_anonymously into v_current
  from public.contribution_display_choices d where d.intent_id = v_attempt.intent_id;

  -- Once money from this intent has been applied, what the page shows about it
  -- is settled: a later call cannot unmask (or re-mask) a recorded gift.
  if exists (
    select 1 from public.contributions c
    join public.payment_attempts a on a.id = c.attempt_id
    where a.intent_id = v_attempt.intent_id
  ) then
    return coalesce(v_current, true);
  end if;

  insert into public.contribution_display_choices (intent_id, collection_id, display_anonymously)
  values (v_attempt.intent_id, v_attempt.collection_id, p_anonymous)
  on conflict (intent_id) do update set display_anonymously = excluded.display_anonymously;

  return p_anonymous;
end;
$$;

comment on function app.set_contribution_display_choice(text, boolean) is
  'Records, for the attempt''s intent, whether the giver is shown by name in public activity. Refuses anonymous where the collection disallows it. No-op (returns the recorded choice, or true) once a contribution exists. Server payment connection only.';

revoke all on function app.set_contribution_display_choice(text, boolean) from public, anon, authenticated;


-- ── 4. Public reads ─────────────────────────────────────────────────────────
--
-- All four serve only what app.get_public_collection serves: a published
-- (scheduled/active/paused/closed), public or unlisted collection of an
-- active community. Anything else returns no rows.

create or replace function app.get_public_collection_images(p_collection_id uuid)
returns table (url text, sort_order smallint)
language sql
stable
security definer
set search_path = ''
as $$
  select i.url, i.sort_order
  from public.collection_images i
  join public.collections c on c.id = i.collection_id
  join public.communities com on com.id = c.community_id
  where i.collection_id = p_collection_id
    and c.status in ('scheduled', 'active', 'paused', 'closed')
    and c.visibility in ('public', 'unlisted')
    and com.status = 'active'
  order by i.sort_order;
$$;

revoke all     on function app.get_public_collection_images(uuid) from public, anon, authenticated;
grant  execute on function app.get_public_collection_images(uuid) to anon, authenticated;


create or replace function app.get_public_collection_stock(p_collection_id uuid)
returns table (tier_id uuid, item_id uuid, remaining integer)
language sql
stable
security definer
set search_path = ''
as $$
  select t.id, null::uuid, greatest(app.stock_remaining(t.id, null, null, now()), 0)
  from public.collection_tiers t
  join public.collections c on c.id = t.collection_id
  join public.communities com on com.id = c.community_id
  where t.collection_id = p_collection_id
    and not t.hidden
    and t.quantity_limit is not null
    and c.status in ('scheduled', 'active', 'paused', 'closed')
    and c.visibility in ('public', 'unlisted')
    and com.status = 'active'
  union all
  select null::uuid, i.id, greatest(app.stock_remaining(null, i.id, null, now()), 0)
  from public.collection_items i
  join public.collections c on c.id = i.collection_id
  join public.communities com on com.id = c.community_id
  where i.collection_id = p_collection_id
    and not i.hidden
    and i.quantity_available is not null
    and c.status in ('scheduled', 'active', 'paused', 'closed')
    and c.visibility in ('public', 'unlisted')
    and com.status = 'active';
$$;

comment on function app.get_public_collection_stock(uuid) is
  'What is left of each limited tier/item right now, by the rule checkout uses (app.stock_remaining). A display figure: checkout re-checks under a row lock. Unlimited rows are absent.';

revoke all     on function app.get_public_collection_stock(uuid) from public, anon, authenticated;
grant  execute on function app.get_public_collection_stock(uuid) to anon, authenticated;


create or replace function app.get_public_collection_progress(p_collection_id uuid)
returns table (
  raised_kobo         bigint,
  contribution_count  integer,
  target_kobo         bigint,
  show_progress_bar   boolean,
  allow_anonymous     boolean,
  show_activity       boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with c as (
    select c.*
    from public.collections c
    join public.communities com on com.id = c.community_id
    where c.id = p_collection_id
      and c.category = 'fundraiser'
      and c.status in ('scheduled', 'active', 'paused', 'closed')
      and c.visibility in ('public', 'unlisted')
      and com.status = 'active'
  ), totals as (
    select coalesce(sum(x.contribution_kobo), 0)::bigint as raised, count(*)::integer as n
    from public.contributions x
    where x.collection_id = p_collection_id and x.status = 'applied'
  )
  select
    case when coalesce((c.display_options ->> 'show_amount_raised')::boolean, true) then t.raised end,
    case when coalesce((c.display_options ->> 'show_contributor_count')::boolean, true) then t.n end,
    case when coalesce((c.display_options ->> 'show_target')::boolean, true) then c.target_amount_kobo end,
    coalesce((c.display_options ->> 'show_progress_bar')::boolean, true),
    c.allow_anonymous,
    coalesce((c.display_options ->> 'show_recent_contributors')::boolean, false)
  from c cross join totals t;
$$;

comment on function app.get_public_collection_progress(uuid) is
  'A fundraiser''s public progress: raised = sum of applied contributions (the TARGET_REACHED rule), count of applied contributions, target. Each figure is null when the collection''s display_options hide it. No row for anything but a published fundraiser.';

revoke all     on function app.get_public_collection_progress(uuid) from public, anon, authenticated;
grant  execute on function app.get_public_collection_progress(uuid) to anon, authenticated;


create or replace function app.get_public_collection_activity(p_collection_id uuid, p_limit integer default 20)
returns table (display_name text, amount_kobo bigint, captured_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  with parts as (
    select
      x.contribution_kobo,
      x.captured_at,
      d.display_anonymously,
      regexp_split_to_array(btrim(regexp_replace(i.contributor_name, '\s+', ' ', 'g')), ' ') as words
    from public.contributions x
    join public.collections c       on c.id = x.collection_id
    join public.communities com     on com.id = c.community_id
    join public.payment_attempts a  on a.id = x.attempt_id
    join public.contribution_intents i on i.id = a.intent_id
    left join public.contribution_display_choices d on d.intent_id = i.id
    where x.collection_id = p_collection_id
      and x.status = 'applied'
      and c.category = 'fundraiser'
      and c.status in ('scheduled', 'active', 'paused', 'closed')
      and c.visibility in ('public', 'unlisted')
      and com.status = 'active'
      and coalesce((c.display_options ->> 'show_recent_contributors')::boolean, false)
    order by x.captured_at desc, x.id desc
    limit greatest(1, least(coalesce(p_limit, 20), 50))
  )
  select
    -- Named only on an explicit "show my name": first name, last initial.
    case
      when display_anonymously is distinct from false then null
      when cardinality(words) > 1
        then left(words[1], 40) || ' ' || upper(left(words[cardinality(words)], 1)) || '.'
      else left(words[1], 40)
    end,
    contribution_kobo,
    captured_at
  from parts
  order by captured_at desc;
$$;

comment on function app.get_public_collection_activity(uuid, integer) is
  'Recent applied contributions to a fundraiser that lists its activity: amount, time, and a short name only when the giver chose to be named (null = anonymous; every contribution with no recorded choice is anonymous). Never email, phone or full name.';

revoke all     on function app.get_public_collection_activity(uuid, integer) from public, anon, authenticated;
grant  execute on function app.get_public_collection_activity(uuid, integer) to anon, authenticated;
