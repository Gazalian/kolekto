-- ─────────────────────────────────────────────────────────────────────────────
-- 20261208100200 — Community notification settings as real on/off switches
--
-- Owner brief 2026-12-06, Part 9. The community Notifications tab becomes a
-- set of toggles that the delivery path actually obeys.
--
-- What a community can switch today (inspected, not invented):
--   · Member emails, as a whole — the communication-notice attestation
--     (20261109100000). Unchanged here; the toggle drives the existing
--     attest / revoke functions, and the worker and the send-time recheck
--     already obey it.
--   · Three kinds of member email, each NEW here and ON by default (so
--     nothing changes until someone turns one off):
--       announcements  collection.publish
--       updates        collection.announce_update
--       reminders      collection.remind, collection.remind_unpaid,
--                      collection.publish_remind_unpaid
--
-- What can NOT be switched off (essential): membership confirmations,
-- officer access granted/ended, payment receipts and payment status to the
-- payer, second-approver change notices, withdrawal verification codes.
-- app.community_email_topic_enabled answers true for every other event, and
-- the recheck returns early for essential messages before it is consulted.
--
-- Enforcement: app.recheck_delivery_eligibility — the send-time gate every
-- email passes inside app.reserve_email_attempt — returns
-- 'community_topic_off' for a member email whose topic is off. The body is
-- the live 20261205100200 definition with that one check added after the
-- advisory locks. Turning a topic off therefore also stops emails already
-- queued. The writer takes the same advisory lock the recheck shares, so a
-- change and an in-flight send serialise.
--
-- Financial effect: none.
--
-- ROLLBACK (local/itest only):
--   re-run app.recheck_delivery_eligibility from 20261205100200 verbatim;
--   drop function app.set_community_email_topic(uuid, text, boolean);
--   drop function app.community_notification_settings(uuid);
--   drop function app.community_email_topic_enabled(uuid, text);
--   drop table public.community_notification_settings (export first).
-- ─────────────────────────────────────────────────────────────────────────────

