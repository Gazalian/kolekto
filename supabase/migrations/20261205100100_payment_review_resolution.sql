-- ─────────────────────────────────────────────────────────────────────────────
-- 20261205100100 — Operator review of payments that need a person
--
-- WHY. A payment parked as `needs_review` (T1/T2: amount/currency/provider/
-- reference mismatch, reversal, unrecognised provider status, already paid,
-- obligation changed, stock exhausted), and a closed attempt the late-success
-- re-check could not settle (20261205100000), were visible to organisers as
-- "Being checked" but nobody could act on them: no case view, no record of a
-- decision, no audit. needs_review was terminal by design (D-31: refunds and
-- disputes are deferred), so the only "resolution" was out of band.
--
-- WHAT. A controlled, auditable resolution workflow for KOLEKTO OPERATORS —
-- the server connection that already runs every payment function
-- (app.assert_payment_operator_session). No client role, and so no organiser,
-- can call any of it:
--   1. public.payment_review_resolutions — append-only. One row per decision:
--      outcome, the provider evidence it rests on, a note and the operator's
--      Kolekto account (also the audit actor). The latest row decides whether
--      a case is still open.
--   2. app.payment_review_queue(limit) — the open cases.
--   3. app.payment_review_case(reference) — everything about one case: the
--      attempt and its amounts, contributor, collection, period, obligation,
--      every provider statement, the other attempts for the same obligation,
--      the contribution if any, the attempt's audit trail, exceptions and
--      earlier decisions.
--   4. app.resolve_payment_review(reference, outcome, note, operator user id,
--      evidence transaction id, evidence status) — records a decision. Every
--      outcome but `investigating` must rest on a provider statement already
--      recorded through app.record_provider_transaction (the operator tool
--      verifies with the provider and records it first — the same T1 a
--      webhook uses); `not_found` is accepted only for an attempt that never
--      became money-known. Outcomes:
--        investigating          — a note; the case stays open
--        confirmed_unsuccessful — the provider now holds no money for it
--                                 (failed, abandoned, reversed, not found)
--        refund_required        — the provider holds the money but it cannot be
--                                 applied (already paid, mismatch, stock,
--                                 obligation changed): closed here, handed to
--                                 the separate refund/support process (D-31)
--        settled                — either the attempt is already completed by
--                                 the normal T1/T2 path (a closed attempt the
--                                 tool found paid), or a needs_review attempt
--                                 parked ONLY because the provider's status
--                                 was unrecognised now has a recorded success
--                                 for exactly its amount, currency, provider
--                                 and reference: it is moved back to captured
--                                 and app.complete_payment_capture (T2) runs —
--                                 the one settlement path, with all its checks.
--      There is no outcome that marks a payment paid without provider
--      evidence, and no way to apply a mismatched amount.
--   5. app.guard_payment_attempt_update: ONE added transition, needs_review →
--      captured, allowed only when (a) review_reason is
--      provider_status_unrecognised and (b) app.resolve_payment_review set
--      the transaction-local flag for this attempt. Every other transition is
--      unchanged.
--
-- Audit: each decision writes `payment.review_resolved` (actor_type staff)
-- to the audit log; it is not a notified action. A settlement's T2 writes
-- `payment.captured` as usual, so the contributor gets the normal receipt.
--
-- Worker/operator grant (operator step): EXECUTE on the four functions to the
-- operator connection only. Never to anon/authenticated.
--
-- Rollback (the resolution rows are the only data created):
--   re-run the guard from 20261111100000 / its latest definition without the
--   needs_review branch (copy below, minus the marked lines);
--   drop function app.resolve_payment_review(text, text, text, uuid, text, text);
--   drop function app.payment_review_case(text);
--   drop function app.payment_review_queue(integer);
--   drop table public.payment_review_resolutions;
--   An attempt settled through review stays completed (its contribution and
--   journals are normal T2 output and must not be deleted).
-- ─────────────────────────────────────────────────────────────────────────────


-- ── 1. Decisions ────────────────────────────────────────────────────────────

