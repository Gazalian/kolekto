import type { ApproverChangeRequest, GovernanceContact, WithdrawalApproverCandidate, WithdrawalApproverDesignation } from "@kolekto/db";
import { describe, expect, it } from "vitest";

import { approverErrorMessage, approverPanelState, officeLabel, personWithOffice, requestSummary } from "./approver-view.ts";

const OWNER = "u0";

const designation = (over: Partial<WithdrawalApproverDesignation>): WithdrawalApproverDesignation => ({
  designationId: "d1",
  userId: "u1",
  fullName: "Dayo Admin",
  designatedByName: "Amaka Owner",
  startedAt: "2026-11-20T10:00:00.000Z",
  endedByName: null,
  endedAt: null,
  active: true,
  eligible: true,
  officerRole: "admin",
  office: "Financial Secretary",
  ...over,
});
const candidate = (over: Partial<WithdrawalApproverCandidate>): WithdrawalApproverCandidate => ({
  userId: "u1",
  fullName: "Dayo Admin",
  officerRole: "admin",
  officerTitle: "Financial Secretary",
  officerSince: "2026-11-01T00:00:00.000Z",
  designated: false,
  ...over,
});
const contact: GovernanceContact = {
  userId: "u9",
  fullName: "Chidi Admin",
  office: "General Secretary",
  since: "2026-11-01T00:00:00.000Z",
  designatedByName: "Amaka Owner",
  eligible: true,
};
const request = (over: Partial<ApproverChangeRequest>): ApproverChangeRequest => ({
  requestId: "r1",
  status: "pending",
  currentName: "Dayo Admin",
  currentOffice: "Financial Secretary",
  proposedUserId: "u2",
  proposedName: "Efe Admin",
  proposedOffice: "Treasurer",
  reason: "Dayo is stepping back this term",
  requestedByName: "Amaka Owner",
  requestedAt: "2026-12-01T10:00:00.000Z",
  decidedByName: null,
  decidedAt: null,
  decisionNote: null,
  requestedByMe: true,
  canDecide: false,
  canCancel: true,
  ...over,
});

describe("officer labels", () => {
  it("names an officer as Name — Office, using the title first, then the role", () => {
    expect(officeLabel("General Secretary", "admin")).toBe("General Secretary");
    expect(officeLabel("  ", "owner")).toBe("Owner");
    expect(officeLabel(null, null)).toBeNull();
    expect(personWithOffice("Chidi Admin", "General Secretary")).toBe("Chidi Admin — General Secretary");
    expect(personWithOffice("Chidi Admin", null)).toBe("Chidi Admin");
    expect(requestSummary(request({}))).toBe("Dayo Admin — Financial Secretary → Efe Admin — Treasurer");
  });
});

