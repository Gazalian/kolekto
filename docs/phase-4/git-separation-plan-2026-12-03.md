# Git separation plan — working tree on `feat/frontend-redesign` (session 81, 2026-12-03)

**Status: proposal only.** Nothing has been moved, branched, staged, committed or pushed. Every step below
needs the owner's explicit approval.

The working tree holds about 195 changed entries from sessions 75–81 on top of the redesign commits
(`5ccbbbd`…`d193c35`). They belong to five pieces of work. Because the migrations form one ordered chain and
several files contain hunks from more than one piece, the safest shape is a **stack** of branches, each based
on the previous one, merged in this order:

| # | Branch (suggested) | Base | Sessions | Migrations |
|---|---|---|---|---|
| 1 | `feat/frontend-redesign` (current) | `main` | brand | none |
| 2 | `feat/collection-creation-fundraiser` | 1 | 75–76 | `20261130100000`, `20261201100000` |
| 3 | `feat/recurring-collections` | 2 | 77–78 | `20261202100000`, `20261203100000`, `20261203100100`, `20261203100200` |
| 4 | `feat/payment-reliability-notifications` | 3 | 79–81 | `20261204100000`…`100300`, `20261205100000`…`100200` |
| — | tooling (itest, invariants, verify) | rides with 4 | 79–81 | none |

A branch cannot be merged ahead of the one below it. Its migrations, pgTAP tests and generated types assume
the earlier migrations exist.

## Never commit

- `qa-out/` (screenshots)
- `supabase/pending-migrations/` (two drafts; they were not part of the applied chain)
- `docs/database/evidence/m13.2-final-corrections/runtime/479eeb29/` (local run evidence; commit only if the
  owner wants run evidence in the repo)
- `tests/e2e/itest.local/` is already git-ignored; keep it that way

## 1 — frontend redesign (current branch)

Whole files:
- `packages/ui/src/tokens.css`, `packages/ui/src/index.ts`, `packages/ui/src/components/Table.tsx`, `Art.tsx`,
  `NavIcons.tsx`, `Signature.tsx`
- `apps/web/app/globals.css`, `apps/web/app/layout.tsx`, `apps/web/app/not-found.tsx`, `apps/web/app/page.tsx`
- `apps/web/components/AppShell.tsx`, `AuthenticatedTopBar.tsx`, `Avatar.tsx`, `NotificationBell.tsx`,
  `UserMenu.tsx`, `ThemeToggle.tsx`
- `apps/web/lib/theme.ts`, `apps/web/lib/avatar-file.ts` (+ test), `apps/web/lib/avatar-resize.ts`
- `apps/web/app/account/*` (AccountForm, AvatarUploader, PayoutAccounts, PersonalVerification, page,
  ProfileSections, SectionHeader)
- `apps/web/app/communities/page.tsx`, `apps/web/app/(onboarding)/setup/type/TypePicker.tsx`,
  `apps/web/app/(onboarding)/welcome/WelcomeOptions.tsx`
- `apps/web/app/c/[slug]/page.tsx`, `activity/page.tsx`, `members/MembersClient.tsx`,
  `members/[memberId]/MemberDetailClient.tsx`, `settings/SettingsClient.tsx`, `verification/page.tsx`
- `apps/web/app/notifications/NotificationsPageClient.tsx`
- `apps/web/app/[communitySlug]/page.tsx`, `FindYourself.tsx`, `payment/receipt/page.tsx`,
  `payment/ReceiptView.tsx`
- `apps/web/public/brand/pattern/gather-*.svg`
- `docs/brand/brand-guide.md`, `docs/brand/brand-personality.md`, `docs/brand/kit/build_logo.py`

Check before staging: `ReceiptView.tsx` and `[communitySlug]/page.tsx` showed no payment-logic lines in the
keyword scan. Confirm by reading the diff once.

## 2 — collection creation, fundraiser, images, quantities (sessions 75–76)

Whole files:
- `supabase/migrations/20261130100000_collection_publish_readiness_and_opening.sql`,
  `20261201100000_fundraiser_gallery_progress_and_anonymity.sql`
