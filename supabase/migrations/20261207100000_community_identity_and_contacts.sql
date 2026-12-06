-- ─────────────────────────────────────────────────────────────────────────────
-- 20261207100000 — Community identity: profile picture and mandatory public
-- contact details (owner decisions 2026-12-05)
--
-- Owner decisions, 2026-12-05 (supersede D-H's contact toggle):
--   · a PUBLISHED community page always shows the community's email, phone
--     and WhatsApp number; the owner cannot hide them. They are the
--     community's own contact fields (communities.contact_*), never the
--     owner's personal account details;
--   · a page cannot be published until all three are present, and while it
--     is published none of them can be cleared;
--   · an unpublished (private) community exposes none of them publicly.
--
-- What changes:
--   1. communities.contact_whatsapp_e164 (nullable, normalised like
--      contact_phone_e164).
--   2. Bucket `community-logos`: public, 2 MiB, JPEG/PNG/WebP, NO storage
--      policy (no listing, no client writes) — the profile-avatars shape
--      (20261122130000). Objects are {community_id}/{uuid}.{ext}, named by
--      the server; the browser PUTs to a one-time signed URL for exactly that
--      path (direct-to-storage, as collection images since 20261206100000).
--   3. app.set_community_logo(community, url) — community.edit_profile. Pins
--      the URL to THIS community's folder with a server-shaped name, returns
--      the previous URL so the server can delete the replaced object. Audited.
--   4. app.update_community_profile no longer takes or writes logo_url. Until
--      now the settings form never sent a logo, so every profile save wrote
--      NULL into logo_url; the picture has its own function (3). It takes the
--      WhatsApp number and refuses to clear a contact field while the page is
--      published (PUBLIC_CONTACT_REQUIRED).
--   5. app.set_community_public_page(community, published) — the contact
--      toggle is gone; publishing requires all three contact fields
--      (PUBLIC_CONTACT_REQUIRED). The old three-argument function is dropped.
--      communities.public_contact_visible is kept (not dropped) but no longer
--      read.
--   6. app.get_public_community returns the three contact fields of a
--      published community, always. Its gate is unchanged: published, active,
--      not personal, not archived — otherwise no row at all.
--
-- Existing data: nothing is rewritten. A community already published without
-- all three contact fields stays published; its page shows what it has, and
-- the owner's settings say what is missing. It cannot clear a field it has,
-- and cannot re-publish after unpublishing until all three are present.
--
-- Financial effect: none. No ledger, balance, amount or payment row is read
-- or written.
--
-- Deploy order: the web code that calls the new signatures (4, 5) must ship
-- with this migration; the dropped signatures are refused by the database.
--
-- ROLLBACK (local/itest only; nothing applied beyond itest at writing):
--   1. roll the web code back first;
--   2. drop function app.set_community_logo(uuid, text);
--      drop function app.update_community_profile(uuid, text, text, text, text, text, extensions.citext, text, text, boolean);
--      drop function app.set_community_public_page(uuid, boolean);
--      drop function app.get_public_community(text);
--   3. re-run verbatim: app.update_community_profile and its grants from
--      20260918140100 / 20260918140200; app.set_community_public_page and
--      app.get_public_community with their grants from 20261122140000;
--   4. objects in community-logos: remove through the storage API, then
--      delete from storage.buckets where id = 'community-logos';
--   5. alter table public.communities drop column contact_whatsapp_e164
--      (loses any WhatsApp numbers entered — export them first);
--   6. delete from supabase_migrations.schema_migrations where version = '20261207100000'.
-- ─────────────────────────────────────────────────────────────────────────────


-- ── 1. WhatsApp contact ─────────────────────────────────────────────────────

alter table public.communities
  add column if not exists contact_whatsapp_e164 text;

comment on column public.communities.contact_whatsapp_e164 is
  '20261207100000: the community''s own WhatsApp number (E.164, normalised by app.normalise_phone). Required, with contact_email and contact_phone_e164, before the public page can be published.';
comment on column public.communities.public_contact_visible is
  'Unused since 20261207100000 (owner decision 2026-12-05): a published page always shows its contact details. Kept so the migration is additive.';


-- ── 2. The logo bucket ──────────────────────────────────────────────────────

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'community-logos',
  'community-logos',
  true,
  2097152,  -- 2 MiB
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public             = excluded.public,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;


-- ── 3. Set or clear the community picture ───────────────────────────────────

create or replace function app.set_community_logo(p_community_id uuid, p_logo_url text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := auth.uid();
  v_previous text;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;
  perform app.require_permission(p_community_id, 'community.edit_profile');

  select c.logo_url into v_previous
  from public.communities c
  where c.id = p_community_id
  for update;
  if not found then
    raise exception 'NOT_FOUND: community % does not exist', p_community_id using errcode = 'P0002';
  end if;

  -- The URL is client-reachable text rendered on public pages: it must name
  -- an object in this deployment's community-logos bucket, inside THIS
  -- community's folder, with a server-generated uuid name.
  if p_logo_url is not null and p_logo_url !~ (
       '^https?://[^/?#]+/storage/v1/object/public/community-logos/'
       || p_community_id::text
       || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'
     ) then
    raise exception 'INVALID_IMAGE: a community picture must be an image uploaded to this community'
      using errcode = 'P0001';
  end if;

  if p_logo_url is not distinct from v_previous then
    return v_previous;
  end if;

  update public.communities set logo_url = p_logo_url where id = p_community_id;

  perform app.write_audit_log(
    p_community_id, 'officer', v_uid,
    case when p_logo_url is null then 'community.remove_logo' else 'community.set_logo' end,
    'community', p_community_id,
    jsonb_build_object('had_logo', v_previous is not null),
    jsonb_build_object('has_logo', p_logo_url is not null)
  );

  return v_previous;
end;
$$;

comment on function app.set_community_logo(uuid, text) is
  '20261207100000. community.edit_profile. Sets or clears the community picture. The URL must name an object in this community''s own folder of the community-logos bucket with a server-generated uuid name. Returns the previous URL so the server can delete the replaced object. Audited.';

revoke all on function app.set_community_logo(uuid, text) from public, anon;
grant execute on function app.set_community_logo(uuid, text) to authenticated;


-- ── 4. Profile update: no logo, WhatsApp, contacts kept while published ─────

drop function app.update_community_profile(uuid, text, text, text, text, text, text, extensions.citext, text, boolean);

create function app.update_community_profile(
  p_community_id            uuid,
  p_name                    text,
  p_description             text default null,
  p_location_state          text default null,
  p_location_city           text default null,
  p_institution             text default null,
  p_contact_email           extensions.citext default null,
  p_contact_phone_e164      text default null,
  p_contact_whatsapp_e164   text default null,
  p_show_officers_publicly  boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before    jsonb;
  v_published boolean;
  v_phone     text := app.normalise_phone(p_contact_phone_e164);
  v_whatsapp  text := app.normalise_phone(p_contact_whatsapp_e164);
  v_email     extensions.citext := nullif(btrim(coalesce(p_contact_email::text, '')), '')::extensions.citext;
begin
  perform app.require_permission(p_community_id, 'community.edit_profile');

  if nullif(btrim(coalesce(p_contact_phone_e164, '')), '') is not null and v_phone is null then
    raise exception 'INVALID_PHONE: % is not a recognisable phone number', p_contact_phone_e164
      using errcode = 'P0001';
  end if;
  if nullif(btrim(coalesce(p_contact_whatsapp_e164, '')), '') is not null and v_whatsapp is null then
    raise exception 'INVALID_PHONE: % is not a recognisable WhatsApp number', p_contact_whatsapp_e164
      using errcode = 'P0001';
  end if;

  select to_jsonb(c), c.public_page_published_at is not null
    into v_before, v_published
  from public.communities c where c.id = p_community_id
  for update;
  if v_before is null then
    raise exception 'NOT_FOUND: community % does not exist', p_community_id using errcode = 'P0002';
  end if;

  -- A published page always shows its contact details (owner decision
  -- 2026-12-05), so none of them may be cleared while it is published.
  if v_published and (v_email is null or v_phone is null or v_whatsapp is null) then
    raise exception 'PUBLIC_CONTACT_REQUIRED: a published community must keep its contact email, phone and WhatsApp number. Add them, or unpublish the page first.'
      using errcode = 'P0001';
  end if;

  update public.communities set
    name                    = p_name,
    description             = p_description,
    location_state          = p_location_state,
    location_city           = p_location_city,
    institution             = p_institution,
    contact_email           = v_email,
    contact_phone_e164      = v_phone,
    contact_whatsapp_e164   = v_whatsapp,
    show_officers_publicly  = p_show_officers_publicly
  where id = p_community_id;

  perform app.write_audit_log(
    p_community_id, 'officer', auth.uid(), 'community.update_profile', 'community', p_community_id,
    v_before, (select to_jsonb(c) from public.communities c where c.id = p_community_id)
  );
end;
$$;

comment on function app.update_community_profile(uuid, text, text, text, text, text, extensions.citext, text, text, boolean) is
  'community.edit_profile. Full-replace update of the community''s editable profile fields, audited before/after. Since 20261207100000: the picture is NOT written here (app.set_community_logo); takes the WhatsApp number; refuses to clear a contact field while the public page is published.';

revoke execute on function app.update_community_profile(uuid, text, text, text, text, text, extensions.citext, text, text, boolean) from public, anon;
grant execute on function app.update_community_profile(uuid, text, text, text, text, text, extensions.citext, text, text, boolean) to authenticated;


-- ── 5. Publish switch: contacts required, no visibility toggle ──────────────

drop function app.set_community_public_page(uuid, boolean, boolean);

create function app.set_community_public_page(
  p_community_id uuid,
  p_published    boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid       uuid := auth.uid();
  v_community public.communities%rowtype;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;
  if p_published is null then
    raise exception 'INVALID_INPUT: published is required' using errcode = '22023';
  end if;

  select * into v_community from public.communities where id = p_community_id for update;
  -- An unknown community and one the caller does not own look the same.
  if v_community.id is null or not exists (
    select 1 from public.officer_terms t
    where t.community_id = p_community_id
      and t.user_id = v_uid
      and t.role = 'owner'
      and t.ended_at is null
      and t.started_at <= now()
  ) then
    raise exception 'FORBIDDEN: only the community owner can publish its public page' using errcode = '42501';
  end if;

  if v_community.is_personal then
    raise exception 'NOT_ALLOWED: a personal workspace has no public community page' using errcode = 'P0001';
  end if;
  if p_published and v_community.status <> 'active' then
    raise exception 'NOT_ALLOWED: only an active community can publish its page' using errcode = 'P0001';
  end if;
  if p_published and (v_community.contact_email is null
                      or v_community.contact_phone_e164 is null
                      or v_community.contact_whatsapp_e164 is null) then
    raise exception 'PUBLIC_CONTACT_REQUIRED: add the community''s contact email, phone and WhatsApp number before publishing its page'
      using errcode = 'P0001';
  end if;

  update public.communities
  set public_page_published_at = case
        when not p_published then null
        else coalesce(v_community.public_page_published_at, now())
      end
  where id = p_community_id;

  perform app.write_audit_log(
    p_community_id, 'officer', v_uid, 'community.set_public_page', 'community', p_community_id,
    jsonb_build_object('published', v_community.public_page_published_at is not null),
    jsonb_build_object('published', p_published)
  );
end;
$$;

comment on function app.set_community_public_page(uuid, boolean) is
  'D-J, 20261207100000. Owner only: publishes / unpublishes the public page at /[slug]. Publishing requires the community''s contact email, phone and WhatsApp number, which a published page always shows. Audited.';

revoke all on function app.set_community_public_page(uuid, boolean) from public, anon;
grant execute on function app.set_community_public_page(uuid, boolean) to authenticated;


-- ── 6. Anonymous read: contacts always on a published page ──────────────────

drop function app.get_public_community(text);

create function app.get_public_community(p_slug text)
returns table (
  community_id          uuid,
  slug                  text,
  name                  text,
  type                  text,
  description           text,
  logo_url              text,
  location_state        text,
  location_city         text,
  institution           text,
  verification_status   text,
  contact_email         text,
  contact_phone_e164    text,
  contact_whatsapp_e164 text,
  published_at          timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    c.id, c.slug, c.name, c.type::text, c.description, c.logo_url,
    c.location_state, c.location_city, c.institution,
    c.verification_status::text,
    c.contact_email::text, c.contact_phone_e164, c.contact_whatsapp_e164,
    c.public_page_published_at
  from public.communities c
  where c.slug = lower(p_slug)
    and c.public_page_published_at is not null
    and c.status = 'active'
    and not c.is_personal
    and c.archived_at is null;
$$;

comment on function app.get_public_community(text) is
  'D-J, 20261207100000. The whole anonymous read surface of a community page: whitelisted identity fields of a published, active, non-personal community, including its contact email, phone and WhatsApp number (always shown once published). An unpublished community returns no row, so nothing about it is exposed.';

revoke all on function app.get_public_community(text) from public;
grant execute on function app.get_public_community(text) to anon, authenticated;
