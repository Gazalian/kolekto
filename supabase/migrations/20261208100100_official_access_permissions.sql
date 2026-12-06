-- ─────────────────────────────────────────────────────────────────────────────
-- 20261208100100 — Permission-based community officials, delegated access
-- management, and the second approver as a permission
--
-- Owner brief 2026-12-06 (Parts 4–8, 10). It SUPERSEDES owner decision Q2 of
-- 2026-11-22 ("money, officer and ownership permissions are never
-- delegable"): an owner now decides exactly what each official may do,
-- including initiating withdrawals and managing other officials' access.
--
-- The model, in one paragraph. ADR 0008 stands: app.has_permission is still
-- the single question, unchanged. A person holds one officer term per
-- community. New officials hold role 'official' (20261208100000), which has
-- NO role_permissions rows, so everything they may do comes from explicit,
-- audited grants (public.officer_permission_grants). Their title is a label
-- only; nothing reads it for access. Owners keep every permission through the
-- role matrix and cannot be edited here. Legacy roles (admin, treasurer,
-- collector, viewer) keep working exactly as before, unconverted; an owner
-- moves one onto explicit permissions by saving their access, which ends the
-- legacy term and starts an 'official' term in one transaction.
--
-- What this adds or changes:
--   1. Permissions. New keys withdrawal.second_approve (held by owner and
--      admin roles — exactly who was eligible before) and
--      community.manage_public_page (owner role — exactly who could publish
--      before). permissions.delegable now marks every permission an owner may
--      give an official (features that exist today only); the new
--      permissions.owner_grant_only marks the three that only an owner may
--      give: officer.delegate, withdrawal.request, withdrawal.second_approve.
--   2. public.officer_delegation_scopes: for an official holding
--      officer.delegate, which permissions they may give or remove for
--      others (the owner's ceiling). Never an owner_grant_only permission.
--   3. app.permissions_assignable_by / app.my_assignable_permissions.
--   4. app.set_official_access(term, title, permissions, scope): the one
--      editor. Revalidates the caller at execution: officer.delegate, active
--      account, never their own access, never an owner's, a delegated
--      administrator only within their scope and never over another holder
--      of officer.delegate. Atomic; one audit row (officer.access_changed).
--   5. app.grant_officer_permission / revoke_officer_permission: owner only
--      now (officer.delegate can be held by a non-owner, who must go through
--      the scope checks of 4).
--   6. app.end_officer_term: removing an official needs officer.invite or
--      officer.delegate; only an owner removes someone who holds
--      officer.delegate.
--   7. Invitations carry permissions (officer_invitations.permissions,
--      .delegation_scope). app.create_official_invitation checks every
--      permission against what the inviter may give; acceptance re-checks it
--      against the inviter's authority at that moment and only then grants.
--      An unaccepted invitation grants nothing. app.create_officer_invitation
--      now creates only co-owner invitations: predefined-role invitations are
--      retired (pending ones can still be accepted).
--   8. app.community_officials(community): the Team list with each person's
--      title, access and second-approver status.
--   9. Second approver eligibility = holding withdrawal.second_approve
--      (app.user_holds_permission_at), replacing "role is owner or admin". For
--      every existing officer the answer is identical (owner and admin roles
--      hold the new permission); an official is eligible only with an explicit
--      grant. Rewritten on that basis: app.withdrawal_approval_basis,
--      set_withdrawal_approver, request_/decide_withdrawal_approver_change,
--      withdrawal_approver_candidates, withdrawal_approver_history,
--      withdrawal_approvers. Who decides a replacement request: a current
--      owner, a legacy admin, or an official holding officer.delegate — never
--      the requester, never the proposed approver (unchanged two-person rule).
--  10. app.set_community_public_page checks community.manage_public_page.
--  11. app.officer_office_label names the 'official' role.
--
-- Unchanged, deliberately: app.has_permission; who approves a withdrawal
-- (a non-owner's request → a current owner; an owner's request → the one
-- designated second approver); decide_withdrawal, decide_transfer_approval,
-- guard_withdrawal and every ledger/journal/balance function; one designation
-- per community (unique index of 20261207100100); designations are never
-- ended by an access edit — an approver who loses the permission stays
-- designated but cannot approve, and only an approved replacement request
-- changes who it is.
--
-- Existing data: no row is rewritten or deleted. Existing officers keep
-- every permission they hold today (legacy roles are not converted here;
-- that is an explicit, audited owner action). Pending invitations stay valid.
--
-- Financial effect: no stored amount, balance, journal or withdrawal status
-- changes. Section 9 changes WHO may be designated second approver and
-- approve an owner's withdrawal (a control on money movement) — equivalent
-- for all existing data, extended to officials with an explicit grant.
--
-- ROLLBACK (local/itest only; applied nowhere else at writing):
--   1. roll the web code back first;
--   2. drop functions created here: app.user_holds_permission_at,
--      app.permissions_assignable_by, app.my_assignable_permissions,
--      app.officer_term_permissions, app.set_official_access,
--      app.create_official_invitation, app.community_officials,
--      app.second_approver_eligible, app.may_decide_approver_change,
--      app.guard_officer_delegation_scope;
--   3. re-run verbatim the previous bodies of every function replaced here:
--      grant_/revoke_officer_permission (20261123100100), end_officer_term,
--      create_/accept_officer_invitation (20260918140100),
--      withdrawal_approval_basis (20261120100000), withdrawal_approvers,
--      withdrawal_approver_candidates (20261120140000), set_withdrawal_approver,
--      request_/decide_withdrawal_approver_change, withdrawal_approver_history,
--      withdrawal_approver_change_requests, governance_contact,
--      officer_office_label (20261207100100), set_community_public_page
--      (20261207100000);
--   4. officials (role 'official') then hold no permission at all until
--      converted back by hand — export officer_permission_grants first;
--   5. drop table public.officer_delegation_scopes (export first);
--      alter table public.officer_invitations drop constraint ...official*,
--      drop column permissions, drop column delegation_scope;
--   6. delete the two new keys from role_permissions and permissions (only if
--      no grant references them); alter table public.permissions drop column
--      owner_grant_only; restore delegable to the six 20261123100100 keys;
--   7. delete from supabase_migrations.schema_migrations where version = '20261208100100'.
-- ─────────────────────────────────────────────────────────────────────────────


-- ══ 1. Permissions ═══════════════════════════════════════════════════════════

insert into public.permissions (key, description) values
  ('withdrawal.second_approve',    'Can be designated as the community''s withdrawal second approver'),
  ('community.manage_public_page', 'Publish or unpublish the community''s public page')
on conflict (key) do nothing;

-- The same holders as the rules these keys replace, so nobody gains or loses:
-- the second approver had to hold an owner or admin term; only an owner could
-- publish the public page.
insert into public.role_permissions (role, permission) values
  ('owner', 'withdrawal.second_approve'),
  ('admin', 'withdrawal.second_approve'),
  ('owner', 'community.manage_public_page')
on conflict (role, permission) do nothing;

alter table public.permissions
  add column if not exists owner_grant_only boolean not null default false;

-- What an owner may give an official: every permission for a feature that
-- exists today. Not grantable: ownership powers (officer.remove_owner,
-- community.archive, community.submit_verification, handover.initiate,
-- billing.change) and permissions no feature checks yet (announcement.send,
-- installment.extend, payment.resolve, refund.initiate, report.download,
-- withdrawal_account.change, withdrawal.approve).
update public.permissions
set delegable = true
where key in (
  -- collections
  'collection.draft', 'collection.publish', 'collection.share', 'collection.change_amount',
  'collection.configure_codes', 'obligation.assign', 'obligation.exempt', 'reminder.send',
  'attendance.check_in', 'contribution.acknowledge',
  -- money
  'transaction.view', 'balance.view', 'withdrawal.request', 'withdrawal.second_approve',
  -- members and contributors
  'member.view_contact', 'member.create', 'member.edit', 'member.archive', 'member.suspend',
  'member.export', 'group.manage', 'invite.create', 'invite.approve',
  'membership.issue_ids', 'membership.configure_ids',
  -- community
  'community.view_dashboard', 'community.edit_profile', 'community.manage_public_page',
  -- administration
  'officer.invite', 'officer.delegate', 'audit.view',
  -- notifications
  'communication.attest_notice', 'notification.view_delivery_log'
);

update public.permissions
set owner_grant_only = true
where key in ('officer.delegate', 'withdrawal.request', 'withdrawal.second_approve');

alter table public.permissions
  add constraint permissions_owner_grant_only_is_delegable check (not owner_grant_only or delegable);

comment on column public.permissions.delegable is
  '20261208100100 (owner brief 2026-12-06, supersedes Q2): an owner may give this permission to an official. Ownership powers and permissions no feature checks are never grantable.';
comment on column public.permissions.owner_grant_only is
  '20261208100100: only a community owner may give this permission (managing officials'' access, initiating withdrawals, second approval). Never part of a delegation scope.';


-- ══ 2. Delegation scopes ═════════════════════════════════════════════════════

create table public.officer_delegation_scopes (
  id               uuid primary key default app.uuid_generate_v7(),
  community_id     uuid not null references public.communities (id) on delete cascade,
  officer_term_id  uuid not null references public.officer_terms (id) on delete cascade,
  permission       text not null references public.permissions (key) on delete restrict,
  granted_by       uuid not null references public.users (id) on delete restrict,
  granted_at       timestamptz not null default now(),
  revoked_by       uuid references public.users (id) on delete restrict,
  revoked_at       timestamptz,
  constraint officer_delegation_scopes_revocation_consistent
    check ((revoked_at is null) = (revoked_by is null))
);

create unique index officer_delegation_scopes_active_key
  on public.officer_delegation_scopes (officer_term_id, permission)
  where revoked_at is null;
create index officer_delegation_scopes_lookup_idx
  on public.officer_delegation_scopes (community_id, officer_term_id)
  where revoked_at is null;

comment on table public.officer_delegation_scopes is
  '20261208100100: for an official holding officer.delegate, one permission they may give to or remove from other officials (the owner''s ceiling). Set only by an owner through app.set_official_access / app.create_official_invitation. Ends with the term, or when revoked. Never deleted.';

alter table public.officer_delegation_scopes enable row level security;
alter table public.officer_delegation_scopes force  row level security;
create policy officer_delegation_scopes_no_client_read on public.officer_delegation_scopes
  for select to authenticated using (false);
revoke all on public.officer_delegation_scopes from public, anon, authenticated;

create or replace function app.guard_officer_delegation_scope()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'SCOPE_IS_PERMANENT: delegation scopes are revoked, never deleted' using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' then
    if new.community_id <> old.community_id or new.officer_term_id <> old.officer_term_id
       or new.permission <> old.permission or new.granted_by <> old.granted_by
       or new.granted_at <> old.granted_at or old.revoked_at is not null then
      raise exception 'SCOPE_IS_IMMUTABLE: a delegation scope entry can only be revoked, once' using errcode = 'P0001';
    end if;
    return new;
  end if;
  if not exists (select 1 from public.permissions p
                 where p.key = new.permission and p.delegable and not p.owner_grant_only) then
    raise exception 'NOT_DELEGABLE_SCOPE: % cannot be handed on by anyone but an owner', new.permission using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.officer_terms ot
                 where ot.id = new.officer_term_id and ot.community_id = new.community_id) then
    raise exception 'TERM_COMMUNITY_MISMATCH' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function app.guard_officer_delegation_scope() from public, anon, authenticated;

create trigger officer_delegation_scopes_guard
  before insert or update or delete on public.officer_delegation_scopes
  for each row execute function app.guard_officer_delegation_scope();


-- ══ 3. Invitations carry permissions ═════════════════════════════════════════

alter table public.officer_invitations
  add column if not exists permissions      text[],
  add column if not exists delegation_scope text[];

alter table public.officer_invitations
  add constraint officer_invitations_permissions_only_for_officials
    check ((role = 'official') = (permissions is not null)),
  add constraint officer_invitations_scope_only_for_officials
    check (delegation_scope is null or role = 'official'),
  add constraint officer_invitations_official_has_title
    check (role <> 'official' or (title is not null and char_length(btrim(title)) between 2 and 60));

comment on column public.officer_invitations.permissions is
  '20261208100100: for an official, the permissions accepting will grant — checked against the inviter''s authority when created AND when accepted. Grants nothing while unaccepted.';
comment on column public.officer_invitations.delegation_scope is
  '20261208100100: for an official invited with officer.delegate, what they may hand on (owner-set). Null otherwise.';


-- ══ 4. Helpers ═══════════════════════════════════════════════════════════════

-- Whether p_user held p_permission in p_community at p_at: through the role
-- matrix of a term open at p_at, or a grant open at p_at on such a term.
-- Time-aware so a past approval can be judged by the facts of its moment.
create or replace function app.user_holds_permission_at(
  p_community_id uuid,
  p_user_id      uuid,
  p_permission   text,
  p_at           timestamptz
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user_id is not null and p_at is not null and (
    exists (
      select 1
      from public.officer_terms ot
      join public.role_permissions rp on rp.role = ot.role and rp.permission = p_permission
      where ot.community_id = p_community_id and ot.user_id = p_user_id
        and ot.started_at <= p_at and (ot.ended_at is null or ot.ended_at > p_at))
    or exists (
      select 1
      from public.officer_permission_grants g
      join public.officer_terms ot on ot.id = g.officer_term_id
      where g.community_id = p_community_id and g.permission = p_permission
        and ot.community_id = p_community_id and ot.user_id = p_user_id
        and ot.started_at <= p_at and (ot.ended_at is null or ot.ended_at > p_at)
        and g.granted_at <= p_at and (g.revoked_at is null or g.revoked_at > p_at)));
$$;
revoke all on function app.user_holds_permission_at(uuid, uuid, text, timestamptz) from public;
revoke execute on function app.user_holds_permission_at(uuid, uuid, text, timestamptz) from public, anon, authenticated;
comment on function app.user_holds_permission_at(uuid, uuid, text, timestamptz) is
  '20261208100100: p_user held p_permission in the community at p_at (role matrix of a term open then, or a grant open then on such a term). Internal.';

-- Every permission an active term carries now: role matrix ∪ active grants.
create or replace function app.officer_term_permissions(p_officer_term_id uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct x.permission order by x.permission), '{}'::text[])
  from (
    select rp.permission
    from public.officer_terms ot
    join public.role_permissions rp on rp.role = ot.role
    where ot.id = p_officer_term_id
    union
    select g.permission
    from public.officer_permission_grants g
    where g.officer_term_id = p_officer_term_id and g.revoked_at is null
  ) x;
$$;
revoke all on function app.officer_term_permissions(uuid) from public;
revoke execute on function app.officer_term_permissions(uuid) from public, anon, authenticated;

-- What p_user may give to, or remove from, another official right now. An
-- active owner: every grantable permission. An official holding
-- officer.delegate: their owner-set scope, never an owner_grant_only key.
-- Anyone else: nothing.
create or replace function app.permissions_assignable_by(p_community_id uuid, p_user_id uuid)
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select p.key
  from public.permissions p
  where p.delegable
    and app.is_active_community_officer(p_community_id, p_user_id, array['owner'])
  union
  select s.permission
  from public.officer_delegation_scopes s
  join public.officer_terms ot on ot.id = s.officer_term_id
  join public.permissions p on p.key = s.permission and p.delegable and not p.owner_grant_only
  join public.users u on u.id = ot.user_id and u.status = 'active'
  where s.community_id = p_community_id and s.revoked_at is null
    and ot.community_id = p_community_id and ot.user_id = p_user_id
    and ot.ended_at is null and ot.started_at <= now()
    and app.user_holds_permission_at(p_community_id, p_user_id, 'officer.delegate', now());
$$;
revoke all on function app.permissions_assignable_by(uuid, uuid) from public;
revoke execute on function app.permissions_assignable_by(uuid, uuid) from public, anon, authenticated;

-- The caller's own assignable set, for the UI mirror. Enforcement never relies on it.
create or replace function app.my_assignable_permissions(p_community_id uuid)
returns table (permission text)
language sql
stable
security definer
set search_path = ''
as $$
  select x from app.permissions_assignable_by(p_community_id, auth.uid()) x order by 1;
$$;
revoke all on function app.my_assignable_permissions(uuid) from public, anon;
grant execute on function app.my_assignable_permissions(uuid) to authenticated;

-- Second approver: holds withdrawal.second_approve now, with an active account.
create or replace function app.second_approver_eligible(p_community_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.users u where u.id = p_user_id and u.status = 'active')
     and app.user_holds_permission_at(p_community_id, p_user_id, 'withdrawal.second_approve', now());
$$;
revoke all on function app.second_approver_eligible(uuid, uuid) from public;
revoke execute on function app.second_approver_eligible(uuid, uuid) from public, anon, authenticated;

-- Who may decide (and read) second-approver replacement requests: a current
-- owner, a legacy admin, or an official holding officer.delegate, with an
-- active account. The two-person rules live in the decide function.
create or replace function app.may_decide_approver_change(p_community_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_community_officer(p_community_id, p_user_id, array['owner', 'admin'])
      or (exists (select 1 from public.users u where u.id = p_user_id and u.status = 'active')
          and app.user_holds_permission_at(p_community_id, p_user_id, 'officer.delegate', now()));
$$;
revoke all on function app.may_decide_approver_change(uuid, uuid) from public;
revoke execute on function app.may_decide_approver_change(uuid, uuid) from public, anon, authenticated;

-- Normalise a permission list: trimmed, distinct, sorted, no nulls or blanks.
create or replace function app.normalise_permission_list(p_list text[])
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(distinct btrim(x) order by btrim(x)), '{}'::text[])
  from unnest(coalesce(p_list, '{}'::text[])) x
  where x is not null and btrim(x) <> '';
$$;
revoke all on function app.normalise_permission_list(text[]) from public;
revoke execute on function app.normalise_permission_list(text[]) from public, anon, authenticated;


-- ══ 5. The office label knows 'official' ═════════════════════════════════════

create or replace function app.officer_office_label(p_community_id uuid, p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(nullif(btrim(ot.title), ''),
                  case ot.role when 'owner' then 'Owner' when 'admin' then 'Admin' when 'treasurer' then 'Treasurer'
                               when 'collector' then 'Collector' when 'official' then 'Official' else 'Viewer' end)
  from public.officer_terms ot
  where ot.community_id = p_community_id and ot.user_id = p_user_id
    and ot.ended_at is null and ot.started_at <= now()
  order by case ot.role when 'owner' then 0 when 'admin' then 1 when 'official' then 2 when 'treasurer' then 3
                        when 'collector' then 4 else 5 end,
           ot.started_at
  limit 1;
$$;
revoke all on function app.officer_office_label(uuid, uuid) from public;
revoke execute on function app.officer_office_label(uuid, uuid) from public, anon, authenticated;


-- ══ 6. The access editor ═════════════════════════════════════════════════════

create or replace function app.set_official_access(
  p_officer_term_id  uuid,
  p_title            text,
  p_permissions      text[],
  p_delegation_scope text[] default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid        uuid := auth.uid();
  v_term       public.officer_terms%rowtype;
  v_is_owner   boolean;
  v_title      text := nullif(btrim(coalesce(p_title, '')), '');
  v_new        text[] := app.normalise_permission_list(p_permissions);
  v_scope      text[] := app.normalise_permission_list(p_delegation_scope);
  v_current    text[];
  v_cur_scope  text[];
  v_bad        text;
  v_term_id    uuid;
  v_name       text;
  v_approver   boolean;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;

  select * into v_term from public.officer_terms where id = p_officer_term_id;
  if v_term.id is null then
    raise exception 'NOT_FOUND: that official does not exist' using errcode = 'P0002';
  end if;
  -- Serialise with every other access and governance change in this community.
  perform 1 from public.communities where id = v_term.community_id for update;
  select * into v_term from public.officer_terms where id = p_officer_term_id for update;
  if v_term.ended_at is not null then
    raise exception 'TERM_ENDED: this person no longer holds access here' using errcode = 'P0001';
  end if;

  -- The caller's authority, read now — never from what the browser last saw.
  if not exists (select 1 from public.users u where u.id = v_uid and u.status = 'active')
     or not app.has_permission(v_term.community_id, 'officer.delegate') then
    raise exception 'FORBIDDEN: you cannot manage officials'' access in this community' using errcode = '42501';
  end if;
  v_is_owner := app.is_active_community_officer(v_term.community_id, v_uid, array['owner']);

  if v_term.role = 'owner' then
    raise exception 'OWNER_ACCESS_FIXED: an owner always holds full access; ownership changes only through a handover' using errcode = 'P0001';
  end if;
  if v_term.user_id = v_uid then
    raise exception 'SELF_ACCESS: nobody changes their own access' using errcode = '42501';
  end if;
  if v_title is null or char_length(v_title) not between 2 and 60 then
    raise exception 'TITLE_REQUIRED: give this person an office or title of 2 to 60 characters' using errcode = '22023';
  end if;

  select string_agg(x, ', ') into v_bad from unnest(v_new) x
  where not exists (select 1 from public.permissions p where p.key = x and p.delegable);
  if v_bad is not null then
    raise exception 'NOT_GRANTABLE: % cannot be given to an official', v_bad using errcode = '22023';
  end if;
  select string_agg(x, ', ') into v_bad from unnest(v_scope) x
  where not exists (select 1 from public.permissions p where p.key = x and p.delegable and not p.owner_grant_only);
  if v_bad is not null then
    raise exception 'NOT_DELEGABLE_SCOPE: only an owner can give %', v_bad using errcode = '22023';
  end if;

  v_current := app.officer_term_permissions(v_term.id);
  select coalesce(array_agg(s.permission order by s.permission), '{}'::text[]) into v_cur_scope
  from public.officer_delegation_scopes s
  where s.officer_term_id = v_term.id and s.revoked_at is null;

  if v_is_owner then
    -- Not supplied: keep the current scope while officer.delegate stays.
    if p_delegation_scope is null then
      v_scope := v_cur_scope;
    elsif cardinality(v_scope) > 0 and not ('officer.delegate' = any (v_new)) then
      raise exception 'SCOPE_WITHOUT_DELEGATE: choose what someone may hand on only when they can manage officials'' access'
        using errcode = '22023';
    end if;
  else
    -- A delegated administrator: within their scope, and never over a peer.
    if 'officer.delegate' = any (v_current) or v_term.role = 'admin' then
      raise exception 'PEER_ADMIN: only an owner changes the access of someone who manages officials' using errcode = '42501';
    end if;
    if p_delegation_scope is not null and v_scope is distinct from v_cur_scope then
      raise exception 'OWNER_ONLY: only an owner decides what another official may hand on' using errcode = '42501';
    end if;
    v_scope := v_cur_scope;
    select string_agg(d.x, ', ' order by d.x) into v_bad
    from (
      (select unnest(v_new) except select unnest(v_current))
      union
      (select unnest(v_current) except select unnest(v_new))
    ) d(x)
    where d.x not in (select a from app.permissions_assignable_by(v_term.community_id, v_uid) a);
    if v_bad is not null then
      raise exception 'OUTSIDE_DELEGATION_SCOPE: you cannot give or remove: %', v_bad using errcode = '42501';
    end if;
  end if;
  if not ('officer.delegate' = any (v_new)) then
    v_scope := '{}'::text[];
  end if;

  if v_term.role = 'official' and v_new = v_current and v_scope = v_cur_scope
     and v_title is not distinct from v_term.title then
    return v_term.id;   -- nothing to change, nothing to record
  end if;

  v_approver := exists (select 1 from public.community_withdrawal_approvers a
                        where a.community_id = v_term.community_id and a.user_id = v_term.user_id and a.ended_at is null);

  if v_term.role <> 'official' then
    -- A legacy role moves onto explicit permissions: the old term ends, a new
    -- one starts, so history keeps what the person could do and when.
    update public.officer_permission_grants
       set revoked_at = now(), revoked_by = v_uid
     where officer_term_id = v_term.id and revoked_at is null;
    update public.officer_delegation_scopes
       set revoked_at = now(), revoked_by = v_uid
     where officer_term_id = v_term.id and revoked_at is null;
    update public.officer_terms
       set ended_at = now(), end_reason = 'access_changed'
     where id = v_term.id;

    select u.full_name into v_name from public.users u where u.id = v_term.user_id;
    insert into public.officer_terms (
      community_id, user_id, role, title, leadership_term_id, actor_name_snapshot, start_reason, created_by
    ) values (
      v_term.community_id, v_term.user_id, 'official', v_title, v_term.leadership_term_id,
      coalesce(v_name, v_term.actor_name_snapshot), 'access_changed', v_uid
    ) returning id into v_term_id;

    insert into public.officer_permission_grants (community_id, officer_term_id, permission, granted_by)
    select v_term.community_id, v_term_id, x, v_uid from unnest(v_new) x;
    insert into public.officer_delegation_scopes (community_id, officer_term_id, permission, granted_by)
    select v_term.community_id, v_term_id, x, v_uid from unnest(v_scope) x;
  else
    v_term_id := v_term.id;
    if v_title is distinct from v_term.title then
      update public.officer_terms set title = v_title where id = v_term.id;
    end if;
    update public.officer_permission_grants
       set revoked_at = now(), revoked_by = v_uid
     where officer_term_id = v_term.id and revoked_at is null and not (permission = any (v_new));
    insert into public.officer_permission_grants (community_id, officer_term_id, permission, granted_by)
    select v_term.community_id, v_term.id, x, v_uid from unnest(v_new) x
    where not exists (select 1 from public.officer_permission_grants g
                      where g.officer_term_id = v_term.id and g.permission = x and g.revoked_at is null);
    update public.officer_delegation_scopes
       set revoked_at = now(), revoked_by = v_uid
     where officer_term_id = v_term.id and revoked_at is null and not (permission = any (v_scope));
    insert into public.officer_delegation_scopes (community_id, officer_term_id, permission, granted_by)
    select v_term.community_id, v_term.id, x, v_uid from unnest(v_scope) x
    where not exists (select 1 from public.officer_delegation_scopes s
                      where s.officer_term_id = v_term.id and s.permission = x and s.revoked_at is null);
  end if;

  perform app.write_audit_log(
    v_term.community_id, 'officer', v_uid, 'officer.access_changed', 'officer_term', v_term_id,
    jsonb_build_object('officer_term_id', v_term.id, 'role', v_term.role, 'title', v_term.title,
                       'permissions', to_jsonb(v_current), 'delegation_scope', to_jsonb(v_cur_scope)),
    jsonb_build_object('officer_term_id', v_term_id, 'role', 'official', 'title', v_title,
                       'officer_user_id', v_term.user_id,
                       'permissions', to_jsonb(v_new), 'delegation_scope', to_jsonb(v_scope),
                       'granted', to_jsonb(array(select unnest(v_new) except select unnest(v_current))),
                       'removed', to_jsonb(array(select unnest(v_current) except select unnest(v_new))),
                       'sitting_second_approver_now_ineligible',
                         v_approver and not ('withdrawal.second_approve' = any (v_new)))
  );

  return v_term_id;
end;
$$;
revoke all on function app.set_official_access(uuid, text, text[], text[]) from public, anon;
grant execute on function app.set_official_access(uuid, text, text[], text[]) to authenticated;

comment on function app.set_official_access(uuid, text, text[], text[]) is
  '20261208100100: sets an official''s title, exact permission set and (owner only) delegation scope, atomically. officer.delegate; never one''s own access, never an owner''s; a non-owner only within their scope and never over another holder of officer.delegate or a legacy admin. A legacy-role officer is moved onto explicit permissions (old term ended access_changed, new official term). Never ends a second-approver designation. Returns the official''s current term id. Audited (officer.access_changed).';


-- ══ 7. Single-permission grant/revoke: owner only now ════════════════════════

create or replace function app.grant_officer_permission(p_officer_term_id uuid, p_permission text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_term public.officer_terms%rowtype;
begin
  select * into v_term from public.officer_terms where id = p_officer_term_id;
  if v_term.id is null then
    raise exception 'NOT_FOUND: officer term' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_term.community_id, 'officer.delegate');
  -- 20261208100100: officer.delegate can now be held by a non-owner, whose
  -- changes must pass the scope rules of app.set_official_access.
  if not app.is_active_community_officer(v_term.community_id, auth.uid(), array['owner']) then
    raise exception 'FORBIDDEN: only an owner grants single permissions; use the access editor' using errcode = '42501';
  end if;

  if v_term.ended_at is not null then
    raise exception 'TERM_ENDED: this person is no longer an officer' using errcode = 'P0001';
  end if;
  if v_term.role = 'owner' then
    raise exception 'NOT_NEEDED: an owner already holds every permission' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.permissions p where p.key = p_permission and p.delegable) then
    raise exception 'NOT_DELEGABLE: % cannot be granted to an individual officer', p_permission using errcode = 'P0001';
  end if;

  if exists (select 1 from public.officer_permission_grants g
             where g.officer_term_id = p_officer_term_id and g.permission = p_permission and g.revoked_at is null) then
    return;
  end if;

  insert into public.officer_permission_grants (community_id, officer_term_id, permission, granted_by)
  values (v_term.community_id, p_officer_term_id, p_permission, auth.uid());

  perform app.write_audit_log(
    v_term.community_id, 'officer', auth.uid(), 'officer.grant_permission', 'officer_term', p_officer_term_id,
    null, jsonb_build_object('permission', p_permission, 'officer_user_id', v_term.user_id, 'role', v_term.role)
  );
end;
$$;

create or replace function app.revoke_officer_permission(p_officer_term_id uuid, p_permission text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_term public.officer_terms%rowtype;
  v_id   uuid;
begin
  select * into v_term from public.officer_terms where id = p_officer_term_id;
  if v_term.id is null then
    raise exception 'NOT_FOUND: officer term' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_term.community_id, 'officer.delegate');
  if not app.is_active_community_officer(v_term.community_id, auth.uid(), array['owner']) then
    raise exception 'FORBIDDEN: only an owner revokes single permissions; use the access editor' using errcode = '42501';
  end if;

  update public.officer_permission_grants g
  set revoked_at = now(), revoked_by = auth.uid()
  where g.officer_term_id = p_officer_term_id and g.permission = p_permission and g.revoked_at is null
  returning g.id into v_id;

  if v_id is null then
    return;
  end if;

  perform app.write_audit_log(
    v_term.community_id, 'officer', auth.uid(), 'officer.revoke_permission', 'officer_term', p_officer_term_id,
    jsonb_build_object('permission', p_permission, 'officer_user_id', v_term.user_id), null
  );
end;
$$;


-- ══ 8. Ending an official's access ═══════════════════════════════════════════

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
  select * into v_term from public.officer_terms where id = p_officer_term_id and ended_at is null;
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
  'A person may always end their own term (resignation). Ending someone else''s needs officer.remove_owner for an owner, else officer.invite or officer.delegate — and only an owner ends the term of someone who manages officials (20261208100100). Grants end with the term. ROLE-02 is enforced by officer_terms_assert_owner.';


-- ══ 9. Invitations ═══════════════════════════════════════════════════════════

create or replace function app.create_official_invitation(
  p_community_id       uuid,
  p_title              text,
  p_permissions        text[],
  p_delegation_scope   text[] default null,
  p_invitee_name       text default null,
  p_invitee_phone_e164 text default null,
  p_invitee_email      extensions.citext default null
)
returns table (id uuid, token text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid       uuid := auth.uid();
  v_id        uuid := app.uuid_generate_v7();
  v_generated record;
  v_phone     text := app.normalise_phone(p_invitee_phone_e164);
  v_title     text := nullif(btrim(coalesce(p_title, '')), '');
  v_name      text := nullif(btrim(coalesce(p_invitee_name, '')), '');
  v_perms     text[] := app.normalise_permission_list(p_permissions);
  v_scope     text[] := app.normalise_permission_list(p_delegation_scope);
  v_bad       text;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;
  perform app.require_permission(p_community_id, 'officer.invite');
  if exists (select 1 from public.communities c where c.id = p_community_id and c.is_personal) then
    raise exception 'NOT_ALLOWED: a personal workspace has no officials' using errcode = 'P0001';
  end if;

  if v_title is null or char_length(v_title) not between 2 and 60 then
    raise exception 'TITLE_REQUIRED: give this person an office or title of 2 to 60 characters' using errcode = '22023';
  end if;
  if v_name is null or char_length(v_name) > 120 then
    raise exception 'NAME_REQUIRED: give the person''s full name' using errcode = '22023';
  end if;
  if p_invitee_phone_e164 is not null and btrim(p_invitee_phone_e164) <> '' and v_phone is null then
    raise exception 'INVALID_PHONE: % is not a recognisable phone number', p_invitee_phone_e164 using errcode = 'P0001';
  end if;
  if v_phone is null and p_invitee_email is null then
    raise exception 'UNREACHABLE: an invitation needs an email address or a phone number' using errcode = 'P0001';
  end if;

  select string_agg(x, ', ') into v_bad from unnest(v_perms) x
  where x not in (select a from app.permissions_assignable_by(p_community_id, v_uid) a);
  if v_bad is not null then
    raise exception 'OUTSIDE_DELEGATION_SCOPE: you cannot give: %', v_bad using errcode = '42501';
  end if;
  if cardinality(v_scope) > 0 then
    if not app.is_active_community_officer(p_community_id, v_uid, array['owner']) then
      raise exception 'OWNER_ONLY: only an owner decides what another official may hand on' using errcode = '42501';
    end if;
    if not ('officer.delegate' = any (v_perms)) then
      raise exception 'SCOPE_WITHOUT_DELEGATE: choose what someone may hand on only when they can manage officials'' access'
        using errcode = '22023';
    end if;
    select string_agg(x, ', ') into v_bad from unnest(v_scope) x
    where not exists (select 1 from public.permissions p where p.key = x and p.delegable and not p.owner_grant_only);
    if v_bad is not null then
      raise exception 'NOT_DELEGABLE_SCOPE: only an owner can give %', v_bad using errcode = '22023';
    end if;
  end if;

  select * into v_generated from app.generate_secret_token();

  insert into public.officer_invitations (
    id, community_id, role, title, scope, invitee_name, invitee_phone_e164, invitee_email,
    token_prefix, token_hash, invited_by, permissions, delegation_scope
  ) values (
    v_id, p_community_id, 'official', v_title, null, v_name, v_phone, p_invitee_email,
    v_generated.token_prefix, v_generated.token_hash, v_uid, v_perms,
    case when 'officer.delegate' = any (v_perms) then v_scope else null end
  );

  perform app.write_audit_log(
    p_community_id, 'officer', v_uid, 'officer_invitation.create', 'officer_invitation', v_id,
    null, jsonb_build_object('role', 'official', 'title', v_title, 'permissions', to_jsonb(v_perms),
                             'delegation_scope', to_jsonb(v_scope))
  );

  return query select v_id, v_generated.token;
end;
$$;
revoke all on function app.create_official_invitation(uuid, text, text[], text[], text, text, extensions.citext) from public, anon;
grant execute on function app.create_official_invitation(uuid, text, text[], text[], text, text, extensions.citext) to authenticated;

comment on function app.create_official_invitation(uuid, text, text[], text[], text, text, extensions.citext) is
  '20261208100100: officer.invite. Invites an official with a title and an explicit permission set, each of which the inviter may give right now (owner: any grantable; delegated administrator: their scope). Only an owner sets a delegation scope. Grants nothing until accepted. Returns the raw token once.';


-- Predefined-role invitations are retired; this now creates co-owner
-- invitations only (officer.remove_owner, as before). Officials are invited
-- with app.create_official_invitation.
create or replace function app.create_officer_invitation(
  p_community_id       uuid,
  p_role               public.officer_role,
  p_title              text default null,
  p_scope              jsonb default null,
  p_invitee_name       text default null,
  p_invitee_phone_e164 text default null,
  p_invitee_email      extensions.citext default null
)
returns table (id uuid, token text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id        uuid := app.uuid_generate_v7();
  v_generated record;
  v_phone     text := app.normalise_phone(p_invitee_phone_e164);
begin
  perform app.require_permission(p_community_id, 'officer.invite');

  if p_role is distinct from 'owner' then
    raise exception 'ROLE_INVITATIONS_RETIRED: invite an official with chosen permissions (app.create_official_invitation)'
      using errcode = 'P0001';
  end if;
  if not app.has_permission(p_community_id, 'officer.remove_owner') then
    raise exception 'FORBIDDEN: only an owner may invite another owner' using errcode = '42501';
  end if;

  if p_invitee_phone_e164 is not null and v_phone is null then
    raise exception 'INVALID_PHONE: % is not a recognisable phone number', p_invitee_phone_e164 using errcode = 'P0001';
  end if;
  if v_phone is null and p_invitee_email is null then
    raise exception 'UNREACHABLE: an officer invitation needs a phone number or an email address' using errcode = 'P0001';
  end if;
  if p_scope is not null then
    raise exception 'INVALID_SCOPE: only a collector invitation may carry a scope' using errcode = 'P0001';
  end if;

  select * into v_generated from app.generate_secret_token();

  insert into public.officer_invitations (
    id, community_id, role, title, scope, invitee_name, invitee_phone_e164, invitee_email,
    token_prefix, token_hash, invited_by
  ) values (
    v_id, p_community_id, p_role, p_title, null, p_invitee_name, v_phone, p_invitee_email,
    v_generated.token_prefix, v_generated.token_hash, auth.uid()
  );

  perform app.write_audit_log(
    p_community_id, 'officer', auth.uid(), 'officer_invitation.create', 'officer_invitation', v_id,
    null, jsonb_build_object('role', p_role)
  );

  return query select v_id, v_generated.token;
end;
$$;

comment on function app.create_officer_invitation is
  '20261208100100: co-owner invitations only (officer.invite + officer.remove_owner). Predefined admin/treasurer/collector/viewer invitations are retired; pending ones can still be accepted. Officials: app.create_official_invitation.';


create or replace function app.accept_officer_invitation(p_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invitation   public.officer_invitations%rowtype;
  v_user_id      uuid := auth.uid();
  v_actor_name   text;
  v_officer_term uuid;
  v_bad          text;
begin
  if v_user_id is null then
    raise exception 'UNAUTHENTICATED: sign in to accept an officer invitation' using errcode = '28000';
  end if;

  select * into v_invitation
  from public.officer_invitations
  where token_prefix = left(p_token, 12)
  limit 1;

  if v_invitation.id is null or v_invitation.token_hash <> encode(extensions.digest(p_token, 'sha256'), 'hex') then
    raise exception 'INVITE_NOT_FOUND: this invitation is not valid' using errcode = 'P0002';
  end if;

  -- Lock it: two tabs accepting at once grant once.
  select * into v_invitation from public.officer_invitations where id = v_invitation.id for update;

  if v_invitation.status = 'revoked' then
    raise exception 'INVITE_REVOKED: this invitation has been revoked' using errcode = 'P0001';
  end if;
  if v_invitation.status = 'declined' then
    raise exception 'INVITE_DECLINED: this invitation was already declined' using errcode = 'P0001';
  end if;
  if v_invitation.status = 'accepted' then
    raise exception 'INVITE_ALREADY_ACCEPTED: this invitation was already accepted' using errcode = 'P0001';
  end if;
  if v_invitation.expires_at <= now() then
    raise exception 'INVITE_EXPIRED: this invitation has expired' using errcode = 'P0001';
  end if;

  perform app.assert_is_invitee(v_invitation);

  if exists (
    select 1 from public.officer_terms
    where community_id = v_invitation.community_id and user_id = v_user_id and ended_at is null
  ) then
    raise exception 'ALREADY_AN_OFFICER: you already hold an active role in this community' using errcode = 'P0001';
  end if;

  -- 20261208100100: the access was checked when the invitation was made;
  -- check it again now. If the inviter can no longer give any part of it,
  -- nothing is granted and a new invitation is needed.
  if v_invitation.role = 'official' then
    select string_agg(x, ', ') into v_bad
    from unnest(coalesce(v_invitation.permissions, '{}'::text[])) x
    where x not in (select a from app.permissions_assignable_by(v_invitation.community_id, v_invitation.invited_by) a);
    if v_bad is null and cardinality(coalesce(v_invitation.delegation_scope, '{}'::text[])) > 0
       and not app.is_active_community_officer(v_invitation.community_id, v_invitation.invited_by, array['owner']) then
      v_bad := 'delegation scope';
    end if;
    if v_bad is not null then
      raise exception 'INVITE_NO_LONGER_VALID: the person who invited you can no longer give this access; ask for a new invitation'
        using errcode = 'P0001';
    end if;
  end if;

  select full_name into v_actor_name from public.users where id = v_user_id;
  v_officer_term := app.uuid_generate_v7();

  insert into public.officer_terms (
    id, community_id, user_id, role, title, scope, actor_name_snapshot, start_reason, created_by
  ) values (
    v_officer_term, v_invitation.community_id, v_user_id, v_invitation.role, v_invitation.title,
    v_invitation.scope, v_actor_name, 'invited', v_invitation.invited_by
  );

  if v_invitation.role = 'official' then
    insert into public.officer_permission_grants (community_id, officer_term_id, permission, granted_by)
    select v_invitation.community_id, v_officer_term, x, v_invitation.invited_by
    from unnest(coalesce(v_invitation.permissions, '{}'::text[])) x;
    insert into public.officer_delegation_scopes (community_id, officer_term_id, permission, granted_by)
    select v_invitation.community_id, v_officer_term, x, v_invitation.invited_by
    from unnest(coalesce(v_invitation.delegation_scope, '{}'::text[])) x
    where 'officer.delegate' = any (coalesce(v_invitation.permissions, '{}'::text[]));
  end if;

  update public.officer_invitations
  set status = 'accepted', accepted_at = now(), accepted_by = v_user_id
  where id = v_invitation.id;

  perform app.write_audit_log(
    v_invitation.community_id, 'officer', v_user_id, 'officer_invitation.accept', 'officer_term', v_officer_term,
    null, jsonb_build_object('role', v_invitation.role, 'invitation_id', v_invitation.id,
                             'permissions', to_jsonb(coalesce(v_invitation.permissions, '{}'::text[])))
  );

  return v_officer_term;
end;
$$;

comment on function app.accept_officer_invitation is
  'OFF-01. The invitee must be signed in and named by the invitation. For an official (20261208100100) the inviter''s authority over every permission is re-checked now; the grants are made only here, attributed to the inviter.';


-- ══ 10. The Team list ════════════════════════════════════════════════════════

create or replace function app.community_officials(p_community_id uuid)
returns table (
  officer_term_id          uuid,
  user_id                  uuid,
  full_name                text,
  email                    text,
  title                    text,
  role                     text,
  is_owner                 boolean,
  legacy_role              boolean,
  permissions              text[],
  delegation_scope         text[],
  is_second_approver       boolean,
  second_approver_eligible boolean,
  is_self                  boolean,
  started_at               timestamptz,
  can_manage               boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid       uuid := auth.uid();
  v_admin     boolean;
  v_delegate  boolean;
  v_owner     boolean;
begin
  if v_uid is null or not exists (
    select 1 from public.officer_terms ot
    where ot.community_id = p_community_id and ot.user_id = v_uid and ot.ended_at is null and ot.started_at <= now()) then
    raise exception 'FORBIDDEN: only an official of this community sees its team' using errcode = '42501';
  end if;
  v_delegate := app.has_permission(p_community_id, 'officer.delegate');
  v_admin    := v_delegate or app.has_permission(p_community_id, 'officer.invite');
  v_owner    := app.is_active_community_officer(p_community_id, v_uid, array['owner']);

  return query
  select ot.id, ot.user_id, coalesce(u.full_name, ot.actor_name_snapshot),
         case when v_admin or ot.user_id = v_uid then u.email::text end,
         ot.title, ot.role::text,
         ot.role = 'owner',
         ot.role not in ('owner', 'official'),
         case when v_admin or ot.user_id = v_uid then app.officer_term_permissions(ot.id) end,
         case when v_admin or ot.user_id = v_uid then
           (select coalesce(array_agg(s.permission order by s.permission), '{}'::text[])
            from public.officer_delegation_scopes s where s.officer_term_id = ot.id and s.revoked_at is null) end,
         exists (select 1 from public.community_withdrawal_approvers a
                 where a.community_id = p_community_id and a.user_id = ot.user_id and a.ended_at is null),
         app.second_approver_eligible(p_community_id, ot.user_id),
         ot.user_id = v_uid,
         ot.started_at,
         v_delegate and ot.role <> 'owner' and ot.user_id <> v_uid
           and (v_owner or not ('officer.delegate' = any (app.officer_term_permissions(ot.id)) or ot.role = 'admin'))
  from public.officer_terms ot
  left join public.users u on u.id = ot.user_id
  where ot.community_id = p_community_id and ot.ended_at is null and ot.started_at <= now()
  order by (ot.role = 'owner') desc, lower(coalesce(u.full_name, ot.actor_name_snapshot)), ot.started_at;
end;
$$;
revoke all on function app.community_officials(uuid) from public, anon;
grant execute on function app.community_officials(uuid) to authenticated;

comment on function app.community_officials(uuid) is
  '20261208100100: the community''s current officials (owners first): title, role, whether it is a legacy role, effective permissions and delegation scope (to holders of officer.invite or officer.delegate, and to each person for themself), second-approver status, and whether the caller may manage each. Any current official may call it.';


-- ══ 11. Second approver = holder of withdrawal.second_approve ════════════════

create or replace function app.withdrawal_approval_basis(p_w public.withdrawals, p_user uuid, p_at timestamptz)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  with requester_owner as (
    select exists (
      select 1 from public.officer_terms ot
      where ot.community_id = p_w.community_id and ot.user_id = p_w.requested_by and ot.role = 'owner'
        and ((ot.started_at <= p_w.requested_at and (ot.ended_at is null or ot.ended_at > p_w.requested_at))
          or (ot.started_at <= p_at and (ot.ended_at is null or ot.ended_at > p_at)))) as yes
  )
  select case
    when p_user is null or p_w.id is null or p_user = p_w.requested_by then null
    when not (select yes from requester_owner) then
      case when exists (
        select 1 from public.officer_terms ot
        where ot.community_id = p_w.community_id and ot.user_id = p_user and ot.role = 'owner'
          and ot.started_at <= p_at and (ot.ended_at is null or ot.ended_at > p_at)) then 'owner' end
    else
      case when exists (
             select 1 from public.community_withdrawal_approvers a
             where a.community_id = p_w.community_id and a.user_id = p_user
               and a.started_at <= p_at and (a.ended_at is null or a.ended_at > p_at))
           -- 20261208100100: was "holds an owner or admin term at p_at"; both
           -- roles hold withdrawal.second_approve, so every past answer is
           -- unchanged. An official qualifies only with an explicit grant.
           and app.user_holds_permission_at(p_w.community_id, p_user, 'withdrawal.second_approve', p_at)
           then 'second_approver' end
  end;
$$;
revoke execute on function app.withdrawal_approval_basis(public.withdrawals, uuid, timestamptz) from public, anon, authenticated;

comment on function app.withdrawal_approval_basis(public.withdrawals, uuid, timestamptz) is
  'Nobody approves their own withdrawal; a non-owner''s request needs a current owner; an owner''s request needs the designated second approver, holding withdrawal.second_approve at that time (20261208100100; owner and admin roles hold it).';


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

  if not app.second_approver_eligible(p_community_id, p_user_id) then
    raise exception 'WITHDRAWAL_APPROVER_NOT_ELIGIBLE: only a current official of this community who holds the second-approval permission, with an active account, can be designated'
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
  '20261207100100 / 20261208100100: owner only. Makes the FIRST designation of the community''s single withdrawal second approver (an active official holding withdrawal.second_approve who is not the caller), once a notification contact is designated. Ending or changing a designation is refused: that needs an approved replacement request. Audited; the notification contact is told.';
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
  if not app.second_approver_eligible(p_community_id, p_proposed_user_id) then
    raise exception 'WITHDRAWAL_APPROVER_NOT_ELIGIBLE: only a current official of this community who holds the second-approval permission, with an active account, can be designated'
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
  '20261207100100 / 20261208100100: a current owner (not the sitting approver) asks to replace the withdrawal second approver with an eligible official (holds withdrawal.second_approve), giving a reason. Nothing changes until a different authorised person approves. One pending request per community. Audited.';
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
  if not app.second_approver_eligible(v_req.community_id, v_req.proposed_user_id) then
    raise exception 'WITHDRAWAL_APPROVER_NOT_ELIGIBLE: the proposed approver no longer holds the second-approval permission with an active account'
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
  '20261207100100 / 20261208100100: a current owner, legacy admin, or official holding officer.delegate — never the requester, never the proposed approver — approves or rejects a second-approver replacement. Approve re-checks the sitting designation, the requester''s ownership, the proposed approver''s eligibility (withdrawal.second_approve) and the notification contact, then ends the old designation and starts the new one in one transaction. Audited; an approval notifies the contact.';
revoke all on function app.decide_withdrawal_approver_change(uuid, boolean, text) from public, anon;
grant execute on function app.decide_withdrawal_approver_change(uuid, boolean, text) to authenticated;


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
  v_decider  boolean;
  v_owner    boolean;
begin
  v_decider := v_uid is not null and app.may_decide_approver_change(p_community_id, v_uid);
  if not v_decider then
    raise exception 'FORBIDDEN: only a community owner, or an official who manages officials'' access, sees second-approver changes' using errcode = '42501';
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
revoke all on function app.withdrawal_approver_change_requests(uuid) from public, anon;
grant execute on function app.withdrawal_approver_change_requests(uuid) to authenticated;


create or replace function app.governance_contact(p_community_id uuid)
returns table (user_id uuid, full_name text, office text, since timestamptz, designated_by_name text, eligible boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not app.may_decide_approver_change(p_community_id, auth.uid()) then
    raise exception 'FORBIDDEN: only a community owner, or an official who manages officials'' access, sees the notification contact' using errcode = '42501';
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
revoke all on function app.governance_contact(uuid) from public, anon;
grant execute on function app.governance_contact(uuid) to authenticated;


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
    and app.second_approver_eligible(p_community_id, ot.user_id)
  order by ot.user_id, (ot.role = 'owner') desc, ot.started_at;
end;
$$;
revoke all on function app.withdrawal_approver_candidates(uuid) from public;
grant execute on function app.withdrawal_approver_candidates(uuid) to authenticated;
comment on function app.withdrawal_approver_candidates(uuid) is
  '20261208100100: owner only. The people who may be designated second approver now: current officials with an active account holding withdrawal.second_approve, other than the caller.';


create or replace function app.withdrawal_approver_history(p_community_id uuid)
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
         a.ended_at is null and app.second_approver_eligible(a.community_id, a.user_id),
         t.role,
         app.officer_office_label(a.community_id, a.user_id)
  from public.community_withdrawal_approvers a
  join public.users u on u.id = a.user_id
  join public.users d on d.id = a.designated_by
  left join public.users e on e.id = a.ended_by
  left join lateral (
    select ot.role::text as role from public.officer_terms ot
    where ot.community_id = a.community_id and ot.user_id = a.user_id
      and ot.ended_at is null and ot.started_at <= now()
    order by (ot.role = 'owner') desc limit 1) t on true
  where a.community_id = p_community_id
  order by a.ended_at is null desc, a.started_at desc;
end;
$$;
revoke all on function app.withdrawal_approver_history(uuid) from public, anon;
grant execute on function app.withdrawal_approver_history(uuid) to authenticated;


create or replace function app.withdrawal_approvers(p_community_id uuid)
returns table (user_id uuid, full_name text, started_at timestamptz, designated_by_name text, eligible boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not app.has_permission(p_community_id, 'balance.view') then
    raise exception 'FORBIDDEN: missing permission balance.view' using errcode = '42501';
  end if;
  return query
  select a.user_id, u.full_name, a.started_at, d.full_name,
         app.second_approver_eligible(a.community_id, a.user_id)
  from public.community_withdrawal_approvers a
  join public.users u on u.id = a.user_id
  join public.users d on d.id = a.designated_by
  where a.community_id = p_community_id and a.ended_at is null
  order by a.started_at;
end;
$$;
revoke all on function app.withdrawal_approvers(uuid) from public;
grant execute on function app.withdrawal_approvers(uuid) to authenticated;


-- ══ 12. Public page: a permission, not a role ════════════════════════════════

create or replace function app.set_community_public_page(p_community_id uuid, p_published boolean)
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
  -- An unknown community and one the caller may not manage look the same.
  -- 20261208100100: community.manage_public_page (owner role, or granted).
  if v_community.id is null or not app.has_permission(p_community_id, 'community.manage_public_page') then
    raise exception 'FORBIDDEN: you cannot publish this community''s public page' using errcode = '42501';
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
revoke all on function app.set_community_public_page(uuid, boolean) from public, anon;
grant execute on function app.set_community_public_page(uuid, boolean) to authenticated;