describe("approverPanelState", () => {
  it("asks for the notification contact before anything else", () => {
    const s = approverPanelState({ history: [], candidates: [candidate({})], contact: null, requests: [], viewerUserId: OWNER });
    expect(s.notice).toBe("no_contact");
    expect(s.canDesignate).toBe(false);
  });

  it("with a contact and nobody designated, offers the first designation from eligible officers, never the viewer", () => {
    const s = approverPanelState({
      history: [],
      candidates: [candidate({}), candidate({ userId: OWNER, fullName: "Amaka Owner", officerRole: "owner", officerTitle: null })],
      contact,
      requests: [],
      viewerUserId: OWNER,
    });
    expect(s.notice).toBe("none_designated");
    expect(s.canDesignate).toBe(true);
    expect(s.choices).toEqual([{ userId: "u1", label: "Dayo Admin — Financial Secretary" }]);
    expect(s.contact).toEqual({ label: "Chidi Admin — General Secretary", eligible: true });
  });

  it("asks the owner to invite an admin when nobody else is eligible", () => {
    const s = approverPanelState({ history: [], candidates: [], contact, requests: [], viewerUserId: OWNER });
    expect(s.needsAdmin).toBe(true);
    expect(s.canDesignate).toBe(false);
  });

  it("shows the one current approver as Name — Office and offers a replacement request, not a direct change", () => {
    const s = approverPanelState({
      history: [designation({})],
      candidates: [candidate({ designated: true }), candidate({ userId: "u2", fullName: "Efe Admin", officerTitle: null })],
      contact,
      requests: [],
      viewerUserId: OWNER,
    });
    expect(s.current).toMatchObject({ label: "Dayo Admin — Financial Secretary", status: "active", designatedByName: "Amaka Owner" });
    expect(s.canDesignate).toBe(false);
    expect(s.canRequestChange).toBe(true);
    expect(s.choices).toEqual([{ userId: "u2", label: "Efe Admin — Admin" }]);
    expect(s.notice).toBeNull();
  });

  it("does not let the sitting approver request their own replacement", () => {
    const s = approverPanelState({
      history: [designation({ userId: OWNER, fullName: "Amaka Owner", officerRole: "owner", office: "Chair" })],
      candidates: [candidate({ userId: OWNER, designated: true }), candidate({ userId: "u2" })],
      contact,
      requests: [],
      viewerUserId: OWNER,
    });
    expect(s.canRequestChange).toBe(false);
    expect(s.requestBlockedReason).toMatch(/another owner must request your replacement/);
  });

  it("holds further requests while one is pending, and splits decided ones into history", () => {
    const s = approverPanelState({
      history: [designation({})],
      candidates: [candidate({ designated: true }), candidate({ userId: "u2" })],
      contact,
      requests: [request({}), request({ requestId: "r0", status: "rejected", decidedByName: "Sola Admin" })],
      viewerUserId: OWNER,
    });
    expect(s.pending?.requestId).toBe("r1");
    expect(s.canRequestChange).toBe(false);
    expect(s.decided.map((r) => r.requestId)).toEqual(["r0"]);
  });

  it("marks an approver who lost their role or account as not eligible, and warns", () => {
    const s = approverPanelState({ history: [designation({ eligible: false, officerRole: null, office: null })], candidates: [], contact, requests: [], viewerUserId: OWNER });
    expect(s.current).toMatchObject({ status: "not_eligible", statusLabel: "Not eligible", label: "Dayo Admin" });
    expect(s.current!.statusHelp).toMatch(/cannot approve/);
    expect(s.notice).toBe("none_effective");
    expect(s.hasEffectiveApprover).toBe(false);
  });

  it("keeps ended designations as history with who ended them", () => {
    const s = approverPanelState({
      history: [
        designation({ designationId: "d2", userId: "u2", fullName: "Efe Admin", office: "Treasurer" }),
        designation({ active: false, eligible: false, endedAt: "2026-11-20T12:00:00.000Z", endedByName: "Sola Admin" }),
      ],
      candidates: [],
      contact,
      requests: [],
      viewerUserId: OWNER,
    });
    expect(s.current?.label).toBe("Efe Admin — Treasurer");
    expect(s.past).toEqual([
      { designationId: "d1", label: "Dayo Admin — Financial Secretary", designatedAt: "2026-11-20T10:00:00.000Z", designatedByName: "Amaka Owner", endedAt: "2026-11-20T12:00:00.000Z", endedByName: "Sola Admin" },
    ]);
  });
});

describe("approverErrorMessage", () => {
  it("explains each refusal without database prose", () => {
    expect(approverErrorMessage("FORBIDDEN")).toMatch(/permission/);
    expect(approverErrorMessage("WITHDRAWAL_APPROVER_NOT_ELIGIBLE")).toMatch(/current admin of this community.*never an owner/);
    expect(approverErrorMessage("WITHDRAWAL_APPROVER_SELF")).toMatch(/cannot choose yourself/);
    expect(approverErrorMessage("WITHDRAWAL_APPROVER_CHANGE_NEEDS_APPROVAL")).toMatch(/request a replacement/);
    expect(approverErrorMessage("SECOND_APPROVER_REQUIRED")).toMatch(/different owner or admin/);
    expect(approverErrorMessage("INDEPENDENT_APPROVER_REQUIRED")).toMatch(/person proposed/);
    expect(approverErrorMessage("GOVERNANCE_CONTACT_REQUIRED")).toMatch(/notify/);
    expect(approverErrorMessage("CHANGE_PENDING")).toMatch(/already waiting/);
    expect(approverErrorMessage("SOMETHING_ELSE")).toMatch(/could not be changed/);
    expect(approverErrorMessage("WITHDRAWAL_APPROVER_OWNER")).toMatch(/An owner of the community cannot be its second approver/);
    expect(approverErrorMessage("WITHDRAWAL_APPROVER_MAIN_OWNER")).toBe(approverErrorMessage("WITHDRAWAL_APPROVER_OWNER"));
  });
});

