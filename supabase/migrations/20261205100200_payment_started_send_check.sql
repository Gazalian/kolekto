-- ─────────────────────────────────────────────────────────────────────────────
-- 20261205100200 — "Payment started" is sent only while the payment is
--
-- WHY. The payer's "Payment started" email (payment.initialized,
-- 20261116100000) is queued when the checkout reaches Paystack and sent by the
-- worker later. Observed on local itest (2026-12-02): the worker's first try
-- at that event failed (57014) and was retried 30 s later — after the payment
-- had completed — so "Payment started" with its checkout link arrived AFTER
-- the receipt. Nothing checked that the payment was still in progress.
--
-- WHAT. app.recheck_delivery_eligibility (M13.3 R3), which
-- app.reserve_email_attempt runs immediately before every send, under the
-- delivery's lease, now returns `payment_no_longer_in_progress` for a
-- payment.initialized delivery whose attempt is no longer created/initialized
-- (captured, completed, needs_review, failed, expired). The delivery is then
-- skipped with that code and no email goes out, however late the worker gets
-- to it. Every other rule is unchanged (the body below is the
-- 20261109130000 definition with the blocks marked "20261205100200").
--
-- Session 81 (found by the itest integration run, before any release): the
-- same staleness applies to two other payment emails once a late success is
-- recorded for the attempt (late re-check 20261205100000, a late webhook, an
-- operator settlement 20261205100100):
--   · payment.failed ("not completed — we have not received a payment") is
--     skipped as `payment_no_longer_failed` once the attempt is captured,
--     completed or needs_review;
--   · payment.needs_review ("being verified") is skipped as
--     `payment_no_longer_under_review` once it is captured or completed.
--
-- The worker also skips writing the email row when the attempt has already
-- moved on by the time it processes the event (notification-payment.ts);
-- this database check is the authoritative one, because it runs at send time.
--
-- Rollback: re-run app.recheck_delivery_eligibility from
-- 20261109130000_collection_publish_notify_publisher.sql.
-- ─────────────────────────────────────────────────────────────────────────────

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
  'M13.3 R3 (+ publisher notice): send-time eligibility for one delivery. NULL = may be sent. A member-less, account-addressed email row is essential (an officer / publisher notice): allowed once its address matches the account''s confirmed email. Member rows keep the full opt-out / community-notice / audience / address checks. Essential events always NULL, except (20261205100200) payment emails made stale by the attempt''s current status: payment.initialized once no longer created/initialized (payment_no_longer_in_progress), payment.failed once captured/completed/needs_review (payment_no_longer_failed), payment.needs_review once captured/completed (payment_no_longer_under_review). Internal; no client role may execute it.';