create table public.payment_review_resolutions (
  id                       uuid primary key default app.uuid_generate_v7(),
  attempt_id               uuid not null references public.payment_attempts (id) on delete restrict,
  community_id             uuid not null references public.communities (id) on delete restrict,
  outcome                  text not null,
  attempt_status_before    public.payment_attempt_status not null,
  attempt_status_after     public.payment_attempt_status not null,
  review_reason            text,
  evidence_transaction_id  uuid references public.provider_transactions (id) on delete restrict,
  evidence_status          text,
  contribution_id          uuid references public.contributions (id) on delete restrict,
  note                     text not null,
  operator_user_id         uuid not null references public.users (id) on delete restrict,
  created_at               timestamptz not null default now(),
  constraint payment_review_resolutions_outcome check
    (outcome in ('investigating', 'confirmed_unsuccessful', 'refund_required', 'settled')),
  constraint payment_review_resolutions_evidence_status check
    (evidence_status is null or evidence_status in ('succeeded', 'failed', 'abandoned', 'reversed', 'pending', 'unrecognised', 'not_found')),
  constraint payment_review_resolutions_note_length check (char_length(btrim(note)) between 1 and 2000),
  constraint payment_review_resolutions_evidence_needed check
    (outcome = 'investigating' or evidence_status is not null)
);

create index payment_review_resolutions_attempt_idx on public.payment_review_resolutions (attempt_id, created_at desc, id desc);

comment on table public.payment_review_resolutions is
  '20261205100100: Kolekto operators'' decisions on payments under review (needs_review, or a closed attempt the late re-check could not settle). Append-only; the latest row per attempt decides whether the case is open. Written only by app.resolve_payment_review; never readable by clients.';

alter table public.payment_review_resolutions enable row level security;
alter table public.payment_review_resolutions force row level security;
revoke all on public.payment_review_resolutions from public, anon, authenticated;

create trigger payment_review_resolutions_no_update
  before update on public.payment_review_resolutions
  for each row execute function app.block_payment_review_record_mutation();
create trigger payment_review_resolutions_no_delete
  before delete on public.payment_review_resolutions
  for each row execute function app.block_payment_review_record_mutation();


-- ── 2. The guard: one narrow added transition ───────────────────────────────

create or replace function app.guard_payment_attempt_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_allowed boolean;
begin
  if (new.id, new.intent_id, new.community_id, new.collection_id, new.reference, new.provider,
      new.currency, new.amount_kobo, new.contribution_kobo, new.platform_fee_kobo,
      new.gateway_fee_kobo, new.vat_kobo, new.total_fees_kobo, new.net_kobo,
      new.provider_cost_estimate_kobo, new.fee_bearer, new.fee_schedule_version,
      new.payment_limits_version, new.member_id, new.obligation_id, new.cycle_key,
      new.hold_expires_at, new.check_until, new.created_at)
     is distinct from
     (old.id, old.intent_id, old.community_id, old.collection_id, old.reference, old.provider,
      old.currency, old.amount_kobo, old.contribution_kobo, old.platform_fee_kobo,
      old.gateway_fee_kobo, old.vat_kobo, old.total_fees_kobo, old.net_kobo,
      old.provider_cost_estimate_kobo, old.fee_bearer, old.fee_schedule_version,
      old.payment_limits_version, old.member_id, old.obligation_id, old.cycle_key,
      old.hold_expires_at, old.check_until, old.created_at)
  then
    raise exception 'PAYMENT_ATTEMPT_IS_FROZEN: the amount, fee breakdown, reference and attribution of attempt % never change (D-16)', old.id
      using errcode = 'P0001';
  end if;

  if new.provider_access_code is distinct from old.provider_access_code
     and old.provider_access_code is not null then
    raise exception 'PAYMENT_ATTEMPT_IS_FROZEN: attempt % already has a provider access code', old.id
      using errcode = 'P0001';
  end if;

  if new.review_reason is distinct from old.review_reason and new.status <> 'needs_review' then
    raise exception 'PAYMENT_ATTEMPT_IS_FROZEN: review_reason is set only with a move to needs_review'
      using errcode = 'P0001';
  end if;
  if new.failure_code is distinct from old.failure_code and not (new.status = 'failed' and old.status <> 'failed') then
    raise exception 'PAYMENT_ATTEMPT_IS_FROZEN: failure_code is set only with a move to failed'
      using errcode = 'P0001';
  end if;

  if new.status = old.status then
    new.updated_at := now();
    return new;
  end if;

  v_allowed := case old.status
    when 'created'      then new.status in ('initialized', 'failed', 'expired', 'captured', 'needs_review')
    when 'initialized'  then new.status in ('failed', 'expired', 'captured', 'needs_review')
    when 'failed'       then new.status in ('captured', 'needs_review')
    when 'expired'      then new.status in ('captured', 'needs_review')
    when 'captured'     then new.status in ('completed', 'needs_review')
    -- 20261205100100 (added): an operator settlement through
    -- app.resolve_payment_review, and only for a payment parked because the
    -- provider's status was unrecognised. T2 then decides, as always.
    when 'needs_review' then new.status = 'captured'
                             and old.review_reason = 'provider_status_unrecognised'
                             and coalesce(current_setting('app.payment_review_settlement', true), '') = old.id::text
    when 'completed'    then false
    else false
  end;

  if not v_allowed then
    raise exception 'PAYMENT_ATTEMPT_TRANSITION_REFUSED: % → % is not a permitted transition for attempt %',
      old.status, new.status, old.id
      using errcode = 'P0001',
            hint = 'Money-known states (captured, needs_review, completed) never return to money-unknown ones, and failed never overwrites captured.';
  end if;

  new.status_changed_at := now();
  new.updated_at := now();
  return new;
