import { describe, expect, it } from "vitest";

import {
  describeReminderState,
  reminderBatchTone,
  reminderSendFeedback,
  summariseReminderBatch,
} from "./reminder-delivery.ts";

describe("describeReminderState", () => {
  it("only says sent when the provider accepted the email", () => {
    expect(describeReminderState("sent")?.text).toBe("email sent");
    for (const state of ["queued", "deferred", "deferred:provider_timeout", "in_app", "skipped:opted_out", "failed:provider_rejected"]) {
      expect(describeReminderState(state)?.text).not.toBe("email sent");
    }
  });

  it("explains a deferral by a sending limit", () => {
    expect(describeReminderState("deferred")?.text).toMatch(/sending limit reached/);
    expect(describeReminderState("deferred")?.tone).toBe("warning");
  });

  it("gives the reason for a skip", () => {
    expect(describeReminderState("skipped:already_paid")?.text).toBe("not sent — already paid");
    expect(describeReminderState("skipped:community_notice_missing")?.text).toMatch(/member notice/);
    expect(describeReminderState("skipped:some_new_code")?.text).toBe("not sent — some new code");
  });

  it("marks a failure as something to retry", () => {
    expect(describeReminderState("failed:provider_rejected")).toEqual({ text: "email failed — you can try again", tone: "danger" });
  });

  it("says when only the in-app copy arrived", () => {
    expect(describeReminderState("in_app:opted_out")?.text).toMatch(/Kolekto inbox; email not sent \(opted out/);
  });

  it("returns null with no state", () => {
    expect(describeReminderState(null)).toBeNull();
  });
});

describe("summariseReminderBatch", () => {
  const base = { memberCount: 15, queued: 0, deferred: 1, sent: 10, inApp: 0, skipped: 3, failed: 1, topSkipReason: "already_paid" };

  it("reports every outcome, not the queue size", () => {
    expect(summariseReminderBatch(base)).toBe(
      "15 reminders: 10 emails sent, 1 waiting to send, 3 not sent (mostly: already paid), 1 failed.",
    );
  });

  it("picks the worst tone", () => {
    expect(reminderBatchTone(base)).toBe("danger");
    expect(reminderBatchTone({ ...base, failed: 0 })).toBe("warning");
    expect(reminderBatchTone({ ...base, failed: 0, deferred: 0, skipped: 0, queued: 2 })).toBe("info");
    expect(reminderBatchTone({ ...base, failed: 0, deferred: 0, skipped: 0 })).toBe("success");
  });
});

describe("reminderSendFeedback", () => {
  it("says queued, never sent", () => {
    const { text, tone } = reminderSendFeedback({ queued: 2, skipped: { paid: 1, cooldown: 0, unreachable: 0, ineligible: 0 } });
    expect(text).toBe("Reminder queued for 2 members. Check below for when it is sent. Not queued: 1 already paid.");
    expect(text).not.toMatch(/sent to/);
    expect(tone).toBe("success");
  });

  it("names the period on a recurring plan", () => {
    expect(
      reminderSendFeedback({ queued: 1, skipped: { paid: 0, cooldown: 0, unreachable: 0, ineligible: 0 } }, { periodLabel: "October 2026" }).text,
    ).toBe("Reminder queued for 1 member for October 2026. Check below for when it is sent.");
  });

  it("says plainly when nobody was reminded", () => {
    expect(reminderSendFeedback({ queued: 0, skipped: { paid: 0, cooldown: 2, unreachable: 0, ineligible: 0 } }).text).toBe(
      "Nobody was reminded. Not queued: 2 reminded in the last 24 hours.",
    );
  });
});
