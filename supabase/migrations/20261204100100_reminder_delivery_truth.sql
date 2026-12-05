-- ─────────────────────────────────────────────────────────────────────────────
-- 20261204100100 — Payment reminders: truthful delivery state and a fair cooldown
--
-- WHY. Organisers were told "Reminder sent" the moment a reminder was QUEUED.
-- What happened next — sent, waiting on a sending limit, skipped (member paid,
-- opted out, community notice missing, no usable address), failed — was only
-- visible as a raw delivery status on one screen, and not at all on the
-- recurring Periods view. And the 24-hour cooldown was read from
-- payment_reminders.created_at, so a reminder that reached nobody still
-- blocked the organiser from sending a valid one for a day.
--
-- WHAT. No table changes; reads only.
--   1. app.payment_reminder_delivery_state(audit_log_id, member_id) — one word
--      (optionally ':' + a stable code) for where one member's reminder is:
--        queued              accepted; the worker has not decided yet, or the
--                            email is waiting to be picked up / being sent
--        deferred[:code]     the email is waiting for a later retry (sending
--                            limit reached, or a temporary provider error)
--        sent                the email provider accepted the email
--        in_app[:code]       no email went out, but the member got it in their
--                            Kolekto inbox (code = why the email did not)
--        skipped:code        intentionally not sent (already_paid, opted_out,
--                            community_notice_missing, no_recipient, …)
--        failed:code         the send failed permanently or ran out of retries
--   2. app.payment_reminder_member_state / app.recurring_reminder_member_state
--      re-created with ONE change: last_reminded_at is the latest reminder
--      that is still on its way or reached the member (anything but skipped /
--      failed). reminder_count still counts every reminder requested. Every
--      cooldown check (send functions, rosters, summary) reads
--      last_reminded_at, so a skipped or failed reminder no longer uses up the
--      cooldown; a queued one still does, and the send functions' per-
--      collection advisory lock still stops two clicks both passing it.
--   3. app.payment_reminder_roster re-created with ONE change: last_email_status
--      is now the delivery state above (was the raw delivery status).
--   4. app.payment_reminder_recent_batches(collection, limit) — for each recent
--      reminder batch, how many members are queued / deferred / sent / in-app
--      only / skipped / failed, the commonest skip reason, and whether email
--      can go out at all right now (sender switch on and the reminder send
--      class has a non-zero cap). transaction.view, like the roster.
--
-- Rollback: re-create app.payment_reminder_member_state, app.payment_reminder_roster
-- from 20261117100500 and app.recurring_reminder_member_state from
-- 20261202100000; drop app.payment_reminder_recent_batches(uuid, integer) and
-- app.payment_reminder_delivery_state(uuid, uuid). No data to restore.
-- ─────────────────────────────────────────────────────────────────────────────


-- ── 1. One member's reminder, where is it? ──────────────────────────────────

