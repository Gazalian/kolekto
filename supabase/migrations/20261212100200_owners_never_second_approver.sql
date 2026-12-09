-- ─────────────────────────────────────────────────────────────────────────────
-- 20261212100200 — no current owner is ever the withdrawal second approver
--
-- Owner decision, 2026-12-09: "No person who currently holds community
-- ownership authority should be eligible to serve as the independent second
-- withdrawal approver" — whether they created the community, were invited as
-- a co-owner, or became owner through a hand-over. Forward-only:
-- 20261212100000 and 20261212100100 are applied locally and are not edited.
--
-- Before this, only the MAIN owner (an owner seat started as created,
-- handover or recovery: app.is_main_owner) was excluded. An invited co-owner
-- could be designated, and — if the founder later resigned — could be an
-- owner who also sat as second approver. Ownership itself is unchanged: it is
-- an open officer_terms row with role 'owner', whatever its start_reason.
--
-- What this changes:
--   1. app.is_current_owner(community, user): holds an open owner term now,
--      whatever its start_reason and whatever the account status. Internal.
--   2. app.second_approver_eligible ("can this person act as second approver
--      now"): also requires NOT a current owner. It feeds the approver
--      history and approver list (eligible), the team list, and
--      app.second_approver_designatable — so the candidate list, designation,
--      replacement request and replacement decision all exclude every owner.
--   3. set_withdrawal_approver, request_withdrawal_approver_change,
--      decide_withdrawal_approver_change: 20261212100000 verbatim except that
--      the main-owner refusal becomes an any-owner refusal, by name:
--      WITHDRAWAL_APPROVER_OWNER (the decision re-checks it, so a proposed
--      person who became an owner since the request is refused).
--   4. app.withdrawal_decider_basis (who may decide a withdrawal NOW): a
--      person who holds an owner term at that moment never decides as
--      second approver, even under a designation made before this rule (it
--      waits for a replacement). This widens 20261212100100's main-owner
--      check to every owner.
--
-- Unchanged, deliberately: an owner still approves or rejects a NON-owner's
-- withdrawal as owner (basis 'owner'); nobody decides their own withdrawal;
-- app.withdrawal_approval_basis (the historical rule decide_transfer_approval
-- re-checks recorded approvals against), so every approval already recorded
-- stays valid; decide_withdrawal, decide_transfer_approval, guard_withdrawal,
-- every ledger / journal / balance / transfer function; ROLE-02; the
-- succession rules (the sitting second approver still cannot be nominated
-- successor: SUCCESSOR_IS_SECOND_APPROVER). No row is rewritten or deleted.
-- An official already holding a term cannot accept an invitation
-- (ALREADY_AN_OFFICER), so the sitting approver cannot be invited as owner;
-- any other route to an owner seat is covered by section 4 at decision time.
--
-- Financial effect: no stored amount, balance, journal, withdrawal status or
-- recorded approval changes. This narrows who may approve an OWNER's
-- withdrawal from now on: only a non-owner official holding
-- withdrawal.second_approve, designated as second approver. A community
-- whose officials are all owners can no longer approve an owner's
-- withdrawal until it designates such an official. Locally no sitting
-- designation names any current owner (dev: 2 designations, 0 owners;
-- itest: none; checked at writing), and no withdrawal is waiting.
--
-- ROLLBACK (local/itest only; applied nowhere else at writing):
--   1. roll the web code back first;
--   2. re-run from 20261208100100 verbatim: app.second_approver_eligible;
--   3. re-run from 20261212100000 verbatim: set_withdrawal_approver,
--      request_withdrawal_approver_change, decide_withdrawal_approver_change;
--   4. re-run section 1 of 20261212100100 (app.withdrawal_decider_basis);
--   5. drop function app.is_current_owner(uuid, uuid);
--   6. delete from supabase_migrations.schema_migrations where version = '20261212100200'.
-- ─────────────────────────────────────────────────────────────────────────────


-- ══ 1. Who holds ownership now ═══════════════════════════════════════════════

create or replace function app.is_current_owner(p_community_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user_id is not null and exists (
    select 1 from public.officer_terms ot
    where ot.community_id = p_community_id and ot.user_id = p_user_id
      and ot.role = 'owner' and ot.ended_at is null and ot.started_at <= now());
$$;
revoke all on function app.is_current_owner(uuid, uuid) from public;
revoke execute on function app.is_current_owner(uuid, uuid) from public, anon, authenticated;
comment on function app.is_current_owner(uuid, uuid) is
  '20261212100200: p_user holds an open owner term in the community now, whatever its start_reason (created, invited, handover, recovery) and whatever the account status. Internal.';

comment on function app.is_main_owner(uuid, uuid) is
  '20261212100000: p_user holds the community''s main owner seat (an open owner term started as created, handover or recovery). Since 20261212100200 no approver rule uses it: every current owner is excluded (app.is_current_owner). Internal.';


-- ══ 2. Acting as second approver: never a current owner ══════════════════════

create or replace function app.second_approver_eligible(p_community_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.users u where u.id = p_user_id and u.status = 'active')
     and app.user_holds_permission_at(p_community_id, p_user_id, 'withdrawal.second_approve', now())
     and not app.is_current_owner(p_community_id, p_user_id);
$$;
revoke all on function app.second_approver_eligible(uuid, uuid) from public;
revoke execute on function app.second_approver_eligible(uuid, uuid) from public, anon, authenticated;
comment on function app.second_approver_eligible(uuid, uuid) is
  '20261208100100 / 20261212100200: may act as withdrawal second approver now: an active account holding withdrawal.second_approve, and not a current owner of the community (owners approve a non-owner''s withdrawal as owner, never an owner''s as second approver). Internal.';

comment on function app.second_approver_designatable(uuid, uuid) is
  '20261212100000 / 20261212100200: may be newly designated or proposed as withdrawal second approver: app.second_approver_eligible (active, holds withdrawal.second_approve, not a current owner), a confirmed email, and not the main owner. Internal.';


-- ══ 3. Designation, replacement request and decision ═════════════════════════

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

  -- 20261212100200: checked after the lock, so a hand-over that just made
  -- this person an owner is seen. Every current owner, not only the main one.
  if app.is_current_owner(p_community_id, p_user_id) then
    raise exception 'WITHDRAWAL_APPROVER_OWNER: a current owner of the community cannot be its second approver' using errcode = 'P0001';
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
  '20261207100100 / 20261208100100 / 20261212100000 / 20261212100200: owner only. Makes the FIRST designation of the community''s single withdrawal second approver (an active official holding withdrawal.second_approve, with a confirmed email, who is neither the caller nor a current owner), once a notification contact is designated. Ending or changing a designation is refused: that needs an approved replacement request. Audited; the notification contact is told.';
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
  if app.is_current_owner(p_community_id, p_proposed_user_id) then
    raise exception 'WITHDRAWAL_APPROVER_OWNER: a current owner of the community cannot be its second approver' using errcode = 'P0001';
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
  '20261207100100 / 20261208100100 / 20261212100000 / 20261212100200: a current owner (not the sitting approver) asks to replace the withdrawal second approver with an eligible official (holds withdrawal.second_approve, confirmed email, not a current owner), giving a reason. Nothing changes until a different authorised person approves. One pending request per community. Audited.';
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
  -- 20261212100200: the proposed person may have become an owner (a
  -- hand-over) or lost their confirmed email since the request.
  if app.is_current_owner(v_req.community_id, v_req.proposed_user_id) then
    raise exception 'WITHDRAWAL_APPROVER_OWNER: the proposed approver is now an owner of the community, who cannot be its second approver'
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
  '20261207100100 / 20261208100100 / 20261212100000 / 20261212100200: a current owner, legacy admin, or official holding officer.delegate — never the requester, never the proposed approver — approves or rejects a second-approver replacement. Approve re-checks the sitting designation, the requester''s ownership, the proposed approver''s eligibility (withdrawal.second_approve, confirmed email, not a current owner) and the notification contact, then ends the old designation and starts the new one in one transaction. Audited; an approval notifies the contact.';
revoke all on function app.decide_withdrawal_approver_change(uuid, boolean, text) from public, anon;
grant execute on function app.decide_withdrawal_approver_change(uuid, boolean, text) to authenticated;


-- ══ 4. Who may decide a withdrawal now ═══════════════════════════════════════

create or replace function app.withdrawal_decider_basis(p_w public.withdrawals, p_user uuid, p_at timestamptz)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when exists (select 1 from public.users u where u.id = p_user and u.status = 'active')
      then (select case
                     -- 20261212100200: a person holding an owner term at p_at
                     -- never decides as second approver, even under a
                     -- designation made before this rule (20261212100100
                     -- excluded only the main owner). As owner they still
                     -- decide a non-owner's withdrawal. Every caller passes now().
                     when b.basis = 'second_approver' and exists (
                       select 1 from public.officer_terms ot
                       where ot.community_id = p_w.community_id and ot.user_id = p_user and ot.role = 'owner'
                         and ot.started_at <= p_at and (ot.ended_at is null or ot.ended_at > p_at)) then null
                     else b.basis
                   end
            from (select app.withdrawal_approval_basis(p_w, p_user, p_at) as basis) b)
  end;
$$;
revoke execute on function app.withdrawal_decider_basis(public.withdrawals, uuid, timestamptz) from public, anon, authenticated;

comment on function app.withdrawal_decider_basis(public.withdrawals, uuid, timestamptz) is
  'Session 39: app.withdrawal_approval_basis, and only for an active account (users.status = active). A suspended or closed account approves and rejects nothing. 20261212100100 / 20261212100200: nobody holding an owner term decides as second approver (a designation naming an owner waits for its replacement); an owner still decides a non-owner''s withdrawal as owner. Callers pass now().';

comment on function app.withdrawal_approver_candidates(uuid) is
  '20261208100100 / 20261212100000 / 20261212100200: owner only. The people who may be designated second approver now: current officials with an active account and a confirmed email holding withdrawal.second_approve, other than the caller and never a current owner (app.second_approver_designatable). A sitting approver who no longer qualifies is absent, which the screen reports.';