- `supabase/tests/80_collection_publish_readiness.sql`, `81_fundraiser_gallery_progress_anonymity.sql`
- `apps/web/app/c/[slug]/collections/new/*` (NewCollectionForm, ReviewPanel, flows + test, readiness + test)
- `apps/web/app/c/[slug]/collections/GalleryEditor.tsx`, `IntegerField.tsx`, `numeric-input.ts`,
  `collection-dates.ts`, `CoverUploader.tsx`, `ItemsEditor.tsx`, `StoryEditor.tsx`, `TiersEditor.tsx`
- `apps/web/app/[communitySlug]/[collectionSlug]/FundraiserParts.tsx`, `ProductCard.tsx`,
  `checkout-fundraiser-and-stock.test.ts`
- `apps/web/components/CollectionTicket.tsx`, `FramedImage.tsx`, `ImageViewer.tsx`, `QuantityStepper.tsx`,
  `RichTextField.tsx`
- `apps/web/lib/collection-gallery.ts`, `fundraising.ts` (+ test), `rich-text.tsx` (+ test)
- `apps/web/package.json` (tiptap + marked) and the matching `package-lock.json` entries
- `apps/worker/src/collection-opening.ts`, `apps/worker/test/collection-opening.test.ts`
- `packages/domain/src/contribution-window.ts` (+ test)
- `tests/e2e/collection-types.spec.ts`, `tests/e2e/mobile/mobile-wizard.spec.ts`
- pgTAP edits: `08_collections_and_obligations.sql` (20261130)

## 3 — recurring collections (sessions 77–78)

Whole files:
- `supabase/migrations/20261202100000_recurring_period_tracking.sql`,
  `20261203100000_recurring_amount_change_approval.sql`, `20261203100100_amount_change_requests_guard.sql`,
  `20261203100200_open_due_periods_on_publish.sql`
- `supabase/tests/82_recurring_period_tracking.sql`, `83_recurring_amount_change_approval.sql`,
  `84_open_due_periods_on_publish.sql`
- `packages/domain/src/recurring-periods.ts` (+ test), `packages/db/src/recurring.ts`
- `apps/web/app/c/[slug]/collections/RecurrenceEditor.tsx`
- `apps/web/app/c/[slug]/collections/[collectionSlug]/AmountChangePanel.tsx`, `RecurringPeriodsPanel.tsx`,
  `RecurringPlanSettings.tsx`, `recurring-actions.ts`, `continue/page.tsx`
- `apps/web/lib/recurring-due.ts` (+ test)
- pgTAP edits: `03_money_invariants.sql`, `13_collection_types.sql`, `78_checkout_pass_revalidation.sql`,
  `79_member_removal_lock_hardening.sql`
- `scripts/verify/member-removal-concurrency.mjs`

## 4 — payment reliability and notifications (sessions 79–81)

Whole files:
- `supabase/migrations/20261204100000_payment_attempt_reconciliation.sql`,
  `20261204100100_reminder_delivery_truth.sql`, `20261204100200_open_bulk_email_class.sql`,
  `20261204100300_public_recurring_plan_dates.sql`, `20261205100000_late_payment_recheck.sql`,
  `20261205100100_payment_review_resolution.sql`, `20261205100200_payment_started_send_check.sql`
- `supabase/tests/85`–`91`
- pgTAP edits: `38_notification_rate_limits.sql`, `44_notification_quota_controls.sql`,
  `51_m13_3_send_time_recheck.sql`
- `packages/payments/src/late-check.ts`, `payment-review.ts`, `retry.ts`, `sweep.ts`, `index.ts`;
  tests `late-check.test.ts`, `checkout-refusal.test.ts`, `sweep.test.ts`
- `packages/db/src/payments.ts`, `collection-money.ts`
- `packages/adapters/test/ses-email-provider.test.ts`
- `apps/worker/src/payment-sweep.ts`, `payment-review-cli.ts`, `notification-payment.ts`,
  `notification-eligibility.ts`, `notification-rate-limit.ts`; `apps/worker/package.json`
  (`payment-review` script)
- `apps/worker/test/payment-sweep.test.ts`, `notification-payment.test.ts`, `notification-rate-limit.test.ts`
- `apps/worker/test/integration/*` (three files; session 81 updates for the reviewed caps, claim bound and
  stale-email skip)
- `apps/web/app/[communitySlug]/[collectionSlug]/actions.ts`, `payment/callback/PaymentCallback.tsx`
- `apps/web/app/c/[slug]/collections/[collectionSlug]/money-actions.ts`, `MoneyPanel.tsx`,
  `RemindersPanel.tsx`, `ReminderOutcomes.tsx`, `preview/page.tsx`
