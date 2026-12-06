-- ─────────────────────────────────────────────────────────────────────────────
-- 95 — Community picture and public contact details (20261207100000)
--
--   · app.set_community_logo: community.edit_profile only; the URL must name
--     a server-shaped object in THIS community's folder of community-logos;
--     another community's folder, another bucket, a climbing path and an
--     outsider / anon are refused; it returns the previous URL; clearing
--     works; every change is audited
--   · the community-logos bucket is public, 2 MiB, three image types, with
--     no storage policy (no listing, no browser writes)
--   · app.update_community_profile no longer touches logo_url (the old form
--     wiped it on every save), stores the WhatsApp number normalised, and
--     refuses to clear a contact field while the page is published
--   · publishing needs email, phone and WhatsApp; the public read then
--     always returns them; an unpublished community returns nothing
--   · contact details are read live from the community: a collection page
--     reader sees an update at once, and nothing is copied per collection
--   · nothing here touches the ledger
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
select plan(31);

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at) values
  ('a9510000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner@id95.example.test', now()),
  ('a9510000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin@id95.example.test', now()),
  ('a9510000-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'treasurer@id95.example.test', now()),
  ('a9510000-0000-4000-8000-000000000009', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'outsider@id95.example.test', now());
insert into public.users (id, full_name, email) values
  ('a9510000-0000-4000-8000-000000000001', 'Identity Owner',     'owner@id95.example.test'),
  ('a9510000-0000-4000-8000-000000000002', 'Identity Admin',     'admin@id95.example.test'),
  ('a9510000-0000-4000-8000-000000000003', 'Identity Treasurer', 'treasurer@id95.example.test'),
  ('a9510000-0000-4000-8000-000000000009', 'Identity Outsider',  'outsider@id95.example.test')
on conflict (id) do update set full_name = excluded.full_name;

insert into public.communities (id, slug, name, type, is_personal, created_by, contact_email) values
  ('a9520000-0000-4000-8000-00000000000a', 'identity-95', 'Identity Ninety Five', 'social_group', false,
   'a9510000-0000-4000-8000-000000000001', 'team@id95.example.test'),
  ('a9520000-0000-4000-8000-00000000000b', 'identity-95-other', 'Identity Other', 'social_group', false,
   'a9510000-0000-4000-8000-000000000009', null);
insert into public.officer_terms (community_id, user_id, role, actor_name_snapshot, start_reason) values
  ('a9520000-0000-4000-8000-00000000000a', 'a9510000-0000-4000-8000-000000000001', 'owner',     'Identity Owner',     'created'),
  ('a9520000-0000-4000-8000-00000000000a', 'a9510000-0000-4000-8000-000000000002', 'admin',     'Identity Admin',     'invited'),
  ('a9520000-0000-4000-8000-00000000000a', 'a9510000-0000-4000-8000-000000000003', 'treasurer', 'Identity Treasurer', 'invited'),
  ('a9520000-0000-4000-8000-00000000000b', 'a9510000-0000-4000-8000-000000000009', 'owner',     'Identity Outsider',  'created');
insert into public.collections
  (id, community_id, slug, name, category, participation_mode, audience_mode, amount_model, fixed_amount_kobo,
   status, visibility, fee_mode, created_by, published_by, published_at)
values
  ('a9550000-0000-4000-8000-000000000001', 'a9520000-0000-4000-8000-00000000000a', 'identity-dues', 'Identity Dues',
   'dues', 'open', 'public', 'fixed', 500000, 'active', 'public', 'community_absorbs',
   'a9510000-0000-4000-8000-000000000001', 'a9510000-0000-4000-8000-000000000001', now());

create temp table tmp_ledger_before on commit drop as
  select (select count(*) from public.ledger_journals) as journals, (select count(*) from public.ledger_entries) as entries;
grant select on tmp_ledger_before to authenticated, anon;

create function pg_temp.as_user(p_n integer) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    format('{"sub":"a9510000-0000-4000-8000-00000000000%s","role":"authenticated"}', p_n), true);
end;
$$;
create function pg_temp.logo(p_community text, p_name text) returns text language sql as $$
  select 'http://127.0.0.1:54321/storage/v1/object/public/community-logos/a9520000-0000-4000-8000-0000000000'
         || p_community || '/' || p_name $$;


