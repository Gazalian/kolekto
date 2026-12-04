-- ─────────────────────────────────────────────────────────────────────────────
-- 02 — The grant matrix
--
-- The single highest-value test in this repository.
--
-- Every one of the three CRITICAL findings in the 2026-09-17 audit of the
-- previous system was a grant that nobody had looked at:
--   · anon holding INSERT/UPDATE/DELETE/TRUNCATE on two financial tables
--   · anon holding full DML on seven SECURITY DEFINER views
--   · anon holding EXECUTE on three functions that drove the payment state
--     machine
--
-- None of them required a subtle exploit. Each needed only the publishable
-- anon key, which ships in the JavaScript bundle of every page.
--
-- This test asserts the allowlist in `20260917121100_grants.sql` exactly. Add a
-- table, add it here, or the build fails — which is the point.
-- ─────────────────────────────────────────────────────────────────────────────

begin;
set local search_path to extensions, public, app, pg_catalog;
select plan(7);

-- ── anon holds nothing at all ────────────────────────────────────────────────

select is_empty(
  $$
    select table_name || ':' || privilege_type
    from information_schema.role_table_grants
    where table_schema = 'public' and grantee = 'anon'
    order by 1
  $$,
  'anon has NO privilege on any table in public (SEC-12: the public surface is a function, not a table)'
);

select is_empty(
  $$
    select p.proname
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and has_function_privilege('anon', p.oid, 'EXECUTE')
    order by 1
  $$,
  'anon can execute NO function in public'
);

-- anon may execute exactly the whitelisted public functions in `app`, and
-- nothing else. Naming them means adding one more is a visible decision.
-- Phase 2 (20260918140200) adds redeem_invite_link: MEM-05's one anonymous
-- write path, for a member who joins with no Kolekto account. Phase 3
-- (20260919120100) adds get_public_collection_fields, the third read the
-- published collection page needs — the questions the form asks.
select bag_eq(
  $$
    select p.proname::text
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app'
      and has_function_privilege('anon', p.oid, 'EXECUTE')
  $$,
  $$ values ('get_public_collection'), ('get_public_collection_tiers'),
            ('get_public_collection_fields'), ('redeem_invite_link'),
            ('get_public_invite'), ('get_public_collection_items'),
            -- M7: contributor self-identification. Read-only, scoped to one
            -- collection's audience; cannot list anybody.
            -- app.resolve_collection_audience, which CAN, stays ungranted.
            -- 2026-11-23 (20261123130000, owner decision D4): anon loses
            -- find_collection_member (search by name, email or phone). A
            -- member is reached only by an exact membership ID, through the
            -- pass functions below (proved in 77_member_id_lookup.sql).
            ('get_collection_member_context'),
            ('membership_pass_summary'), ('confirm_membership_pass'),
            -- 2026-11-22 (20261122140000, owner decision D-J): the public
            -- community page. Read-only whitelisted fields of a PUBLISHED
            -- community, and only its visibility = 'public' collections; no
            -- members, officers, balances or link-only / members-only
            -- collections (proved in 74_public_community_and_avatar.sql).
            ('get_public_community'), ('get_public_community_collections'),
            -- 2026-11-23 (20261123100100, owner decisions Q9/Q10/Q14): a
            -- contributor (no account) checks a membership ID for one
            -- collection. Rate-limited, one generic answer, never returns a
            -- name, code or contact; the grant check re-verifies everything
            -- live (proved in 76_membership_access.sql).
            ('validate_membership_id'), ('resolve_membership_access_grant'),
            -- 2026-12-01 (20261201100000): what a published collection page
            -- shows — a fundraiser's pictures, the stock still left, a
            -- fundraiser's raised total (each figure null where the host hid
            -- it) and its donation list (names only where the giver chose to
            -- be named). Same publication gate as get_public_collection;
            -- proved in 81_fundraiser_gallery_progress_anonymity.sql.
            ('get_public_collection_images'), ('get_public_collection_stock'),
            ('get_public_collection_progress'), ('get_public_collection_activity'),
            -- 2026-12-02 (20261202100000): the identified member's own open
            -- periods on a recurring collection. Same gate and exposure as
            -- get_collection_member_context (proved in 82_recurring_period_tracking.sql).
            ('get_member_payable_periods') $$,
  'anon can execute exactly the whitelisted public-collection-page functions plus redeem_invite_link (MEM-05)'
);

-- ── authenticated holds SELECT, and only SELECT ──────────────────────────────

select is_empty(
  $$
    select table_name || ':' || privilege_type
    from information_schema.role_table_grants
    where table_schema = 'public'
      and grantee = 'authenticated'
      and privilege_type <> 'SELECT'
    order by 1
  $$,
  'authenticated has no INSERT, UPDATE, DELETE or TRUNCATE anywhere in public — every write goes through a server function (SEC-14, ADR 0008)'
);