end;
$$;


-- ── 3. Open cases ───────────────────────────────────────────────────────────

-- Whether a case is open: a needs_review attempt, or a closed attempt with an
-- unsettled late-check exception, whose latest decision (if any) is
-- `investigating`.
create or replace function app.payment_review_case_open(p_attempt_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.payment_attempts a
    where a.id = p_attempt_id
      and (a.status = 'needs_review'
           or (a.status in ('expired', 'failed')
               and exists (select 1 from public.payment_reconciliation_exceptions x where x.attempt_id = a.id)))
      and coalesce((select r.outcome from public.payment_review_resolutions r
                    where r.attempt_id = a.id order by r.created_at desc, r.id desc limit 1),
                   'investigating') = 'investigating'
  );
$$;
revoke all on function app.payment_review_case_open(uuid) from public;
revoke execute on function app.payment_review_case_open(uuid) from public, anon, authenticated;

create or replace function app.payment_review_queue(p_limit integer default 50)
returns table (
  reference           text,
  attempt_status      public.payment_attempt_status,
  review_reason       text,
  exception_kind      text,
  community_name      text,
  collection_name     text,
  cycle_key           text,
  amount_kobo         bigint,
  opened_at           timestamptz,
  latest_outcome      text,
  latest_decision_at  timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.assert_payment_operator_session();
  if p_limit is null or p_limit < 1 or p_limit > 500 then
    raise exception 'INVALID_LIMIT: 1..500' using errcode = '22023';
  end if;

  return query
  select a.reference, a.status, a.review_reason,
         (select x.kind from public.payment_reconciliation_exceptions x where x.attempt_id = a.id order by x.created_at limit 1),
         cm.name, c.name, a.cycle_key, a.amount_kobo::bigint,
         coalesce((select x.created_at from public.payment_reconciliation_exceptions x where x.attempt_id = a.id order by x.created_at limit 1),
                  a.status_changed_at),
         r.outcome, r.created_at
  from public.payment_attempts a
  join public.collections c  on c.id = a.collection_id
  join public.communities cm on cm.id = a.community_id
  left join lateral (
    select rr.outcome, rr.created_at from public.payment_review_resolutions rr
    where rr.attempt_id = a.id order by rr.created_at desc, rr.id desc limit 1
  ) r on true
  where (a.status = 'needs_review'
         or (a.status in ('expired', 'failed')
             and exists (select 1 from public.payment_reconciliation_exceptions x where x.attempt_id = a.id)))
    and coalesce(r.outcome, 'investigating') = 'investigating'
  order by a.status_changed_at, a.id
  limit p_limit;
end;
$$;
revoke all on function app.payment_review_queue(integer) from public;
revoke execute on function app.payment_review_queue(integer) from public, anon, authenticated;

comment on function app.payment_review_queue(integer) is
  '20261205100100: open payment review cases (needs_review, or a closed attempt with an unsettled late-check exception, whose latest decision is none or investigating), oldest first. Server connection only.';


-- ── 4. One case ─────────────────────────────────────────────────────────────

create or replace function app.payment_review_case(p_reference text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_a public.payment_attempts%rowtype;
begin
  perform app.assert_payment_operator_session();
  select * into v_a from public.payment_attempts a where a.reference = p_reference;
  if not found then
    raise exception 'UNKNOWN_PAYMENT_REFERENCE: %', p_reference using errcode = 'P0001';
  end if;

  return jsonb_build_object(
    'open', app.payment_review_case_open(v_a.id),
    'attempt', jsonb_build_object(
      'id', v_a.id, 'reference', v_a.reference, 'provider', v_a.provider, 'status', v_a.status,
      'review_reason', v_a.review_reason, 'failure_code', v_a.failure_code,
      'currency', v_a.currency,
      'amount_kobo', v_a.amount_kobo::bigint::text, 'contribution_kobo', v_a.contribution_kobo::bigint::text,
      'total_fees_kobo', v_a.total_fees_kobo::bigint::text, 'net_kobo', v_a.net_kobo::bigint::text,
      'fee_bearer', v_a.fee_bearer, 'created_at', v_a.created_at, 'status_changed_at', v_a.status_changed_at,
      'hold_expires_at', v_a.hold_expires_at, 'check_until', v_a.check_until,
      'reached_provider', v_a.provider_access_code is not null,
      'reconcile_checks', v_a.reconcile_checks, 'late_checks', v_a.late_checks),
    'contributor', (select jsonb_build_object('name', i.contributor_name, 'email', i.contributor_email,
                                              'phone', i.contributor_phone)
                    from public.contribution_intents i where i.id = v_a.intent_id),
    'member', (select jsonb_build_object('id', m.id, 'name', m.full_name, 'member_code', m.member_code)
               from public.members m where m.id = v_a.member_id),
    'community', (select jsonb_build_object('id', cm.id, 'name', cm.name, 'slug', cm.slug)
                  from public.communities cm where cm.id = v_a.community_id),
    'collection', (select jsonb_build_object('id', c.id, 'name', c.name, 'slug', c.slug, 'schedule', c.schedule)
                   from public.collections c where c.id = v_a.collection_id),
    'period', (select jsonb_build_object('cycle_key', cy.cycle_key, 'period_start', cy.period_start,
                                         'period_end', cy.period_end, 'due_on', cy.due_on)
               from public.collection_cycles cy
               where cy.collection_id = v_a.collection_id and cy.cycle_key = v_a.cycle_key),
    'obligation', (select jsonb_build_object('id', o.id, 'status', o.status, 'cycle_key', o.cycle_key,
                                             'expected_amount_kobo', o.expected_amount_kobo::bigint::text,
                                             'waived_amount_kobo', o.waived_amount_kobo::bigint::text)
                   from public.obligations o where o.id = v_a.obligation_id),
    'provider_statements', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id, 'observed_at', t.observed_at, 'status', t.status_mapped, 'status_raw', t.status_raw,
               'provider_transaction_id', t.provider_transaction_id, 'provider_reference', t.provider_reference,
               'amount_kobo', t.amount_kobo::bigint::text, 'currency', t.currency, 'paid_at', t.paid_at,
               'channel', t.channel) order by t.observed_at, t.id)
      from public.provider_transactions t where t.attempt_id = v_a.id), '[]'::jsonb),
    'other_attempts_same_obligation', coalesce((
      select jsonb_agg(jsonb_build_object('reference', o.reference, 'status', o.status, 'created_at', o.created_at,
                                          'contribution_id', (select c.id from public.contributions c where c.attempt_id = o.id))
                       order by o.created_at)
      from public.payment_attempts o
      where v_a.obligation_id is not null and o.obligation_id = v_a.obligation_id and o.id <> v_a.id), '[]'::jsonb),
    'contribution', (select jsonb_build_object('id', c.id, 'status', c.status, 'captured_at', c.captured_at,
                                               'contribution_kobo', c.contribution_kobo::bigint::text)
                     from public.contributions c where c.attempt_id = v_a.id),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object('at', l.created_at, 'action', l.action, 'actor_type', l.actor_type,
                                          'after', l.after_state) order by l.created_at, l.id)
      from public.audit_logs l where l.object_type = 'payment_attempt' and l.object_id = v_a.id), '[]'::jsonb),
    'exceptions', coalesce((
      select jsonb_agg(jsonb_build_object('kind', x.kind, 'last_outcome', x.last_outcome, 'checks', x.checks,
                                          'at', x.created_at) order by x.created_at)
      from public.payment_reconciliation_exceptions x where x.attempt_id = v_a.id), '[]'::jsonb),
    'decisions', coalesce((
      select jsonb_agg(jsonb_build_object('at', r.created_at, 'outcome', r.outcome, 'operator_user_id', r.operator_user_id,
                                          'note', r.note, 'evidence_status', r.evidence_status,
                                          'status_before', r.attempt_status_before, 'status_after', r.attempt_status_after)
                       order by r.created_at, r.id)
      from public.payment_review_resolutions r where r.attempt_id = v_a.id), '[]'::jsonb)
  );
