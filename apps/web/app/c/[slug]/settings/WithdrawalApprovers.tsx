"use client";

import { ArrowRight, BellRing, Clock, ShieldCheck, XCircle } from "lucide-react";
import { Badge, Banner, Button, Dialog, SelectField, TextAreaField } from "@kolekto/ui";
import type { ApproverChangeRequest } from "@kolekto/db";
import { useState, useTransition } from "react";
import {
  cancelApproverChangeAction,
  decideApproverChangeAction,
  designateWithdrawalApproverAction,
  requestApproverChangeAction,
  setGovernanceContactAction,
} from "./actions.ts";
import { REQUEST_STATUS_LABEL, requestSummary, type ApproverChoice, type ApproverPanelState } from "./approver-view.ts";

const when = (iso: string) => new Date(iso).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" });

type Flash = { tone: "success" | "danger"; text: string } | null;
type Open =
  | { kind: "contact" }
  | { kind: "designate" }
  | { kind: "request" }
  | { kind: "decide"; request: ApproverChangeRequest; approve: boolean }
  | { kind: "cancel"; request: ApproverChangeRequest }
  | null;

/**
 * Settings → Team, below the officer list (20261207100100).
 *
 *   · owner: the notification contact, the one second approver, the first
 *     designation, replacement requests and the history;
 *   · admin: anyone else who may decide replacement requests (a legacy admin
 *     or an official who manages access): pending requests and their history.
 *
 * Every change is re-checked by the database (two people for a replacement,
 * never the proposed approver deciding, one approver per community), so what
 * this hides is presentation, not security.
 */
export function WithdrawalApprovers({
  slug,
  communityId,
  mode,
  state,
  contactChoices,
  onInviteAdmin,
  loadError,
}: {
  slug: string;
  communityId: string;
  mode: "owner" | "admin";
  /** Null when the section could not be loaded. */
  state: ApproverPanelState | null;
  /** Owner only: every current officer, as "Name — Office". */
  contactChoices: ApproverChoice[];
  onInviteAdmin: () => void;
  /** Why the section could not be loaded (names a missing migration when that is the cause). */
  loadError?: string | null;
}) {
  const [open, setOpen] = useState<Open>(null);
  const [flash, setFlash] = useState<Flash>(null);
  const done = (result: Flash) => {
    setOpen(null);
    setFlash(result);
  };

  return (
    <section className="flex flex-col gap-4" aria-labelledby="withdrawal-approver-heading">
      <div className="flex flex-col gap-1">
        <h2 id="withdrawal-approver-heading" className="text-sm font-semibold text-[var(--color-text)]">
          Withdrawal second approver
        </h2>
        <p className="text-sm text-[var(--color-text-muted)]">
          A withdrawal a community owner requests must be reviewed by the community&rsquo;s one second approver, after the requester verifies it
          with the code sent to their email. Nobody approves their own withdrawal. Only an admin, or an official given the
          &ldquo;second approver&rdquo; permission, can be chosen &mdash; never an owner; an office title such as Treasurer gives no approval authority by itself. Once someone is in place, changing them needs a second person&rsquo;s
          approval, and the notification contact is told about every change.
        </p>
      </div>

      {flash && <Banner tone={flash.tone}>{flash.text}</Banner>}

      {state === null ? (
        <Banner tone="danger">{loadError ?? "The second-approver details could not be loaded. Reload the page to try again."}</Banner>
      ) : (
        <>
          {mode === "owner" && <OwnerNotices state={state} />}

          {mode === "owner" && (
            <ContactRow contact={state.contact} onChoose={() => setOpen({ kind: "contact" })} canChoose={contactChoices.length > 0} />
          )}

          {mode === "owner" && (
            <CurrentApprover
              state={state}
              onDesignate={() => setOpen({ kind: "designate" })}
              onRequest={() => setOpen({ kind: "request" })}
              onInviteAdmin={onInviteAdmin}
            />
          )}

          {state.pending ? (
            <PendingRequest
              request={state.pending}
              onDecide={(approve) => setOpen({ kind: "decide", request: state.pending!, approve })}
              onCancel={() => setOpen({ kind: "cancel", request: state.pending! })}
            />
          ) : (
            mode === "admin" && (
              <p className="text-sm text-[var(--color-text-muted)]">
                No replacement request is waiting. When an owner asks to change the second approver, you can approve or reject it here.
              </p>
            )
          )}

          <History state={state} showDesignations={mode === "owner"} />

          <ContactDialog
            open={open?.kind === "contact"}
            current={state.contact?.label ?? null}
            choices={contactChoices}
            onClose={() => setOpen(null)}
            onDone={done}
            slug={slug}
            communityId={communityId}
          />
          <DesignateDialog
            open={open?.kind === "designate"}
            choices={state.choices}
            contactLabel={state.contact?.label ?? null}
            onClose={() => setOpen(null)}
            onDone={done}
            slug={slug}
            communityId={communityId}
          />
          <RequestDialog
            open={open?.kind === "request"}
            currentLabel={state.current?.label ?? ""}
            choices={state.choices}
            contactLabel={state.contact?.label ?? null}
            onClose={() => setOpen(null)}
            onDone={done}
            slug={slug}
            communityId={communityId}
          />
          <DecideDialog
            target={open?.kind === "decide" ? open : null}
            onClose={() => setOpen(null)}
            onDone={done}
            slug={slug}
          />
          <CancelDialog
            request={open?.kind === "cancel" ? open.request : null}
            onClose={() => setOpen(null)}
            onDone={done}
            slug={slug}
          />
        </>
      )}
    </section>
  );
}

