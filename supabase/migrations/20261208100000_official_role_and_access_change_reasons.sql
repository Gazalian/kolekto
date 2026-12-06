-- ─────────────────────────────────────────────────────────────────────────────
-- 20261208100000 — Enum values for permission-based community officials
--
-- Owner brief 2026-12-06 ("community settings, officer access control and
-- withdrawal approval fixes", Parts 4–8): a person's office/title is separate
-- from what they may do. New officials are invited with an explicit list of
-- permissions instead of a predefined role.
--
--   · officer_role 'official' — an officer whose role carries NO permissions
--     of its own. Everything they may do comes from explicit, audited grants
--     in public.officer_permission_grants (20261123100100). 20261208100100
--     gives 'official' no role_permissions rows, and that is the point.
--   · officer_term_end_reason / officer_term_start_reason 'access_changed' —
--     an owner moved a legacy-role officer (admin, treasurer, collector,
--     viewer) onto explicit permissions. The old term is ended and a new
--     'official' term starts in the same transaction, so history still says
--     what the person could do, and when (OFF-03, HND-04).
--
-- ALTER TYPE ... ADD VALUE is kept alone in this file: a value added in a
-- transaction cannot be used in that same transaction, and Supabase applies
-- each migration file as one transaction (same reason as 20260918130100).
--
-- Financial effect: none. No row is written.
--
-- ROLLBACK: PostgreSQL cannot drop an enum value. If 20261208100100 is rolled
-- back, these values stay unused and harmless; nothing reads them until then.
-- ─────────────────────────────────────────────────────────────────────────────

alter type public.officer_role add value if not exists 'official';
alter type public.officer_term_end_reason add value if not exists 'access_changed';
alter type public.officer_term_start_reason add value if not exists 'access_changed';