- `apps/web/lib/payments/in-progress-message.ts` (+ test), `reminder-delivery.ts` (+ test),
  `apps/web/lib/pdf/brand.ts`
- `scripts/invariants/run-all.mjs`
- `docs/phase-4/payment-integration-status-2026-11-12.md`, this plan
- pgTAP `01_rls_coverage.sql`: its hunks for the server-only tables (20261205)

## Mixed files — split by hunk (`git add -p`)

| File | Pieces | What goes where |
|---|---|---|
| `apps/web/app/[communitySlug]/[collectionSlug]/CollectionView.tsx` | 1, 2, 3, 4 | class/token changes → 1; gallery/stock/progress → 2; due dates/periods → 3; under-review states → 4 |
| `ContributeForm.tsx` (same folder) | 1, 2, 3, 4 | styling → 1; quantities/stock → 2; period choice → 3; retry/under-review → 4 |
| `[communitySlug]/[collectionSlug]/page.tsx` | 2, 3 | fundraiser read → 2; recurring fields → 3 |
| `c/[slug]/collections/[collectionSlug]/CollectionDetailClient.tsx` | 1, 3, 4 | |
| `FinancialOverview.tsx`, `SettingsPanel.tsx`, `[collectionSlug]/page.tsx` (owner) | 1, 3 | |
| `c/[slug]/collections/CollectionsClient.tsx`, `c/[slug]/collections/actions.ts` | 1/2, 3 | |
| `c/[slug]/overview-parts.tsx` | 1, 3 | |
| `apps/web/lib/status-display.ts` (+ test) | 1, 4 | |
| `packages/db/src/public-read.ts` | 2, 3, 4 | fundraiser/stock → 2; recurrence fields → 3; opened-period dates (20261204100300) → 4 |
| `packages/db/src/write.ts` | 2, 3 | gallery/fundraiser → 2; recurring → 3 |
| `packages/db/src/types.ts`, `packages/db/src/index.ts`, `packages/domain/src/index.ts` | 2, 3 | exports |
| `packages/validation/src/collection.ts` (+ test) | 2, 3 | opening → 2; `recurringPlanTermsSchema` → 3 |
| `packages/payments/src/orchestrator.ts` | 3, 4 | recurring obligation → 3; review/late paths → 4 |
| `apps/worker/src/index.ts` | 2, 3, 4 | opening loop → 2; recurring sender state → 3; sweep/late-check → 4 |
| `apps/worker/src/notification-email-templates.ts` (+ test), `notification-sender.ts`, `notification-sender-state.ts` | 3, 4 | recurring reminder copy → 3; payment-email wording → 4 |
| `scripts/itest/itest.mjs` | 3 (+ tooling) | |
| `supabase/tests/01_rls_coverage.sql`, `02_grant_matrix.sql` | 2, 3, 4 | each hunk names its migration |
| `tests/e2e/contributor.spec.ts` | 2, 4 | |
| `package-lock.json` | 2 | tiptap/marked only; regenerate with `npm install` on branch 2 rather than hand-splitting |

## Shared dependencies and risks

- **Migration order is the hard constraint.** Branch 4's `20261204100300` reads columns from `20261202100000`
  (branch 3). Branch 3's `20261202100000` follows `20261130100000` (branch 2). Merging out of order would apply
  a migration that references objects that do not exist yet.
- **Edited, never-deployed migrations:** `20261204100000`, `…100100` and `…100300` were edited in session 80, and
  `20261205100200` was edited in session 81. They have never been applied to staging or production. Do not
  apply an older copy anywhere.
- **Hunk splitting can leave a branch that does not compile.** After each split: `npx tsc --build`, the web,
  worker and payments unit suites, lint, and invariants, plus pgTAP on an itest reset of that branch's chain.
- **`package-lock.json`:** regenerate it per branch; do not split it by hand.
- **Generated or local-only files** are already ignored: `.next*`, `apps/worker/dist`, `.env*`,
  `tests/e2e/itest.local`.

## Alternative (simpler, less reviewable)

Two branches: redesign only (1) and everything else (2+3+4) as one feature branch. This needs hunk splits only
for the styling hunks in the mixed web files. It produces one very large review.

---

