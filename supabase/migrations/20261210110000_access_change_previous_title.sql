-- ─────────────────────────────────────────────────────────────────────────────
-- 20261210110000 — access-change notices name a changed office or title
--
-- 20261209100000 made officer.access_changed notify the official, and the
-- worker renders "Office or title: <previous> → <new>" from the message's
-- before_state.title. But app.enqueue_notification_on_audit forwarded a
-- before_state only for member.reject_join and officer.revoke_permission, so
-- the previous title never reached the worker: a title change was left out
-- of the email and in-app notice, and a save that changed only the title
-- produced a notice that listed no change at all.
--
-- Change: app.enqueue_notification_on_audit is re-created from
-- 20261209100000 verbatim, with one added block: for officer.access_changed
-- the message carries before_state = {"title": <previous title>} and nothing
-- else from before_state. No other action, rule or classification changes.
-- Security definer, search_path = '', comment and grants are as before.
--
-- Deploy order: none needed. The worker already reads before_state.title
-- (parseAccessChange); before this migration it was always null.
--
-- Financial effect: none.
-- Rollback: re-run section 1 of 20261209100000 (the function, its comment
-- and revokes) verbatim; then delete this version from
-- supabase_migrations.schema_migrations.
-- ─────────────────────────────────────────────────────────────────────────────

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
  'Officer access changes are never suppressible. Preserves lapse-held suppression path from '
  '20261009120000. Never raises.';

revoke all on function app.enqueue_notification_on_audit() from public;
revoke execute on function app.enqueue_notification_on_audit() from public, anon, authenticated;