function OwnerNotices({ state }: { state: ApproverPanelState }) {
  if (state.notice === "no_contact") {
    return (
      <Banner tone="info">
        First choose the officer to notify about second-approver changes (for example your General Secretary). Then you can designate the
        second approver.
      </Banner>
    );
  }
  if (state.notice === "none_designated") {
    return <Banner tone="info">No second approver is designated. A withdrawal an owner requests cannot be approved until one is.</Banner>;
  }
  if (state.notice === "none_effective") {
    return (
      <Banner tone="danger">
        The second approver can no longer approve withdrawals. Request a replacement, or a withdrawal an owner requests cannot be approved.
      </Banner>
    );
  }
  if (state.contact && !state.contact.eligible) {
    return <Banner tone="warning">The notification contact no longer holds an office here. Choose a current officer.</Banner>;
  }
  return null;
}

function Card({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col gap-2 rounded-[var(--radius-lg)] border border-[var(--color-border)] px-4 py-3">{children}</div>;
}

function ContactRow({ contact, onChoose, canChoose }: { contact: ApproverPanelState["contact"]; onChoose: () => void; canChoose: boolean }) {
  return (
    <Card>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <BellRing className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-text-muted)]" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-[0.08em] text-[var(--color-text-muted)]">Notification contact</p>
            <p className="text-sm font-medium text-[var(--color-text)]">{contact ? contact.label : "Not chosen yet"}</p>
            <p className="text-xs text-[var(--color-text-muted)]">Told in Kolekto and by email whenever the second approver changes.</p>
          </div>
        </div>
        {canChoose && (
          <Button size="sm" variant="secondary" className="w-fit shrink-0" onClick={onChoose}>
            {contact ? "Change contact" : "Choose contact"}
          </Button>
        )}
      </div>
    </Card>
  );
}

function CurrentApprover({
  state,
  onDesignate,
  onRequest,
  onInviteAdmin,
}: {
  state: ApproverPanelState;
  onDesignate: () => void;
  onRequest: () => void;
  onInviteAdmin: () => void;
}) {
  const current = state.current;
  if (!current) {
    if (state.needsAdmin) {
      return (
        <div className="flex flex-col gap-2 rounded-[var(--radius-lg)] border border-dashed border-[var(--color-border)] p-4">
          <p className="text-sm text-[var(--color-text-muted)]">
            Nobody in this community can be the second approver yet. Invite someone you trust as an official with the{" "}
            <strong>second approver</strong> permission (or give it to an existing official); once they accept, you can designate them here.
          </p>
          <Button size="sm" variant="secondary" className="w-fit" onClick={onInviteAdmin}>
            Invite an official
          </Button>
        </div>
      );
    }
    return state.canDesignate ? (
      <Button size="sm" className="w-fit" onClick={onDesignate}>
        Designate second approver
      </Button>
    ) : null;
  }
  return (
    <Card>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-xs font-medium uppercase tracking-[0.08em] text-[var(--color-text-muted)]">Second approver</p>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium text-[var(--color-text)]">{current.label}</p>
            <Badge
              tone={current.status === "active" ? "success" : "danger"}
              icon={current.status === "active" ? <ShieldCheck aria-hidden="true" /> : <XCircle aria-hidden="true" />}
            >
              {current.statusLabel}
            </Badge>
          </div>
          <p className="text-xs text-[var(--color-text-muted)]">
            Designated {when(current.designatedAt)} by {current.designatedByName}
          </p>
          {current.statusHelp && <p className="text-xs text-[var(--color-danger)]">{current.statusHelp}</p>}
          {state.requestBlockedReason && <p className="text-xs text-[var(--color-text-muted)]">{state.requestBlockedReason}</p>}
        </div>
        {state.canRequestChange && (
          <Button size="sm" variant="secondary" className="w-fit shrink-0" onClick={onRequest}>
            Request replacement
          </Button>
        )}
      </div>
    </Card>
  );
}

