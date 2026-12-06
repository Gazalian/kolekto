/**
 * invite.ts — validation for both invitation kinds (section 19):
 *   · member invite links (MEM-05) — app.create_invite_link, app.redeem_invite_link
 *   · officer invitations (OFF-01) — app.create_officer_invitation
 */

import { z } from "zod";
import { memberNameSchema, memberPhoneSchema } from "./member.ts";

const attributeKeySchema = z.string().trim().regex(/^[a-z][a-z0-9_]{0,38}$/);

export const createInviteLinkSchema = z
  .object({
    communityId: z.string().uuid(),
    groupIds: z.array(z.string().uuid()).default([]),
    allowGroupChoice: z.boolean().default(false),
    allowMultiGroup: z.boolean().default(false),
    approveJoiners: z.boolean().default(false),
    expiresAt: z.string().datetime().optional(),
    maxUses: z.number().int().positive().optional(),
    label: z.string().trim().max(60).optional(),
    /** Which of the community's member fields the join form shows. */
    askedAttributeKeys: z.array(attributeKeySchema).max(10).default([]),
    /** Which of those must be answered. A subset, always. */
    requiredAttributeKeys: z.array(attributeKeySchema).max(10).default([]),
  })
  .superRefine((value, ctx) => {
    const asked = new Set(value.askedAttributeKeys);
    if (value.requiredAttributeKeys.some((key) => !asked.has(key))) {
      ctx.addIssue({
        code: "custom",
        path: ["requiredAttributeKeys"],
        message: "A field cannot be required unless the form asks for it",
      });
    }
  });

export type CreateInviteLinkInput = z.infer<typeof createInviteLinkSchema>;

export const redeemInviteLinkSchema = z.object({
  token: z.string().trim().min(1, "Invite link is missing its token"),
  fullName: memberNameSchema,
  phoneE164: memberPhoneSchema,
  email: z.string().trim().email().optional(),
  groupIds: z.array(z.string().uuid()).default([]),
  /**
   * Answers to the community's fields. Which keys are accepted and which are
   * required is decided by the invitation server-side — this schema only checks
   * the shape, because a joiner's browser has no authority over either.
   */
  attributes: z.record(z.string(), z.string()).default({}),
});

export type RedeemInviteLinkInput = z.infer<typeof redeemInviteLinkSchema>;

export const OFFICER_ROLES = ["owner", "admin", "treasurer", "collector", "viewer"] as const;
export type OfficerRole = (typeof OFFICER_ROLES)[number];

export const createOfficerInvitationSchema = z
  .object({
    communityId: z.string().uuid(),
    role: z.enum(OFFICER_ROLES),
    title: z.string().trim().min(2).max(60).optional(),
    inviteeName: z.string().trim().max(120).optional(),
    inviteePhoneE164: memberPhoneSchema.optional(),
    inviteeEmail: z.string().trim().email().optional(),
  })
  .refine((v) => v.inviteePhoneE164 || v.inviteeEmail, {
    message: "An officer invitation needs a phone number or an email address",
    path: ["inviteeEmail"],
  });

export type CreateOfficerInvitationInput = z.infer<typeof createOfficerInvitationSchema>;

// ── Permission-based officials (20261208100100) ─────────────────────────────
// Shape only: which permissions the caller may give is decided by the
// database (app.permissions_assignable_by), at save and at acceptance.

const permissionKeySchema = z.string().regex(/^[a-z_]+\.[a-z_]+$/, "Unknown permission");
const permissionListSchema = z.array(permissionKeySchema).max(60).transform((list) => [...new Set(list)].sort());
export const officialTitleSchema = z
  .string()
  .trim()
  .min(2, "Give an office or title of at least 2 characters")
  .max(60, "Keep the office or title under 60 characters");

export const createOfficialInvitationSchema = z
  .object({
    communityId: z.string().uuid(),
    title: officialTitleSchema,
    permissions: permissionListSchema,
    delegationScope: permissionListSchema.default([]),
    inviteeName: z.string().trim().min(2, "Give the person's full name").max(120),
    inviteePhoneE164: memberPhoneSchema.optional(),
    inviteeEmail: z.string().trim().email("Enter a valid email address").optional(),
  })
  .refine((v) => v.inviteePhoneE164 || v.inviteeEmail, {
    message: "Add an email address or a phone number so the invitation can reach them",
    path: ["inviteeEmail"],
  });

export type CreateOfficialInvitationInput = z.infer<typeof createOfficialInvitationSchema>;

export const setOfficialAccessSchema = z.object({
  officerTermId: z.string().uuid(),
  title: officialTitleSchema,
  permissions: permissionListSchema,
  /** Undefined keeps the current scope (and only an owner may change it). */
  delegationScope: permissionListSchema.optional(),
});

export type SetOfficialAccessInput = z.infer<typeof setOfficialAccessSchema>;

export const invitationTokenSchema = z.object({
  token: z.string().trim().min(1, "Missing invitation token"),
});
