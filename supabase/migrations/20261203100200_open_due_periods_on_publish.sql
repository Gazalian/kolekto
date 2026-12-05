-- ─────────────────────────────────────────────────────────────────────────────
-- 20261203100200 — a recurring plan's due periods open when it is published
--
-- Found in the itest browser run (2026-12-01): a plan published with a start
-- date in the past showed "No period yet" for up to a minute, until the
-- worker's next app.open_due_collection_cycles pass opened its periods. The
-- officer had just been told the periods open on their start dates, which
-- had already passed.
--
-- app.open_due_collection_periods(collection) does what that job does, for
-- one collection: opens every period whose Lagos start date has arrived (at
-- most 24), never one ahead of its date, through app.open_recurring_cycle
-- (same obligations, same audit, actor = the officer). The web calls it right
-- after a successful publish; if it fails, the publish still stands and the
-- job catches up as before. It confers no new power: anyone who may publish
-- or open a period early may already cause exactly these periods to open.
--
-- Additive: one new function, nothing existing changes.
-- Rollback: drop function app.open_due_collection_periods(uuid);
-- delete from supabase_migrations.schema_migrations where version = '20261203100200'.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function app.open_due_collection_periods(p_collection_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c      public.collections%rowtype;
  v_today  date := (now() at time zone 'Africa/Lagos')::date;
  v_next   record;
  v_count  integer := 0;
begin
  select * into v_c from public.collections where id = p_collection_id for update;
  if v_c.id is null then
    raise exception 'NOT_FOUND: collection % does not exist', p_collection_id using errcode = 'P0002';
  end if;
  if not (app.has_permission(v_c.community_id, 'collection.publish')
          or app.has_permission(v_c.community_id, 'obligation.assign')) then
    raise exception 'FORBIDDEN: you cannot open periods for this collection' using errcode = '42501';
  end if;

  -- Same scope as the job: active recurring collections only.
  if v_c.status <> 'active' or v_c.schedule <> 'recurring'
     or not exists (select 1 from public.collection_recurrences r where r.collection_id = p_collection_id) then
    return 0;
  end if;

  loop
    exit when v_count >= 24;
    select * into v_next from app.recurring_next_period(p_collection_id);
    exit when v_next.period_start is null or v_next.plan_ended or v_next.period_start > v_today;
    perform app.open_recurring_cycle(p_collection_id, auth.uid());
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

comment on function app.open_due_collection_periods(uuid) is
  '20261203100200: collection.publish or obligation.assign. Opens this recurring collection''s periods whose Lagos start date has arrived (as app.open_due_collection_cycles does for every collection), at most 24, never ahead of their date. Called after publish so a plan that started in the past is caught up at once. Returns how many opened.';

revoke all on function app.open_due_collection_periods(uuid) from public, anon;
grant execute on function app.open_due_collection_periods(uuid) to authenticated;