-- ── The picture: who, where, what ───────────────────────────────────────────

set local role anon;
select throws_ok($$ select app.set_community_logo('a9520000-0000-4000-8000-00000000000a', pg_temp.logo('0a', '11111111-1111-4111-8111-111111111111.png')) $$,
  '42501', null, 'anon cannot set a community picture');

set local role authenticated;
select pg_temp.as_user(3);
select throws_ok($$ select app.set_community_logo('a9520000-0000-4000-8000-00000000000a', pg_temp.logo('0a', '11111111-1111-4111-8111-111111111111.png')) $$,
  '42501', null, 'a treasurer (no community.edit_profile) cannot set it');
select pg_temp.as_user(9);
select throws_ok($$ select app.set_community_logo('a9520000-0000-4000-8000-00000000000a', pg_temp.logo('0a', '11111111-1111-4111-8111-111111111111.png')) $$,
  '42501', null, 'another community''s owner cannot set this community''s picture');

select pg_temp.as_user(2);
select is(app.set_community_logo('a9520000-0000-4000-8000-00000000000a', pg_temp.logo('0a', '11111111-1111-4111-8111-111111111111.png')), null,
  'an admin (community.edit_profile) sets the first picture; no previous one');
select is(app.set_community_logo('a9520000-0000-4000-8000-00000000000a', pg_temp.logo('0a', '22222222-2222-4222-8222-222222222222.webp')),
  pg_temp.logo('0a', '11111111-1111-4111-8111-111111111111.png'),
  'replacing it returns the previous URL, so the server can delete that object');
select throws_like($$ select app.set_community_logo('a9520000-0000-4000-8000-00000000000a', pg_temp.logo('0b', '33333333-3333-4333-8333-333333333333.png')) $$,
  'INVALID_IMAGE%', 'a picture in another community''s folder is refused');
select throws_like($$ select app.set_community_logo('a9520000-0000-4000-8000-00000000000a',
    'http://127.0.0.1:54321/storage/v1/object/public/profile-avatars/a9520000-0000-4000-8000-00000000000a/33333333-3333-4333-8333-333333333333.png') $$,
  'INVALID_IMAGE%', 'a URL in another bucket is refused');
select throws_like($$ select app.set_community_logo('a9520000-0000-4000-8000-00000000000a', pg_temp.logo('0a', '../a9520000-0000-4000-8000-00000000000b/x.png')) $$,
  'INVALID_IMAGE%', 'a path that climbs out of the community''s folder is refused');
select throws_like($$ select app.set_community_logo('a9520000-0000-4000-8000-00000000000a', pg_temp.logo('0a', 'my-logo.gif')) $$,
  'INVALID_IMAGE%', 'a name the server would not choose is refused');
select throws_like($$ select app.set_community_logo('a9520000-0000-4000-8000-00000000000a', 'https://example.com/logo.png') $$,
  'INVALID_IMAGE%', 'an external URL is refused');

-- The profile save no longer touches the picture.
select lives_ok($$ select app.update_community_profile('a9520000-0000-4000-8000-00000000000a', 'Identity Ninety Five', 'Renamed nothing',
    null, null, null, 'team@id95.example.test', '08012340095', '+234 801 234 0096', false) $$,
  'an admin saves the profile with phone and WhatsApp');
reset role;
select is((select logo_url from public.communities where id = 'a9520000-0000-4000-8000-00000000000a'),
  pg_temp.logo('0a', '22222222-2222-4222-8222-222222222222.webp'),
  'a profile save leaves the picture alone (the old full-replace wiped it)');
select is((select contact_phone_e164 || '|' || contact_whatsapp_e164 from public.communities where id = 'a9520000-0000-4000-8000-00000000000a'),
  '+2348012340095|+2348012340096', 'phone and WhatsApp are stored normalised (E.164)');

set local role authenticated;
select pg_temp.as_user(2);
select throws_like($$ select app.update_community_profile('a9520000-0000-4000-8000-00000000000a', 'Identity Ninety Five', null,
    null, null, null, 'team@id95.example.test', '08012340095', 'not a phone', false) $$,
  'INVALID_PHONE%', 'an unrecognisable WhatsApp number is refused');