create or replace function app.payment_reminder_delivery_state(p_audit_log_id uuid, p_member_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_event  uuid;
  v_in_app boolean;
  v_email  public.notification_deliveries%rowtype;
begin
  if p_audit_log_id is null then
    return 'queued';
  end if;
  select e.id into v_event from public.notification_events e
  where e.event_key = 'collection.remind_unpaid:' || p_audit_log_id::text;
  if v_event is null then
    return 'queued';  -- the worker has not processed the batch yet
  end if;

  select exists (
    select 1 from public.notification_deliveries d
    where d.notification_event_id = v_event and d.recipient_member_id = p_member_id
      and coalesce(d.recipient_member_id, d.recipient_user_id, '00000000-0000-0000-0000-000000000000'::uuid) = p_member_id  -- the unique index key: a point lookup
      and d.channel = 'in_app' and d.status in ('sent', 'delivered')
  ) into v_in_app;

  select d.* into v_email from public.notification_deliveries d
  where d.notification_event_id = v_event and d.recipient_member_id = p_member_id
    and coalesce(d.recipient_member_id, d.recipient_user_id, '00000000-0000-0000-0000-000000000000'::uuid) = p_member_id  -- the unique index key: a point lookup
    and d.channel = 'email'
  limit 1;

  if v_email.id is null then
    return case when v_in_app then 'in_app' else 'skipped:no_recipient' end;
  end if;

  if v_email.status in ('sent', 'delivered') then
    return 'sent';
  elsif v_email.status = 'pending' then
    if v_email.next_retry_at is not null and v_email.next_retry_at > now() then
      return 'deferred' || coalesce(':' || v_email.error_code, '');
    end if;
    return 'queued';
  elsif v_email.status = 'sending' then
    return 'queued';
  elsif v_email.status = 'skipped' then
    return case when v_in_app then 'in_app:' else 'skipped:' end || coalesce(v_email.error_code, 'unknown');
  elsif v_email.status in ('dead', 'failed') then
    -- The send-time re-check found the member had paid: a skip, not a failure.
    if v_email.error_code = 'already_paid' then
      return 'skipped:already_paid';
    end if;
    return case when v_in_app then 'in_app:' else 'failed:' end || coalesce(v_email.error_code, 'unknown');
  end if;
  return 'queued';
end;
$$;
revoke all on function app.payment_reminder_delivery_state(uuid, uuid) from public;
revoke execute on function app.payment_reminder_delivery_state(uuid, uuid) from public, anon, authenticated;

comment on function app.payment_reminder_delivery_state(uuid, uuid) is
  '20261204100100: where one member''s payment reminder (batch audit row, member) is: queued, deferred[:code], sent, in_app[:code], skipped:code or failed:code. Only skipped and failed release the 24-hour cooldown. Read inside the reminder readers; no client role may execute it.';


-- ── 2. Member state: the cooldown counts only reminders that can reach ──────
--    the member. Identical to 20261117100500 / 20261202100000 apart from the
--    `rem` CTE.

create or replace function app.payment_reminder_member_state(p_collection_id uuid)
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
  with aud as (
    select a.member_id from app.resolve_collection_audience(p_collection_id) a
  ),
  paid as (
    select c.member_id, count(*)::integer as n
    from public.contributions c
    where c.collection_id = p_collection_id and c.status = 'applied' and c.member_id is not null
    group by c.member_id
  ),
  obl as (
    select o.member_id, bool_or(o.status = 'paid') as paid, bool_or(o.status in ('exempt', 'cancelled')) as exempt
    from public.obligations o
    where o.collection_id = p_collection_id and o.cycle_key is null
    group by o.member_id
  ),
  rem as (
    select r.member_id,
           max(r.created_at) filter (
             where split_part(app.payment_reminder_delivery_state(b.audit_log_id, r.member_id), ':', 1)
                   not in ('skipped', 'failed')) as last_at,
           count(*)::integer as n
    from public.payment_reminders r
    join public.payment_reminder_batches b on b.id = r.batch_id
    where r.collection_id = p_collection_id
    group by r.member_id
  )
  select
    m.id, m.user_id, m.full_name, m.member_code,
    (p.member_id is not null or coalesce(o.paid, false)),
    coalesce(p.n, 0),
    coalesce(o.exempt, false) and p.member_id is null,
    r.last_at, coalesce(r.n, 0),
    case when m.user_id is not null
         then exists (select 1 from auth.users u where u.id = m.user_id and u.email_confirmed_at is not null
                      and app.email_address_usable(u.email::text))
         else m.email is not null and app.email_address_usable(m.email::text) end,
    app.member_communication_opted_out(m.id, 'payment', 'email')
      or coalesce((select np.email_enabled is false or np.reminders_enabled is false
                   from public.notification_preferences np
                   where np.member_id = m.id and np.community_id = m.community_id), false)
  from aud
  join public.members m on m.id = aud.member_id
  left join paid p on p.member_id = m.id
  left join obl  o on o.member_id = m.id
  left join rem  r on r.member_id = m.id;
$$;
revoke execute on function app.payment_reminder_member_state(uuid) from public, anon, authenticated;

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
    select r.member_id,
           max(r.created_at) filter (
             where split_part(app.payment_reminder_delivery_state(b.audit_log_id, r.member_id), ':', 1)
                   not in ('skipped', 'failed')) as last_at,
           count(*)::integer as n
    from public.payment_reminders r
    join public.payment_reminder_batches b on b.id = r.batch_id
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


-- ── 3. Roster: last_email_status is the delivery state ──────────────────────
--    Identical to 20261117100500 apart from the last_email_status subquery.

create or replace function app.payment_reminder_roster(
  p_collection_id uuid,
  p_filter        text default 'unpaid',
  p_search        text default null,
  p_limit         integer default 50,
  p_offset        integer default 0
)
returns table (
  member_id        uuid,
  full_name        text,
  member_code      text,
  paid             boolean,
  payment_count    integer,
  exempt           boolean,
  last_reminded_at timestamptz,
  reminder_count   integer,
  last_email_status text,
  can_remind       boolean,
  blocked_reason   text,
  total_count      bigint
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
  -- Permission first: has_permission_for_collection is false for an id that
  -- does not exist, so a missing collection and one the caller may not see get
  -- the same refusal, and nothing is read before it (no enumeration).
  if not app.has_permission_for_collection(p_collection_id, 'transaction.view') then
    raise exception 'FORBIDDEN: missing permission transaction.view for this collection' using errcode = '42501';
  end if;
  select * into v_c from public.collections c where c.id = p_collection_id;
  if p_filter not in ('all', 'unpaid', 'paid', 'reminded') then
    raise exception 'INVALID_FILTER: all, unpaid, paid or reminded' using errcode = '22023';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 200 or p_offset is null or p_offset < 0 then
    raise exception 'INVALID_PAGE: limit 1..200, offset ≥ 0' using errcode = '22023';
  end if;
  if v_c.audience_mode = 'public' or v_c.schedule = 'recurring' then
    return;
  end if;

  v_pattern := case when nullif(btrim(p_search), '') is null then null
                    else '%' || replace(replace(replace(lower(btrim(p_search)), '\', '\\'), '%', '\%'), '_', '\_') || '%' end;

  return query
  with st as (
    select s.*,
      case
        when s.paid then 'paid'
        when s.exempt then 'exempt'
        when s.user_id is null and not (s.email_usable and not s.email_opted_out)
          then case when s.email_opted_out then 'opted_out' else 'no_contact' end
        when s.last_reminded_at is not null and s.last_reminded_at > now() - interval '24 hours' then 'cooldown'
        else null
      end as blocked
    from app.payment_reminder_member_state(p_collection_id) s
  ),
  f as (
    select st.*, count(*) over () as total
    from st
    where (p_filter = 'all'
           or (p_filter = 'unpaid' and not st.paid and not st.exempt)
           or (p_filter = 'paid' and st.paid)
           or (p_filter = 'reminded' and st.reminder_count > 0))
      and (v_pattern is null
           or lower(st.full_name) like v_pattern escape '\'
           or lower(coalesce(st.member_code, '')) like v_pattern escape '\')
  )
  select f.member_id, f.full_name, f.member_code, f.paid, f.payment_count, f.exempt,
         f.last_reminded_at, f.reminder_count,
         (select app.payment_reminder_delivery_state(b.audit_log_id, r.member_id)
            from public.payment_reminders r
            join public.payment_reminder_batches b on b.id = r.batch_id
           where r.collection_id = p_collection_id and r.member_id = f.member_id
           order by r.created_at desc limit 1),
         f.blocked is null, f.blocked, f.total
  from f
  order by f.paid, f.full_name, f.member_id
  limit p_limit offset p_offset;
end;
$$;
revoke all on function app.payment_reminder_roster(uuid, text, text, integer, integer) from public;
grant execute on function app.payment_reminder_roster(uuid, text, text, integer, integer) to authenticated;


-- ── 4. What happened to the recent batches ──────────────────────────────────

create or replace function app.payment_reminder_recent_batches(p_collection_id uuid, p_limit integer default 5)
returns table (
  batch_id         uuid,
  created_at       timestamptz,
  cycle_key        text,
  member_count     integer,
  queued_count     integer,
  deferred_count   integer,
  sent_count       integer,
  in_app_count     integer,
  skipped_count    integer,
  failed_count     integer,
  top_skip_reason  text,
  email_available  boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_c         public.collections%rowtype;
  v_available boolean;
begin
  -- Permission first: has_permission_for_collection is false for an id that
  -- does not exist, so a missing collection and one the caller may not see get
  -- the same refusal, and nothing is read before it (no enumeration).
  if not app.has_permission_for_collection(p_collection_id, 'transaction.view') then
    raise exception 'FORBIDDEN: missing permission transaction.view for this collection' using errcode = '42501';
  end if;
  select * into v_c from public.collections c where c.id = p_collection_id;
  if p_limit is null or p_limit < 1 or p_limit > 20 then
    raise exception 'INVALID_LIMIT: 1..20' using errcode = '22023';
  end if;

  -- Whether reminder email can go out at all right now: the sender switch
  -- (notification_sender_state) is on and the reminder send class has a
  -- non-zero daily and per-second cap.
  select coalesce((select s.email_sending_enabled from public.notification_sender_state s where s.id), false)
         and coalesce((select l.l4_daily > 0 and l.l5_per_second > 0 from app.notification_send_limits('bulk') l), false)
    into v_available;

  return query
  with b as (
    select pb.* from public.payment_reminder_batches pb
    where pb.collection_id = p_collection_id
    order by pb.created_at desc, pb.id desc
    limit p_limit
  ),
  s as (
    select b.id as s_batch, split_part(st.state, ':', 1) as kind, nullif(split_part(st.state, ':', 2), '') as code
    from b
    join public.payment_reminders r on r.batch_id = b.id
    cross join lateral (select app.payment_reminder_delivery_state(b.audit_log_id, r.member_id) as state) st
  )
  select b.id, b.created_at, b.cycle_key, b.member_count,
         (select count(*)::integer from s where s.s_batch = b.id and s.kind = 'queued'),
         (select count(*)::integer from s where s.s_batch = b.id and s.kind = 'deferred'),
         (select count(*)::integer from s where s.s_batch = b.id and s.kind = 'sent'),
         (select count(*)::integer from s where s.s_batch = b.id and s.kind = 'in_app'),
         (select count(*)::integer from s where s.s_batch = b.id and s.kind = 'skipped'),
         (select count(*)::integer from s where s.s_batch = b.id and s.kind = 'failed'),
         (select s.code from s where s.s_batch = b.id and s.kind = 'skipped' and s.code is not null
           group by s.code order by count(*) desc, s.code limit 1),
         v_available
  from b
  order by b.created_at desc, b.id desc;
end;
$$;
revoke all on function app.payment_reminder_recent_batches(uuid, integer) from public;
grant execute on function app.payment_reminder_recent_batches(uuid, integer) to authenticated;

comment on function app.payment_reminder_recent_batches(uuid, integer) is
  '20261204100100 (transaction.view): the latest reminder batches on a collection with how many members are queued, deferred, sent, in-app only, skipped and failed now, the commonest skip reason, and whether reminder email can go out at all (sender switch and send-class caps).';
