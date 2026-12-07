-- ─────────────────────────────────────────────────────────────────────────────
-- 20261209100000 — An official is told when their own access changes
--
-- 20261208100100 audits every change to an official's access inside the same
-- transaction as the change:
--   · officer.access_changed    — app.set_official_access (title, permissions,
--                                 delegation scope; after_state names the
--                                 official, what was granted and removed)
--   · officer.grant_permission  — app.grant_officer_permission (owner only)
--   · officer.revoke_permission — app.revoke_officer_permission (owner only)
-- Removal from the team is officer_term.end, already watched and already
-- emailed to the term holder (essential).
--
-- This adds the three to the notification trigger's watched list (NOT the
-- suppressible list) and classifies them ESSENTIAL: an account-addressed
-- notice to an officer about what they may do in a community. The worker
-- (apps/worker notification-rules / -processor / -email-templates) turns each
-- into ONE in-app delivery and ONE email to that official at their confirmed
-- account email.
--
-- Reliability: the audit row and the queue message are written by the trigger
-- in the transaction that changes the access, so a change that fails or rolls
-- back is never announced, and a committed change always has its message. A
-- request that changes nothing writes no audit row (app.set_official_access
-- returns early), so a retried save announces nothing twice. The event key is
-- derived from the audit row, so a replayed queue message creates no second
-- event or delivery. A delivery failure is retried by the sender and never
-- touches the access change.
--
-- Both functions below are 20261207100200's, verbatim, except: three actions
-- added to c_watched and to the category table, the narrow before_state for
-- officer.revoke_permission, and the comments.
--
-- Financial effect: none.
--
-- Rollback: re-run 20261207100200 sections 1 and 2 verbatim
-- (app.enqueue_notification_on_audit, app.communication_category_for_event);
-- delete from supabase_migrations.schema_migrations where version = '20261209100000'.
-- Queue messages already sent for these actions are then refused by an older
-- worker as unwatched (acknowledged, nothing created). Audit rows stay.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── 1. The trigger watches the three access actions ─────────────────────────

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
    'officer.access_changed', 'officer.grant_permission', 'officer.revoke_permission'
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
  'Officer access changes are never suppressible. Preserves lapse-held suppression path from '
  '20261009120000. Never raises.';

revoke all on function app.enqueue_notification_on_audit() from public;
revoke execute on function app.enqueue_notification_on_audit() from public, anon, authenticated;


-- ── 2. The three access actions are essential (account) messages ──────────
-- Identical to 20261207100200 except three rows. Kept equal to the worker's
-- policy by apps/worker/test/communication-policy-sql-parity.test.ts.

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
    ('officer.revoke_permission',        'essential',             null,                null)
    -- EVENT-CATEGORY-END
  ) as m (event_type, category, payment_purpose, topic)
  where m.event_type = p_event_type;
$$;

comment on function app.communication_category_for_event(text) is
  'M13.3 R3: the communication category (and payment purpose / preference topic) of a notification event type, identical to the worker''s central policy. No row = unclassified (the recheck then refuses to send anything non-essential). Internal. 20261116100000: payment lifecycle events are essential. 20261207100200: second-approver changes are essential. 20261209100000: changes to an official''s own access are essential.';

revoke all on function app.communication_category_for_event(text) from public;
revoke execute on function app.communication_category_for_event(text) from public, anon, authenticated;