function PendingRequest({
  request,
  onDecide,
  onCancel,
}: {
  request: ApproverChangeRequest;
  onDecide: (approve: boolean) => void;
  onCancel: () => void;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-[var(--radius-lg)] border border-[var(--color-warning)] bg-[var(--color-warning-bg)] px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="warning" icon={<Clock aria-hidden="true" />}>
          {REQUEST_STATUS_LABEL.pending}
        </Badge>
        <p className="text-xs text-[var(--color-text-muted)]">
          Requested by {request.requestedByName} on {when(request.requestedAt)}
        </p>
      </div>
      <ChangeLine request={request} />
      <p className="text-sm text-[var(--color-text)]">
        <span className="font-medium">Reason: </span>
        {request.reason}
      </p>
      {!request.canDecide && (
        <p className="text-xs text-[var(--color-text-muted)]">
          {request.requestedByMe
            ? "A different owner, admin or official who manages access must approve this before it takes effect."
            : "You are the proposed approver, so a different owner, admin or official who manages access must decide."}
        </p>
      )}
      {(request.canDecide || request.canCancel) && (
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {request.canCancel && (
            <Button size="sm" variant="ghost" onClick={onCancel}>
              Cancel request
            </Button>
          )}
          {request.canDecide && (
            <>
              <Button size="sm" variant="secondary" onClick={() => onDecide(false)}>
                Reject
              </Button>
              <Button size="sm" onClick={() => onDecide(true)}>
                Approve change
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** "Previous — Office → Proposed — Office", wrapping on narrow screens. */
function ChangeLine({ request }: { request: ApproverChangeRequest }) {
  return (
    <div className="flex flex-col gap-1 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:gap-2">
      <span className="text-[var(--color-text-muted)]">
        {request.currentOffice ? `${request.currentName} — ${request.currentOffice}` : request.currentName}
      </span>
      <ArrowRight className="hidden h-4 w-4 text-[var(--color-text-muted)] sm:block" aria-label="replaced by" />
      <span className="font-medium text-[var(--color-text)]">
        <span className="sm:hidden">to </span>
        {`${request.proposedName} — ${request.proposedOffice}`}
      </span>
    </div>
  );
}

function History({ state, showDesignations }: { state: ApproverPanelState; showDesignations: boolean }) {
  const designations = showDesignations ? state.past : [];
  if (designations.length === 0 && state.decided.length === 0) return null;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-[var(--color-text-muted)]">History ({designations.length + state.decided.length})</summary>
      <div className="mt-2 flex flex-col gap-3">
        {state.decided.length > 0 && (
          <ul className="flex flex-col gap-2 text-xs text-[var(--color-text-muted)]" aria-label="Replacement requests">
            {state.decided.map((r) => (
              <li key={r.requestId} className="flex flex-col gap-0.5">
                <span className="text-[var(--color-text)]">
                  {REQUEST_STATUS_LABEL[r.status]}: {requestSummary(r)}
                </span>
                <span>
                  Requested by {r.requestedByName} on {when(r.requestedAt)}
                  {r.decidedAt ? `; ${r.status} ${r.decidedByName ? `by ${r.decidedByName} ` : ""}on ${when(r.decidedAt)}` : ""}
                </span>
                <span>Reason: {r.reason}</span>
                {r.decisionNote && <span>Note: {r.decisionNote}</span>}
              </li>
            ))}
          </ul>
        )}
        {designations.length > 0 && (
          <ul className="flex flex-col gap-1 text-xs text-[var(--color-text-muted)]" aria-label="Earlier designations">
            {designations.map((p) => (
              <li key={p.designationId}>
                {p.label}: designated {when(p.designatedAt)} by {p.designatedByName}; ended {when(p.endedAt)}
                {p.endedByName ? ` by ${p.endedByName}` : ""}
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}

// ── Dialogs ──────────────────────────────────────────────────────────────────

interface DialogBase {
  onClose: () => void;
  onDone: (result: Flash) => void;
  slug: string;
}

function DialogActions({
  onCancel,
  pending,
  confirmLabel,
  onConfirm,
  danger = false,
}: {
  onCancel: () => void;
  pending: boolean;
  confirmLabel: string;
  onConfirm: () => void;
  danger?: boolean;
}) {
  return (
    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      <Button variant="secondary" onClick={onCancel} disabled={pending}>
        Cancel
      </Button>
      <Button variant={danger ? "danger" : "primary"} loading={pending} onClick={onConfirm}>
        {confirmLabel}
      </Button>
    </div>
  );
}

function PersonSelect({
  label,
  placeholder,
  value,
  onChange,
  choices,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  choices: ApproverChoice[];
}) {
  return (
    <SelectField label={label} value={value} onChange={(e) => onChange(e.currentTarget.value)} required>
      <option value="" disabled>
        {placeholder}
      </option>
      {choices.map((c) => (
        <option key={c.userId} value={c.userId}>
          {c.label}
        </option>
      ))}
    </SelectField>
  );
}

function ContactDialog({
  open,
  current,
  choices,
  onClose,
  onDone,
  slug,
  communityId,
}: DialogBase & { open: boolean; current: string | null; choices: ApproverChoice[]; communityId: string }) {
  const [isPending, startTransition] = useTransition();
  const [choice, setChoice] = useState("");
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setChoice("");
    setError(null);
    onClose();
  };
  const chosen = choices.find((c) => c.userId === choice)?.label;

  return (
    <Dialog open={open} onClose={close} title={current ? "Change the notification contact" : "Choose the notification contact"}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-[var(--color-text-muted)]">
          This officer is told in Kolekto and by email whenever the withdrawal second approver changes — usually your General Secretary.
          {current ? ` Currently: ${current}.` : ""}
        </p>
        <PersonSelect label="Officer" placeholder="Choose an officer" value={choice} onChange={setChoice} choices={choices} />
        {error && <Banner tone="danger">{error}</Banner>}
        <DialogActions
          onCancel={close}
          pending={isPending}
          confirmLabel="Save contact"
          onConfirm={() => {
            if (!choice) return setError("Choose an officer.");
            setError(null);
            startTransition(async () => {
              const result = await setGovernanceContactAction(slug, communityId, choice);
              if (result.error) return setError(result.error);
              setChoice("");
              onDone({ tone: "success", text: `${chosen ?? "They"} will be told whenever the second approver changes.` });
            });
          }}
        />
      </div>
    </Dialog>
  );
}

function DesignateDialog({
  open,
  choices,
  contactLabel,
  onClose,
  onDone,
  slug,
  communityId,
}: DialogBase & { open: boolean; choices: ApproverChoice[]; contactLabel: string | null; communityId: string }) {
  const [isPending, startTransition] = useTransition();
  const [choice, setChoice] = useState("");
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setChoice("");
    setError(null);
    onClose();
  };
  const chosen = choices.find((c) => c.userId === choice)?.label;

  return (
    <Dialog open={open} onClose={close} title="Designate the second approver">
      <div className="flex flex-col gap-4">
        <PersonSelect label="Second approver" placeholder="Choose an eligible officer" value={choice} onChange={setChoice} choices={choices} />
        {chosen && (
          <p className="rounded-[var(--radius-md)] bg-[var(--color-surface-sunken)] p-3 text-sm text-[var(--color-text)]">
            <strong>{chosen}</strong> will review, approve or reject withdrawals requested by a community owner — never their own. This takes
            effect now{contactLabel ? `, and ${contactLabel} will be notified` : ""}. Changing them later needs a second person&rsquo;s approval.
          </p>
        )}
        {error && <Banner tone="danger">{error}</Banner>}
        <DialogActions
          onCancel={close}
          pending={isPending}
          confirmLabel="Designate"
          onConfirm={() => {
            if (!choice) return setError("Choose a person.");
            setError(null);
            startTransition(async () => {
              const result = await designateWithdrawalApproverAction(slug, communityId, choice);
              if (result.error) return setError(result.error);
              setChoice("");
              onDone({ tone: "success", text: `${chosen ?? "They"} is now the second approver.` });
            });
          }}
        />
      </div>
    </Dialog>
  );
}

function RequestDialog({
  open,
  currentLabel,
  choices,
  contactLabel,
  onClose,
  onDone,
  slug,
  communityId,
}: DialogBase & { open: boolean; currentLabel: string; choices: ApproverChoice[]; contactLabel: string | null; communityId: string }) {
  const [isPending, startTransition] = useTransition();
  const [choice, setChoice] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setChoice("");
    setReason("");
    setError(null);
    onClose();
  };
  const chosen = choices.find((c) => c.userId === choice)?.label;
  const reasonLength = reason.trim().length;

  return (
    <Dialog open={open} onClose={close} title="Request a new second approver">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1 rounded-[var(--radius-md)] bg-[var(--color-surface-sunken)] p-3 text-sm">
          <span className="text-xs font-medium uppercase tracking-[0.08em] text-[var(--color-text-muted)]">Current second approver</span>
          <span className="font-medium text-[var(--color-text)]">{currentLabel}</span>
        </div>
        <PersonSelect label="Proposed second approver" placeholder="Choose an eligible officer" value={choice} onChange={setChoice} choices={choices} />
        <TextAreaField
          label="Reason for the change"
          hint={`Required, 10 to 500 characters (${reasonLength}/500). Kept permanently in the community's history.`}
          value={reason}
          maxLength={500}
          rows={3}
          required
          onChange={(e) => setReason(e.currentTarget.value)}
        />
        <p className="text-sm text-[var(--color-text-muted)]">
          Nothing changes yet. A different owner, admin or official who manages access — not you, and not the person proposed — must approve the request. Until then{" "}
          {currentLabel || "the current approver"} stays in place.
          {contactLabel ? ` ${contactLabel} is notified once it is approved.` : ""}
        </p>
        {error && <Banner tone="danger">{error}</Banner>}
        <DialogActions
          onCancel={close}
          pending={isPending}
          confirmLabel="Send for approval"
          onConfirm={() => {
            if (!choice) return setError("Choose the proposed approver.");
            if (reasonLength < 10) return setError("Give the reason for the change (at least 10 characters).");
            setError(null);
            startTransition(async () => {
              const result = await requestApproverChangeAction(slug, communityId, choice, reason);
              if (result.error) return setError(result.error);
              setChoice("");
              setReason("");
              onDone({ tone: "success", text: `Request sent. ${chosen ?? "The proposed approver"} takes over once another authorised officer approves it.` });
            });
          }}
        />
      </div>
    </Dialog>
  );
}

function DecideDialog({
  target,
  onClose,
  onDone,
  slug,
}: DialogBase & { target: { request: ApproverChangeRequest; approve: boolean } | null }) {
  const [isPending, startTransition] = useTransition();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setNote("");
    setError(null);
    onClose();
  };
  const approve = target?.approve ?? true;

  return (
    <Dialog open={target !== null} onClose={close} title={approve ? "Approve this change?" : "Reject this change?"}>
      {target && (
        <div className="flex flex-col gap-4">
          <ChangeLine request={target.request} />
          <p className="text-sm text-[var(--color-text)]">
            <span className="font-medium">Reason given by {target.request.requestedByName}: </span>
            {target.request.reason}
          </p>
          <p className="text-sm text-[var(--color-text-muted)]">
            {approve
              ? `${target.request.proposedName} becomes the second approver immediately and ${target.request.currentName} loses approval authority. Approvals already given stay on record unchanged. Your decision is recorded permanently.`
              : `${target.request.currentName} stays the second approver. Your decision is recorded permanently.`}
          </p>
          <TextAreaField
            label="Note (optional)"
            value={note}
            maxLength={500}
            rows={2}
            onChange={(e) => setNote(e.currentTarget.value)}
          />
          {error && <Banner tone="danger">{error}</Banner>}
          <DialogActions
            onCancel={close}
            pending={isPending}
            danger={!approve}
            confirmLabel={approve ? "Approve change" : "Reject change"}
            onConfirm={() => {
              setError(null);
              startTransition(async () => {
                const result = await decideApproverChangeAction(slug, target.request.requestId, approve, note);
                if (result.error) return setError(result.error);
                setNote("");
                onDone({
                  tone: "success",
                  text: approve
                    ? `${target.request.proposedName} is now the second approver.`
                    : `Request rejected. ${target.request.currentName} stays the second approver.`,
                });
              });
            }}
          />
        </div>
      )}
    </Dialog>
  );
}

function CancelDialog({ request, onClose, onDone, slug }: DialogBase & { request: ApproverChangeRequest | null }) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setError(null);
    onClose();
  };

  return (
    <Dialog open={request !== null} onClose={close} title="Cancel this request?">
      {request && (
        <div className="flex flex-col gap-4">
          <ChangeLine request={request} />
          <p className="text-sm text-[var(--color-text-muted)]">The current second approver stays in place. The cancelled request stays in the history.</p>
          {error && <Banner tone="danger">{error}</Banner>}
          <DialogActions
            onCancel={close}
            pending={isPending}
            danger
            confirmLabel="Cancel request"
            onConfirm={() => {
              setError(null);
              startTransition(async () => {
                const result = await cancelApproverChangeAction(slug, request.requestId);
                if (result.error) return setError(result.error);
                onDone({ tone: "success", text: "Request cancelled." });
              });
            }}
          />
        </div>
      )}
    </Dialog>
  );
}