## Session 82 verification of this plan (2026-12-03) — corrections

Checked against the live working tree (imports of every workstream-1 and -2 file, every changed path, the
lockfile diff). Nothing was moved, staged or committed.

**1. Workstream 1 cannot take three files whole.** They use code that exists only in workstream 2, so branch 1
would not compile:

| File | Uses (workstream 2) | Change |
|---|---|---|
| `apps/web/app/c/[slug]/page.tsx` | `lib/rich-text.tsx` (`richTextSummary`) | mixed 1/2 — split by hunk |
| `apps/web/app/[communitySlug]/page.tsx` | `components/CollectionTicket.tsx`, `lib/rich-text.tsx` | mixed 1/2 — split by hunk |
| `apps/web/app/globals.css` | rich-text editor / rendered Markdown styles | mixed 1/2 — editor rules → 2 |

**2. `new/ReviewPanel.tsx` is mixed 2/3**: its recurring summary uses `formatPeriodDate` from
`packages/domain/src/recurring-periods.ts` (workstream 3).

**3. Workstreams 3 and 4 cannot be separated without writing code that never existed.**
`RecurringPeriodsPanel.tsx` is a new file (no earlier version to split) and imports `ReminderOutcomes.tsx` and
`lib/reminder-delivery.ts` (workstream 4); the recurring roster and reminder outcome list read the delivery-truth
functions added by `20261204100100` (workstream 4). A workstream-3-only branch would need a hand-made
intermediate panel that was never run or tested.

**Recommendation:** three branches, not four:

| # | Branch | Base | Content |
|---|---|---|---|
| 1 | `feat/frontend-redesign` | `main` | workstream 1 (with the corrections above) |
| 2 | `feat/collection-creation-fundraiser` | 1 | workstream 2 |
| 3 | `feat/recurring-and-payment-reliability` | 2 | workstreams 3 + 4 + tooling |

Branch 3 keeps reviewable history with layer-ordered commits, each of which must type-check on its own:
(a) recurring migrations `20261202100000`…`20261203100200` + pgTAP 82–84, 92 and their edits to 03/13/78/79;
(b) payment-reliability migrations `20261204100000`…`20261205100200` + pgTAP 85–91 and their edits to
01/02/38/44/51; (c) `packages/*` (domain, validation, db, payments, adapters test); (d) `apps/worker`;
(e) `apps/web`; (f) e2e specs, `scripts/*`, docs. The old web compiles against the new package exports because
they are additive — verify with `npx tsc --build` after each commit.

**4. Files the plan did not name** (assignment):