create table public.community_notification_settings (
  community_id        uuid primary key references public.communities (id) on delete cascade,
  announcements_email boolean not null default true,
  updates_email       boolean not null default true,
  reminders_email     boolean not null default true,
  updated_by          uuid references public.users (id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

comment on table public.community_notification_settings is
  '20261208100200: a community''s on/off switches for optional member email (announcements, collection updates, reminders). No row = all on. Written only by app.set_community_email_topic; obeyed by app.recheck_delivery_eligibility.';

create trigger community_notification_settings_set_updated_at
  before update on public.community_notification_settings
  for each row execute function app.set_updated_at();

alter table public.community_notification_settings enable row level security;
alter table public.community_notification_settings force  row level security;
create policy community_notification_settings_no_client_read on public.community_notification_settings
  for select to authenticated using (false);
revoke all on public.community_notification_settings from public, anon, authenticated;


-- Whether this community sends this event's member email. True for every
-- event that is not one of the three switchable kinds.
create or replace function app.community_email_topic_enabled(p_community_id uuid, p_event_type text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case
             when p_event_type = 'collection.publish' then s.announcements_email
             when p_event_type = 'collection.announce_update' then s.updates_email
             when p_event_type in ('collection.remind', 'collection.remind_unpaid', 'collection.publish_remind_unpaid')
               then s.reminders_email
             else true
           end
    from public.community_notification_settings s
    where s.community_id = p_community_id), true);
$$;
revoke all on function app.community_email_topic_enabled(uuid, text) from public;
revoke execute on function app.community_email_topic_enabled(uuid, text) from public, anon, authenticated;


-- The settings screen: the three switches, whether member emails are on at
-- all (the attestation), and whether the caller may change them.
create or replace function app.community_notification_settings(p_community_id uuid)
returns table (
  announcements_email boolean,
  updates_email       boolean,
  reminders_email     boolean,
  member_emails_on    boolean,
  updated_at          timestamptz,
  updated_by_name     text,
  can_manage          boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not exists (
    select 1 from public.officer_terms ot
    where ot.community_id = p_community_id and ot.user_id = auth.uid() and ot.ended_at is null and ot.started_at <= now()) then
    raise exception 'FORBIDDEN: only an official of this community sees its notification settings' using errcode = '42501';
  end if;
  return query
  select coalesce(s.announcements_email, true), coalesce(s.updates_email, true), coalesce(s.reminders_email, true),
         app.community_communication_notice_attested(p_community_id),
         s.updated_at, u.full_name,
         app.has_permission(p_community_id, 'communication.attest_notice')
  from (select 1) one
  left join public.community_notification_settings s on s.community_id = p_community_id
  left join public.users u on u.id = s.updated_by;
end;
$$;
revoke all on function app.community_notification_settings(uuid) from public, anon;
grant execute on function app.community_notification_settings(uuid) to authenticated;


-- Turn one kind of member email on or off. communication.attest_notice (the
-- permission that already controls member email). Returns the saved value.
create or replace function app.set_community_email_topic(p_community_id uuid, p_topic text, p_enabled boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_before boolean;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;
  perform app.require_permission(p_community_id, 'communication.attest_notice');
  if p_topic is null or p_topic not in ('announcements', 'updates', 'reminders') then
    raise exception 'INVALID_TOPIC: choose announcements, updates or reminders' using errcode = '22023';
  end if;
  if p_enabled is null then
    raise exception 'INVALID_INPUT: say on or off' using errcode = '22023';
  end if;

  -- The same lock the send-time recheck shares: a change and a send serialise.
  perform pg_advisory_xact_lock(hashtextextended('community_communication_attestation:' || p_community_id::text, 0));

  insert into public.community_notification_settings (community_id, updated_by)
  values (p_community_id, v_uid)
  on conflict (community_id) do nothing;

  select case p_topic when 'announcements' then s.announcements_email
                      when 'updates' then s.updates_email
                      else s.reminders_email end
    into v_before
  from public.community_notification_settings s
  where s.community_id = p_community_id
  for update;

  if v_before is not distinct from p_enabled then
    return p_enabled;
  end if;

  update public.community_notification_settings
  set announcements_email = case when p_topic = 'announcements' then p_enabled else announcements_email end,
      updates_email       = case when p_topic = 'updates'       then p_enabled else updates_email end,
      reminders_email     = case when p_topic = 'reminders'     then p_enabled else reminders_email end,
      updated_by          = v_uid
  where community_id = p_community_id;

  perform app.write_audit_log(
    p_community_id, 'officer', v_uid, 'community.email_topic_changed', 'community', p_community_id,
    jsonb_build_object('topic', p_topic, 'enabled', v_before),
    jsonb_build_object('topic', p_topic, 'enabled', p_enabled)
  );
  return p_enabled;
end;
$$;
revoke all on function app.set_community_email_topic(uuid, text, boolean) from public, anon;
grant execute on function app.set_community_email_topic(uuid, text, boolean) to authenticated;

comment on function app.set_community_email_topic(uuid, text, boolean) is
  '20261208100200: communication.attest_notice. Turns one kind of optional member email (announcements, updates, reminders) on or off for the community. Idempotent; audited (community.email_topic_changed). Obeyed at send time by app.recheck_delivery_eligibility.';


-- ── The send-time recheck, with the community switch ────────────────────────
CREATE OR REPLACE FUNCTION app.recheck_delivery_eligibility(p_delivery_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_d         record;
  v_policy    record;
  v_req       record;
  v_member    record;
  v_prefs     record;
  v_candidate text;
begin
  select d.id, d.community_id, d.channel::text as channel, d.recipient_member_id, d.recipient_user_id,
         d.recipient_address, d.communication_category, e.event_type, e.object_type, e.object_id
    into v_d
  from public.notification_deliveries d
  join public.notification_events e on e.id = d.notification_event_id
  where d.id = p_delivery_id;

  if v_d.id is null then
    return 'delivery_not_found';
  end if;

  -- 20261205100200: "Payment started" (with its checkout link) is true only
  -- while the payment is still in progress. Checked at send time, so a
  -- delayed or retried worker never sends it after the receipt.
  if v_d.event_type = 'payment.initialized' and v_d.object_type = 'payment_attempt'
     and not exists (select 1 from public.payment_attempts a
                     where a.id = v_d.object_id and a.status in ('created', 'initialized')) then
    return 'payment_no_longer_in_progress';
  end if;
  -- "Payment not completed — we have not received a payment" is false once
  -- money for that attempt has been recorded (a late success found by the
  -- re-check, a late webhook, an operator settlement): the receipt, or the
  -- "being verified" email, tells the truth instead.
  if v_d.event_type = 'payment.failed' and v_d.object_type = 'payment_attempt'
     and exists (select 1 from public.payment_attempts a
                 where a.id = v_d.object_id and a.status in ('captured', 'completed', 'needs_review')) then
    return 'payment_no_longer_failed';
  end if;
  -- "Payment being verified" is stale once the payment has been settled.
  if v_d.event_type = 'payment.needs_review' and v_d.object_type = 'payment_attempt'
     and exists (select 1 from public.payment_attempts a
                 where a.id = v_d.object_id and a.status in ('captured', 'completed')) then
    return 'payment_no_longer_under_review';
  end if;

  select c.category, c.payment_purpose, c.topic into v_policy
  from app.communication_category_for_event(v_d.event_type) c;
  if v_policy.category is null then
    return 'category_unknown';
  end if;
  if v_d.communication_category is not null and v_d.communication_category <> v_policy.category then
    return 'category_mismatch';
  end if;

  select r.requirement, r.detail into v_req
  from app.communication_requirement(v_policy.category, v_d.channel, v_policy.payment_purpose) r;
  if v_req.requirement is null then
    return 'category_not_on_channel';
  end if;
  if v_req.requirement = 'disabled' then
    return coalesce(v_req.detail, 'category_not_on_channel');
  end if;
  -- Essential (transactional) messages are not optional.
  if v_req.requirement = 'always' then
    return null;
  end if;

  -- Everything below is optional communication addressed to a MEMBER.
  --
  -- A member-less row with an account recipient is NOT member communication:
  -- it is an essential notice to an account holder (an officer / the collection
  -- publisher). The member opt-out, community-notice and audience gates do not
  -- apply. Verify the stored address still matches the account's confirmed
  -- email (an account may have changed it after fan-out), then allow.
  if v_d.recipient_member_id is null then
    if v_d.channel = 'email' and v_d.recipient_user_id is not null then
      select u.email::text into v_candidate
      from auth.users u
      where u.id = v_d.recipient_user_id and u.email_confirmed_at is not null;
      if v_candidate is null or v_d.recipient_address is null
         or lower(v_candidate) <> lower(v_d.recipient_address) then
        return 'recipient_changed';
      end if;
      return null;
    end if;
    return 'member_unavailable';
  end if;

  -- Serialise with in-flight withdrawals and attestation changes.
  perform pg_advisory_xact_lock_shared(hashtextextended('member_communication_choice:' || v_d.recipient_member_id::text, 0));
  perform pg_advisory_xact_lock_shared(hashtextextended('community_communication_attestation:' || v_d.community_id::text, 0));

  -- 20261208100200: the community's own on/off switch for this kind of member email
  -- (Settings -> Notifications). Checked at send time, so turning a topic off
  -- stops emails already queued as well as new ones.
  if v_d.channel = 'email' and not app.community_email_topic_enabled(v_d.community_id, v_d.event_type) then
    return 'community_topic_off';
  end if;

  select m.id, m.community_id, m.status::text as status, m.archived_at, m.merged_into_id, m.user_id, m.email::text as email
    into v_member
  from public.members m
  where m.id = v_d.recipient_member_id;
  if v_member.id is null
     or v_member.community_id <> v_d.community_id
     or v_member.status in ('archived', 'merged')
     or v_member.archived_at is not null
     or v_member.merged_into_id is not null then
    return 'member_unavailable';
  end if;

  -- The member's own choice first.
  if app.member_communication_opted_out(v_member.id, v_policy.category, v_d.channel) then
    return 'opted_out';
  end if;
  select p.email_enabled, p.whatsapp_enabled, p.sms_enabled,
         case v_policy.topic
           when 'announcement' then p.announcements_enabled
           when 'update'       then p.collection_updates_enabled
           when 'reminder'     then p.reminders_enabled
         end as topic_enabled
    into v_prefs
  from public.notification_preferences p
  where p.member_id = v_member.id and p.community_id = v_member.community_id;
  if (v_d.channel = 'email'    and v_prefs.email_enabled    is false)
     or (v_d.channel = 'whatsapp' and v_prefs.whatsapp_enabled is false)
     or (v_d.channel = 'sms'      and v_prefs.sms_enabled      is false)
     or v_prefs.topic_enabled is false then
    return 'opted_out';
  end if;

  if v_req.requirement = 'default_on' then
    if v_req.detail = 'community_notice'
       and not app.community_communication_notice_attested(v_d.community_id) then
      return 'community_notice_missing';
    end if;
  elsif v_req.requirement = 'opt_in' then
    if position('marketing_consent' in coalesce(v_req.detail, '')) > 0
       and not app.member_communication_permission(v_member.id, 'marketing_consent') then
      return 'marketing_consent_missing';
    end if;
    if position('whatsapp_permission' in coalesce(v_req.detail, '')) > 0
       and not app.member_communication_permission(v_member.id, 'whatsapp_permission') then
      return 'channel_permission_missing';
    end if;
  else
    return 'category_not_on_channel';
  end if;

  -- A collection message must still link to a page a member without an account can open.
  if v_d.object_type = 'collection' and not exists (
       select 1
       from public.collections c
       join public.communities cm on cm.id = c.community_id
       where c.id = v_d.object_id
         and c.community_id = v_d.community_id
         and c.visibility in ('public', 'unlisted')
         and c.status in ('active', 'paused', 'closed')
         and cm.status = 'active') then
    return 'collection_not_reachable';
  end if;

  -- The address the row carries must still be the member's current address.
  if v_d.channel = 'email' then
    if v_member.user_id is not null then
      select u.email::text into v_candidate
      from auth.users u
      where u.id = v_member.user_id and u.email_confirmed_at is not null;
    else
      v_candidate := v_member.email;
    end if;
    if v_candidate is null or v_d.recipient_address is null
       or lower(v_candidate) <> lower(v_d.recipient_address) then
      return 'recipient_changed';
    end if;
  end if;

  return null;
end;
$function$

;

comment on function app.recheck_delivery_eligibility(uuid) is
  'M13.3 R3 (+ publisher notice): send-time eligibility for one delivery. NULL = may be sent. A member-less, account-addressed email row is essential (an officer / publisher notice): allowed once its address matches the account''s confirmed email. Member rows keep the full opt-out / community-notice / audience / address checks, and (20261208100200) the community''s own switch for that kind of email (community_topic_off). Essential events always NULL, except (20261205100200) payment emails made stale by the attempt''s current status: payment.initialized once no longer created/initialized (payment_no_longer_in_progress), payment.failed once captured/completed/needs_review (payment_no_longer_failed), payment.needs_review once captured/completed (payment_no_longer_under_review). Internal; no client role may execute it.';

revoke all on function app.recheck_delivery_eligibility(uuid) from public;
revoke execute on function app.recheck_delivery_eligibility(uuid) from public, anon, authenticated;