end;
$$;
revoke all on function app.payment_review_case(text) from public;
revoke execute on function app.payment_review_case(text) from public, anon, authenticated;

comment on function app.payment_review_case(text) is
  '20261205100100: everything an operator needs to decide one payment review case, as one JSON document (attempt, contributor, member, collection, period, obligation, provider statements, other attempts for the obligation, contribution, audit trail, exceptions, decisions). Server connection only: it contains contributor contact details.';


-- ── 5. A decision ───────────────────────────────────────────────────────────

create or replace function app.resolve_payment_review(
  p_reference               text,
  p_outcome                 text,
  p_note                    text,
  p_operator_user_id        uuid,
  p_evidence_transaction_id text,
  p_evidence_status         text
)
returns table (resolution_id uuid, attempt_status public.payment_attempt_status, contribution_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_a        public.payment_attempts%rowtype;
  v_tx       public.provider_transactions%rowtype;
  v_status   public.payment_attempt_status;
  v_contrib  uuid;
  v_outcome  text := p_outcome;
  v_id       uuid;
  v_refundable constant text[] := array['already_paid', 'amount_mismatch', 'currency_mismatch', 'stock_exhausted',
                                        'obligation_changed', 'provider_mismatch', 'reference_mismatch'];
begin
  perform app.assert_payment_operator_session();
  if p_outcome is null or p_outcome not in ('investigating', 'confirmed_unsuccessful', 'refund_required', 'settled') then
    raise exception 'INVALID_OUTCOME: %', p_outcome using errcode = '22023';
  end if;
  if p_note is null or char_length(btrim(p_note)) not between 1 and 2000 then
    raise exception 'NOTE_REQUIRED: 1..2000 characters' using errcode = '22023';
  end if;
  -- Accountable: the operator is a Kolekto account, recorded as the audit actor.
  if p_operator_user_id is null or not exists (select 1 from public.users u where u.id = p_operator_user_id) then
    raise exception 'OPERATOR_REQUIRED: the deciding operator must be an existing Kolekto user' using errcode = '22023';
  end if;

  select * into v_a from public.payment_attempts a where a.reference = p_reference for update;
  if not found then
    raise exception 'UNKNOWN_PAYMENT_REFERENCE: %', p_reference using errcode = 'P0001';
  end if;

  -- A closed attempt the late re-check could not settle is a case; if the
  -- operator tool's own verify has just captured and completed it through
  -- T1/T2, that is the one decision still allowed on it (settled).
  if not app.payment_review_case_open(v_a.id)
     and not (p_outcome = 'settled' and v_a.status = 'completed'
              and exists (select 1 from public.payment_reconciliation_exceptions x where x.attempt_id = v_a.id)
              and coalesce((select r.outcome from public.payment_review_resolutions r
                            where r.attempt_id = v_a.id order by r.created_at desc, r.id desc limit 1),
                           'investigating') = 'investigating') then
    raise exception 'REVIEW_CASE_NOT_OPEN: %', p_reference using errcode = 'P0001';
  end if;

  -- The evidence: a provider statement recorded for THIS attempt by T1.
  if p_outcome <> 'investigating' then
    if p_evidence_status is null then
      raise exception 'EVIDENCE_REQUIRED: every outcome except investigating rests on a recorded provider statement'
        using errcode = '22023';
    end if;
    if p_evidence_status = 'not_found' then
      if v_a.status not in ('expired', 'failed') then
        raise exception 'EVIDENCE_REFUSED: "not found" can close only an attempt that never became money-known'
          using errcode = 'P0001';
      end if;
    else
      select * into v_tx from public.provider_transactions t
      where t.attempt_id = v_a.id
        and t.provider_transaction_id = p_evidence_transaction_id
        and t.status_mapped = p_evidence_status
      order by t.observed_at desc, t.id desc
      limit 1;
      if not found then
        raise exception 'EVIDENCE_NOT_RECORDED: no % statement % is recorded for %', p_evidence_status, p_evidence_transaction_id, p_reference
          using errcode = 'P0001';
      end if;
    end if;
  end if;

  v_status := v_a.status;

  if p_outcome = 'confirmed_unsuccessful' then
    if p_evidence_status not in ('failed', 'abandoned', 'reversed', 'not_found') then
      raise exception 'EVIDENCE_REFUSED: confirmed_unsuccessful needs the provider to hold no money (failed, abandoned, reversed, not found), not %', p_evidence_status
        using errcode = 'P0001';
    end if;

  elsif p_outcome = 'refund_required' then
    if p_evidence_status <> 'succeeded' or v_a.status <> 'needs_review'
       or not (v_a.review_reason = any (v_refundable)) then
      raise exception 'EVIDENCE_REFUSED: refund_required needs a recorded success on a payment parked for %', array_to_string(v_refundable, ', ')
        using errcode = 'P0001';
    end if;

  elsif p_outcome = 'settled' then
    if p_evidence_status <> 'succeeded' then
      raise exception 'EVIDENCE_REFUSED: settled needs a recorded provider success' using errcode = 'P0001';
    end if;
    if v_a.status = 'completed' then
      select c.id into v_contrib from public.contributions c where c.attempt_id = v_a.id;
    elsif v_a.status = 'needs_review' and v_a.review_reason = 'provider_status_unrecognised' then
      if v_tx.provider is distinct from v_a.provider
         or v_tx.provider_reference is distinct from v_a.reference
         or v_tx.currency is distinct from 'NGN'
         or v_tx.amount_kobo is distinct from v_a.amount_kobo then
        raise exception 'EVIDENCE_REFUSED: the recorded success does not match the attempt''s provider, reference, currency and amount'
          using errcode = 'P0001';
      end if;
      -- The one added transition (guard, section 2), then the normal T2.
      perform set_config('app.payment_review_settlement', v_a.id::text, true);
      update public.payment_attempts set status = 'captured' where id = v_a.id;
      perform set_config('app.payment_review_settlement', '', true);
      select c2.contribution_id, c2.status into v_contrib, v_status from app.complete_payment_capture(v_a.id) c2;
      if v_status <> 'completed' then
        -- T2 parked it again (e.g. already paid): that is not a settlement.
        -- The decision is recorded as investigating; the case stays open with
        -- T2's reason.
        v_outcome := 'investigating';
      end if;
    else
      raise exception 'EVIDENCE_REFUSED: only a payment parked for an unrecognised provider status can be settled through review (status %, reason %)',
        v_a.status, v_a.review_reason using errcode = 'P0001';
    end if;
  end if;

  if v_outcome <> 'settled' then
    select a.status into v_status from public.payment_attempts a where a.id = v_a.id;
  end if;

  insert into public.payment_review_resolutions (
    attempt_id, community_id, outcome, attempt_status_before, attempt_status_after, review_reason,
    evidence_transaction_id, evidence_status, contribution_id, note, operator_user_id
  ) values (
    v_a.id, v_a.community_id, v_outcome, v_a.status, v_status, v_a.review_reason,
    v_tx.id, p_evidence_status, v_contrib,
    btrim(p_note), p_operator_user_id
  )
  returning id into v_id;

  perform app.write_audit_log(
    v_a.community_id, 'staff', p_operator_user_id, 'payment.review_resolved', 'payment_attempt', v_a.id,
    jsonb_build_object('status', v_a.status, 'review_reason', v_a.review_reason),
    jsonb_build_object('reference', v_a.reference, 'outcome', v_outcome, 'requested_outcome', p_outcome,
                       'status', v_status, 'evidence_status', p_evidence_status,
                       'resolution_id', v_id),
    left(btrim(p_note), 500));

  return query select v_id, v_status, v_contrib;
end;
$$;
revoke all on function app.resolve_payment_review(text, text, text, uuid, text, text) from public;
revoke execute on function app.resolve_payment_review(text, text, text, uuid, text, text) from public, anon, authenticated;

comment on function app.resolve_payment_review(text, text, text, uuid, text, text) is
  '20261205100100: records an operator decision on an open payment review case, resting on a provider statement already recorded by T1 (or not_found for a never-money-known attempt). settled runs the normal T2 for a payment parked only for an unrecognised provider status; nothing marks a payment paid without provider evidence. Audited as payment.review_resolved. Server connection only.';