| File | Workstream |
|---|---|
| `apps/web/app/c/[slug]/collections/new/NewCollectionForm.tsx`, `flows.ts` (+test), `readiness.ts` (+test) | 2 (`new/*`); check `NewCollectionForm.tsx` for recurring hunks (RecurrenceEditor wiring → 3) |
| `apps/web/app/account/*` incl. `ProfileSections.tsx`, `SectionHeader.tsx`; `lib/avatar-file.test.ts` | 1 |
| `apps/web/lib/status-display.test.ts` | 1/4 with `status-display.ts` |
| `apps/web/lib/fundraising.test.ts`, `rich-text.test.ts`; `packages/domain/test/contribution-window.test.ts` | 2 |
| `packages/validation/test/collection.test.ts` | 2/3 with `collection.ts` |
| `packages/domain/test/recurring-periods.test.ts`, `apps/web/lib/recurring-due.test.ts` | 3 |
| `apps/web/lib/payments/in-progress-message.test.ts`, `reminder-delivery.test.ts` | 4 |
| `apps/worker/test/notification-email-templates.test.ts` | 3/4 with the templates |
| `apps/worker/test/integration/*.integration.test.ts` (3 files) | 4 |
| `apps/web/public/brand/pattern/gather-ink-night.svg`, `gather-mint.svg` | 1 |
| NEW (session 82) `supabase/tests/92_recurring_frequency_lock.sql` | 3 |
| NEW (session 82) `scripts/verify/payment-reliability-concurrency.mjs` | 4 |
| Session 82 e2e selector fixes: `tests/e2e/collection-creation.spec.ts`, `collections.spec.ts`, `post-publish-reminders.spec.ts` (and the same lines in `collection-types.spec.ts`) | 2 (they follow `RichTextField`) |
| NEW (session 82) `tests/e2e/helpers/forge.ts`, `tests/e2e/helpers/amount.ts`; the stepper/basket, fundraiser, amount-label, `FramedImage` cover-selector and `Item`/`Photo` lookup fixes in `collection-types.spec.ts`, `contributor.spec.ts`, `payments.spec.ts`, `references-and-exports.spec.ts`, `mobile/mobile-wizard.spec.ts` | 2 (they follow session 76's ProductCard/QuantityStepper, presets, `FramedImage`, `ZoomableImage`) |
| Session 82 `contributor.spec.ts` fundraiser audience wording | 2 |
| Session 82 product fix `apps/web/components/AppShell.tsx` (`z-40` on the desktop `<aside>`) | 1 (the sticky/isolated sidebar is the redesign's) |
| Session 82 `tests/e2e/onboarding.spec.ts` (signup on a confirmation-off stack) | 1, or a separate test-only commit — not tied to any workstream |

**5. Never commit — additions.** All of `docs/database/evidence/m13.2-final-corrections/runtime/` (`05844dd8`,
`479eeb29` and `cbccb54d`; the worker integration lane writes a new run folder there on every run).
`tests/e2e/itest.local/` (incl. the session-82 `playwright.mobile.config.ts`) and `apps/web/.next-e2e/` are
already git-ignored.

**6. `package-lock.json` confirmed:** the diff only adds the tiptap / prosemirror / `@floating-ui` / `marked` /
`linkifyjs` tree (0 removed lines) for `apps/web/package.json`'s five new dependencies → branch 2. Regenerate
with `npm install` on branch 2 rather than hand-splitting.

## Session 83 additions (2026-12-04)

Nothing was moved, staged or committed. Three branches as recommended above (approved by the owner in
session 83): `feat/frontend-redesign` → `feat/collection-creation-fundraiser` → `feat/recurring-and-payment-reliability`.

| File | Branch | Commit (branch 3 layer) |
|---|---|---|
| NEW `supabase/tests/93_bulk_send_limits.sql` (bulk L4 boundary at 500, class independence, bulk L1) | 3 | (b), with `20261204100200_open_bulk_email_class.sql` |
| `apps/worker/test/integration/notification-worker-runtime.integration.test.ts` — RT-3 and M13.3-A/B/C1/C2 redesigned for the publisher notice and the member's confirmation; new M13.3-D (two members, preview count, L5 spacing, replay, exact mailboxes); CFG-REVOKED accepts the terminated in-flight poll before the fatal 28P01 | 3 | (d) |
| `apps/worker/test/integration/notification-worker-reliability.integration.test.ts` — F14-LOCK waits for the whole `worker_database_timeouts` line | 3 | (d) |

**Never commit — additions.** Every new run folder under `docs/database/evidence/m13.2-final-corrections/runtime/`
(session 83 wrote `d6b409f0`, `f0833a9b`, `78a2cb4c` and later runs).

**Migration order is unchanged:** branch 2 carries `20261130100000`, `20261201100000`; branch 3 carries
`20261202100000`…`20261203100200` then `20261204100000`…`20261205100200`. pgTAP 93 needs `20261204100200`
(bulk caps 500/day, 1/s), so it must not land before commit (b).

## Session 84 — what was done (2026-12-04)

The plan above was carried out:
- branches `feat/frontend-redesign` (#39 → `main`), `feat/collection-creation-fundraiser` (#40 → branch 1) and `feat/recurring-and-payment-reliability` (#41 → branch 2);
- pushed without force;
- not merged.

**Method.**
- Each branch was built in a separate worktree by a script that writes, per file, either the base version, the whole session-83 version, or chosen hunks of it, with small exact edits.
- A file keeps the nearest earlier branch's version until its own branch.
- The original working tree was not touched. Its full state is kept in the local ref `refs/backup/session84-pre-split`, which is not pushed.

**Deviations from the plan, and why**
- **Branch 1 starts with a merge of `origin/main`** (`1f88302`). It brings only `scripts/verify/member-removal-concurrency.mjs` (PR #37), which is byte-identical to the working copy.
- **Moved to branch 1:**
  - `apps/web/lib/pdf/brand.ts`: the `invariant-allow` for its SVG `toFixed`;
  - `MoneyPanel.tsx` hunk 1: the `eslint-disable` for its mount-time refresh.

  Both fix code from branch 1's own brand commits. Without them, branch 1 fails invariants and lint.
- **`CollectionView.tsx` and `ContributeForm.tsx` have no branch-1 hunks.** Their restyle sits on the same lines as the fundraiser, stock and date-window changes, so it ships in branch 2.
- **Branch 1 whole:** `FinancialOverview.tsx` and `overview-parts.tsx`, which are pure styling.
- **Split 1/2 by hunk:** `CollectionsClient.tsx`, `c/[slug]/page.tsx`, `[communitySlug]/page.tsx` and `globals.css`. In branch 1:
  - the plain `Link` card stays;
  - plain-text descriptions stay;
  - no rich-editor CSS.
- **`CollectionDetailClient.tsx` is split 1/2/3.**
- **Hunk-split 2/3**, because they contain branch-2 hunks:
  - the owner `page.tsx`, `SettingsPanel`, `continue/page.tsx` and `preview/page.tsx`;
  - the public checkout `actions.ts`;
  - `NewCollectionForm`, `ReviewPanel` and `flows.ts`;
  - `public-read.ts`, `write.ts`, and validation (+ its test);
  - `db/payments.ts`: hunk 3, `setContributionDisplayChoice`, goes to branch 2;
  - the worker `index.ts` and `collection-opening.ts` (+ its test);
  - pgTAP 01 and 02;
  - `itest.mjs`: its scheduled-opening grant goes to branch 2;
  - `contributor.spec` and `collection-types.spec`;
  - `checkout-fundraiser-and-stock.test.ts`: the "provider refused" `describe` is branch 3.
- **Branch 2 whole:**
  - the public `[collectionSlug]/page.tsx`;
  - `readiness.ts` (+ its test);
  - `numeric-input.ts`.
- **Branch 3 whole:**
  - `lib/status-display.*` (only the `period` map changed);
  - db `types`, db `index` and domain `index`;
  - `flows.test`.
- **Assigned to branch 3 (d):** the two integration tests the plan did not list, `notification-communication-policy` and `payments-orchestrator`.
- **Intermediate code that keeps the earlier behaviour** until the later branch replaces it:
  - branch 2's public "Due" row;
  - branch 2's worker opening tick (scheduled collections only);
  - branch 1's AppShell pre-fix commit, before `7b0af0f` adds `z-40`.
- **Branch 3 commit (c) also carries** the public checkout `actions.ts` and `lib/payments/in-progress-message.ts` (+ its test). Commit (c) alone failed tsc on the packages' new `under_review` outcome.
- **The lockfile was regenerated** with `npm install` on branch 2, starting from branch 1's lockfile, and not copied. It resolved four newer patch versions:
  - `fast-equals` 5.4.7;
  - `prosemirror-history` 1.5.3;
  - `prosemirror-transform` 1.12.8;
  - `prosemirror-view` 1.44.1.
- **`tests/e2e/mobile/mobile-wizard.spec.ts` hunk 1 belongs to branch 1** (it opens the wizard from the bottom tab bar). It was first committed with branch 2; CI on #39 caught it. Fixed by `cef2dbd`, then merged down without content change (`bcc55f8`, `e4d4ae0`).
- **One test literal changed:** the `sk_live_` placeholder in `apps/worker/test/payment-sweep.test.ts` now uses `main`'s `sk_live_stub_` form, because GitHub push protection refused the zero-filled key. Its meaning is unchanged.

**Commits**

| Branch | Commits after its base |
|---|---|
| 1 | `5ccbbbd`…`d193c35` (5, earlier brand work), `1f88302` merge, `00cd96b` `feat(web)`, `7b0af0f` `fix(web)`, `d3e8305` `test(e2e)`, `cef2dbd` `test(e2e)` (mobile wizard) |
| 2 | `4291268` `feat(db)`, `c5c7b82` `feat(collections)`, `4838874` `test(e2e)`, `bcc55f8` merge of branch 1 |
| 3 | `959efb9` `feat(db)` (a), `eed46d5` `feat(db)` (b), `f65facf` `feat(payments)` (c), `b13ea9c` `feat(worker)` (d), `9402509` `feat(web)` (e), `c7b8379` `test(e2e)` (f), `e4d4ae0` merge of branch 2, then the session-84 docs commit |

The validation results are in the status document's Session 84 report.
