-- ─────────────────────────────────────────────────────────────────────────────
-- 20261212100100 — ownership succession and second-approver follow-ups
--
-- Final review of 20261212100000 (owner, 2026-12-08). Forward-only: that
-- migration is applied locally and is not edited.
--
-- What this changes:
--   1. app.withdrawal_decider_basis (who may decide a withdrawal NOW): a
--      sitting second approver who is the community's MAIN owner no longer
--      approves or rejects an owner's withdrawal as second approver (owner
--      decision: "an invalid main-owner designation cannot authorize a new
--      withdrawal approval while awaiting replacement"). This replaces the
--      earlier option 1 of 20261212100000 for live decisions only.
--      Unchanged: app.withdrawal_approval_basis (the historical rule that
--      decide_transfer_approval re-checks recorded approvals against), so
--      every approval already recorded stays valid; a main owner still
--      approves a NON-owner's withdrawal as owner; the requester never
--      decides their own withdrawal.
--   2. app.end_officer_term: verbatim from 20261208100100 except that the
--      term is read FOR UPDATE. A removal that raced a hand-over (or any
--      other term end) now waits, then finds the term already ended
--      (NOT_FOUND) instead of overwriting its end_reason/ended_at and writing
--      a second officer_term.end audit row.
--   3. A hand-over offer lapses 14 days after it was made
--      (app.ownership_succession_expires_at). app.ownership_succession_blocker
--      says why a pending offer can no longer complete: expired, the outgoing
--      owner no longer an owner, or the successor no longer a current
--      non-owner official with an active account and confirmed email who is
--      not the sitting second approver.
--        · app.ownership_succession_status shows only offers that can still
--          complete, with their expiry (return type changes: dropped and
--          re-created, grants re-applied);
--        · app.nominate_ownership_successor cancels such a stale offer itself
--          (audited, reason recorded) before recording the new one;
--        · app.respond_ownership_succession refuses to accept an expired
--          offer (SUCCESSION_EXPIRED); declining is always allowed while
--          pending. The decline audit now carries both names.
--   4. ownership.succession_declined joins the notification trigger's watched
--      list (never suppressible) and is ESSENTIAL: the outgoing owner is told.
--      app.enqueue_notification_on_audit and app.communication_category_for_event
--      are 20261212100000 verbatim except that one action / one row.
--
-- Unchanged, deliberately: the successor rule (current non-owner officials:
-- only officials hold accounts — PRD 0.3, SEC-06; members are linked to
-- accounts only by the unbuilt claim flow MEM-08 / D-LINK), ROLE-02,
-- app.withdrawal_approval_basis, decide_withdrawal, decide_transfer_approval,
-- every ledger / journal / balance / transfer function. No row is rewritten.
--
-- Financial effect: no stored amount, balance, journal, withdrawal status or
-- recorded approval changes. Section 1 narrows who may approve an owner's
-- withdrawal from now on (a control on money movement). Locally no sitting
-- designation names a main owner (checked on dev and itest at writing).
--
-- ROLLBACK (local/itest only; applied nowhere else at writing):
--   1. roll the web and worker code back first;
--   2. re-run section 0 of 20261120140000 (app.withdrawal_decider_basis) and
--      section 8 of 20261208100100 (app.end_officer_term) verbatim;
--   3. drop function app.ownership_succession_status(uuid), then re-run from
--      20261212100000 verbatim: app.nominate_ownership_successor,
--      app.respond_ownership_succession, app.ownership_succession_status,
--      app.enqueue_notification_on_audit, app.communication_category_for_event;
--   4. drop functions app.ownership_succession_blocker(public.ownership_successions),
--      app.ownership_succession_expires_at(timestamptz);
--   5. delete from supabase_migrations.schema_migrations where version = '20261212100100'.
-- ─────────────────────────────────────────────────────────────────────────────


-- ══ 1. Who may decide a withdrawal now ═══════════════════════════════════════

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
                     -- 20261212100100: the main owner is never the second
                     -- approver, even under a designation made before
                     -- 20261212100000. Every caller passes now().
                     when b.basis = 'second_approver' and app.is_main_owner(p_w.community_id, p_user) then null
                     else b.basis
                   end
            from (select app.withdrawal_approval_basis(p_w, p_user, p_at) as basis) b)
  end;
$$;
revoke execute on function app.withdrawal_decider_basis(public.withdrawals, uuid, timestamptz) from public, anon, authenticated;

comment on function app.withdrawal_decider_basis(public.withdrawals, uuid, timestamptz) is
  'Session 39: app.withdrawal_approval_basis, and only for an active account (users.status = active). A suspended or closed account approves and rejects nothing. 20261212100100: the community''s main owner never decides as second approver (a designation naming them waits for its replacement); they still decide a non-owner''s withdrawal as owner. Callers pass now().';


-- ══ 2. Ending an official's access: locked, so a race cannot rewrite history ══

