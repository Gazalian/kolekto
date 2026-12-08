"use client";

import type { CommunityNoticeStatus, CommunityNotificationSettings } from "@kolekto/db";
import { Banner, Button, cn } from "@kolekto/ui";
import { Lock } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { attestCommunityNoticeAction, revokeCommunityNoticeAction, setCommunityEmailTopicAction } from "./actions.ts";
import { SAVE_UNREACHABLE_MESSAGE, saveSwitch } from "./switch-save.ts";

/**
 * Settings → Notifications (20261208100200). Every switch here changes what
 * is actually sent: the master switch is the community communication notice
 * (app.attest_/revoke_community_communication_notice — the fan-out gate), and
 * each topic switch is read again at send time by
 * app.recheck_delivery_eligibility, so an email already queued is skipped if
 * its topic is turned off before it goes out. Essential messages (membership,
 * payments, officials, withdrawals and security) are not listed as switches
 * because they cannot be turned off.
 */

type Topic = "announcements" | "updates" | "reminders";

const TOPICS: { topic: Topic; field: keyof CommunityNotificationSettings; label: string; description: string }[] = [
  {
    topic: "announcements",
    field: "announcementsEmail",
    label: "New collection announcements",
    description: "Emailed to members when a collection is published with “notify members”.",
  },
  {
    topic: "updates",
    field: "updatesEmail",
    label: "Collection updates",
    description: "Emailed when an officer announces a change to a collection (amount, deadline, details).",
  },
  {
    topic: "reminders",
    field: "remindersEmail",
    label: "Payment reminders",
    description: "Reminders that a collection is open or closing, including reminders to members who have not paid.",
  },
];

const MANDATORY = [
  "Membership confirmations and changes to a member's own record",
  "Payment receipts and the status of a person's own payment",
  "Appointments to, and removal from, the community's officials",
  "Withdrawal approvals, second-approver changes and verification codes",
];

