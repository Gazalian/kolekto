-- ─────────────────────────────────────────────────────────────────────────────
-- Fundraiser creation rules (session 87, 2026-12-06)
--
-- Product rule: on a fundraiser the DONOR always bears the applicable fees,
-- the organiser never configures extra contributor questions, and contributor
-- references are never switched on. The creation wizard no longer offers any
-- of the three; this migration makes the database refuse them too, so no
-- server action, retry or hand-built request can put them back.
--
-- WHY TRIGGERS, NOT EDITS TO THE WRITE FUNCTIONS
--
-- Four functions can produce each state (app.create_collection copies the
-- community's default fee mode; app.set_collection_fee_mode,
-- app.update_collection, app.set_collection_fields,
-- app.set_collection_code_settings, and every publish path). Re-declaring all
-- of them to add one rule each would copy hundreds of lines of unrelated logic
-- into this file. A row trigger states the rule once, wherever the write comes
-- from. The fee engine is untouched: payment-attempt creation already refuses
-- a breakdown whose bearer differs from collections.fee_mode
-- (FEE_BEARER_MISMATCH), so the stored fee_mode IS the enforcement point.
--
-- WHAT HAPPENS TO EXISTING ROWS (no data is rewritten by this migration)
--
--   · A fundraiser DRAFT that absorbs fees is brought into line the next time
--     it is saved or when it is published. A draft takes no payment, so no
--     payment attempt, fee or balance can be affected.
--   · A PUBLISHED fundraiser that absorbs fees keeps doing so. Changing it
--     would change what donors on a live page pay; that is the organiser's (or
--     product's) decision, not a migration's. It can be moved to
--     contributor_pays and can never be moved back.
--   · A fundraiser draft that already has questions cannot be published until
--     they are removed (Settings offers the removal). Nothing is deleted here.
--   · A fundraiser that already has references switched on keeps them; they
--     can be switched off, never on.
--   · Imported (non-draft) rows are not touched on insert.
--
-- Other categories are unaffected: every branch below starts with the
-- category check.
--
-- ROLLBACK (no data to restore — nothing here rewrites a row):
--   drop trigger if exists collections_fundraiser_rules on public.collections;
--   drop trigger if exists collection_fields_fundraiser_rules on public.collection_fields;
--   drop function if exists app.enforce_fundraiser_collection_rules();
--   drop function if exists app.enforce_fundraiser_field_rules();
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function app.enforce_fundraiser_collection_rules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from_draft boolean := tg_op = 'UPDATE' and old.status = 'draft';
begin
  if new.category is distinct from 'fundraiser'::public.collection_category then
    return new;
  end if;

  -- ── 1. Fees: always the donor's ─────────────────────────────────────────
  if new.fee_mode is distinct from 'contributor_pays'::public.fee_mode then
    if tg_op = 'UPDATE' and new.fee_mode is distinct from old.fee_mode then
      -- Somebody asked for absorbing explicitly.
      raise exception 'FUNDRAISER_FEES_FIXED: on a fundraiser the donor always pays the fees'
        using errcode = 'P0001';
    end if;
    if new.status = 'draft' or v_from_draft then
      -- Created as a draft (create_collection copied the community default),
      -- saved as a draft, or published from one: no payment exists yet.
      new.fee_mode := 'contributor_pays';
    elsif tg_op = 'UPDATE' and new.category is distinct from old.category then
      raise exception 'FUNDRAISER_FEES_FIXED: on a fundraiser the donor always pays the fees'
        using errcode = 'P0001';
    end if;
  end if;

  -- ── 2. Contributor references: never switched on ────────────────────────
  if new.codes_enabled then
    if tg_op = 'INSERT' and new.status = 'draft' then
      new.codes_enabled := false;
    elsif tg_op = 'UPDATE'
          and (not old.codes_enabled or new.category is distinct from old.category) then
      raise exception 'FUNDRAISER_NO_REFERENCES: a fundraiser does not issue contributor references'
        using errcode = 'P0001';
    end if;
  end if;

  -- ── 3. Questions: a fundraiser is not published with any ────────────────
  if v_from_draft and new.status is distinct from 'draft'::public.collection_status
     and exists (select 1 from public.collection_fields f where f.collection_id = new.id) then
    raise exception 'FUNDRAISER_QUESTIONS: a fundraiser asks no extra questions. Remove them in Settings, then publish'
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

comment on function app.enforce_fundraiser_collection_rules() is
  'Fundraisers: the donor always bears fees (drafts are brought into line; a published row can move to contributor_pays, never away), references are never switched on, and a draft with questions is not published. Other categories pass through untouched.';

revoke all on function app.enforce_fundraiser_collection_rules() from public, anon, authenticated;

drop trigger if exists collections_fundraiser_rules on public.collections;
create trigger collections_fundraiser_rules
  before insert or update on public.collections
  for each row execute function app.enforce_fundraiser_collection_rules();


create or replace function app.enforce_fundraiser_field_rules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Drafts only: questions are only ever written while a collection is a
  -- draft (app.set_collection_fields), and an importer writing history for a
  -- closed campaign must still be able to.
  if exists (
    select 1 from public.collections c
    where c.id = new.collection_id
      and c.category = 'fundraiser'
      and c.status = 'draft'
  ) then
    raise exception 'FUNDRAISER_QUESTIONS: a fundraiser asks no extra questions'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

comment on function app.enforce_fundraiser_field_rules() is
  'A fundraiser draft cannot be given contributor questions. Removing existing ones is allowed.';

revoke all on function app.enforce_fundraiser_field_rules() from public, anon, authenticated;

drop trigger if exists collection_fields_fundraiser_rules on public.collection_fields;
create trigger collection_fields_fundraiser_rules
  before insert on public.collection_fields
  for each row execute function app.enforce_fundraiser_field_rules();