describe("approverPanelState — owners and confirmed email (20261212100000, 20261212100200)", () => {
  const MAIN = "u-main";
  // The database reports a sitting approver who is an owner as not eligible (20261212100200).
  const ownerSitting = designation({ userId: MAIN, fullName: "Amaka Owner", officerRole: "owner", office: "President", eligible: false });
  const coOwnerSitting = designation({ userId: "co", fullName: "Bola CoOwner", officerRole: "owner", office: "Vice President", eligible: false });
  const unconfirmedAdmin = designation({ userId: "adm", fullName: "Dayo Admin", officerRole: "admin", office: "Financial Secretary" });

  it("never offers the viewer or anyone the database left out of the candidate list", () => {
    const s = approverPanelState({
      history: [],
      candidates: [candidate({ userId: "adm2", fullName: "Chidi Admin", officerRole: "admin", officerTitle: null })],
      contact,
      requests: [],
      viewerUserId: MAIN,
      candidatesLoaded: true,
    });
    expect(s.choices.map((c) => c.userId)).toEqual(["adm2"]);
    expect(s.canDesignate).toBe(true);
  });

  it("an invited co-owner sitting as approver: kept, but shown unable to approve, and a replacement is asked for", () => {
    const s = approverPanelState({
      history: [coOwnerSitting],
      candidates: [candidate({ userId: "adm2" })],
      contact,
      requests: [],
      viewerUserId: MAIN,
      candidatesLoaded: true,
    });
    expect(s.current?.status).toBe("not_eligible");
    expect(s.hasEffectiveApprover).toBe(false);
    expect(s.notice).toBe("none_effective");
    expect(s.current?.statusHelp).toMatch(/now an owner of the community.*cannot approve.*request a replacement/);
    expect(s.canRequestChange).toBe(true);
  });

  it("the main owner, or a successor who became owner, sitting as approver reads the same way", () => {
    const s = approverPanelState({ history: [ownerSitting], candidates: [], contact, requests: [], viewerUserId: "co", candidatesLoaded: true });
    expect(s.current?.status).toBe("not_eligible");
    expect(s.hasEffectiveApprover).toBe(false);
    expect(s.current?.statusHelp).toMatch(/owner cannot be its second approver/);
  });

  it("an owner sitting as approver cannot request their own replacement from the screen", () => {
    const s = approverPanelState({ history: [coOwnerSitting], candidates: [candidate({ userId: "adm2" })], contact, requests: [], viewerUserId: "co", candidatesLoaded: true });
    expect(s.canRequestChange).toBe(false);
    expect(s.requestBlockedReason).toMatch(/another owner must request your replacement/);
  });

  it("flags a non-owner approver the owner's candidate list omits (email not confirmed), without calling them unable to approve", () => {
    const s = approverPanelState({ history: [unconfirmedAdmin], candidates: [], contact, requests: [], viewerUserId: "co", candidatesLoaded: true });
    expect(s.current?.status).toBe("active");
    expect(s.hasEffectiveApprover).toBe(true);
    expect(s.current?.statusHelp).toMatch(/can still approve withdrawals.*confirmed email.*Request a replacement/);
  });

  it("does not flag when the candidate list was not loaded (an admin deciding requests)", () => {
    const s = approverPanelState({ history: [unconfirmedAdmin], candidates: [], contact, requests: [], viewerUserId: "admin" });
    expect(s.current?.statusHelp).toBeNull();
  });

  it("does not flag an approver who is still a candidate", () => {
    const s = approverPanelState({
      history: [designation({ userId: "co" })],
      candidates: [candidate({ userId: "co", designated: true })],
      contact,
      requests: [],
      viewerUserId: MAIN,
      candidatesLoaded: true,
    });
    expect(s.current?.statusHelp).toBeNull();
  });
});