-- The allowlist, spelled out. A new table is unreachable until someone adds it
-- here on purpose.
select bag_eq(
  $$
    select table_name::text
    from information_schema.role_table_grants
    where table_schema = 'public'
      and grantee = 'authenticated'
      and privilege_type = 'SELECT'
  $$,
  $$ values
      ('users'), ('communities'), ('community_slug_history'), ('community_labels'),
      ('permissions'), ('role_permissions'), ('leadership_terms'), ('officer_terms'),
      ('members'), ('member_attribute_definitions'), ('member_attribute_values'),
      ('member_groups'), ('member_group_memberships'), ('member_contacts'),
      ('community_member_code_settings'),
      ('invite_links'), ('officer_invitations'),
      ('collections'), ('collection_tiers'), ('collection_fields'),
      ('collection_code_settings'), ('collection_audience_groups'),
      ('collection_items'), ('collection_recurrences'), ('collection_cycles'),
      ('obligations'), ('audit_logs'),
      -- M7.5: who has been admitted at a collection's door. Readable by
      -- whoever may work that door; written only through app functions.
      ('event_check_ins'),
      -- M7.6: "BIO26-0042" and the counter behind it. The references are
      -- readable by whoever may see the roll they belong to; the counter is
      -- readable so a settings screen can say where the numbering has got
      -- to. Both are written only through app functions, and a reference is
      -- immutable once issued.
      ('contributor_references'), ('collection_code_sequences'),
      -- M8.1: the fee schedule and the chart of accounts are reference data,
      -- readable by any signed-in caller for the same reason `permissions` is —
      -- an organiser is shown the rates before they publish, and a screen that
      -- cannot name the schedule it is quoting is quoting nothing. Written only
      -- by migrations.
      ('fee_schedules'), ('fee_schedule_category_rates'),
      ('withdrawal_fee_schedules'), ('withdrawal_fee_brackets'),
      ('ledger_account_codes'),
      -- M8.1: the ledger. Readable by whoever holds `balance.view` — owner,
      -- admin, treasurer, viewer — and by nobody else; a collector never sees
      -- money. RLS decides the rows, this grant decides the table is reachable
      -- at all, and no client role holds INSERT, UPDATE or DELETE on any of
      -- them. `financial_events` is deliberately NOT here: its raw payloads
      -- carry contributor PII (ADR 0009).
      ('ledger_accounts'), ('ledger_journals'), ('ledger_entries'),
      -- The balance views. They run with the CALLER's rights
      -- (`security_invoker`), so the RLS on the ledger still decides the rows —
      -- unlike the seven SECURITY DEFINER views in the previous system, which
      -- were granted to anon and bypassed RLS on contributions and deposits by
      -- design. A balance is read through these; it is never stored.
      ('v_ledger_account_balances'), ('v_collection_position'), ('v_ledger_imbalances'),
      -- M13.1: notification tables. Readable by the authenticated role under RLS;
      -- officers see their community's events and deliveries, members see their
      -- own inbox, and preferences are per-member.
      ('notification_events'), ('notification_deliveries'), ('notification_preferences'),
      -- M8.3: payment records. Readable by officers holding transaction.view on
      -- the collection (RLS decides the rows); written only by the app.*
      -- payment functions over the server's own connection. payment_limits is
      -- reference data like fee_schedules. `provider_transactions` is
      -- deliberately NOT here: its raw payloads carry contributor PII.
      ('payment_limits'), ('contribution_intents'), ('payment_attempts'),
      ('payment_attempt_lines'), ('stock_reservations'),
      ('contributions'), ('contribution_lines'),
      -- 2026-12-01 (20261201100000): a fundraiser's pictures. Readable by
      -- officers holding community.view_dashboard (RLS decides the rows);
      -- written only through app.set_collection_gallery.
      ('collection_images')
  $$,
  'authenticated can SELECT exactly the allowlisted tables and no others'
);

-- ── Append-only really is append-only ────────────────────────────────────────

select ok(
  not has_table_privilege('authenticated', 'public.audit_logs', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.audit_logs', 'DELETE')
  and not has_table_privilege('anon', 'public.audit_logs', 'SELECT'),
  'audit_logs is append-only for client roles and invisible to anon (AUD-01, DAT-02)'
);

-- ── No SECURITY DEFINER function is callable by PUBLIC ───────────────────────
-- Postgres grants EXECUTE to PUBLIC on every new function by default. That
-- default is how `record_payment_capture` became an anonymous write path into
-- the payment ledger of a live fintech.
select is_empty(
  $$
    select n.nspname || '.' || p.proname
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app', 'private')
      and p.prosecdef
      and has_function_privilege('public', p.oid, 'EXECUTE')
    order by 1
  $$,
  'no SECURITY DEFINER function is executable by PUBLIC'
);

select * from finish();
rollback;
