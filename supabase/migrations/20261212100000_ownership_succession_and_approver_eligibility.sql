-- ─────────────────────────────────────────────────────────────────────────────
-- 20261212100000 — Ownership succession, and the main owner is never the
-- withdrawal second approver
--
-- Owner decisions, 2026-12-08:
--
--   A. OWNERSHIP SUCCESSION. ROLE-02 (app.assert_community_has_owner) already
--      refuses to let the LAST owner end their term, so a community can never
--      be left ownerless — but the last owner had no way to hand over. Now:
--        1. the last owner NOMINATES a successor: a current official of this
--           community (never a contributor: only officials hold accounts),
--           with an active account and a confirmed sign-in email, who is not
--           the owner, and not the sitting withdrawal second approver (a main
--           owner can never be that, and a sole owner who is the approver
--           could not request their own replacement);
--        2. the SUCCESSOR accepts (or declines). Until they accept nothing
--           changes: the outgoing owner keeps every power;
--        3. acceptance, in ONE transaction, re-checks every condition, ends
--           the successor's official term and starts their owner term
--           (start_reason 'handover'), and ends the outgoing owner's term
--           (end_reason 'handover'). ROLE-02 still checks at commit.
--      A co-owner can still resign directly, as before: the community keeps
--      an owner. Ownership stays where it always was — officer_terms with
--      role 'owner' — no second source of truth is added.
--
--   B. THE MAIN OWNER. The owner seat that started with the community
--      ('created') or passed through a handover ('handover', or an emergency
--      'recovery') is the MAIN owner; invited co-owners are not. The main
--      owner can no longer be newly designated or proposed as the withdrawal
--      second approver; co-owners still can. "Verified" for a second approver
--      and a successor = active account with a confirmed sign-in email (KYC
--      will replace this later; owner decision).
--      A designation that already names the main owner is NOT ended and its
--      approval power is NOT changed (owner decision, option 1): who may
--      APPROVE a withdrawal — app.withdrawal_approval_basis — is untouched.
--      The Settings screen flags such a designation so an owner requests a
--      replacement.
--
-- What this adds or changes:
--   1. Internal helpers: app.account_email_verified, app.is_main_owner,
--      app.second_approver_designatable (= second_approver_eligible AND a
--      confirmed email AND not the main owner).
--   2. set_withdrawal_approver, request_/decide_withdrawal_approver_change,
--      withdrawal_approver_candidates: verbatim from 20261208100100 except
--      that eligibility is app.second_approver_designatable, and the main
--      owner is refused by name (WITHDRAWAL_APPROVER_MAIN_OWNER).
--   3. public.ownership_successions (never deleted, facts immutable, decided
--      once, one pending per community) and app.ownership_successor_candidates,
--      app.nominate_ownership_successor, app.respond_ownership_succession,
--      app.cancel_ownership_succession, app.ownership_succession_status.
--   4. Audit: ownership.succession_requested / _declined / _cancelled and
--      ownership.transferred; the outgoing owner's term end is audited as
--      officer_term.end (end_reason handover), as every term end is.
--   5. Notifications: ownership.succession_requested (to the successor) and
--      ownership.transferred (to the new owner) join the trigger's watched
--      list (never suppressible) and are ESSENTIAL. The outgoing owner is
--      told through the existing officer_term.end notice.
--
-- Unchanged, deliberately: app.withdrawal_approval_basis, decide_withdrawal,
-- decide_transfer_approval, guard_withdrawal, every ledger / journal /
-- balance / transfer function, app.end_officer_term, app.has_permission,
-- app.second_approver_eligible (it still answers "can this person approve
-- now"), ROLE-02. No existing row is rewritten or deleted.
--
-- Financial effect: no stored amount, balance, journal, withdrawal status or
-- recorded approval changes. Section 2 narrows WHO may be newly designated
-- second approver (a control on money movement); section 3 changes who holds
-- the owner role, through which a person approves a non-owner's withdrawal
-- and requests withdrawals — exactly as a co-owner invitation already could.
--
-- ROLLBACK (local/itest only; applied nowhere else at writing):
--   1. roll the web and worker code back first;
--   2. re-run section 11 of 20261208100100 verbatim for set_withdrawal_approver,
--      request_/decide_withdrawal_approver_change, withdrawal_approver_candidates;
--   3. re-run 20261210110000 (app.enqueue_notification_on_audit) and section 2
--      of 20261209100000 (app.communication_category_for_event) verbatim;
--   4. drop functions app.ownership_successor_candidates(uuid),
--      app.nominate_ownership_successor(uuid, uuid),
--      app.respond_ownership_succession(uuid, boolean),
--      app.cancel_ownership_succession(uuid), app.ownership_succession_status(uuid),
--      app.second_approver_designatable(uuid, uuid), app.is_main_owner(uuid, uuid),
--      app.account_email_verified(uuid);
--   5. public.ownership_successions may stay (nothing reads it after 4); to
--      remove, export it, drop its guard trigger, then the table. Ownership
--      already handed over stays handed over (officer_terms are history).
--   6. delete from supabase_migrations.schema_migrations where version = '20261212100000'.
-- ─────────────────────────────────────────────────────────────────────────────


-- ══ 1. Helpers ═══════════════════════════════════════════════════════════════

-- An active account whose sign-in email is confirmed.
create or replace function app.account_email_verified(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user_id is not null and exists (
    select 1 from public.users u
    join auth.users a on a.id = u.id
    where u.id = p_user_id and u.status = 'active' and a.email_confirmed_at is not null);
$$;
revoke all on function app.account_email_verified(uuid) from public;
revoke execute on function app.account_email_verified(uuid) from public, anon, authenticated;
comment on function app.account_email_verified(uuid) is
  '20261212100000: the account is active and its sign-in email is confirmed (the interim "verified" rule until KYC). Internal.';

-- The main owner: holds the owner seat that started with the community or
-- passed by handover / recovery. Invited co-owners are not main owners.
create or replace function app.is_main_owner(p_community_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user_id is not null and exists (
    select 1 from public.officer_terms ot
    where ot.community_id = p_community_id and ot.user_id = p_user_id
      and ot.role = 'owner' and ot.ended_at is null and ot.started_at <= now()
      and ot.start_reason in ('created', 'handover', 'recovery'));
$$;
revoke all on function app.is_main_owner(uuid, uuid) from public;
revoke execute on function app.is_main_owner(uuid, uuid) from public, anon, authenticated;
comment on function app.is_main_owner(uuid, uuid) is
  '20261212100000: p_user holds the community''s main owner seat (an open owner term started as created, handover or recovery). Invited co-owners are not main owners. Internal.';

-- Who may be NEWLY designated or proposed as second approver.
create or replace function app.second_approver_designatable(p_community_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.second_approver_eligible(p_community_id, p_user_id)
     and app.account_email_verified(p_user_id)
     and not app.is_main_owner(p_community_id, p_user_id);
$$;
revoke all on function app.second_approver_designatable(uuid, uuid) from public;
revoke execute on function app.second_approver_designatable(uuid, uuid) from public, anon, authenticated;
comment on function app.second_approver_designatable(uuid, uuid) is
  '20261212100000: may be newly designated or proposed as withdrawal second approver: holds withdrawal.second_approve with an active account (second_approver_eligible), has a confirmed email, and is not the main owner. Approval itself is still judged by app.withdrawal_approval_basis. Internal.';


-- ══ 2. Second approver: never the main owner ═════════════════════════════════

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

  perform 1 from public.communities where id = p_community_id for update;

  select id into v_id from public.community_withdrawal_approvers
  where community_id = p_community_id and ended_at is null;
  if v_id is not null then
    raise exception 'WITHDRAWAL_APPROVER_CHANGE_NEEDS_APPROVAL: a second approver is already designated; request a replacement instead'
      using errcode = 'P0001';
  end if;

  -- 20261212100000: checked after the lock, so a handover that just made
  -- this person the main owner is seen.
  if app.is_main_owner(p_community_id, p_user_id) then
    raise exception 'WITHDRAWAL_APPROVER_MAIN_OWNER: the community''s main owner cannot be its second approver' using errcode = 'P0001';
  end if;
  if not app.second_approver_designatable(p_community_id, p_user_id) then
    raise exception 'WITHDRAWAL_APPROVER_NOT_ELIGIBLE: only a current official of this community who holds the second-approval permission, with an active account and a confirmed email, can be designated'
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
  '20261207100100 / 20261208100100 / 20261212100000: owner only. Makes the FIRST designation of the community''s single withdrawal second approver (an active official holding withdrawal.second_approve, with a confirmed email, who is neither the caller nor the main owner), once a notification contact is designated. Ending or changing a designation is refused: that needs an approved replacement request. Audited; the notification contact is told.';
revoke all on function app.set_withdrawal_approver(uuid, uuid, boolean) from public;
grant execute on function app.set_withdrawal_approver(uuid, uuid, boolean) to authenticated;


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
  if app.is_main_owner(p_community_id, p_proposed_user_id) then
    raise exception 'WITHDRAWAL_APPROVER_MAIN_OWNER: the community''s main owner cannot be its second approver' using errcode = 'P0001';
  end if;
  if not app.second_approver_designatable(p_community_id, p_proposed_user_id) then
    raise exception 'WITHDRAWAL_APPROVER_NOT_ELIGIBLE: only a current official of this community who holds the second-approval permission, with an active account and a confirmed email, can be designated'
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
  '20261207100100 / 20261208100100 / 20261212100000: a current owner (not the sitting approver) asks to replace the withdrawal second approver with an eligible official (holds withdrawal.second_approve, confirmed email, not the main owner), giving a reason. Nothing changes until a different authorised person approves. One pending request per community. Audited.';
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
  perform 1 from public.communities where id = v_req.community_id for update;
  select * into v_req from public.withdrawal_approver_change_requests where id = p_request_id for update;

  if not app.may_decide_approver_change(v_req.community_id, v_uid) then
    raise exception 'FORBIDDEN: only a current owner, or an official who manages officials'' access, decides a second-approver change' using errcode = '42501';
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

  select id into v_current from public.community_withdrawal_approvers
  where community_id = v_req.community_id and ended_at is null
  for update;
  if v_current is distinct from v_req.current_designation_id then
    raise exception 'APPROVER_CHANGED_SINCE: the second approver changed since this was requested; cancel it and ask again' using errcode = 'P0001';
  end if;
  if not app.is_active_community_officer(v_req.community_id, v_req.requested_by, array['owner']) then
    raise exception 'REQUESTER_NO_LONGER_OWNER: the person who asked is no longer an owner of this community' using errcode = 'P0001';
  end if;
  -- 20261212100000: the proposed person may have become the main owner (a
  -- handover) or lost their confirmed email since the request.
  if app.is_main_owner(v_req.community_id, v_req.proposed_user_id) then
    raise exception 'WITHDRAWAL_APPROVER_MAIN_OWNER: the proposed approver is now the community''s main owner, who cannot be its second approver'
      using errcode = 'P0001';
  end if;
  if not app.second_approver_designatable(v_req.community_id, v_req.proposed_user_id) then
    raise exception 'WITHDRAWAL_APPROVER_NOT_ELIGIBLE: the proposed approver no longer holds the second-approval permission with an active account and a confirmed email'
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
      'changed_at', now(),
      'notify_user_id', v_contact),
    v_req.reason
  );
  return 'approved';
end;
$$;
comment on function app.decide_withdrawal_approver_change(uuid, boolean, text) is
  '20261207100100 / 20261208100100 / 20261212100000: a current owner, legacy admin, or official holding officer.delegate — never the requester, never the proposed approver — approves or rejects a second-approver replacement. Approve re-checks the sitting designation, the requester''s ownership, the proposed approver''s eligibility (withdrawal.second_approve, confirmed email, not the main owner) and the notification contact, then ends the old designation and starts the new one in one transaction. Audited; an approval notifies the contact.';
revoke all on function app.decide_withdrawal_approver_change(uuid, boolean, text) from public, anon;
grant execute on function app.decide_withdrawal_approver_change(uuid, boolean, text) to authenticated;


create or replace function app.withdrawal_approver_candidates(p_community_id uuid)
returns table (user_id uuid, full_name text, officer_role text, officer_title text, officer_since timestamptz, designated boolean)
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
  select distinct on (ot.user_id)
         ot.user_id, u.full_name, ot.role::text, ot.title, ot.started_at,
         exists (select 1 from public.community_withdrawal_approvers a
                 where a.community_id = p_community_id and a.user_id = ot.user_id and a.ended_at is null)
  from public.officer_terms ot
  join public.users u on u.id = ot.user_id and u.status = 'active'
  where ot.community_id = p_community_id
    and ot.ended_at is null and ot.started_at <= now()
    and ot.user_id <> auth.uid()
    and app.second_approver_designatable(p_community_id, ot.user_id)
  order by ot.user_id, (ot.role = 'owner') desc, ot.started_at;
end;
$$;
revoke all on function app.withdrawal_approver_candidates(uuid) from public;
grant execute on function app.withdrawal_approver_candidates(uuid) to authenticated;
comment on function app.withdrawal_approver_candidates(uuid) is
  '20261208100100 / 20261212100000: owner only. The people who may be designated second approver now: current officials with an active account and a confirmed email holding withdrawal.second_approve, other than the caller and never the main owner. A sitting approver who no longer qualifies is absent, which the screen reports.';


-- ══ 3. Ownership succession ══════════════════════════════════════════════════

create table public.ownership_successions (
  id                 uuid primary key default app.uuid_generate_v7(),
  community_id       uuid not null references public.communities (id) on delete restrict,
  outgoing_user_id   uuid not null references public.users (id) on delete restrict,
  outgoing_term_id   uuid not null references public.officer_terms (id) on delete restrict,
  successor_user_id  uuid not null references public.users (id) on delete restrict,
  successor_term_id  uuid not null references public.officer_terms (id) on delete restrict,
  status             text not null default 'pending'
                       check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  requested_at       timestamptz not null default now(),
  decided_by         uuid references public.users (id) on delete restrict,
  decided_at         timestamptz,
  new_owner_term_id  uuid references public.officer_terms (id) on delete restrict,
  constraint ownership_succession_not_self   check (successor_user_id <> outgoing_user_id),
  constraint ownership_succession_decided    check ((status = 'pending') = (decided_at is null)
                                                    and (decided_at is null) = (decided_by is null)),
  constraint ownership_succession_responder  check (status not in ('accepted', 'declined') or decided_by = successor_user_id),
  constraint ownership_succession_accepted   check ((status = 'accepted') = (new_owner_term_id is not null))
);

comment on table public.ownership_successions is
  '20261212100000 (owner decision 2026-12-08): the last owner''s nomination of a successor and its outcome. Ownership itself stays in officer_terms; this records only the hand-over offer. The successor accepts or declines; the outgoing owner (or any current owner) cancels. Read and written only through app.*ownership_succession* functions; never deleted.';

create unique index ownership_successions_one_pending
  on public.ownership_successions (community_id) where status = 'pending';
create index ownership_successions_history
  on public.ownership_successions (community_id, requested_at desc);
create index ownership_successions_successor
  on public.ownership_successions (successor_user_id) where status = 'pending';

alter table public.ownership_successions enable row level security;
alter table public.ownership_successions force  row level security;
create policy ownership_successions_no_client_read on public.ownership_successions
  for select to authenticated using (false);
revoke all on public.ownership_successions from public, anon, authenticated;

create or replace function app.guard_ownership_succession()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'OWNERSHIP_SUCCESSION_IS_PERMANENT: successions are kept, never deleted' using errcode = 'P0001';
  end if;
  if new.id is distinct from old.id
     or new.community_id is distinct from old.community_id
     or new.outgoing_user_id is distinct from old.outgoing_user_id
     or new.outgoing_term_id is distinct from old.outgoing_term_id
     or new.successor_user_id is distinct from old.successor_user_id
     or new.successor_term_id is distinct from old.successor_term_id
     or new.requested_at is distinct from old.requested_at then
    raise exception 'OWNERSHIP_SUCCESSION_IS_PERMANENT: a succession''s facts do not change' using errcode = 'P0001';
  end if;
  if old.status <> 'pending' then
    raise exception 'OWNERSHIP_SUCCESSION_IS_PERMANENT: a decided succession is not decided again' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function app.guard_ownership_succession() from public, anon, authenticated;

create trigger ownership_successions_guard
  before update or delete on public.ownership_successions
  for each row execute function app.guard_ownership_succession();


-- The people the caller (an owner) may nominate: current officials who are
-- not owners, with an active account and a confirmed email, who are not the
-- sitting second approver. Name and office only — never contact details.
create or replace function app.ownership_successor_candidates(p_community_id uuid)
returns table (user_id uuid, full_name text, office text, officer_since timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not app.is_active_community_officer(p_community_id, auth.uid(), array['owner']) then
    raise exception 'FORBIDDEN: only a community owner chooses a successor' using errcode = '42501';
  end if;
  return query
  select ot.user_id, u.full_name, app.officer_office_label(p_community_id, ot.user_id), ot.started_at
  from public.officer_terms ot
  join public.users u on u.id = ot.user_id
  where ot.community_id = p_community_id
    and ot.ended_at is null and ot.started_at <= now()
    and ot.role <> 'owner'
    and ot.user_id <> auth.uid()
    and app.account_email_verified(ot.user_id)
    and not exists (select 1 from public.community_withdrawal_approvers a
                    where a.community_id = p_community_id and a.user_id = ot.user_id and a.ended_at is null)
  order by lower(u.full_name), ot.started_at;
end;
$$;
revoke all on function app.ownership_successor_candidates(uuid) from public, anon;
grant execute on function app.ownership_successor_candidates(uuid) to authenticated;
comment on function app.ownership_successor_candidates(uuid) is
  '20261212100000: owner only. Who may be nominated as successor: current officials (not owners, not the caller) with an active account and a confirmed email, other than the sitting withdrawal second approver. Name, office and since — no contact details.';


create or replace function app.nominate_ownership_successor(p_community_id uuid, p_successor_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid        uuid := auth.uid();
  v_community  public.communities%rowtype;
  v_outgoing   public.officer_terms%rowtype;
  v_successor  public.officer_terms%rowtype;
  v_pending    public.ownership_successions%rowtype;
  v_owners     integer;
  v_id         uuid;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;
  if p_successor_user_id is null then
    raise exception 'INVALID_INPUT: choose a successor' using errcode = '22023';
  end if;

  -- Serialise with every other governance change for this community.
  select * into v_community from public.communities where id = p_community_id for update;
  if v_community.id is null
     or not app.is_active_community_officer(p_community_id, v_uid, array['owner']) then
    raise exception 'FORBIDDEN: only a community owner chooses a successor' using errcode = '42501';
  end if;
  if v_community.is_personal then
    raise exception 'NOT_ALLOWED: a personal workspace cannot be handed over' using errcode = 'P0001';
  end if;

  select * into v_pending from public.ownership_successions
  where community_id = p_community_id and status = 'pending';
  if v_pending.id is not null then
    if v_pending.outgoing_user_id = v_uid and v_pending.successor_user_id = p_successor_user_id then
      return v_pending.id;   -- the same nomination again: nothing new
    end if;
    raise exception 'SUCCESSION_PENDING: a hand-over is already waiting for an answer; cancel it first' using errcode = 'P0001';
  end if;

  select * into v_outgoing from public.officer_terms
  where community_id = p_community_id and user_id = v_uid and role = 'owner'
    and ended_at is null and started_at <= now()
  for update;
  select count(*) into v_owners from public.officer_terms
  where community_id = p_community_id and role = 'owner' and ended_at is null;
  if v_owners > 1 then
    raise exception 'COOWNER_PRESENT: another owner remains, so you can resign without choosing a successor' using errcode = 'P0001';
  end if;

  if p_successor_user_id = v_uid then
    raise exception 'SUCCESSOR_SELF: choose someone other than yourself' using errcode = 'P0001';
  end if;
  select * into v_successor from public.officer_terms
  where community_id = p_community_id and user_id = p_successor_user_id
    and ended_at is null and started_at <= now()
  for update;
  if v_successor.id is null or v_successor.role = 'owner' then
    raise exception 'SUCCESSOR_NOT_ELIGIBLE: only a current official of this community can take over' using errcode = 'P0001';
  end if;
  if not app.account_email_verified(p_successor_user_id) then
    raise exception 'SUCCESSOR_NOT_VERIFIED: the successor needs an active account with a confirmed email' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.community_withdrawal_approvers a
             where a.community_id = p_community_id and a.user_id = p_successor_user_id and a.ended_at is null) then
    raise exception 'SUCCESSOR_IS_SECOND_APPROVER: the withdrawal second approver cannot become the main owner; replace the second approver first'
      using errcode = 'P0001';
  end if;

  insert into public.ownership_successions (community_id, outgoing_user_id, outgoing_term_id, successor_user_id, successor_term_id)
  values (p_community_id, v_uid, v_outgoing.id, p_successor_user_id, v_successor.id)
  returning id into v_id;

  perform app.write_audit_log(
    p_community_id, 'officer', v_uid, 'ownership.succession_requested', 'ownership_succession', v_id,
    null,
    jsonb_build_object(
      'succession_id', v_id,
      'outgoing_user_id', v_uid,
      'successor_user_id', p_successor_user_id,
      'outgoing_name', (select full_name from public.users where id = v_uid),
      'successor_name', (select full_name from public.users where id = p_successor_user_id))
  );
  return v_id;
end;
$$;
revoke all on function app.nominate_ownership_successor(uuid, uuid) from public, anon;
grant execute on function app.nominate_ownership_successor(uuid, uuid) to authenticated;
comment on function app.nominate_ownership_successor(uuid, uuid) is
  '20261212100000: the LAST owner nominates a successor (a current non-owner official with an active account and a confirmed email, not the sitting second approver). Nothing changes until the successor accepts. One pending per community; the same nomination again returns the pending one. Audited; the successor is notified.';


create or replace function app.cancel_ownership_succession(p_succession_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_s   public.ownership_successions%rowtype;
begin
  select * into v_s from public.ownership_successions where id = p_succession_id;
  if v_s.id is null then
    raise exception 'NOT_FOUND: that hand-over does not exist' using errcode = 'P0002';
  end if;
  perform 1 from public.communities where id = v_s.community_id for update;
  select * into v_s from public.ownership_successions where id = p_succession_id for update;

  if v_uid is null or not app.is_active_community_officer(v_s.community_id, v_uid, array['owner']) then
    raise exception 'FORBIDDEN: only a current owner can withdraw a hand-over' using errcode = '42501';
  end if;
  if v_s.status <> 'pending' then
    raise exception 'NOT_PENDING: this hand-over was already %', v_s.status using errcode = 'P0001';
  end if;
  update public.ownership_successions
     set status = 'cancelled', decided_by = v_uid, decided_at = now()
   where id = p_succession_id;
  perform app.write_audit_log(
    v_s.community_id, 'officer', v_uid, 'ownership.succession_cancelled', 'ownership_succession', p_succession_id,
    null, jsonb_build_object('succession_id', p_succession_id, 'successor_user_id', v_s.successor_user_id)
  );
end;
$$;
revoke all on function app.cancel_ownership_succession(uuid) from public, anon;
grant execute on function app.cancel_ownership_succession(uuid) to authenticated;
comment on function app.cancel_ownership_succession(uuid) is
  '20261212100000: a current owner withdraws a pending hand-over. Nothing changes. Audited.';


create or replace function app.respond_ownership_succession(p_succession_id uuid, p_accept boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid        uuid := auth.uid();
  v_s          public.ownership_successions%rowtype;
  v_outgoing   public.officer_terms%rowtype;
  v_successor  public.officer_terms%rowtype;
  v_name       text;
  v_new_term   uuid;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;
  if p_accept is null then
    raise exception 'INVALID_INPUT: accept or decline' using errcode = '22023';
  end if;

  select * into v_s from public.ownership_successions where id = p_succession_id;
  -- Someone else's offer and no offer look the same.
  if v_s.id is null or v_s.successor_user_id <> v_uid then
    raise exception 'NOT_FOUND: that hand-over does not exist' using errcode = 'P0002';
  end if;
  -- The community first, then the offer: the order every governance change uses.
  perform 1 from public.communities where id = v_s.community_id for update;
  select * into v_s from public.ownership_successions where id = p_succession_id for update;
  if v_s.status <> 'pending' then
    raise exception 'NOT_PENDING: this hand-over was already %', v_s.status using errcode = 'P0001';
  end if;

  if not p_accept then
    update public.ownership_successions
       set status = 'declined', decided_by = v_uid, decided_at = now()
     where id = p_succession_id;
    perform app.write_audit_log(
      v_s.community_id, 'officer', v_uid, 'ownership.succession_declined', 'ownership_succession', p_succession_id,
      null, jsonb_build_object('succession_id', p_succession_id, 'outgoing_user_id', v_s.outgoing_user_id)
    );
    return 'declined';
  end if;

  -- Everything the offer relied on must still hold now.
  select * into v_outgoing from public.officer_terms where id = v_s.outgoing_term_id for update;
  if v_outgoing.ended_at is not null or v_outgoing.role <> 'owner' then
    raise exception 'OUTGOING_NO_LONGER_OWNER: the person handing over is no longer an owner; this hand-over cannot complete' using errcode = 'P0001';
  end if;
  -- Their current term: an access edit may have replaced the one nominated.
  select * into v_successor from public.officer_terms
  where community_id = v_s.community_id and user_id = v_uid
    and ended_at is null and started_at <= now()
  for update;
  if v_successor.id is null or v_successor.role = 'owner' then
    raise exception 'SUCCESSOR_NOT_ELIGIBLE: you no longer hold an office in this community that can be handed ownership' using errcode = 'P0001';
  end if;
  if not app.account_email_verified(v_uid) then
    raise exception 'SUCCESSOR_NOT_VERIFIED: confirm your email (and keep your account active) before taking over' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.community_withdrawal_approvers a
             where a.community_id = v_s.community_id and a.user_id = v_uid and a.ended_at is null) then
    raise exception 'SUCCESSOR_IS_SECOND_APPROVER: the withdrawal second approver cannot become the main owner; the second approver must be replaced first'
      using errcode = 'P0001';
  end if;

  select full_name into v_name from public.users where id = v_uid;

  -- The successor's official access ends with their term (history kept).
  update public.officer_permission_grants
     set revoked_at = now(), revoked_by = v_uid
   where officer_term_id = v_successor.id and revoked_at is null;
  update public.officer_delegation_scopes
     set revoked_at = now(), revoked_by = v_uid
   where officer_term_id = v_successor.id and revoked_at is null;
  update public.officer_terms set ended_at = now(), end_reason = 'handover' where id = v_successor.id;

  insert into public.officer_terms (
    community_id, user_id, role, title, leadership_term_id, actor_name_snapshot, start_reason, created_by
  ) values (
    v_s.community_id, v_uid, 'owner', null, v_outgoing.leadership_term_id,
    coalesce(v_name, v_successor.actor_name_snapshot), 'handover', v_s.outgoing_user_id
  ) returning id into v_new_term;

  -- The outgoing owner's term ends in the same transaction. ROLE-02 checks at
  -- commit that an owner remains — the one just started.
  update public.officer_terms set ended_at = now(), end_reason = 'handover' where id = v_outgoing.id;

  update public.ownership_successions
     set status = 'accepted', decided_by = v_uid, decided_at = now(), new_owner_term_id = v_new_term
   where id = p_succession_id;

  perform app.write_audit_log(
    v_s.community_id, 'officer', v_uid, 'ownership.transferred', 'ownership_succession', p_succession_id,
    jsonb_build_object(
      'owner_user_id', v_s.outgoing_user_id,
      'owner_term_id', v_outgoing.id,
      'successor_previous_term_id', v_successor.id,
      'successor_previous_role', v_successor.role,
      'successor_previous_title', v_successor.title),
    jsonb_build_object(
      'succession_id', p_succession_id,
      'previous_owner_user_id', v_s.outgoing_user_id,
      'new_owner_user_id', v_uid,
      'new_owner_term_id', v_new_term,
      'initiated_by', v_s.outgoing_user_id,
      'previous_owner_name', (select full_name from public.users where id = v_s.outgoing_user_id),
      'new_owner_name', v_name,
      'requested_at', v_s.requested_at,
      'transferred_at', now())
  );
  -- Every term end is audited the same way; this one tells the outgoing owner.
  perform app.write_audit_log(
    v_s.community_id, 'officer', v_uid, 'officer_term.end', 'officer_term', v_outgoing.id,
    jsonb_build_object('role', v_outgoing.role), jsonb_build_object('end_reason', 'handover'),
    'Ownership handed over'
  );
  return 'accepted';
end;
$$;
revoke all on function app.respond_ownership_succession(uuid, boolean) from public, anon;
grant execute on function app.respond_ownership_succession(uuid, boolean) to authenticated;
comment on function app.respond_ownership_succession(uuid, boolean) is
  '20261212100000: the nominated successor accepts or declines. Accepting re-checks the outgoing owner''s term, the successor''s office, active account, confirmed email and that they are not the sitting second approver; then, in one transaction, ends the successor''s official term (grants revoked), starts their owner term (handover) and ends the outgoing owner''s term (handover). Audited (ownership.transferred, officer_term.end); a repeat is refused NOT_PENDING.';


-- The pending hand-over, for the owners and for the nominated successor.
create or replace function app.ownership_succession_status(p_community_id uuid)
returns table (
  succession_id      uuid,
  outgoing_user_id   uuid,
  outgoing_name      text,
  successor_user_id  uuid,
  successor_name     text,
  requested_at       timestamptz,
  viewer_is_successor boolean,
  viewer_can_cancel  boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid   uuid := auth.uid();
  v_owner boolean;
begin
  if v_uid is null or not exists (
    select 1 from public.officer_terms ot
    where ot.community_id = p_community_id and ot.user_id = v_uid and ot.ended_at is null and ot.started_at <= now()) then
    raise exception 'FORBIDDEN: only an official of this community sees its hand-over' using errcode = '42501';
  end if;
  v_owner := app.is_active_community_officer(p_community_id, v_uid, array['owner']);
  return query
  select s.id, s.outgoing_user_id, ou.full_name, s.successor_user_id, su.full_name, s.requested_at,
         s.successor_user_id = v_uid, v_owner
  from public.ownership_successions s
  join public.users ou on ou.id = s.outgoing_user_id
  join public.users su on su.id = s.successor_user_id
  where s.community_id = p_community_id and s.status = 'pending'
    and (v_owner or s.successor_user_id = v_uid);
end;
$$;
revoke all on function app.ownership_succession_status(uuid) from public, anon;
grant execute on function app.ownership_succession_status(uuid) to authenticated;
comment on function app.ownership_succession_status(uuid) is
  '20261212100000: the community''s pending ownership hand-over, shown to its owners and to the nominated successor only.';


-- ══ 4. Notifications ═════════════════════════════════════════════════════════
-- app.enqueue_notification_on_audit is 20261210110000 verbatim except two
-- actions added to c_watched and one comment line; communication_category_for_event
-- is 20261209100000 verbatim except two rows and its comment. Kept equal to the
-- worker by scripts/invariants and communication-policy-sql-parity.test.ts.

create or replace function app.enqueue_notification_on_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_watched     constant text[] := array[
    'collection.publish',
    'collection.publish_remind_unpaid',
    'collection.remind',
    'collection.remind_unpaid',
    'collection.announce_update',
    'member.create', 'member.approve_join', 'member.reject_join', 'member.join_via_invite',
    'officer_invitation.accept', 'officer_term.end',
    -- 20261116100000: payment lifecycle, essential, never suppressible.
    'payment.initialized', 'payment.captured', 'payment.needs_review', 'payment.failed',
    -- 20261207100200: the withdrawal second approver changed; told to the
    -- community's notification contact. Essential, never suppressible.
    'withdrawal_approver.designated', 'withdrawal_approver.change_approved',
    -- 20261209100000: an official's own access changed; told to that official.
    -- Essential, never suppressible.
    'officer.access_changed', 'officer.grant_permission', 'officer.revoke_permission',
    -- 20261212100000: an ownership hand-over was offered (told to the
    -- successor) or completed (told to the new owner). Essential, never
    -- suppressible.
    'ownership.succession_requested', 'ownership.transferred'
  ];
  c_suppressible constant text[] := array[
    'collection.publish',
    'collection.publish_remind_unpaid',
    'collection.remind',
    'collection.remind_unpaid',
    'collection.announce_update',
    'member.create', 'member.approve_join', 'member.reject_join', 'member.join_via_invite'
  ];
  v_state   record;
  v_msg     jsonb;
  v_before  jsonb;
  v_name    text;
  v_via     text;
  v_email   text;
begin
  begin
    if new.community_id is null or not (new.action = any (c_watched)) then
      return new;
    end if;

    if new.action like 'member.%' and new.actor_type::text not in ('officer', 'member') then
      return new;
    end if;

    v_msg := jsonb_build_object(
      'audit_log_id', new.id,
      'community_id', new.community_id,
      'action',       new.action,
      'actor_type',   new.actor_type::text,
      'actor_user_id', new.actor_user_id,
      'actor_name',   new.actor_name_snapshot,
      'object_type',  new.object_type,
      'object_id',    new.object_id,
      'after_state',  new.after_state,
      'created_at',   new.created_at
    );

    if new.action = 'member.reject_join' and jsonb_typeof(new.before_state) = 'object' then
      v_before := new.before_state;
      v_name  := case when jsonb_typeof(v_before -> 'full_name') = 'string'
                      then left(v_before ->> 'full_name', 120) end;
      v_via   := case when jsonb_typeof(v_before -> 'joined_via') = 'string'
                      then left(v_before ->> 'joined_via', 40) end;
      v_email := case when v_via = 'invite_link' and jsonb_typeof(v_before -> 'email') = 'string'
                      then left(v_before ->> 'email', 254) end;
      v_msg := v_msg || jsonb_build_object(
        'before_state',
        jsonb_build_object('full_name', v_name, 'joined_via', v_via, 'email', v_email)
      );
    end if;

    -- 20261209100000: a single-permission removal records the official in
    -- before_state only. Forward exactly two fields (the permission key and
    -- the official's user id), so the worker knows whom to tell and what.
    if new.action = 'officer.revoke_permission' and jsonb_typeof(new.before_state) = 'object' then
      v_msg := v_msg || jsonb_build_object(
        'before_state',
        jsonb_build_object(
          'permission',      case when jsonb_typeof(new.before_state -> 'permission') = 'string'
                                  then left(new.before_state ->> 'permission', 80) end,
          'officer_user_id', case when jsonb_typeof(new.before_state -> 'officer_user_id') = 'string'
                                  then left(new.before_state ->> 'officer_user_id', 36) end
        )
      );
    end if;

    -- 20261210110000: an access change forwards the official's previous office
    -- or title only (one string, at most 60 characters as set_official_access
    -- enforces), so the notice can say "Secretary -> Treasurer". Never the
    -- previous permissions or delegation scope.
    if new.action = 'officer.access_changed' and jsonb_typeof(new.before_state) = 'object' then
      v_msg := v_msg || jsonb_build_object(
        'before_state',
        jsonb_build_object(
          'title', case when jsonb_typeof(new.before_state -> 'title') = 'string'
                        then left(new.before_state ->> 'title', 60) end
        )
      );
    end if;

    -- Operator-only notification suppression (M13.2 P3, preserved).
    select * into v_state from app.notification_suppression_state();
    if v_state.present then
      if not v_state.trusted then
        begin
          insert into public.notification_suppression_log (audit_log_id, community_id, action, outcome)
          values (new.id, new.community_id, new.action, 'ignored_untrusted_role');
        exception when others then
          null;
        end;
      elsif new.action = any (c_suppressible) then
        if v_state.valid then
          begin
            insert into public.notification_suppression_log (audit_log_id, community_id, action, outcome, reason)
            values (new.id, new.community_id, new.action, 'suppressed', v_state.reason);
            return new;
          exception when others then
            null;
          end;
        elsif v_state.lapsed then
          begin
            insert into public.notification_suppression_log (audit_log_id, community_id, action, outcome, reason)
            values (new.id, new.community_id, new.action, 'lapsed_held', v_state.reason);
            perform pgmq.send('notification_events_held', v_msg);

            if coalesce(current_setting('kolekto.suppression_lapse_warned', true), '') <> 'on' then
              raise warning 'NOTIFICATION SUPPRESSION LAPSED in this transaction: its window ended, so further notification events are being HELD in notification_events_held (not sent, not discarded). Decide with app.release_held_notifications() or app.discard_held_notifications(reason). Keep maintenance transactions under 10 minutes.';
              perform set_config('kolekto.suppression_lapse_warned', 'on', true);
            end if;
            return new;
          exception when others then
            null;
          end;
        end if;
      end if;
    end if;

    perform pgmq.send('notification_events', v_msg);
    return new;
  exception when others then
    raise log 'notification enqueue failed (sqlstate %): the audited write was allowed to proceed', sqlstate;
    begin
      insert into public.notification_suppression_log (audit_log_id, community_id, action, outcome)
      values (new.id, new.community_id, new.action, 'enqueue_failed');
    exception when others then
      null;
    end;
    return new;
  end;
end;
$$;

comment on function app.enqueue_notification_on_audit() is
  'Member announcements: watches collection.publish, collection.publish_remind_unpaid, '
  'collection.remind, collection.remind_unpaid, collection.announce_update, member.create / '
  'approve_join / reject_join / join_via_invite, officer_invitation.accept, officer_term.end; '
  '20261116100000: payment.initialized / captured / needs_review / failed (never suppressible). '
  '20261207100200: withdrawal_approver.designated / change_approved (never suppressible). '
  '20261209100000: officer.access_changed / grant_permission / revoke_permission (never suppressible). '
  '20261212100000: ownership.succession_requested / ownership.transferred (never suppressible). '
  'Officer access changes are never suppressible. Preserves lapse-held suppression path from '
  '20261009120000. Never raises.';

revoke all on function app.enqueue_notification_on_audit() from public;
revoke execute on function app.enqueue_notification_on_audit() from public, anon, authenticated;


create or replace function app.communication_category_for_event(p_event_type text)
returns table (category text, payment_purpose text, topic text)
language sql
immutable
set search_path = ''
as $$
  select m.category, m.payment_purpose, m.topic
  from (values
    -- EVENT-CATEGORY-BEGIN (parsed by apps/worker/test/communication-policy-sql-parity.test.ts; one row per line)
    ('member.create',                    'essential',             null::text,          null::text),
    ('member.approve_join',              'essential',             null,                null),
    ('officer_invitation.accept',        'essential',             null,                null),
    ('officer_term.end',                 'essential',             null,                null),
    ('member.reject_join',               'essential',             null,                null),
    ('member.join_via_invite',           'essential',             null,                null),
    ('collection.publish',               'community_operational', null,                'announcement'),
    ('collection.announce_update',       'community_operational', null,                'update'),
    ('collection.remind',                'community_operational', null,                'reminder'),
    ('collection.publish_remind_unpaid', 'payment',               'targeted_reminder', null),
    ('collection.remind_unpaid',         'payment',               'targeted_reminder', null),
    ('payment.initialized',              'essential',             null,                null),
    ('payment.captured',                 'essential',             null,                null),
    ('payment.needs_review',             'essential',             null,                null),
    ('payment.failed',                   'essential',             null,                null),
    ('withdrawal_approver.designated',   'essential',             null,                null),
    ('withdrawal_approver.change_approved', 'essential',          null,                null),
    ('officer.access_changed',           'essential',             null,                null),
    ('officer.grant_permission',         'essential',             null,                null),
    ('officer.revoke_permission',        'essential',             null,                null),
    ('ownership.succession_requested',   'essential',             null,                null),
    ('ownership.transferred',            'essential',             null,                null)
    -- EVENT-CATEGORY-END
  ) as m (event_type, category, payment_purpose, topic)
  where m.event_type = p_event_type;
$$;

comment on function app.communication_category_for_event(text) is
  'M13.3 R3: the communication category (and payment purpose / preference topic) of a notification event type, identical to the worker''s central policy. No row = unclassified (the recheck then refuses to send anything non-essential). Internal. 20261116100000: payment lifecycle events are essential. 20261207100200: second-approver changes are essential. 20261209100000: changes to an official''s own access are essential. 20261212100000: an ownership hand-over offered or completed is essential.';

revoke all on function app.communication_category_for_event(text) from public;
revoke execute on function app.communication_category_for_event(text) from public, anon, authenticated;