export function NotificationSettings({
  slug,
  communityId,
  communityName,
  status,
  settings,
  canAttest,
}: {
  slug: string;
  communityId: string;
  communityName: string;
  status: CommunityNoticeStatus;
  /** Null when it could not be loaded (for example the database lacks the migration). */
  settings: CommunityNotificationSettings | null;
  canAttest: boolean;
}) {
  const router = useRouter();
  const canManage = canAttest && (settings?.canManage ?? true);
  const [values, setValues] = useState<Record<Topic, boolean>>({
    announcements: settings?.announcementsEmail ?? true,
    updates: settings?.updatesEmail ?? true,
    reminders: settings?.remindersEmail ?? true,
  });
  const [saving, setSaving] = useState<Topic | "master" | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);
  const [, startTransition] = useTransition();
  const on = status.attested;

  function setTopic(topic: Topic, next: boolean) {
    const previous = values[topic];
    setValues((v) => ({ ...v, [topic]: next }));
    setSaving(topic);
    setMessage(null);
    startTransition(async () => {
      // Not saved (refused, or never reached the server): the switch goes back
      // to where the database still has it.
      const outcome = await saveSwitch(previous, next, () => setCommunityEmailTopicAction(slug, communityId, topic, next));
      setSaving(null);
      setValues((v) => ({ ...v, [topic]: outcome.value }));
      setMessage(outcome.message);
    });
  }

  function setMaster(next: boolean) {
    setSaving("master");
    setMessage(null);
    startTransition(async () => {
      let result: { error?: string };
      try {
        result = next ? await attestCommunityNoticeAction(slug, communityId) : await revokeCommunityNoticeAction(slug, communityId);
      } catch {
        // Never reached the server: nothing changed, so the switch (still the saved value) stays.
        result = { error: SAVE_UNREACHABLE_MESSAGE };
      }
      setSaving(null);
      setConfirmOff(false);
      if (result.error) {
        setMessage({ tone: "danger", text: result.error });
        return;
      }
      setMessage({ tone: "success", text: next ? "Member emails are on." : "Member emails are off." });
      router.refresh();
    });
  }

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <section className="flex flex-col gap-3" aria-labelledby="member-emails-heading">
        <SwitchRow
          id="member-emails-heading"
          label="Member emails"
          description={
            on
              ? "On. Members are emailed about collections as set below. Members do not need a Kolekto account."
              : "Off. No announcements, updates or reminders are emailed to members until an officer confirms members have been told the notice below."
          }
          checked={on}
          busy={saving === "master"}
          disabled={!canManage || saving !== null}
          onChange={(next) => (next ? setMaster(true) : setConfirmOff(true))}
        />
        {confirmOff && (
          <Banner tone="warning">
            <div className="flex flex-col gap-2">
              <span>Stop all announcement, update and reminder emails to members? Emails already queued will not be sent.</span>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" onClick={() => setConfirmOff(false)}>
                  Keep them on
                </Button>
                <Button size="sm" loading={saving === "master"} onClick={() => setMaster(false)}>
                  Turn off member emails
                </Button>
              </div>
            </div>
          </Banner>
        )}
        {!on && (
          <details className="rounded-[var(--radius-lg)] border border-[var(--color-border)] p-4 text-sm" open>
            <summary className="cursor-pointer font-medium text-[var(--color-text)]">What members must have been told first</summary>
            <p className="mt-2 font-medium">How {communityName} uses your contact details on Kolekto.</p>
            <p className="mt-2 text-[var(--color-text)]">
              {communityName} keeps a member list on Kolekto to run its collections and activities. Kolekto sends messages on {communityName}’s
              behalf to the email address on your member record: confirmations of your membership, notices about collections and their changes,
              and reminders that a collection is open or closing. You do not need a Kolekto account. To stop these messages, ask{" "}
              {communityName}’s organisers; confirmations about your own membership and payments still reach you. Kolekto will not message you
              on WhatsApp or SMS, or send marketing, unless you agree yourself. Questions or corrections: contact {communityName}’s organisers.
            </p>
          </details>
        )}
        {status.recordedAt && (
          <p className="text-xs text-[var(--color-text-muted)]">
            Last {status.latestAction === "revoke" ? "turned off" : "turned on"}
            {status.recordedByName ? ` by ${status.recordedByName}` : ""} on {new Date(status.recordedAt).toLocaleString("en-NG")}.
          </p>
        )}
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="email-topics-heading">
        <h2 id="email-topics-heading" className="text-sm font-semibold text-[var(--color-text)]">
          Which member emails are sent
        </h2>
        {settings === null ? (
          <Banner tone="danger">These settings could not be loaded. Reload the page to try again.</Banner>
        ) : (
          <div className="flex flex-col divide-y divide-[var(--color-border)] rounded-[var(--radius-lg)] border border-[var(--color-border)]">
            {TOPICS.map((t) => (
              <div key={t.topic} className="px-4 py-3">
                <SwitchRow
                  label={t.label}
                  description={on ? t.description : `${t.description} Not sent while member emails are off.`}
                  checked={values[t.topic]}
                  busy={saving === t.topic}
                  disabled={!canManage || saving !== null}
                  onChange={(next) => setTopic(t.topic, next)}
                />
              </div>
            ))}
          </div>
        )}
        {settings?.updatedAt && (
          <p className="text-xs text-[var(--color-text-muted)]">
            Last changed{settings.updatedByName ? ` by ${settings.updatedByName}` : ""} on {new Date(settings.updatedAt).toLocaleString("en-NG")}.
          </p>
        )}
        {message && <Banner tone={message.tone}>{message.text}</Banner>}
        {!canManage && (
          <p className="text-sm text-[var(--color-text-muted)]">Only an owner, admin or an official allowed to manage member emails can change these.</p>
        )}
      </section>

      <section className="flex flex-col gap-2" aria-labelledby="mandatory-heading">
        <h2 id="mandatory-heading" className="flex items-center gap-1.5 text-sm font-semibold text-[var(--color-text)]">
          <Lock className="h-3.5 w-3.5" aria-hidden="true" /> Always sent
        </h2>
        <p className="text-sm text-[var(--color-text-muted)]">These protect members and the community&rsquo;s money, so they cannot be turned off:</p>
        <ul className="list-disc pl-5 text-sm text-[var(--color-text)]">
          {MANDATORY.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function SwitchRow({
  id,
  label,
  description,
  checked,
  busy,
  disabled,
  onChange,
}: {
  id?: string;
  label: string;
  description: string;
  checked: boolean;
  busy: boolean;
  disabled: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <p id={id} className="text-sm font-semibold text-[var(--color-text)]">
          {label}
        </p>
        <p className="text-sm text-[var(--color-text-muted)]">{description}</p>
        {busy && (
          <p className="text-xs text-[var(--color-text-muted)]" role="status">
            Saving…
          </p>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        aria-busy={busy}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] disabled:cursor-not-allowed disabled:opacity-60",
          checked ? "bg-[var(--color-primary)]" : "bg-[var(--color-border-strong)]",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-[var(--color-surface)] shadow-[var(--shadow-sm)] transition-transform",
            checked && "translate-x-5",
          )}
        />
      </button>
    </div>
  );
}
