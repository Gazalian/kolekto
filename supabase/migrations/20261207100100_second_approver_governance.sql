-- ─────────────────────────────────────────────────────────────────────────────
-- 20261207100100 — Second approver: exactly one, replaced only with an
-- independent approval, and a designated notification contact
--
-- Owner decisions, 2026-12-05 (supersede 20261120140000's "several
-- designations may be active at once" and its direct replace/remove):
--
--   · ONE designated withdrawal second approver per community at a time.
--   · Changing them is a protected two-person process:
--       1. a current community OWNER requests the replacement, naming the
--          proposed approver and a mandatory reason;
--       2. a DIFFERENT current owner or admin approves (or rejects) it — never
--          the requester, never the proposed approver;
--       3. only then does the new designation take effect, in one
--          transaction: the old designation is ended, the new one starts.
--     The sitting approver cannot request their own replacement. Waiting
--     alone is not authorisation, so there is no time delay instead.
--   · A designated NOTIFICATION CONTACT ("General Secretary" contact) is told
--     whenever the approver changes. It is a structured link to an officer's
--     account, never inferred from the free-text officer title. One must be
--     designated before the second-approval arrangement can be set up or
--     changed.
--
-- What this adds:
--   1. A precheck: the migration stops (changes nothing) if any community
--      already holds more than one active designation — someone must decide
--      which one stays, by hand, before the one-approver rule can apply.
--   2. Unique index: one active designation per community.
--   3. public.community_governance_contacts — time-bounded, never deleted,
--      one active per community. app.set_governance_contact (owner only;
--      any current officer with an active account), audited.
--   4. public.withdrawal_approver_change_requests — the request and its
--      decision, never deleted, facts immutable, decided once. One pending
--      request per community.
--   5. app.request_withdrawal_approver_change / decide_ / cancel_ and the
--      read app.withdrawal_approver_change_requests; app.governance_contact.
--   6. app.set_withdrawal_approver now ONLY makes the first designation (no
--      approver in place, notification contact present); ending one is
--      refused. app.replace_withdrawal_approver is refused outright: a
--      direct request cannot bypass the approval.
--   7. Audit actions: withdrawal_approver.designated (first designation, now
--      with names and offices), withdrawal_approver.change_requested /
--      change_approved / change_rejected / change_cancelled. The two that
--      change who approves (designated, change_approved) carry the facts the
--      notification needs, including notify_user_id; 20261207100200 turns
--      them into a notification to that contact.
--
-- Unchanged: who may APPROVE A WITHDRAWAL (app.withdrawal_approval_basis,
-- app.withdrawal_decider_basis, app.decide_withdrawal,
-- app.decide_transfer_approval). Designations already recorded are not
-- rewritten. Approvals already given stay exactly as recorded.
--
-- Financial effect: none. No journal, balance, stored amount, withdrawal
-- status or recorded approval changes. This governs WHO may approve an
-- owner's withdrawal in future, which is a control on money movement:
-- reviewed as such (security-review, pgTAP 96).
--
-- ROLLBACK (local/itest only; nothing applied beyond itest at writing):
--   1. roll the web code back first;
--   2. re-run sections 1 and 2 of 20261120140000 verbatim
--      (app.set_withdrawal_approver, app.replace_withdrawal_approver), and,
--      after drop function app.withdrawal_approver_history(uuid), its
--      section 2 history function too (section 9 here adds `office`);
--   3. drop functions app.request_withdrawal_approver_change(uuid, uuid, text),
--      app.decide_withdrawal_approver_change(uuid, boolean, text),
--      app.cancel_withdrawal_approver_change(uuid),
--      app.withdrawal_approver_change_requests(uuid),
--      app.set_governance_contact(uuid, uuid), app.governance_contact(uuid),
--      app.officer_office_label(uuid, uuid), app.is_active_community_officer(uuid, uuid, text[]);
--   4. drop index community_withdrawal_approvers_one_per_community (several
--      designations become possible again);
--   5. the two tables may stay (nothing reads them after 2–3); to remove,
--      drop their guard triggers, then the tables — this loses the change
--      history, so export it first;
--   6. delete from supabase_migrations.schema_migrations where version = '20261207100100'.
-- ─────────────────────────────────────────────────────────────────────────────


-- ── 1. Precheck: refuse to guess which of several approvers stays ───────────

do $$
declare
  v_count integer;
begin
  select count(*) into v_count from (
    select community_id from public.community_withdrawal_approvers
    where ended_at is null
    group by community_id
    having count(*) > 1
  ) multi;
  if v_count > 0 then
    raise exception 'SEVERAL_ACTIVE_APPROVERS: % communit(y/ies) hold more than one active withdrawal second approver. End the extra designations by hand (keeping the one each owner chooses) before applying 20261207100100.', v_count;
  end if;
end;
$$;


-- ── 2. One active designation per community ─────────────────────────────────

create unique index community_withdrawal_approvers_one_per_community
  on public.community_withdrawal_approvers (community_id) where ended_at is null;

comment on index public.community_withdrawal_approvers_one_per_community is
  '20261207100100 (owner decision 2026-12-05): exactly one designated withdrawal second approver per community at a time.';


-- ── Helpers ─────────────────────────────────────────────────────────────────

-- Whether p_user holds a current term in p_community in one of p_roles (any
-- role when null), with an active account.
create or replace function app.is_active_community_officer(p_community_id uuid, p_user_id uuid, p_roles text[] default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.officer_terms ot
    join public.users u on u.id = ot.user_id and u.status = 'active'
    where ot.community_id = p_community_id and ot.user_id = p_user_id
      and ot.ended_at is null and ot.started_at <= now()
      and (p_roles is null or ot.role::text = any (p_roles)));
$$;
revoke all on function app.is_active_community_officer(uuid, uuid, text[]) from public;
revoke execute on function app.is_active_community_officer(uuid, uuid, text[]) from public, anon, authenticated;

comment on function app.is_active_community_officer(uuid, uuid, text[]) is
  '20261207100100: p_user holds a current officer term in the community (in one of p_roles, any when null) and an active account. Internal.';

-- The office a person holds, as the community names it: their title when
-- they have one, otherwise the role. Their highest current term; null when
-- they hold none.
create or replace function app.officer_office_label(p_community_id uuid, p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(nullif(btrim(ot.title), ''),
                  case ot.role when 'owner' then 'Owner' when 'admin' then 'Admin' when 'treasurer' then 'Treasurer'
                               when 'collector' then 'Collector' else 'Viewer' end)
  from public.officer_terms ot
  where ot.community_id = p_community_id and ot.user_id = p_user_id
    and ot.ended_at is null and ot.started_at <= now()
  order by case ot.role when 'owner' then 0 when 'admin' then 1 when 'treasurer' then 2 when 'collector' then 3 else 4 end,
           ot.started_at
  limit 1;
$$;
revoke all on function app.officer_office_label(uuid, uuid) from public;
revoke execute on function app.officer_office_label(uuid, uuid) from public, anon, authenticated;

comment on function app.officer_office_label(uuid, uuid) is
  '20261207100100: the office a person currently holds in the community — their officer title, else the role name. Null when they hold none. Internal.';


-- ── 3. The notification contact ("General Secretary" contact) ───────────────

create table public.community_governance_contacts (
  id             uuid primary key default app.uuid_generate_v7(),
  community_id   uuid not null references public.communities (id) on delete restrict,
  user_id        uuid not null references public.users (id) on delete restrict,
  designated_by  uuid not null references public.users (id) on delete restrict,
  started_at     timestamptz not null default now(),
  ended_at       timestamptz,
  ended_by       uuid references public.users (id) on delete restrict,
  constraint governance_contact_dates check (ended_at is null or ended_at >= started_at),
  constraint governance_contact_end_shape check ((ended_at is null) = (ended_by is null))
);

comment on table public.community_governance_contacts is
  '20261207100100 (owner decision 2026-12-05): the officer told whenever the withdrawal second approver changes (the community''s "General Secretary" contact). A structured link to an account, never inferred from an officer title. Designated by an owner, time-bounded, never deleted; one active per community.';

create unique index community_governance_contacts_one_active
  on public.community_governance_contacts (community_id) where ended_at is null;
create index community_governance_contacts_history
  on public.community_governance_contacts (community_id, started_at desc);

alter table public.community_governance_contacts enable row level security;
alter table public.community_governance_contacts force  row level security;
create policy governance_contacts_no_client_read on public.community_governance_contacts
  for select to authenticated using (false);
revoke all on public.community_governance_contacts from public, anon, authenticated;

create or replace function app.guard_governance_contact()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'GOVERNANCE_CONTACT_IS_PERMANENT: designations are ended, never deleted' using errcode = 'P0001';
  end if;
  if new.id is distinct from old.id or new.community_id is distinct from old.community_id
     or new.user_id is distinct from old.user_id or new.designated_by is distinct from old.designated_by
     or new.started_at is distinct from old.started_at
     or (old.ended_at is not null and (new.ended_at is distinct from old.ended_at or new.ended_by is distinct from old.ended_by)) then
    raise exception 'GOVERNANCE_CONTACT_FACTS_IMMUTABLE: a designation can only be ended, once' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function app.guard_governance_contact() from public, anon, authenticated;

create trigger community_governance_contacts_guard
  before update or delete on public.community_governance_contacts
  for each row execute function app.guard_governance_contact();


create or replace function app.set_governance_contact(p_community_id uuid, p_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_old public.community_governance_contacts%rowtype;
  v_new uuid;
begin
  if v_uid is null or not app.is_active_community_officer(p_community_id, v_uid, array['owner']) then
    raise exception 'FORBIDDEN: only a community owner designates the notification contact' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'INVALID_INPUT: choose an officer' using errcode = '22023';
  end if;
  if not app.is_active_community_officer(p_community_id, p_user_id, null) then
    raise exception 'GOVERNANCE_CONTACT_NOT_ELIGIBLE: only a current officer of this community, with an active account, can be the notification contact'
      using errcode = 'P0001';
  end if;

  -- Serialise with every other governance change for this community.
  perform 1 from public.communities where id = p_community_id for update;

  select * into v_old from public.community_governance_contacts
  where community_id = p_community_id and ended_at is null
  for update;
  if v_old.id is not null and v_old.user_id = p_user_id then
    return v_old.id;    -- already the contact: nothing to change
  end if;

  if v_old.id is not null then
    update public.community_governance_contacts set ended_at = now(), ended_by = v_uid where id = v_old.id;
  end if;
  insert into public.community_governance_contacts (community_id, user_id, designated_by)
  values (p_community_id, p_user_id, v_uid) returning id into v_new;

  perform app.write_audit_log(p_community_id, 'officer', v_uid, 'governance_contact.designated',
    'governance_contact', v_new,
    case when v_old.id is null then null
         else jsonb_build_object('user_id', v_old.user_id, 'designation_id', v_old.id) end,
    jsonb_build_object('user_id', p_user_id, 'designation_id', v_new,
                       'office', app.officer_office_label(p_community_id, p_user_id)));
  return v_new;
end;
$$;
comment on function app.set_governance_contact(uuid, uuid) is
  '20261207100100: owner only. Designates the officer told whenever the withdrawal second approver changes (any current officer with an active account; the owner may name themself). Ends the previous designation in the same transaction. Audited.';
revoke all on function app.set_governance_contact(uuid, uuid) from public, anon;
grant execute on function app.set_governance_contact(uuid, uuid) to authenticated;


-- The current notification contact, for owners and admins.
create or replace function app.governance_contact(p_community_id uuid)
returns table (user_id uuid, full_name text, office text, since timestamptz, designated_by_name text, eligible boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not app.is_active_community_officer(p_community_id, auth.uid(), array['owner', 'admin']) then
    raise exception 'FORBIDDEN: only a community owner or admin sees the notification contact' using errcode = '42501';
  end if;
  return query
  select g.user_id, u.full_name, app.officer_office_label(g.community_id, g.user_id), g.started_at, d.full_name,
         app.is_active_community_officer(g.community_id, g.user_id, null)
  from public.community_governance_contacts g
  join public.users u on u.id = g.user_id
  join public.users d on d.id = g.designated_by
  where g.community_id = p_community_id and g.ended_at is null;
end;
$$;
comment on function app.governance_contact(uuid) is
  '20261207100100: the current notification contact (name, office, since, whether they still hold an officer term), for owners and admins.';
revoke all on function app.governance_contact(uuid) from public, anon;
grant execute on function app.governance_contact(uuid) to authenticated;


-- ── 4. Replacement requests ─────────────────────────────────────────────────

create table public.withdrawal_approver_change_requests (
  id                      uuid primary key default app.uuid_generate_v7(),
  community_id            uuid not null references public.communities (id) on delete restrict,
  current_designation_id  uuid not null references public.community_withdrawal_approvers (id) on delete restrict,
  current_user_id         uuid not null references public.users (id) on delete restrict,
  current_name            text not null,
  current_office          text,
  proposed_user_id        uuid not null references public.users (id) on delete restrict,
  proposed_name           text not null,
  proposed_office         text not null,
  reason                  text not null check (char_length(btrim(reason)) between 10 and 500),
  status                  text not null default 'pending'
                            check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  requested_by            uuid not null references public.users (id) on delete restrict,
  requested_at            timestamptz not null default now(),
  decided_by              uuid references public.users (id) on delete restrict,
  decided_at              timestamptz,
  decision_note           text check (decision_note is null or char_length(decision_note) <= 500),
  new_designation_id      uuid references public.community_withdrawal_approvers (id) on delete restrict,
  notified_user_id        uuid references public.users (id) on delete restrict,
  constraint approver_change_differs        check (proposed_user_id <> current_user_id),
  constraint approver_change_not_self       check (proposed_user_id <> requested_by),
  constraint approver_change_not_own_seat   check (requested_by <> current_user_id),
  constraint approver_change_decided        check ((status = 'pending') = (decided_at is null) and (decided_at is null) = (decided_by is null)),
  constraint approver_change_two_people     check (decided_by is null or status = 'cancelled'
                                                   or (decided_by <> requested_by and decided_by <> proposed_user_id)),
  constraint approver_change_approved_shape check ((status = 'approved') = (new_designation_id is not null))
);

comment on table public.withdrawal_approver_change_requests is
  '20261207100100 (owner decision 2026-12-05): a request to replace the withdrawal second approver and its decision. Requested by an owner who is not the sitting approver; decided by a different owner or admin who is neither the requester nor the proposed approver. Names and offices are snapshotted at request time. Read and written only through app.*_withdrawal_approver_change functions; never deleted.';

create unique index withdrawal_approver_change_one_pending
  on public.withdrawal_approver_change_requests (community_id) where status = 'pending';
create index withdrawal_approver_change_history
  on public.withdrawal_approver_change_requests (community_id, requested_at desc);

alter table public.withdrawal_approver_change_requests enable row level security;
alter table public.withdrawal_approver_change_requests force  row level security;
create policy approver_change_requests_no_client_read on public.withdrawal_approver_change_requests
  for select to authenticated using (false);
revoke all on public.withdrawal_approver_change_requests from public, anon, authenticated;

create or replace function app.guard_withdrawal_approver_change_request()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'APPROVER_CHANGE_IS_PERMANENT: approver change requests are kept, never deleted' using errcode = 'P0001';
  end if;
  if new.id is distinct from old.id
     or new.community_id is distinct from old.community_id
     or new.current_designation_id is distinct from old.current_designation_id
     or new.current_user_id is distinct from old.current_user_id
     or new.current_name is distinct from old.current_name
     or new.current_office is distinct from old.current_office
     or new.proposed_user_id is distinct from old.proposed_user_id
     or new.proposed_name is distinct from old.proposed_name
     or new.proposed_office is distinct from old.proposed_office
     or new.reason is distinct from old.reason
     or new.requested_by is distinct from old.requested_by
     or new.requested_at is distinct from old.requested_at then
    raise exception 'APPROVER_CHANGE_IS_PERMANENT: a request''s facts do not change' using errcode = 'P0001';
  end if;
  if old.status <> 'pending' then
    raise exception 'APPROVER_CHANGE_IS_PERMANENT: a decided request is not decided again' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function app.guard_withdrawal_approver_change_request() from public, anon, authenticated;

create trigger withdrawal_approver_change_requests_guard
  before update or delete on public.withdrawal_approver_change_requests
  for each row execute function app.guard_withdrawal_approver_change_request();


-- ── 6a. First designation only ──────────────────────────────────────────────

create or replace function app.set_withdrawal_approver(p_community_id uuid, p_user_id uuid, p_active boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := auth.uid();
  v_id      uuid;
  v_contact uuid;
begin
  if v_uid is null or not app.is_community_owner(p_community_id) then
    raise exception 'FORBIDDEN: only a community owner designates withdrawal approvers' using errcode = '42501';
  end if;
  if p_user_id is null or p_active is null then
    raise exception 'INVALID_INPUT: user and active are required' using errcode = '22023';
  end if;
  if not p_active then
    raise exception 'WITHDRAWAL_APPROVER_CHANGE_NEEDS_APPROVAL: the second approver is changed only by an approved replacement request'
      using errcode = 'P0001';
  end if;
  if p_user_id = v_uid then
    raise exception 'WITHDRAWAL_APPROVER_SELF: an owner cannot designate themself' using errcode = 'P0001';
  end if;

  -- Serialise every governance change for this community.
  perform 1 from public.communities where id = p_community_id for update;

  select id into v_id from public.community_withdrawal_approvers
  where community_id = p_community_id and ended_at is null;
  if v_id is not null then
    raise exception 'WITHDRAWAL_APPROVER_CHANGE_NEEDS_APPROVAL: a second approver is already designated; request a replacement instead'
      using errcode = 'P0001';
  end if;

  if not app.is_active_community_officer(p_community_id, p_user_id, array['owner', 'admin']) then
    raise exception 'WITHDRAWAL_APPROVER_NOT_ELIGIBLE: only a current admin or owner of this community, with an active account, can be designated'
      using errcode = 'P0001';
  end if;

  select user_id into v_contact from public.community_governance_contacts
  where community_id = p_community_id and ended_at is null;
  if v_contact is null then
    raise exception 'GOVERNANCE_CONTACT_REQUIRED: designate the notification contact before the second approver'
      using errcode = 'P0001';
  end if;

  insert into public.community_withdrawal_approvers (community_id, user_id, designated_by)
  values (p_community_id, p_user_id, v_uid) returning id into v_id;

  perform app.write_audit_log(p_community_id, 'officer', v_uid, 'withdrawal_approver.designated',
    'withdrawal_approver', v_id, null,
    jsonb_build_object(
      'user_id', p_user_id,
      'designation_id', v_id,
      'new_name', (select full_name from public.users where id = p_user_id),
      'new_office', app.officer_office_label(p_community_id, p_user_id),
      'requested_by_name', (select full_name from public.users where id = v_uid),
      'approved_by_name', null,
      'changed_at', now(),
      'notify_user_id', v_contact),
    null);
  return true;
end;
$$;
comment on function app.set_withdrawal_approver(uuid, uuid, boolean) is
  '20261207100100: owner only. Makes the FIRST designation of the community''s single withdrawal second approver (an active admin or owner who is not the caller), once a notification contact is designated. Ending or changing a designation is refused: that needs an approved replacement request. Audited; the notification contact is told.';
revoke all on function app.set_withdrawal_approver(uuid, uuid, boolean) from public;
grant execute on function app.set_withdrawal_approver(uuid, uuid, boolean) to authenticated;


-- ── 6b. Direct replacement is refused ───────────────────────────────────────

create or replace function app.replace_withdrawal_approver(p_community_id uuid, p_from_user_id uuid, p_to_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'WITHDRAWAL_APPROVER_CHANGE_NEEDS_APPROVAL: the second approver is changed only by an approved replacement request'
    using errcode = 'P0001';
end;
$$;
comment on function app.replace_withdrawal_approver(uuid, uuid, uuid) is
  '20261207100100: always refused. The second approver is replaced only through app.request_withdrawal_approver_change and a different officer''s approval.';
revoke all on function app.replace_withdrawal_approver(uuid, uuid, uuid) from public;
grant execute on function app.replace_withdrawal_approver(uuid, uuid, uuid) to authenticated;


-- ── 5. Request, decide, cancel, list ────────────────────────────────────────

create or replace function app.request_withdrawal_approver_change(
  p_community_id     uuid,
  p_proposed_user_id uuid,
  p_reason           text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := auth.uid();
  v_current public.community_withdrawal_approvers%rowtype;
  v_reason  text := btrim(coalesce(p_reason, ''));
  v_id      uuid;
begin
  if v_uid is null or not app.is_active_community_officer(p_community_id, v_uid, array['owner']) then
    raise exception 'FORBIDDEN: only a community owner can request a new second approver' using errcode = '42501';
  end if;
  if p_proposed_user_id is null then
    raise exception 'INVALID_INPUT: choose the proposed approver' using errcode = '22023';
  end if;
  if char_length(v_reason) < 10 or char_length(v_reason) > 500 then
    raise exception 'REASON_REQUIRED: say why the second approver is changing (10 to 500 characters)' using errcode = '22023';
  end if;

  -- Serialise every governance change for this community.
  perform 1 from public.communities where id = p_community_id for update;

  select * into v_current from public.community_withdrawal_approvers
  where community_id = p_community_id and ended_at is null;
  if v_current.id is null then
    raise exception 'WITHDRAWAL_APPROVER_NONE: no second approver is designated yet; designate one first' using errcode = 'P0001';
  end if;
  if v_current.user_id = v_uid then
    raise exception 'WITHDRAWAL_APPROVER_SELF_REPLACE: the sitting second approver cannot request their own replacement' using errcode = '42501';
  end if;
  if p_proposed_user_id = v_current.user_id then
    raise exception 'INVALID_INPUT: that person is already the second approver' using errcode = '22023';
  end if;
  if p_proposed_user_id = v_uid then
    raise exception 'WITHDRAWAL_APPROVER_SELF: an owner cannot designate themself' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.community_governance_contacts
                 where community_id = p_community_id and ended_at is null) then
    raise exception 'GOVERNANCE_CONTACT_REQUIRED: designate the notification contact first' using errcode = 'P0001';
  end if;
  if not app.is_active_community_officer(p_community_id, p_proposed_user_id, array['owner', 'admin']) then
    raise exception 'WITHDRAWAL_APPROVER_NOT_ELIGIBLE: only a current admin or owner of this community, with an active account, can be designated'
      using errcode = 'P0001';
  end if;
  if exists (select 1 from public.withdrawal_approver_change_requests
             where community_id = p_community_id and status = 'pending') then
    raise exception 'CHANGE_PENDING: a replacement is already waiting for approval' using errcode = 'P0001';
  end if;

  insert into public.withdrawal_approver_change_requests (
    community_id, current_designation_id, current_user_id, current_name, current_office,
    proposed_user_id, proposed_name, proposed_office, reason, requested_by
  ) values (
    p_community_id, v_current.id, v_current.user_id,
    (select full_name from public.users where id = v_current.user_id),
    app.officer_office_label(p_community_id, v_current.user_id),
    p_proposed_user_id,
    (select full_name from public.users where id = p_proposed_user_id),
    app.officer_office_label(p_community_id, p_proposed_user_id),
    v_reason, v_uid
  ) returning id into v_id;

  perform app.write_audit_log(
    p_community_id, 'officer', v_uid, 'withdrawal_approver.change_requested', 'withdrawal_approver_change', v_id,
    jsonb_build_object('user_id', v_current.user_id, 'designation_id', v_current.id),
    jsonb_build_object('request_id', v_id, 'proposed_user_id', p_proposed_user_id),
    v_reason
  );
  return v_id;
end;
$$;
comment on function app.request_withdrawal_approver_change(uuid, uuid, text) is
  '20261207100100: a current owner (not the sitting approver) asks to replace the withdrawal second approver with an eligible admin or owner, giving a reason. Nothing changes until a different owner or admin approves. One pending request per community. Audited.';
revoke all on function app.request_withdrawal_approver_change(uuid, uuid, text) from public, anon;
grant execute on function app.request_withdrawal_approver_change(uuid, uuid, text) to authenticated;


create or replace function app.decide_withdrawal_approver_change(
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
  v_uid       uuid := auth.uid();
  v_req       public.withdrawal_approver_change_requests%rowtype;
  v_current   uuid;
  v_contact   uuid;
  v_new       uuid;
  v_note      text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;
  if p_approve is null then
    raise exception 'INVALID_INPUT: approve or reject' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'INVALID_INPUT: keep the note under 500 characters' using errcode = '22023';
  end if;

  select * into v_req from public.withdrawal_approver_change_requests where id = p_request_id;
  if v_req.id is null then
    raise exception 'NOT_FOUND: that request does not exist' using errcode = 'P0002';
  end if;
  -- The community first, then the request: the same order as every other
  -- governance change, so two decisions never interleave.
  perform 1 from public.communities where id = v_req.community_id for update;
  select * into v_req from public.withdrawal_approver_change_requests where id = p_request_id for update;

  if not app.is_active_community_officer(v_req.community_id, v_uid, array['owner', 'admin']) then
    raise exception 'FORBIDDEN: only a current owner or admin of this community decides a second-approver change' using errcode = '42501';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'NOT_PENDING: this request was already %', v_req.status using errcode = 'P0001';
  end if;
  if v_req.requested_by = v_uid then
    raise exception 'SECOND_APPROVER_REQUIRED: someone other than the person who asked must decide' using errcode = '42501';
  end if;
  if v_req.proposed_user_id = v_uid then
    raise exception 'INDEPENDENT_APPROVER_REQUIRED: the proposed approver cannot decide their own appointment' using errcode = '42501';
  end if;

  if not p_approve then
    update public.withdrawal_approver_change_requests
       set status = 'rejected', decided_by = v_uid, decided_at = now(), decision_note = v_note
     where id = p_request_id;
    perform app.write_audit_log(
      v_req.community_id, 'officer', v_uid, 'withdrawal_approver.change_rejected', 'withdrawal_approver_change', p_request_id,
      null,
      jsonb_build_object('request_id', p_request_id, 'proposed_user_id', v_req.proposed_user_id, 'requested_by', v_req.requested_by),
      v_note
    );
    return 'rejected';
  end if;

  -- Everything the request relied on must still hold now.
  select id into v_current from public.community_withdrawal_approvers
  where community_id = v_req.community_id and ended_at is null
  for update;
  if v_current is distinct from v_req.current_designation_id then
    raise exception 'APPROVER_CHANGED_SINCE: the second approver changed since this was requested; cancel it and ask again' using errcode = 'P0001';
  end if;
  if not app.is_active_community_officer(v_req.community_id, v_req.requested_by, array['owner']) then
    raise exception 'REQUESTER_NO_LONGER_OWNER: the person who asked is no longer an owner of this community' using errcode = 'P0001';
  end if;
  if not app.is_active_community_officer(v_req.community_id, v_req.proposed_user_id, array['owner', 'admin']) then
    raise exception 'WITHDRAWAL_APPROVER_NOT_ELIGIBLE: the proposed approver is no longer a current admin or owner with an active account'
      using errcode = 'P0001';
  end if;
  select user_id into v_contact from public.community_governance_contacts
  where community_id = v_req.community_id and ended_at is null;
  if v_contact is null then
    raise exception 'GOVERNANCE_CONTACT_REQUIRED: designate the notification contact first' using errcode = 'P0001';
  end if;

  update public.community_withdrawal_approvers set ended_at = now(), ended_by = v_uid where id = v_current;
  insert into public.community_withdrawal_approvers (community_id, user_id, designated_by)
  values (v_req.community_id, v_req.proposed_user_id, v_req.requested_by) returning id into v_new;

  update public.withdrawal_approver_change_requests
     set status = 'approved', decided_by = v_uid, decided_at = now(), decision_note = v_note,
         new_designation_id = v_new, notified_user_id = v_contact
   where id = p_request_id;

  -- One audit row per approved request; the notification is keyed on it, so
  -- a retried decision (refused above as NOT_PENDING) never notifies twice.
  perform app.write_audit_log(
    v_req.community_id, 'officer', v_uid, 'withdrawal_approver.change_approved', 'withdrawal_approver_change', p_request_id,
    jsonb_build_object('user_id', v_req.current_user_id, 'designation_id', v_current),
    jsonb_build_object(
      'request_id', p_request_id,
      'user_id', v_req.proposed_user_id,
      'designation_id', v_new,
      'previous_name', v_req.current_name,
      'previous_office', v_req.current_office,
      'new_name', v_req.proposed_name,
      'new_office', v_req.proposed_office,
      'requested_by_name', (select full_name from public.users where id = v_req.requested_by),
      'approved_by_name', (select full_name from public.users where id = v_uid),
      'approved_by_office', app.officer_office_label(v_req.community_id, v_uid),
      -- The reason is the audit row's own `reason` column, not after_state:
      -- after_state is forwarded to the notification queue, and an officer's
      -- free text never goes into a notification.
      'changed_at', now(),
      'notify_user_id', v_contact),
    v_req.reason
  );
  return 'approved';
end;
$$;
comment on function app.decide_withdrawal_approver_change(uuid, boolean, text) is
  '20261207100100: a current owner or admin who is neither the requester nor the proposed approver approves or rejects a second-approver replacement. Approve re-checks the sitting designation, the requester''s ownership, the proposed approver''s eligibility and the notification contact, then ends the old designation and starts the new one in one transaction. Audited; an approval notifies the contact.';
revoke all on function app.decide_withdrawal_approver_change(uuid, boolean, text) from public, anon;
grant execute on function app.decide_withdrawal_approver_change(uuid, boolean, text) to authenticated;


create or replace function app.cancel_withdrawal_approver_change(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.withdrawal_approver_change_requests%rowtype;
begin
  select * into v_req from public.withdrawal_approver_change_requests where id = p_request_id;
  if v_req.id is null then
    raise exception 'NOT_FOUND: that request does not exist' using errcode = 'P0002';
  end if;
  perform 1 from public.communities where id = v_req.community_id for update;
  select * into v_req from public.withdrawal_approver_change_requests where id = p_request_id for update;

  if v_uid is null or not (v_req.requested_by = v_uid
                           or app.is_active_community_officer(v_req.community_id, v_uid, array['owner'])) then
    raise exception 'FORBIDDEN: only the person who asked, or an owner, can withdraw the request' using errcode = '42501';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'NOT_PENDING: this request was already %', v_req.status using errcode = 'P0001';
  end if;
  update public.withdrawal_approver_change_requests
     set status = 'cancelled', decided_by = v_uid, decided_at = now()
   where id = p_request_id;
  perform app.write_audit_log(
    v_req.community_id, 'officer', v_uid, 'withdrawal_approver.change_cancelled', 'withdrawal_approver_change', p_request_id,
    null, jsonb_build_object('request_id', p_request_id, 'proposed_user_id', v_req.proposed_user_id)
  );
end;
$$;
comment on function app.cancel_withdrawal_approver_change(uuid) is
  '20261207100100: the requester, or a current owner, withdraws a pending second-approver replacement. Nothing changes. Audited.';
revoke all on function app.cancel_withdrawal_approver_change(uuid) from public, anon;
grant execute on function app.cancel_withdrawal_approver_change(uuid) to authenticated;


create or replace function app.withdrawal_approver_change_requests(p_community_id uuid)
returns table (
  request_id         uuid,
  status             text,
  current_name       text,
  current_office     text,
  proposed_user_id   uuid,
  proposed_name      text,
  proposed_office    text,
  reason             text,
  requested_by_name  text,
  requested_at       timestamptz,
  decided_by_name    text,
  decided_at         timestamptz,
  decision_note      text,
  requested_by_me    boolean,
  can_decide         boolean,
  can_cancel         boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid      uuid := auth.uid();
  v_officer  boolean;
  v_owner    boolean;
begin
  v_officer := v_uid is not null and app.is_active_community_officer(p_community_id, v_uid, array['owner', 'admin']);
  if not v_officer then
    raise exception 'FORBIDDEN: only a community owner or admin sees second-approver changes' using errcode = '42501';
  end if;
  v_owner := app.is_active_community_officer(p_community_id, v_uid, array['owner']);

  return query
  select r.id, r.status, r.current_name, r.current_office, r.proposed_user_id, r.proposed_name, r.proposed_office,
         r.reason, ru.full_name, r.requested_at, du.full_name, r.decided_at, r.decision_note,
         r.requested_by = v_uid,
         r.status = 'pending' and r.requested_by <> v_uid and r.proposed_user_id <> v_uid,
         r.status = 'pending' and (r.requested_by = v_uid or v_owner)
  from public.withdrawal_approver_change_requests r
  left join public.users ru on ru.id = r.requested_by
  left join public.users du on du.id = r.decided_by
  where r.community_id = p_community_id
  order by r.requested_at desc
  limit 20;
end;
$$;
comment on function app.withdrawal_approver_change_requests(uuid) is
  '20261207100100: the community''s second-approver replacement requests (latest 20), with whether the caller may decide or cancel each. Owners and admins only.';
revoke all on function app.withdrawal_approver_change_requests(uuid) from public, anon;
grant execute on function app.withdrawal_approver_change_requests(uuid) to authenticated;


-- ── 9. History shows "Name — Office" ─────────────────────────────────────────
-- Same rows and rules as 20261120140000 section 2, plus the office each person
-- holds now (title, else role name; null once they hold none). The return
-- type changes, so the function is dropped and recreated in this transaction.

drop function app.withdrawal_approver_history(uuid);

create function app.withdrawal_approver_history(p_community_id uuid)
returns table (
  designation_id uuid, user_id uuid, full_name text,
  designated_by_name text, started_at timestamptz,
  ended_by_name text, ended_at timestamptz,
  active boolean, eligible boolean, officer_role text,
  office text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not app.is_community_owner(p_community_id) then
    raise exception 'FORBIDDEN: only a community owner manages withdrawal approvers' using errcode = '42501';
  end if;
  return query
  select a.id, a.user_id, u.full_name, d.full_name, a.started_at, e.full_name, a.ended_at,
         a.ended_at is null,
         a.ended_at is null and u.status = 'active' and t.role is not null,
         t.role,
         app.officer_office_label(a.community_id, a.user_id)
  from public.community_withdrawal_approvers a
  join public.users u on u.id = a.user_id
  join public.users d on d.id = a.designated_by
  left join public.users e on e.id = a.ended_by
  left join lateral (
    select ot.role::text as role from public.officer_terms ot
    where ot.community_id = a.community_id and ot.user_id = a.user_id
      and ot.role in ('owner', 'admin') and ot.ended_at is null and ot.started_at <= now()
    order by (ot.role = 'owner') desc limit 1) t on true
  where a.community_id = p_community_id
  order by a.ended_at is null desc, a.started_at desc;
end;
$$;
comment on function app.withdrawal_approver_history(uuid) is
  '20261207100100: every second-approver designation, newest first, with the office each person holds now. Owner only.';
revoke all on function app.withdrawal_approver_history(uuid) from public, anon;
grant execute on function app.withdrawal_approver_history(uuid) to authenticated;