select is(app.set_community_logo('a9520000-0000-4000-8000-00000000000a', null),
  pg_temp.logo('0a', '22222222-2222-4222-8222-222222222222.webp'), 'clearing returns the picture to delete');
reset role;
select is((select logo_url from public.communities where id = 'a9520000-0000-4000-8000-00000000000a'), null,
  'and the community falls back to its initials');
select is((select count(*)::int from public.audit_logs
           where object_id = 'a9520000-0000-4000-8000-00000000000a' and action in ('community.set_logo', 'community.remove_logo')), 3,
  'every picture change is audited (two sets, one removal)');
select is((select concat_ws('|', public, file_size_limit, array_to_string(allowed_mime_types, ','))
           from storage.buckets where id = 'community-logos'),
  't|2097152|image/jpeg,image/png,image/webp', 'the logo bucket is public, 2 MiB, three image types');
select is((select count(*)::int from pg_policies where schemaname = 'storage'
           and (coalesce(qual, '') || coalesce(with_check, '')) like '%community-logos%'), 0,
  'no storage policy mentions the logo bucket: nobody can list it or write to it from a browser');


-- ── Publishing and the public read ──────────────────────────────────────────

set local role anon;
select is((select count(*)::int from app.get_public_community('identity-95')), 0,
  'unpublished: the public read returns nothing, contact details included');

set local role authenticated;
select pg_temp.as_user(9);
select throws_like($$ select app.set_community_public_page('a9520000-0000-4000-8000-00000000000b', true) $$,
  'PUBLIC_CONTACT_REQUIRED%', 'a community without contact details cannot publish');
select pg_temp.as_user(1);
select lives_ok($$ select app.set_community_public_page('a9520000-0000-4000-8000-00000000000a', true) $$,
  'with email, phone and WhatsApp the owner publishes');

set local role anon;
select is((select concat_ws('|', contact_email, contact_phone_e164, contact_whatsapp_e164) from app.get_public_community('identity-95')),
  'team@id95.example.test|+2348012340095|+2348012340096', 'the published page always carries the three contact details');

set local role authenticated;
select pg_temp.as_user(2);
select throws_like($$ select app.update_community_profile('a9520000-0000-4000-8000-00000000000a', 'Identity Ninety Five', null,
    null, null, null, 'team@id95.example.test', null, '+2348012340096', false) $$,
  'PUBLIC_CONTACT_REQUIRED%', 'the phone cannot be cleared while the page is published');
select throws_like($$ select app.update_community_profile('a9520000-0000-4000-8000-00000000000a', 'Identity Ninety Five', null,
    null, null, null, null, '+2348012340095', '+2348012340096', false) $$,
  'PUBLIC_CONTACT_REQUIRED%', 'nor the email');
select lives_ok($$ select app.update_community_profile('a9520000-0000-4000-8000-00000000000a', 'Identity Ninety Five', null,
    null, null, null, 'hello@id95.example.test', '+2348012340097', '+2348012340096', false) $$,
  'changing them to new values is allowed');

-- The collection page reads the community live: no copy per collection.
set local role anon;
select is((select contact_email || '|' || contact_phone_e164 from app.get_public_community('identity-95')),
  'hello@id95.example.test|+2348012340097', 'the updated contact details are what a collection page now reads');
select is((select community_name from app.get_public_collection('identity-95', 'identity-dues')), 'Identity Ninety Five',
  'the collection resolves to its own community');
reset role;
select is((select count(*)::int from information_schema.columns
           where table_schema = 'public' and table_name = 'collections' and column_name like 'contact%'), 0,
  'collections carry no copy of the community''s contact details');

-- The old signatures are gone: a direct call to them cannot bypass the rules.
select ok(to_regprocedure('app.set_community_public_page(uuid, boolean, boolean)') is null
          and to_regprocedure('app.update_community_profile(uuid, text, text, text, text, text, text, extensions.citext, text, boolean)') is null,
  'the contact toggle and the logo-writing profile update no longer exist');

-- ── No money moved ──────────────────────────────────────────────────────────
select ok((select journals = (select count(*) from public.ledger_journals)
             and entries = (select count(*) from public.ledger_entries) from tmp_ledger_before),
  'nothing here wrote to the ledger');

select * from finish();
rollback;
