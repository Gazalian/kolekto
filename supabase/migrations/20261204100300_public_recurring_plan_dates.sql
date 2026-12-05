-- 20261204100300_public_recurring_plan_dates.sql
--
-- The public page of a recurring collection said "9 days after each period
-- starts", which tells a contributor nothing they can put in a diary. It
-- could not do better: app.get_public_collection returned the frequency and
-- the due offset but not when the plan starts or ends, so no real date could
-- be worked out.
--
-- Change: app.get_public_collection also returns, from
-- public.collection_recurrences, starts_on, ends_on and period_count (all
-- null on a collection that does not repeat), and from
-- public.collection_cycles the earliest due date of an opened period that is
-- today or later (Lagos) and the start of the latest opened period. Opened
-- periods keep their own due date when the plan is edited (20261202100000),
-- so the page reads the next due date from an open period when there is one,
-- and works out a later one from the plan only for periods not opened yet
-- (packages/domain recurring-periods.ts, as the wizard and the period rows
-- do). A due date lies inside its own period, so an opened period's due date
-- always comes before an unopened one's.
--
-- Unchanged: which collections resolve (status, visibility, community
-- status), every other column, security definer, search_path, and the
-- grants (anon, authenticated; revoked from public). The plan's dates and
-- its periods' due dates are part of what an organiser publishes; no member
-- or money data is added.
--
-- The return type changes, so the function is dropped and recreated in this
-- transaction (as 20261130100000 did).
--
-- Rollback: re-run section 5 of 20261130100000_collection_publish_readiness_
-- and_opening.sql (drop function app.get_public_collection(text, text); then
-- its create/comment/revoke/grant verbatim), then drop function
-- app.recurring_opened_period_dates(uuid). The web readers treat the five
-- columns and the preview's dates as optional, so the pages fall back to the
-- plan's wording.

-- The opened-period dates, in ONE place: the public page reads them through
-- app.get_public_collection (definer), and the organiser's preview calls this
-- directly as itself, so collection_cycles' RLS (community.view_dashboard)
-- decides what it may see. Security invoker: it grants nothing.
create or replace function app.recurring_opened_period_dates(p_collection_id uuid)
returns table (next_open_due_on date, last_opened_on date)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    -- The earliest opened period's own due date that is today or later in Lagos.
    (select min(cy.due_on) from public.collection_cycles cy
      where cy.collection_id = p_collection_id and cy.due_on >= (now() at time zone 'Africa/Lagos')::date),
    -- The start of the latest opened period: later periods come from the plan.
    (select max(cy.period_start) from public.collection_cycles cy where cy.collection_id = p_collection_id);
$$;
revoke all on function app.recurring_opened_period_dates(uuid) from public;
grant execute on function app.recurring_opened_period_dates(uuid) to authenticated;

comment on function app.recurring_opened_period_dates(uuid) is
  '20261204100300: a recurring collection''s next opened-period due date (today or later, Lagos) and the start of its latest opened period. Security invoker: callers see only cycles their RLS allows. Used by app.get_public_collection and the organiser preview, so both name the same date.';

drop function app.get_public_collection(text, text);

create function app.get_public_collection(p_community_slug text, p_collection_slug text)
returns table (
  collection_id            uuid,
  collection_name          text,
  description              text,
  cover_image_url          text,
  category                 public.collection_category,
  participation_mode       public.participation_mode,
  audience_mode            public.collection_audience_mode,
  amount_model             public.amount_model,
  schedule                 public.collection_schedule,
  payment_plan             public.payment_plan,
  fixed_amount_kobo        bigint,
  min_amount_kobo          bigint,
  max_amount_kobo          bigint,
  target_amount_kobo       bigint,
  suggested_amounts_kobo   bigint[],
  deadline_at              timestamptz,
  event_starts_at          timestamptz,
  event_ends_at            timestamptz,
  venue                    text,
  collect_attendee_details boolean,
  story_what               text,
  story_why                text,
  story_impact             text,
  status                   public.collection_status,
  display_options          jsonb,
  fee_mode                 public.fee_mode,
  thank_you_message        text,
  community_name           text,
  community_logo_url       text,
  community_verified       public.verification_status,
  recurrence_frequency     public.recurrence_frequency,
  recurrence_interval      integer,
  recurrence_due_after_days integer,
  starts_at                timestamptz,
  recurrence_starts_on     date,
  recurrence_ends_on       date,
  recurrence_period_count  integer,
  recurrence_next_open_due_on date,
  recurrence_last_opened_on   date
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    c.id, c.name, c.description, c.cover_image_url, c.category,
    c.participation_mode, c.audience_mode, c.amount_model, c.schedule, c.payment_plan,
    c.fixed_amount_kobo, c.min_amount_kobo, c.max_amount_kobo, c.target_amount_kobo,
    c.suggested_amounts_kobo,
    c.deadline_at, c.event_starts_at, c.event_ends_at, c.venue, c.collect_attendee_details,
    c.story_what, c.story_why, c.story_impact,
    c.status, c.display_options, c.fee_mode, c.thank_you_message,
    com.name, com.logo_url, com.verification_status,
    r.frequency, r.interval_count, r.due_after_days,
    c.starts_at,
    r.starts_on, r.ends_on, r.period_count::integer,
    -- Opened periods keep their own due date (20261202100000), so the next
    -- due date of an OPEN period is read from it, never re-derived from a
    -- plan that may have been edited since.
    od.next_open_due_on, od.last_opened_on
  from public.collections c
  join public.communities com on com.id = c.community_id
  left join public.collection_recurrences r on r.collection_id = c.id
  cross join lateral app.recurring_opened_period_dates(c.id) od
  where com.slug = p_community_slug
    and c.slug   = p_collection_slug
    -- CON-08: closed, paused and suspended pages still resolve, so a contributor
    -- sees a clear state instead of a 404. A scheduled one resolves too, so it
    -- can say when it opens. Drafts never resolve.
    and c.status in ('scheduled', 'active', 'paused', 'closed')
    and c.visibility in ('public', 'unlisted')
    and com.status = 'active';
$$;

comment on function app.get_public_collection(text, text) is
  'SEC-12: the whitelisted public view of a published collection. Drafts never resolve. A scheduled collection '
  'resolves with starts_at so the page can say when it opens; payment stays refused until then '
  '(app.create_payment_attempt). Includes how often a recurring collection repeats (M7.6 part V), and since '
  '20261204100300 when its plan starts and ends, so the page can name real due dates.';

revoke all     on function app.get_public_collection(text, text) from public;
grant  execute on function app.get_public_collection(text, text) to anon, authenticated;