create or replace function app.end_officer_term(
  p_officer_term_id uuid,
  p_reason          text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_term        public.officer_terms%rowtype;
  v_caller      uuid := auth.uid();
  v_is_self     boolean;
  v_end_reason  public.officer_term_end_reason;
begin
  -- 20261212100100: FOR UPDATE. A concurrent end (a hand-over, an access
  -- change) holds this row; once it commits the term is no longer open and
  -- this call finds nothing, instead of overwriting the recorded end.
  select * into v_term from public.officer_terms where id = p_officer_term_id and ended_at is null for update;
  if v_term.id is null then
    raise exception 'NOT_FOUND: no active officer term % found', p_officer_term_id using errcode = 'P0002';
  end if;

  v_is_self := v_term.user_id = v_caller;

  if v_is_self then
    v_end_reason := 'resigned';
  else
    v_end_reason := 'removed';
    if v_term.role = 'owner' then
      perform app.require_permission(v_term.community_id, 'officer.remove_owner');
    else
      if not (app.has_permission(v_term.community_id, 'officer.invite')
              or app.has_permission(v_term.community_id, 'officer.delegate')) then
        raise exception 'FORBIDDEN: missing permission officer.invite in community %', v_term.community_id
          using errcode = '42501';
      end if;
      -- 20261208100100: only an owner removes someone who manages officials.
      if not app.is_active_community_officer(v_term.community_id, v_caller, array['owner'])
         and ('officer.delegate' = any (app.officer_term_permissions(v_term.id)) or v_term.role = 'admin') then
        raise exception 'PEER_ADMIN: only an owner removes someone who manages officials'' access' using errcode = '42501';
      end if;
    end if;
  end if;

  update public.officer_terms
  set ended_at = now(), end_reason = v_end_reason
  where id = p_officer_term_id;

  perform app.write_audit_log(
    v_term.community_id, 'officer', v_caller, 'officer_term.end', 'officer_term', p_officer_term_id,
    jsonb_build_object('role', v_term.role), jsonb_build_object('end_reason', v_end_reason), p_reason
  );
end;
$$;

comment on function app.end_officer_term is
  'A person may always end their own term (resignation). Ending someone else''s needs officer.remove_owner for an owner, else officer.invite or officer.delegate — and only an owner ends the term of someone who manages officials (20261208100100). Grants end with the term. ROLE-02 is enforced by officer_terms_assert_owner. 20261212100100: the term is locked first, so a concurrent end is never overwritten.';


-- ══ 3. A hand-over offer that can no longer complete ═════════════════════════

create or replace function app.ownership_succession_expires_at(p_requested_at timestamptz)
returns timestamptz
language sql
immutable
set search_path = ''
as $$
  select p_requested_at + interval '14 days';
$$;
revoke execute on function app.ownership_succession_expires_at(timestamptz) from public, anon, authenticated;
comment on function app.ownership_succession_expires_at(timestamptz) is
  '20261212100100: a hand-over offer lapses 14 days after it was made. Internal.';

-- Null while a pending offer can still be accepted; otherwise the reason it
-- cannot, as the error code respond_ownership_succession would raise.
create or replace function app.ownership_succession_blocker(p_s public.ownership_successions)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_s.status <> 'pending' then 'NOT_PENDING'
    when app.ownership_succession_expires_at(p_s.requested_at) <= now() then 'SUCCESSION_EXPIRED'
    when not exists (select 1 from public.officer_terms ot
                     where ot.id = p_s.outgoing_term_id and ot.ended_at is null and ot.role = 'owner')
      then 'OUTGOING_NO_LONGER_OWNER'
    when not exists (select 1 from public.officer_terms ot
                     where ot.community_id = p_s.community_id and ot.user_id = p_s.successor_user_id
                       and ot.ended_at is null and ot.started_at <= now() and ot.role <> 'owner')
      then 'SUCCESSOR_NOT_ELIGIBLE'
    when not app.account_email_verified(p_s.successor_user_id) then 'SUCCESSOR_NOT_VERIFIED'
    when exists (select 1 from public.community_withdrawal_approvers a
                 where a.community_id = p_s.community_id and a.user_id = p_s.successor_user_id and a.ended_at is null)
      then 'SUCCESSOR_IS_SECOND_APPROVER'
  end;
$$;
revoke execute on function app.ownership_succession_blocker(public.ownership_successions) from public, anon, authenticated;
comment on function app.ownership_succession_blocker(public.ownership_successions) is
  '20261212100100: why a hand-over offer can no longer complete (expired; outgoing owner no longer an owner; successor no longer a current non-owner official with an active account and a confirmed email who is not the sitting second approver), or null if it still can. Internal.';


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
  v_blocker    text;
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
  where community_id = p_community_id and status = 'pending'
  for update;
  if v_pending.id is not null then
    v_blocker := app.ownership_succession_blocker(v_pending);
    if v_blocker is null then
      if v_pending.outgoing_user_id = v_uid and v_pending.successor_user_id = p_successor_user_id then
        return v_pending.id;   -- the same nomination again: nothing new
      end if;
      raise exception 'SUCCESSION_PENDING: a hand-over is already waiting for an answer; cancel it first' using errcode = 'P0001';
    end if;
    -- 20261212100100: an offer that can no longer complete (expired, or its
    -- successor no longer qualifies) is withdrawn here, on the record.
    update public.ownership_successions
       set status = 'cancelled', decided_by = v_uid, decided_at = now()
     where id = v_pending.id;
    perform app.write_audit_log(
      p_community_id, 'officer', v_uid, 'ownership.succession_cancelled', 'ownership_succession', v_pending.id,
      null, jsonb_build_object('succession_id', v_pending.id, 'successor_user_id', v_pending.successor_user_id,
                               'lapsed', v_blocker)
    );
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
  '20261212100000 / 20261212100100: the LAST owner nominates a successor (a current non-owner official with an active account and a confirmed email, not the sitting second approver). Nothing changes until the successor accepts. One pending per community; the same nomination again returns the pending one; a pending offer that can no longer complete (expired after 14 days, or its successor no longer qualifies) is cancelled on the record first. Audited; the successor is notified.';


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

  select full_name into v_name from public.users where id = v_uid;

  if not p_accept then
    update public.ownership_successions
       set status = 'declined', decided_by = v_uid, decided_at = now()
     where id = p_succession_id;
    -- 20261212100100: names added; the outgoing owner is told.
    perform app.write_audit_log(
      v_s.community_id, 'officer', v_uid, 'ownership.succession_declined', 'ownership_succession', p_succession_id,
      null, jsonb_build_object(
        'succession_id', p_succession_id,
        'outgoing_user_id', v_s.outgoing_user_id,
        'successor_user_id', v_uid,
        'outgoing_name', (select full_name from public.users where id = v_s.outgoing_user_id),
        'successor_name', v_name)
    );
    return 'declined';
  end if;

  -- 20261212100100: an offer lapses 14 days after it was made.
  if app.ownership_succession_expires_at(v_s.requested_at) <= now() then
    raise exception 'SUCCESSION_EXPIRED: this hand-over request has expired; the owner can send a new one' using errcode = 'P0001';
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
  '20261212100000 / 20261212100100: the nominated successor accepts or declines. Declining is allowed while pending and tells the outgoing owner. Accepting is refused once the offer is 14 days old (SUCCESSION_EXPIRED) and re-checks the outgoing owner''s term, the successor''s office, active account, confirmed email and that they are not the sitting second approver; then, in one transaction, ends the successor''s official term (grants revoked), starts their owner term (handover) and ends the outgoing owner''s term (handover). Audited (ownership.transferred, officer_term.end); a repeat is refused NOT_PENDING.';


-- The pending hand-over that can still complete, for the owners and for the
-- nominated successor. Return type gains expires_at: dropped and re-created.
drop function app.ownership_succession_status(uuid);
create function app.ownership_succession_status(p_community_id uuid)
returns table (
  succession_id      uuid,
  outgoing_user_id   uuid,
  outgoing_name      text,
  successor_user_id  uuid,
  successor_name     text,
  requested_at       timestamptz,
  expires_at         timestamptz,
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
         app.ownership_succession_expires_at(s.requested_at),
         s.successor_user_id = v_uid, v_owner
  from public.ownership_successions s
  join public.users ou on ou.id = s.outgoing_user_id
  join public.users su on su.id = s.successor_user_id
  where s.community_id = p_community_id and s.status = 'pending'
    and app.ownership_succession_blocker(s) is null
    and (v_owner or s.successor_user_id = v_uid);
end;
$$;
revoke all on function app.ownership_succession_status(uuid) from public, anon;
grant execute on function app.ownership_succession_status(uuid) to authenticated;
comment on function app.ownership_succession_status(uuid) is
  '20261212100000 / 20261212100100: the community''s pending ownership hand-over that can still complete (not expired, successor still eligible), with its expiry; shown to its owners and to the nominated successor only. A stale offer is hidden here and cancelled by the next nomination.';


-- ══ 4. Notifications: a declined hand-over is told to the outgoing owner ═════
-- Both functions below are 20261212100000 verbatim except the decline action
-- (watched list, comment) and its category row.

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
    'ownership.succession_requested', 'ownership.transferred',
    -- 20261212100100: the successor declined (told to the outgoing owner).
    'ownership.succession_declined'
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
  '20261212100100: ownership.succession_declined (never suppressible). '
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
    ('ownership.transferred',            'essential',             null,                null),
    ('ownership.succession_declined',    'essential',             null,                null)
    -- EVENT-CATEGORY-END
  ) as m (event_type, category, payment_purpose, topic)
  where m.event_type = p_event_type;
$$;

comment on function app.communication_category_for_event(text) is
  'M13.3 R3: the communication category (and payment purpose / preference topic) of a notification event type, identical to the worker''s central policy. No row = unclassified (the recheck then refuses to send anything non-essential). Internal. 20261116100000: payment lifecycle events are essential. 20261207100200: second-approver changes are essential. 20261209100000: changes to an official''s own access are essential. 20261212100000: an ownership hand-over offered or completed is essential. 20261212100100: a declined hand-over is essential.';

revoke all on function app.communication_category_for_event(text) from public;
revoke execute on function app.communication_category_for_event(text) from public, anon, authenticated;
