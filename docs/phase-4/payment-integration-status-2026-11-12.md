# Payment integration — status and next steps

**Date:** 2026-11-12  
**Branch:** `feat/payment-receipts-alarms` (sessions 20–24 committed, session 25 uncommitted; cut from `main`, which holds PR #33 merged 2026-11-14)  
**Last commits** (on `main` after the merge):

- `b99660d` Merge pull request #33 from Gazalian/feat/payments-foundation
- `92fe539` docs(payments): status after sessions 14-18
- `8f932bb` fix(itest): itest:reset waits for storage like itest:up
- `a868fc2` feat(payments): local Paystack test opt-in and sandbox runner
- `ae2c215` feat(payments): abandoned checkout waits for its hold
- `771a1a0` fix(adapters): read Paystack webhook id from data.id
- `4063739` docs(payments): correct session 12 status — PR #31 already merged
- `3668131` feat(payments): create member obligation on capture for all-members/groups
- `46b6e16` feat(domain): M8.3b resolver hardening — stock, applied, status, ceiling

**Authoritative docs** (read these before changing anything):

- [`docs/phase-4/paystack-integration-audit-and-plan-2026-11-10.md`](paystack-integration-audit-and-plan-2026-11-10.md) — full architecture, blueprints, security report, roadmap
- [`docs/phase-4/financial-decisions.md`](financial-decisions.md) — decision register (authoritative for all financial choices)
- [`docs/phase-4/pre-integration-readiness-2026-11-10.md`](pre-integration-readiness-2026-11-10.md) — readiness checklist

---

## Latest report — read this first

> Updated at the end of every work session. Replace this whole section each time; older detail lives in the sections below.

**Last updated:** 2026-12-05, session 87: local dev database was 13 migrations behind `main`; applied. See the session 87
block directly below, then the session 86 addendum (its Next list and paste-ready prompt still stand).

### Session 87 — recurring errors on local dev were a stale local database (2026-12-05)

**Reported.** (1) Saving a recurring plan: "function app.update_recurring_plan(unknown, bigint, smallint, smallint, date,
smallint) does not exist". (2) Opening an existing recurring collection: `RangeError: Invalid time value` from
`describePlanEnd` (`packages/domain/src/recurring-periods.ts`) via `CollectionDetailClient.tsx`.

**Cause (one for both).** The local dev database (`supabase_db_kolekto`, 127.0.0.1:54322, `KOLEKTO_ENV=local`) stopped at
`20261126100000`; the 13 migrations `20261130100000` … `20261205100200` had never been applied there.
- (1) `app.update_recurring_plan` is created by `20261202100000`, so it did not exist.
- (2) The same migration adds `grace_days`, `ends_on`, `period_count` to `collection_recurrences`. Without them,
  `recurrence.period_count` is `undefined`, which passes `describePlanEnd`'s `!== null` check, so it calls
  `planPeriod(plan, NaN)` and `Date.toISOString()` throws. Reproduced with `tsx`: `undefined` → `RangeError`;
  `null` → "Runs until you stop it".

**Done.** Applied the 13 migrations to the local dev DB only, in order, one transaction each (via `psql` in the container;
`supabase migration up --local` could not connect), each recorded in `supabase_migrations.schema_migrations`; reloaded the
PostgREST schema cache. Checked: history now ends at `20261205100200` (166 rows); `app.update_recurring_plan(uuid, bigint,
smallint, smallint, date, smallint)` exists; the 13 existing recurring rows now read `period_count`/`ends_on` null and
`grace_days` 0. No code changed. Staging/production untouched.

**Not verified.** Did not click through the wizard or the collection page in the browser after the fix. Collections saved
during the failure have their plan end/grace unsaved — re-save the plan end on them.

**Possible hardening (not done, not asked).** `describePlanEnd` treats `undefined` as a value; a `== null` check (or a
guard in the page) would degrade instead of crashing if the DB and code drift again.

### Session 86 (continued) — stack merged; #44 lands #40 and #41 on `main` (2026-12-05)

**What happened.** The owner merged the three stacked PRs:
- #39 into `main` (`adf35eb`, 03:24 UTC);
- #40 into `feat/frontend-redesign` (`1b9ea26`, 03:49 UTC);
- #41 into `feat/collection-creation-fundraiser` (`2aa57f7`, 04:03 UTC).

GitHub retargets a stacked PR to `main` only when the branch beneath it is deleted on merge. Those branches were kept, so #40 and #41 merged into the feature branches, not `main`. Afterwards `main` held the redesign only.

Verification:
- `1b9ea26` has the same tree as `0286ad7` (branch 2), and `2aa57f7` the same tree as `8f9cb4e` (branch 3). Nothing was lost.
- The session 85–86 docs commit `ca7d54a` was pushed about a minute after #41 merged, so #41 did not include it.
- The note in the CI table above ("This docs commit starts one more run on #41") therefore did not happen. The docs commit was tested as part of #44.

**#44** (`feat/recurring-and-payment-reliability` → `main`, head `ca7d54a`):
- It contains exactly #40 + #41 + `ca7d54a`, with no new code: `git diff 2aa57f7 ca7d54a` shows only this status doc. 156 files, 15 commits.
- CI run `47479126177` passed every check on the first run: invariants, typecheck and unit, migrations and pgTAP, secret and dependency scanning, browser E2E on both shards.
- The owner merged it on 2026-12-05 05:00 UTC as `b1a3177`.

**`main` now** (`b1a3177`):
- Its tree is identical to `ca7d54a`.
- It contains the redesign, collection creation and fundraiser, recurring collections, payment reliability and notifications, and `cross-spawn` 7.1.2.
- 172 migrations, including the 13 new ones `20261130100000` … `20261205100200`.

**Not done (deliberately):**
- **The 13 migrations have NOT been applied to staging or production.** The code on `main` expects them. Apply them to each environment, in order, as a separately approved step, before or together with deploying this code.
- Nothing was deployed.
- The merged branches still exist on GitHub: `feat/frontend-redesign`, `feat/collection-creation-fundraiser`, `feat/recurring-and-payment-reliability` and `fix/cross-spawn-security-audit`. All are fully contained in `main` and can be deleted.
- The local worktrees `../kolekto-split` and `../kolekto-sec` can be removed. `kolekto-split` holds untracked runtime evidence from session 84, which must never be committed.

**Lesson for future stacks:** delete the branch when merging each stacked PR, or retarget the next PR to `main` by hand before merging it.

**Next:**
1. Plan and approve the staging migration run (13 migrations, in order), with its rollback path, then deploy to staging and smoke-test there.
2. Production follows only after staging passes.
3. Optionally delete the merged branches and local worktrees.

**Paste-ready prompt for the next session:**

```
SESSION 87 — KOLEKTO: STAGING MIGRATION PLAN. Read docs/phase-4/payment-integration-status-2026-11-12.md "Latest report"
(session 86 and its addendum). main (b1a3177) now holds #39, #40, #41 (via #44) and #42; its 13 new migrations
(20261130100000 … 20261205100200) are applied nowhere outside local itest and local dev. Task: produce a staging migration plan — per
migration: what it changes, lock/data impact on existing staging data, ordering constraints, the rollback path, and the
post-apply checks (pgTAP subset, smoke tests). Identify which environment each command targets before running anything.
Do NOT apply migrations, deploy, or touch staging/production in this session — plan only, for owner approval.
```


### Session 86 — cross-spawn fix propagated to #39, #40, #41 (2026-12-04/05)

Scope (owner-authorised in session 86): merge commits, pushes of the three feature branches, PR updates and this report.
**No** PR merged, no auto-merge, no deploy, no staging or production access, no remote migration, no Paystack call and no real email.

**#42 verified.**
- Merged on 2026-12-04 17:00 UTC by the owner. Merge commit `764ac14`, containing `afdaa14`.
- `origin/main` changed only `package-lock.json` (3 lines), and it resolves `cross-spawn` 7.1.2.

**Synchronisation:** ordinary `--no-ff` merges, no conflicts, no rebase, no force-push.

| Branch | Before | Merge commit (new tip) | Merged in | Pushed (local = remote) |
|---|---|---|---|---|
| `feat/frontend-redesign` (#39) | `cef2dbd` | `16a4527` | `origin/main` (`764ac14`) | yes |
| `feat/collection-creation-fundraiser` (#40) | `bcc55f8` | `0286ad7` | `feat/frontend-redesign` (`16a4527`) | yes |
| `feat/recurring-and-payment-reliability` (#41) | `2c9631e` | `8f9cb4e`, then this docs commit | `feat/collection-creation-fundraiser` (`0286ad7`) | yes |

- **Why branches 2 and 3 merge their stack parent and not `origin/main` directly:** the parent already contains `origin/main`. Merging `origin/main` into each branch separately would create criss-cross merge bases, and GitHub could then show `main`'s lockfile change inside #40 and #41. This order follows the session-85 plan.
- **Each merge changed only the `node_modules/cross-spawn` entry of `package-lock.json`** (`7.0.6` → `7.1.2`; `version`, `resolved`, `integrity`). Nothing else changed: no migration, payment, worker or notification file.
- **PR diffs are byte-identical before and after the sync:** #39 156 files, #40 70 files, #41 112 files. `cross-spawn` appears in none of them, because the change arrives from `main`.
- **Migration chains:** 159 files on `main`/branch 1, 161 on branch 2 (+2), 172 on branch 3 (+13: `20261130100000` … `20261205100200`, in order). No duplicate versions, and no existing migration changed.

**Local validation per branch tip** (clean `npm ci` in a separate worktree):

| Check | Branch 1 `16a4527` | Branch 2 `0286ad7` | Branch 3 `8f9cb4e` |
|---|---|---|---|
| `npm ls cross-spawn --all` / `npm explain` | one copy, 7.1.2, dev, from eslint@9.39.5 | same | same |
| `npm ls --all` | exit 0 | exit 0 (see note) | exit 0 |
| `npm audit` | critical 0, high 0, moderate 9 | same | same |
| GHSA-ghv9-86vm-4v8m / GHSA-m6qr-m48x-3xhh | not reported | not reported | not reported |
| `scripts/security/audit.mjs` | passed | passed | passed |
| `tsc --build` | clean | clean | clean |
| lint | 0 errors, 1 warning (`VerifyForm.tsx`) | same | same |
| invariants | 7/7 | 7/7 | 7/7 |
| unit tests (web / worker / adapters / config / db / domain / migration / payments / validation) | 571 / 827 / 240 / 75 / 24 / 269 / 38 / 64 / 64 | 619 / 832 / 240 / 75 / 24 / 276 / 38 / 64 / 67 | 658 / 861 / 241 / 75 / 24 / 290 / 38 / 95 / 71 |
| gitleaks `origin/main..tip` | clean | clean | clean |

All unit counts are identical to session 84.

GHSA-w3gc-668g-rf8f (upstream, fixed in 7.1.1) is covered by 7.1.2 by version only. `npm audit` cannot confirm it until GitHub adds it to its global database.

**Branch 2 note: the first local run was invalid and was repeated.**
- `npm ci` hit `EPERM` (a Windows file lock) while cleaning up an optional wasm32 package. It left extraneous folders, so `npm ls --all` exited 1.
- The host then slept during the unit run: one PDF test showed 35,556,877 ms against a 30 s limit, and a vitest worker failed to start. Result: 1 failed and 614 passed out of 615.
- The lockfile entries for those packages are identical on `main`, before the merge, and after it.
- A fresh `npm ci` with no cleanup errors gave the results in the table, including 619/619 web tests.

**Not re-run this session, because no feature code changed:**
- the itest database reset, pgTAP, the worker integration lane, the reliability suite and the payment concurrency verifier;
- the session-84 results stand;
- CI re-ran migrations, pgTAP and E2E on every PR.

**GitHub CI after the sync:**
| PR | Head | invariants | typecheck + unit | migrations + pgTAP | secret + dependency scanning | browser E2E (both shards) |
|---|---|---|---|---|---|---|
| #39 | `16a4527` | pass | pass | pass | **pass** | pass |
| #40 | `0286ad7` | pass | pass | pass | **pass** | pass |
| #41 | `8f9cb4e` | pass | pass | pass | **pass** | pass |

The inherited `cross-spawn` audit failure is resolved on all three PRs. Every check passed on the first run, so no re-run was needed. This docs commit starts one more run on #41.

**Outstanding**
- Moderate advisories already on `main`, which do not fail the gate: `esbuild`, `fast-uri` (4), `minimatch` (2).
- The CI E2E stack-start port clash (54322) can recur (3 times before this session).
- Lint debt on `main` (`MoneyPanel.tsx`) remains until #39 merges.
- Carried over: announcement per-recipient status gap; P3 publisher-notice notes; the invalid-OTP onboarding test needs a confirmation-on stack.

**Next:**
1. Review #39, then merge it.
2. #40 then shows only its own changes against `main`. Retarget it to `main` if GitHub does not, then merge.
3. Same for #41.
4. Separately, plan the approved staging run for the 13 migrations.

**Paste-ready prompt for the next session:**

```
SESSION 87 — KOLEKTO: STACK MERGE FOLLOW-UP. Read docs/phase-4/payment-integration-status-2026-11-12.md "Latest report"
(sessions 86, 85, 84). State: #39 (feat/frontend-redesign -> main), #40 (-> feat/frontend-redesign), #41 (->
feat/collection-creation-fundraiser) are synchronised with main (cross-spawn 7.1.2) and green except as noted above. If the
owner has merged #39 and/or #40: verify each merge, check GitHub retargeted the next PR to main (retarget by hand if not, and
inspect its diff), confirm CI on the retargeted PR, and update this report. Do not merge PRs yourself unless explicitly
authorised. No deploys, staging/production, remote migrations, Paystack or real email.
```


### Session 85 — cross-spawn dependency advisories, security PR #42 (2026-12-04)

Scope (owner-authorised in session 85):
- a new branch from `origin/main`, the narrow dependency fix, local validation, a commit, a push, and a PR against `main`;
- **no** merge, no auto-merge, no change to #39/#40/#41, no deploy, staging, production, Paystack or real email.

**Root cause**
- The audit (`scripts/security/audit.mjs` = `npm audit` failing on high and critical) failed on `cross-spawn@7.0.6`. It is the single copy in the tree: dev-only, required by `eslint@9.39.5` (`^7.0.6`) through `apps/web`'s ESLint tooling.
- Two advisories were published after `main`'s last green CI (2026-11-27):
  - GHSA-ghv9-86vm-4v8m, critical: batch-file command injection, `>=7.0.0 <7.1.0`, published 2026-12-01;
  - GHSA-m6qr-m48x-3xhh, high: backslash argument injection, `>=7.0.4 <7.1.0`, published 2026-12-04.
- Both are Windows-only: they need `cmd.exe` to run a batch file with arguments an attacker controls.
- **Exposure was very low.** ESLint calls `cross-spawn` only for `--inspect-config`, `--env-info`, `--init` and `--mcp`, with fixed arguments. `npm run lint` is `eslint .`, and CI runs Linux without ESLint.

**Fix**
- Branch `fix/cross-spawn-security-audit`, commit `afdaa14`, PR #42.
- `npm update cross-spawn` resolves to **7.1.2** inside ESLint's existing range. It changes 3 lines of `package-lock.json`, with no `package.json` change and no override.
- Why not 7.1.0: upstream's GHSA-w3gc-668g-rf8f (high, Windows, fixed in 7.1.1; not yet in GitHub's global database) affects it.
- Why not 8.0.0: it needs Node 22.13 or later (`.nvmrc` is 22.12.0) and is ESM-only.

**Validation (local; fresh worktree from `origin/main`, clean `npm ci`):**

| Check | Result |
|---|---|
| `npm ls cross-spawn` | one copy, `cross-spawn@7.1.2` |
| `npm ls --all` | exit 0 |
| `npm audit` | critical 0 and high 0; both GHSA ids gone |
| `audit.mjs` | passes (fails on `main`) |
| `tsc --build` | clean |
| invariants | 7/7 |
| unit (web / worker / adapters / config / db / domain / migration / payments / validation) | 486 / 825 / 240 / 75 / 24 / 269 / 38 / 64 / 64, all pass |
| `eslint --env-info` | runs on Windows through `cross-spawn` 7.1.2 |
| gitleaks | clean |

`npm run lint` reports 1 error already on `main`: `MoneyPanel.tsx:422`, `react-hooks/set-state-in-effect`. With 7.0.6 swapped back in, the same ESLint gives the identical result. CI does not run lint, and #39 fixes it.

**CI on #42:**
- The "secret and dependency scanning" job **passes**.
- So do invariants, typecheck and unit, migrations and pgTAP, and E2E shard 2.
- E2E shard 1 failed at "Start the local stack": `0.0.0.0:54322 address already in use`, the same runner port clash as on #39. Re-running only that job passed. **All #42 checks are now green.**

**#39, #40, #41:** unchanged. Their audit stays red until the fix is in their history.
- A dry-run `git merge-tree` of `afdaa14` into each branch is clean and resolves `cross-spawn` to 7.1.2.
- Plan after #42 is merged by an authorised reviewer:
  1. Merge `main` into `feat/frontend-redesign`.
  2. Merge `feat/frontend-redesign` into `feat/collection-creation-fundraiser`.
  3. Merge `feat/collection-creation-fundraiser` into `feat/recurring-and-payment-reliability`.
  4. Push without force, then confirm the audit passes on all three.

**Outstanding**
- Moderate advisories already on `main`, which do not fail the gate: `esbuild` (GHSA-67mh-4wv8-2f99), `fast-uri` (4), `minimatch` (2, via typescript-eslint).
- GHSA-w3gc-668g-rf8f cannot be confirmed by `npm audit` until GitHub adds it to its global database.
- The CI runner port 54322 clash recurs (3 times so far).
- This report was left uncommitted in the main worktree, because session 85 was not authorised to commit to the feature branches. It was committed in session 86.

**Next:**
1. Review and merge #42.
2. Then, in a new session, merge `main` down the stack (#39 → #40 → #41) and confirm the audit passes on each.

**Paste-ready prompt for the next session:**

```
SESSION 86 — KOLEKTO: BRING THE cross-spawn FIX INTO THE STACKED PRs. Read docs/phase-4/payment-integration-status-2026-11-12.md
"Latest report" (sessions 85 and 84). Precondition: PR #42 (fix/cross-spawn-security-audit) is merged into main — verify it.
Then: merge origin/main into feat/frontend-redesign, then feat/frontend-redesign into feat/collection-creation-fundraiser, then
that into feat/recurring-and-payment-reliability (ordinary merges, no rebase, no force-push); confirm package-lock.json resolves
cross-spawn 7.1.2 on each; run tsc + unit tests on each tip; push in order; confirm the "secret and dependency scanning" check
passes on #39, #40 and #41. Commit this uncommitted Session 85 status-doc entry with the branch-3 merge. Not authorised: merging
PRs, auto-merge, deploys, staging/production, Paystack, real email.
```


### Session 84 — branch separation, commits, pushes and stacked PRs (2026-12-04)

Scope (authorised by the owner in session 84):
- create the local branches, commit, push and open the PRs;
- **no** merge, auto-merge, deploy, staging or production access, real Paystack call or real email.

Database work used the local itest stack only.

**Done**
- **Three stacked branches**, built from the session-83 working tree as `docs/phase-4/git-separation-plan-2026-12-03.md` describes (see its "Session 84" section for every deviation):

  | Branch | Tip | Base | PR |
  |---|---|---|---|
  | `feat/frontend-redesign` | `cef2dbd` | `main` | #39 |
  | `feat/collection-creation-fundraiser` | `bcc55f8` | `feat/frontend-redesign` | #40 |
  | `feat/recurring-and-payment-reliability` | `e4d4ae0` (+ this docs commit) | `feat/collection-creation-fundraiser` | #41 |

- **Built and validated in a separate git worktree.**
  - Files were split by hunk with a script, never with `git add -p` on the live tree.
  - The original working tree was never modified.
  - Before the split, every changed and untracked file was saved in the local ref `refs/backup/session84-pre-split` and in a tarball. The ref is not pushed.
- **Integrity:** the tip of branch 3 equals the session-83 working tree file for file, except:
  - the never-commit paths (`qa-out/`, `supabase/pending-migrations/`, the evidence `runtime/` folders);
  - the lockfile's four patch updates (below);
  - the one placeholder change (below).

  No work was lost.
- **Each branch validated on its own:**
  - tsc, lint, invariants and unit tests on all three tips;
  - pgTAP on a local itest reset with exactly that branch's migration chain, for branches 2 and 3;
  - for branch 3, the worker integration lane, the reliability suite and the payment concurrency verifier.

  Branch 1 adds no migrations. Results are in the table below.
- **Pushed in dependency order, without force.** The remote SHAs match the local ones.
- **GitHub push protection refused branch 3 once.**
  - Cause: the zero-filled `sk_live_000…` placeholder in `apps/worker/test/payment-sweep.test.ts`, which GitHub reads as a Stripe key. It is not a real key.
  - Fix: the literal now uses the form `main` already uses in the adapter tests (`sk_live_stub_` + zeros). The test still proves a live-prefixed key is refused locally (13/13; worker unit suite 861/861).
  - Only the three unpushed local commits from `feat(worker)` onwards were rebuilt, keeping their author, date and message. The pre-fix tip is kept as the local ref `refs/backup/session84-b3-pre-pushfix` (`8df002e`).
  - No push-protection bypass was used, and no scanning rule was changed.
- **CI found a split mistake on branch 1.** `tests/e2e/mobile/mobile-wizard.spec.ts` had gone wholly to branch 2, but its first hunk follows branch 1’s AppShell. The phone navigation moved from the “Open menu” sheet to the bottom tab bar (“Workspace sections”), so on #39 the spec waited 240 s, twice, for a link that no longer exists.
  - Fixed by `cef2dbd` on branch 1 (that hunk only).
  - Merged down the stack: `bcc55f8` into branch 2 and `e4d4ae0` into branch 3. Both merges left the trees byte-identical, because those branches already had the lines, so their local validation still applies.
  - Every other branch-2 E2E change was checked and follows branch-2 features only (rich-text field, steppers, fundraiser copy).

**Results (automated, local)**

| Check | Branch 1 | Branch 2 | Branch 3 |
|---|---|---|---|
| `tsc --build` | clean | clean | clean (also at the `feat(payments)`, `feat(worker)` and `feat(web)` commits) |
| lint | 0 errors, 1 warning | 0 errors, 1 warning | 0 errors, 1 warning (all `VerifyForm.tsx`, unchanged) |
| invariants | 7/7 | 7/7 | 7/7 |
| unit (web / worker / adapters / config / db / domain / migration / payments / validation) | 571 / 827 / 240 / 75 / 24 / 269 / 38 / 64 / 64 | 619 / 832 / 240 / 75 / 24 / 276 / 38 / 64 / 67 | 658 / 861 / 241 / 75 / 24 / 290 / 38 / 95 / 71 |
| itest reset (own chain) | — (no migrations) | 161, ends `20261201100000` | 172, ends `20261205100200`, then `worker-role` and `net-lockdown` |
| pgTAP | — | 80 files, 2,775 assertions, 0 failures | 92 files, 3,075 assertions, 0 failures |
| worker integration `--with-smtp` (Mailpit) | — | — | 90/90 |
| worker `--worker-reliability` | — | — | 8/8 |
| `payment-reliability-concurrency.mjs` (scratch copy, dropped after) | — | — | 32/32 (R, L, D, O, V, C) |
| gitleaks per staged commit + pattern scan | clean | clean | clean; also clean over all 17 non-merge commits `main..tip` |
| `scripts/security/audit.mjs` | fails (`cross-spawn`) | fails (`cross-spawn`) | fails (`cross-spawn`) |

The branch-3 unit counts are identical to session 83's combined-tree counts.

**GitHub CI:**
- **Every PR passes:** invariants, typecheck and unit tests, migrations and pgTAP, and both browser E2E shards. The CI secret scan (gitleaks) and the tracked-env check also pass.
- **The only failing check on all three PRs is the dependency-audit step,** on `cross-spawn` (below).
- **#39:**
  - The first run exposed the mobile wizard split mistake (above). After `cef2dbd`, shard 1 passed (39 tests, including the three mobile wizard tests at 390 px).
  - Twice, an E2E shard failed before any test ran, with `failed to bind host port 0.0.0.0:54322/tcp: address already in use` on the GitHub runner while it was starting the local Supabase stack. Re-running only the failed job passed.
  - Likely cause: 54322 is inside Linux's ephemeral port range, so an outbound connection on the runner can hold it briefly. This is a pre-existing CI fragility and was not changed.
- **#40:** green except the audit.
- **#41:** green except the audit, at `c7b8379`. `e4d4ae0` has the same tree. This docs commit starts a new run.

**Outstanding**
- **Dependency audit:** `cross-spawn@7.0.6`, critical GHSA-ghv9-86vm-4v8m and high GHSA-m6qr-m48x-3xhh. Both are Windows-only advisories.
  - It is a dev dependency through eslint, and the same on `main`.
  - It was not flagged when `main` last ran CI (2026-11-27), so the advisories are newer.
  - Not fixed and not excepted. A separate small PR on `main` should update or override it.
- **Lockfile:** `npm install` on branch 2 resolved four newer patch versions than the lockfile tested in sessions 75–83. All branch-2 and branch-3 checks ran with these versions:
  - `fast-equals` 5.4.7;
  - `prosemirror-history` 1.5.3;
  - `prosemirror-transform` 1.12.8;
  - `prosemirror-view` 1.44.1.
- **Not run locally on any branch tip:**
  - the Playwright E2E suite (session 82 ran it on the combined tree; CI runs it);
  - `supabase db diff` (CI runs it).
- **CI E2E stack start is fragile:** the local Supabase stack can fail to bind port 54322 on the GitHub runner (twice on #39). Re-running the job passed. Not changed this session.
- **Intermediate commits:** inside branch 3, commit (a)'s pgTAP 02 is not complete until (b), because the `get_member_payable_periods` grant line lands with (b). Only the branch tip was validated against pgTAP.
- Carried over from session 83:
  - no per-recipient delivery status for announcements (a product decision);
  - the two P3 publisher-notice observations;
  - the invalid-OTP onboarding test needs a confirmation-on stack.
- **Not verified:**
  - real SES delivery (Mailpit only);
  - real Paystack transactions, refunds or webhooks (the fake provider and recorded provider statements only);
  - staging or production;
  - nothing was checked manually.

**Environment safety:**
- Only the local `kolekto-itest` stack was reset, through its wrapper with the confirm flag.
- The scratch database `kolekto_scratch_payrel` was created in the itest container and dropped afterwards.
- The pause switch read `email_sending_enabled = false` after every run.
- No staging or production connection, no `supabase migration up --db-url`, no real email, no Paystack request.
- Nothing was merged or deployed.

**Next:**
1. The owner reviews #39, then #40, then #41.
2. Fix the `cross-spawn` audit on `main` in a separate PR.
3. Merge only in stack order (#39 → #40 → #41).
4. After each merge, retarget the next PR to `main` if GitHub does not do it.
5. Plan the staging migration run for the 13 new migrations (`20261130100000` … `20261205100200`) as its own approved step.

**Paste-ready prompt for the next session:**

```
SESSION 85 — KOLEKTO: PR REVIEW FOLLOW-UP. Read docs/phase-4/payment-integration-status-2026-11-12.md "Latest report"
and the Session 84 section of docs/phase-4/git-separation-plan-2026-12-03.md. PRs #39 (feat/frontend-redesign -> main),
#40 (feat/collection-creation-fundraiser -> feat/frontend-redesign) and #41 (feat/recurring-and-payment-reliability ->
feat/collection-creation-fundraiser) are open. Tasks: (1) check CI on all three PRs and diagnose any failure from its
logs; (2) open a separate small PR on main that resolves the cross-spawn dependency-audit failure (GHSA-ghv9-86vm-4v8m,
GHSA-m6qr-m48x-3xhh) without excepting it; (3) address review comments on the stacked branches without force-pushing.
Authorised: commits and pushes to these branches, new PRs. Not authorised: merging, auto-merge, deploys, staging or
production, real Paystack or real email. Local itest only for database work.
```

### Session 83 — announcement fixtures, F14/F15 root cause, end-to-end announcement delivery, branch readiness (2026-12-04)

Scope (owner-approved in session 83): the three-branch plan, the `AppShell` fix, and redesigning the stale M13.3 /
RT-3 worker fixtures to match current behaviour. Local itest only. Nothing committed, pushed, merged or deployed.

**Done**
- **RT-3 and M13.3-A/B/C1/C2 redesigned (test file only; no product code changed).** Two stale premises, both
  proven from the code and the database, not assumed:
  1. `collection.publish` also writes the **publisher notice** (processor `notifyPublisher`, enabled when the worker
     role got `app.evaluate_actor_email` in `6e8227f`): one transactional row to the publishing owner's confirmed
     address, deduped against audience addresses.
  2. The fixture created each member with no email and set it afterwards, assuming `member.create` would write a
     skipped confirmation. The worker reads the member when it processes the message, after the email is set, so
     an **essential confirmation was always pending**. The fixture now adds the member with its email, as an
     organiser does.
  The tests now name every row they expect, by recipient, class and category, instead of counting:
  per member one essential confirmation and one bulk `community_operational` announcement; one transactional
  publisher notice; nothing else open in the community; no address twice per publish. Ledger checks are per
  delivery and per `send_class`. Mailbox checks compare the **exact set of Message-IDs** per address (a duplicate
  or a stray message fails). RT-3 now proves the grants are used (`{kind:"collection",pending:0}` instead of
  the obsolete `collection_unavailable`) and that the publish writes only the publisher notice.
  C1/C2 claim by hand with the unscoped `claim_next`; the other rows are deferred (future `next_retry_at`) so the
  claim is deterministic, and each is asserted untouched at the end. C2 now reflects the open bulk class: the
  worker's reservation is **granted** (one bulk ledger row — the documented residual window), the withdrawal
  commits after it, the attempt is settled as a transient retry, and the next reservation is `ineligible`
  (skipped `opted_out`, address erased, still one ledger row).
  Two further test-only bugs found once the fixture passed: M13.3-A/B asserted `last_claim_at` the instant the
  rows read `sent`, but the sender stamps it once at the end of the tick (`notification-sender.ts:372`) — now a
  bounded wait that still requires it to move; C1 compared a postgres.js `Result` with `[]` — helpers now return
  plain arrays.
- **New M13.3-D (end to end through the real worker and Mailpit):** one publish to two members. The organiser's
  pre-publish preview (`app.preview_collection_announcement_recipients(…,'announcement')`) says 2 email-eligible;
  exactly 2 announcements are queued; every row is sent once on one counted attempt; each member's mailbox holds
  exactly {confirmation, announcement}, the owner's exactly {notice}; the two bulk grants are ≥ 1 s apart (L5;
  measured 2348 ms and 2384 ms); 5 ledger rows (2 bulk, 3 transactional); a replay of the publish message creates
  no event, row, grant or email.
- **New pgTAP `supabase/tests/93_bulk_send_limits.sql` (20/20):** bulk L4 boundary — 500th bulk grant in 24 h
  granted, 501st `provider_daily_limited` (pending, address kept, attempt undone, no ledger row, retried when the
  oldest grant leaves the window); transactional still granted while bulk is full; bulk L1 (4th email to an
  address in 24 h → skipped `recipient_rate_limited`, address erased, no ledger row). Regression: pgTAP 44 42/42,
  38 47/47, 51 41/41.
- **F14 (test synchronisation, fixed):** the evidence log shows the `worker_database_timeouts` line printed right
  after "connected"; the test read it before the next stdout chunk arrived. F14-LOCK now waits for the whole line,
  then makes the same assertion. Passed 5/5 runs since (one further run was cancelled by the gate, below).
- **F15 (host resource starvation — not a worker defect; evidence):** during the failing runs the host was at 100 %
  CPU with 250–450 MB of 8 GB RAM free (one Chrome process ≈ 69 % of the 4 cores, the Comet browser ≈ 30 %, VS Code
  ≈ 25 %; the DEV Supabase stack also running). A read-only sampler (`pg_stat_activity` + heartbeat) showed worker
  loop gaps of 4–11 s inside one worker (normal ≈ 2 s), the database waiting on the client (`Client:ClientRead` > 1 s)
  and `WalSync` waits on trivial statements; in the same windows **the test harness's own Postgres connection timed
  out** (`CONNECT_TIMEOUT 127.0.0.1:55422`), the integration gate's identity probe timed out (10 s), and
  `docker exec … select 1` took 3 min 36 s and failed with a Docker 500. `pg_stat_statements` shows the new opening
  jobs at ≤ 60 ms max. The released message is processed on the next loop when the loop runs. No test change was
  made for F15 (its 15 s bound is kept). Result: F15-ARCHIVE 4/5 passes this session; its one failure is the harness
  connect timeout.
- **Announcement delivery verified (migration `20261204100200`), Mailpit only:** see M13.3-A/B/D and pgTAP 93 above —
  intended recipients only, exactly one delivery per recipient, ledger per class, duplicate protection on replay,
  opt-out honoured at send time, retry path (C2 transient retry → recheck), bulk L1/L4/L5 limits.
- **Branch review** (`docs/phase-4/git-separation-plan-2026-12-03.md`, new "Session 83 additions"): no file deleted,
  nothing staged (122 modified, 86 untracked); the 13 uncommitted migrations follow the last committed one
  (`20261126100000`) in plan order; session-83 files assigned to branch 3; exclusions hold (`supabase/.temp`,
  `.env*`, `tests/e2e/itest.local/`, `apps/web/.next-e2e/` git-ignored; `qa-out/`, `supabase/pending-migrations/`,
  every evidence run folder untracked and on the never-commit list). Secret scan of the whole working diff and
  untracked files: only zero-filled placeholder keys marked `invariant-allow` and the local loopback default
  `postgres:postgres@127.0.0.1:55422` in doc comments.

**Results (local itest)**
- **Full worker integration lane, fresh `itest:reset` → `worker-role` → `net-lockdown`, `--with-smtp`: 90/90 pass**
  (89 + M13.3-D), host at 100 % CPU for most of the run.
- `--worker-reliability` after a fresh reset: 8/8. `--worker-runtime` (both real-worker files) run 1: 30/36 (five
  M13.3 failures = the stale confirmation premise, fixed next; F15 = harness connect timeout); run 2 during the
  worst host stall: 22 pass / 6 fail / 8 cancelled (gate probe timeout, worker session timeout, the two test bugs
  fixed above). Run 3 (after the 90/90 lane): 35/36 — every targeted test passed (F14-LOCK, F15-ARCHIVE, RT-3,
  M13.3-A/B/C1/C2/D; bulk grant gap 3750 ms); the one failure was **CFG-REVOKED**, an untouched test: it expected
  "giving up after **1** consecutive queue poll failure", but the harness's `pg_terminate_backend` landed on a poll in
  flight (`CONNECTION_CLOSED`, transient) before the reconnect met the revoked credential (`28P01`, fatal → exit), so
  the worker printed "after 2". The product behaviour is correct (exit 1 at the first refused login). The assertion
  now requires exactly that — last poll error `28P01`, at most the one terminated poll before it, and the matching
  "giving up after N" line — checked offline against both real logs (pass/fail runs). **Run 4 on the final code:
  36/36** (host at 100 % CPU for most of it; bulk grant gap 2437 ms).
- **Repeat counts since each fix:** F14-LOCK 5/5; RT-3 5/5; M13.3-A/B/C1/C2 3/3 (full lane, runs 3 and 4); M13.3-D
  4/4; F15-ARCHIVE 4/5 (the one failure is the harness connect timeout under host starvation); CFG-REVOKED 1/1 live
  plus both real logs offline.
- `tsc --build` clean; invariants 7/7; lint 0 errors (1 pre-existing warning in `(auth)/verify/VerifyForm.tsx`, a file
  no branch changes); unit tests: web 658, worker 861, packages 241 + 75 + 24 + 290 + 38 + 95 + 71 — all pass.

**Organiser status (what the organiser actually sees):** before publishing, the preview count (verified equal to what
is queued, M13.3-D); after the announcement dialog, "Announcement queued for N recipients" / "This announcement was
already sent." and "Queued is not delivered…". There is **no per-recipient delivery status for announcements** after
sending (payment reminders have one, `20261204100100`). Not built — a product decision, recorded as a gap.

**Observations (not changed)**
- P3: the publisher notice is written even when the published collection id does not exist (RT-3 seeds one). Real
  publishes always have a collection; only a hand-made or replayed message after a deletion could hit it.
- P3: the publisher notice uses the member announcement template ("collection.publish"), and has a null category,
  so the per-address L1 cap applies to it although the processor comment calls it "essential".
- EV-1 has the same instant `last_claim_at` assertion as M13.3-A had; with one row the window is tiny and it has
  passed every run. Not changed (not in scope).

**Not verified**
- Real email delivery (by design: Mailpit only). No staging/production, no Paystack call.
- Branch tips building on their own: the split has not been made (needs hunk-splitting; owner approval).
- Invalid-OTP onboarding test (needs a confirmation-on stack; unchanged from session 82).

**Environment safety:** only the local itest stack (`kolekto-itest`) was reset (wrapper with its confirm flag) and
tested; pgTAP ran in rolled-back transactions on itest; a read-only sampler queried `pg_stat_activity`,
`pg_stat_statements` and `notification_sender_state`. The DEV stack and your applications were not touched. The
pause switch reads false after every run. No staging/production connection, no `supabase migration up --db-url`,
no real email, no Paystack request, nothing committed, pushed or deployed.

**Readiness per branch (owner approval required for every commit)**
1. `feat/frontend-redesign` — **ready to split and commit.** Includes the `AppShell` z-index fix (verified in session
   82). Three files must be split by hunk with branch 2 (`c/[slug]/page.tsx`, `[communitySlug]/page.tsx`,
   `globals.css`). Message: `feat(web): redesign shell, account and community screens`; `fix(web): keep the
   notification panel above the page column`; optionally `test(e2e): sign up on a confirmation-off stack`.
2. `feat/collection-creation-fundraiser` (on 1) — **ready to split and commit.** Migrations `20261130100000`,
   `20261201100000`; e2e as in session 82. Messages unchanged from session 82.
3. `feat/recurring-and-payment-reliability` (on 2) — **ready to split and commit**, layer-ordered as planned, with
   the session-83 tests added: pgTAP 93 in the payment-reliability database commit, the two worker test files in the
   worker commit. Additional message: `test(worker): name every announcement, confirmation and publisher-notice row;
   bulk limit boundaries; exact exit on a revoked credential`. Migration `20261204100200` (bulk caps 500/day, 1/s) is now verified end to end locally.

**Next**
1. Owner: review the changesets and approve the actual commits per branch.
2. On approval: create the three local branches (no push), split mixed files by hunk, and run tsc/lint/unit tests on
   each branch tip.
3. Optional product decisions: per-recipient announcement status for organisers; the two P3 publisher-notice
   observations.
4. If F15-type timeouts recur, run the worker lanes with Chrome/Comet closed (or the DEV stack stopped) — the
   evidence points at host load.

**Paste-ready prompt for the next session**
> KOLEKTO — SESSION 84. Read "Latest report" (Session 83) in docs/phase-4/payment-integration-status-2026-11-12.md
> and docs/phase-4/git-separation-plan-2026-12-03.md (incl. "Session 83 additions"). If the owner approved the
> commits: create the three local branches exactly as planned (no push), splitting mixed files by hunk, excluding
> qa-out/, supabase/pending-migrations/, docs/database/evidence/m13.2-final-corrections/runtime/, .env*,
> supabase/.temp and tests/e2e/itest.local/; run `npx tsc --build`, lint and unit tests on each branch tip; commit only
> what the owner approved, with the messages in the report. Local itest only; no push/merge/deploy without explicit
> approval.

**Session 80 summary (superseded):** 2026-12-02, session 80 (payment reliability, security, CI) — **Late-success re-check, operator
review workflow (backend + CLI), needs_review ≠ paid, reminder-read enumeration fix, stale "payment started" email,
preview dates and the three CI items are implemented and tested. Three NEW migrations (`20261205100000/100100/100200`)
and edits to three uncommitted `20261204…` migrations are NOT applied anywhere: itest:reset was refused by its own
health gate (Docker Desktop cannot exec the itest auth container's health probe). Database tests ran inside
rolled-back transactions on itest instead. Nothing committed, pushed or deployed.**

### Session 82 — full regression, browser e2e, concurrency, pre-commit readiness (2026-12-03)

Scope: every uncommitted workstream (frontend redesign, collection creation/fundraiser, recurring, payment
reliability, reminders). Environment: local itest only (`kolekto-itest`, API 55421, DB 55422, Mailpit 55424) via
`scripts/itest/itest.mjs`; web built against itest and served on 127.0.0.1:3011 with
`KOLEKTO_LOCAL_PAYMENT_PROVIDER=fake`. No staging/production, no Paystack call, no `supabase migration up --db-url`,
no supabase CLI in the main workdir (it is linked to a remote project). Nothing committed, pushed or deployed.

**Done (verified as stated)**
- **Full migration chain applied for the first time:** `itest:reset -- --confirm-reset-kolekto-itest` (owner-approved
  wrapper) applied all 172 migrations, copy byte-identical; then `itest:worker-role` and `itest:net-lockdown`.
- **pgTAP 90/90 files pass on the clean chain**, including session-80's 88–91. The long-standing "baseline" failures
  (14, 18, 20, 23, 34, 57, 63, 65) all pass after a clean reset: they were residual-data artefacts, not defects.
- **New pgTAP `supabase/tests/92_recurring_frequency_lock.sql` (9/9):** a published plan's frequency/start cannot
  change (RECURRENCE_LOCKED); `update_recurring_plan` has exactly the six documented arguments; authenticated/anon
  have no INSERT/UPDATE/DELETE on the plan; a direct UPDATE is refused (42501) for the owner and anon; terms unchanged.
- **New real two-session concurrency script `scripts/verify/payment-reliability-concurrency.mjs` — 32/32** on a
  scratch clone (`kolekto_scratch_payrel`, guard: name must start `kolekto_scratch`, localhost only): reconciliation
  claim and late-check claim are SKIP LOCKED (a held claim does not block a second claimer; 10 simultaneous rounds
  never double-claim); duplicate late success → one contribution, one `capture:<id>` journal; two expired attempts
  for one obligation both succeeding → one completed, the other needs_review/already_paid; concurrent
  `resolve_payment_review` settled → second refused REVIEW_CASE_NOT_OPEN, one contribution, one decision; two
  concurrent checkouts for one obligation → one live attempt. Member-removal concurrency 62/62.
- **Browser e2e had not been run since sessions 75/76 changed the UI; tests in 8 spec files were stale.** Fixed in the specs only
  (no product change), without weakening what they prove:
  - Rich-text fields (tiptap) carry a "Formatting for …" toolbar → select the textbox by role.
  - Checkbox basket → ProductCard/QuantityStepper buttons ("Add …", "One more …").
  - Per-order limits and the fundraiser minimum are now ALSO enforced in the browser, so the server-refusal
    assertions forge the request on the wire (`tests/e2e/helpers/forge.ts`) and assert the forgery reached the
    server. Server-side refusal is still proven, not assumed.
  - Fundraiser: host suggestions removed (automatic ₦5k–₦100k presets), fee preview priced at the minimum, client
    message "The smallest amount is ₦1,000." asserted, then the server refusal via forgery.
  - Amount field label moved to a fieldset legend → `tests/e2e/helpers/amount.ts`.
  - `FramedImage` renders a decorative `aria-hidden` blurred copy → cover selectors exclude it.
  - "View larger: Item photo" button made `getByLabel("Item"/"Photo")` ambiguous → exact role/regex lookups.
  - Fundraiser page wording "Anyone with this link can donate — no account or membership needed."
- **E2E priority batch (creation, all types, collections, contributor, payments, post-publish reminders): 39/39**
  (31 + 2 flaky-then-passed in the batch; the 6 stale failures pass on rerun with the fixed specs: 7/7).
  All 7 payment flows (fixed, open, tiered, items, ticketing, fundraiser, recurring) paid through the fake checkout,
  plus declined and cancelled.
- **DB integrity after the flows** (itest, read-only): 16 attempts, 7 contributions, 14 journals; no attempt with
  >1 contribution; no contribution on a non-completed attempt; every journal balances; no obligation with >1 live
  attempt or paid twice; no completed attempt without a contribution; charged = contribution + fees for
  contributor-pays.
- **Unit/static:** domain 290, validation 71, config 75, db 24, adapters 241, payments 95, worker 861, web vitest
  658/658; root `tsc --build`, web and worker tsc clean; web lint 0 errors (1 old warning `VerifyForm.tsx:72`);
  invariants 7/7; web build against itest OK (no `sk_test` in the bundle).
- **Reviews (no change needed):** needs_review→captured guard is narrow (only `provider_status_unrecognised`, only
  inside `resolve_payment_review` via a transaction-local flag, then the normal T2). The payment-review CLI moves no
  money: `refund_required` records a decision only; `settled` runs T2 (internal ledger + contribution). Tiered/item
  duplicate display names are blocked at zod (trim + case-insensitive), in SQL (trim) and by unique `lower(name)`
  indexes; checkout prices by id. Manual security pass of the changed server actions: amounts, periods and stock
  come from SQL; anonymity re-checked in the DB; recurring officer actions rely on DB permission checks.
- **Git separation plan verified and corrected** — appended to `docs/phase-4/git-separation-plan-2026-12-03.md`:
  3 branches, not 4 (recurring and payment reliability cannot be split: `RecurringPeriodsPanel.tsx` needs
  `ReminderOutcomes.tsx`, `lib/reminder-delivery.ts` and the delivery-truth SQL of `20261204100100`).

- **E2E batch 2 (audience, auth, field deletion, groups, invitations, member identity, notifications, onboarding,
  protected routes, references/exports, mobile wizard): 29 passed, 8 failed → after fixes 36/37** (the 37th is
  environmental, below). Notifications 12/12 and onboarding 6/7 on rerun against the rebuilt app.
- **Product defect found and fixed (P2, caused by the redesign):** on desktop the notification panel was partly
  covered by the page header — the new sticky/`isolate` sidebar is its own stacking context, so the panel's `z-50`
  only counted inside it, and the main column's animated `k-rise` headers painted over the part of the panel past
  the sidebar ("Mark all read" unclickable on community pages). Fix: `z-40` on the desktop `<aside>` in
  `apps/web/components/AppShell.tsx` (one class + comment; the wizard footer is `sm:static`, `ImageViewer` portals
  to `<body>` at `z-[100]`, so nothing else changes order). Verified: rebuilt, notifications spec 12/12 incl.
  "marks all notifications as read"; web tsc and eslint on the file clean. Portalling the panel was rejected: it
  would move the panel out of the keyboard order after the bell.
- **Onboarding spec fixed (test only):** itest runs with `enable_confirmations = false`, so signup signs the user
  in and `/verify` forwards to `/welcome`; the spec's own helper treated that as "no signup". Now records the email
  once signup is submitted (still signs up again if not on `/welcome`).
- **Real mobile device profiles** (`tests/e2e/itest.local/playwright.mobile.config.ts`, git-ignored; Pixel 7 and
  iPhone 13 viewport/UA/touch on Chromium): mobile wizard fixed/items/ticketing and the notification bell at 390 px
  pass on both (ticketing flaky once on Pixel 7: a step stayed on "Saving…" > 45 s, passed on retry). "The public
  page works at phone width" cannot run under a phone profile by design (the organiser half drives the desktop
  sidebar; its contributor half already uses a 390 px context and passes in the desktop run).
- **Worker integration lane `--with-smtp` after a fresh reset: 89 tests, 83 pass, 6 fail, 0 cancelled** (the first
  session-82 run cancelled 38 under memory starvation). Five failures are PRE-EXISTING test-fixture staleness, not
  caused by this work: RT-3 expects `collection_unavailable`, but `a163948` (2026-11-09) granted the itest worker
  role `evaluate_collection_email_recipients`; M13.3-A/B/C1/C2 assert "exactly one `collection.publish` email row",
  but `6e8227f` (2026-11-09) granted `evaluate_actor_email`, so every publish also queues the publisher's
  transactional notice (2 rows, verified in the DB). HEAD has the same grants; the SMTP lane had not been run since
  (sessions ran `--without-smtp`). Fixing needs a fixture redesign (the publisher row also competes for the claim
  the M13.3 tests reason about) — not done, owner decision. Sixth: F15-ARCHIVE timed out at its 15 s bound waiting
  for the archive after release, in a fresh worker; the test file is unchanged, but the worker now runs three new
  start-up probes and the period/collection opening jobs on its first tick. **Rerun after another fresh reset:
again 83/89, the same five fixture failures, F15 PASSED, and F14-LOCK failed instead** (its first assertion reads
the `worker_database_timeouts` start-up line immediately after the worker reports "connected"; both lines are
printed back to back by unchanged code — a stdout-chunk race). A different reliability test failing on each run
points to timing flakiness under host load, not a regression; not proven either way.
- **DB integrity after the payment e2e flows** — see above; all seven checks hold.

**Not verified / open**
- Invalid-OTP onboarding test: not runnable on itest (no verification step with confirmations off). Needs a stack
  with email confirmation on.
- Session-79 change M13.3-A ("announcement sent once under the bulk caps", `20261204100200`) is NOT verified end to
  end: its test is blocked by the pre-existing fixture issue above.
- Wizard "Saving…" > 45 s seen twice in ~90 browser tests (fixed flow step 4, ticketing step 2); passed on retry;
  the save path already awaits every action and converts throws to messages. Most likely host slowness (≈600 MB
  free); not reproduced deterministically. P3 observation.
- `get_member_payable_periods` is anon-callable with the member UUID as capability (same model as the pre-existing
  `get_collection_member_context`) — P3 observation, unchanged.
- The `security-review` skill could not run (repo has no `origin/HEAD`); a manual pass was done instead.
- `tests/qa-shots/shots.spec.ts` (git-ignored) still uses the old amount label.

**Environment safety:** only the local itest stack and a scratch database cloned from it were touched (resets only
through the wrapper with its confirm flag). The idle local DEV stack (54321/54322) and the stale :3000 dev server
were stopped with the owner's approval to free memory (containers kept; restart with `docker start
supabase_db_kolekto supabase_auth_kolekto supabase_rest_kolekto supabase_storage_kolekto supabase_inbucket_kolekto
supabase_kong_kolekto`). Payments used the local fake provider only; no Paystack request; email only to Mailpit. No
staging/production connection, no `supabase migration up --db-url`, nothing committed, pushed or deployed.

**Proposed branches and commit messages (owner approval required; nothing staged)** — per
`docs/phase-4/git-separation-plan-2026-12-03.md` (3 branches):
1. `feat/frontend-redesign` — `feat(web): redesign shell, account and community screens` (+ `fix(web): keep the
   notification panel above the page column`).
2. `feat/collection-creation-fundraiser` (on 1) — `feat(web): rich text, galleries, quantity steppers and fundraiser
   presets in collection creation`; `test(e2e): follow the session-76 ordering UI; prove server refusals by request
   forgery`.
3. `feat/recurring-and-payment-reliability` (on 2), layer-ordered — `feat(db): recurring periods, frequency lock and
   amount approval` (+ pgTAP 82–84, 92); `feat(db): late-success re-check and operator payment review` (+ pgTAP
   85–91); `feat(payments): late check, review resolution and blocking-attempt reconciliation`; `feat(worker):
   late-check loop, period opening, truthful reminder delivery`; `feat(web): periods panel, payable periods and
   under-review messaging`; `test: payment-reliability concurrency script, e2e and status docs`.

**Next**
1. Owner: approve (or amend) the 3-branch split and the commit messages; approve the `AppShell` fix.
2. Owner decision: redesign the M13.3 runtime fixture (publisher notice) so RT-3 and M13.3-A/B/C pass — this is
   what verifies the bulk-cap send of `20261204100200`.
3. Run the invalid-OTP onboarding test on a confirmation-on local stack.
4. The DEV stack containers were restarted at the end of session 82; the old :3000 `next start` server was not
   (start it again if you use it).

**Paste-ready prompt for the next session**
> KOLEKTO — SESSION 83. Read "Latest report" (Session 82) in docs/phase-4/payment-integration-status-2026-11-12.md
> and docs/phase-4/git-separation-plan-2026-12-03.md. If the owner approved the split: create the three local
> branches exactly as planned (no push), splitting mixed files by hunk, excluding qa-out/, supabase/pending-migrations/,
> docs/database/evidence/m13.2-final-corrections/runtime/, .env*, supabase/.temp and tests/e2e/itest.local/; run
> tsc/lint/unit tests on each branch tip. Separately, fix the M13.3 runtime-test fixture so the publisher notice
> (6e8227f) no longer breaks RT-3 and M13.3-A/B/C, then rerun `npm run test:integration -- --with-smtp` after
> `itest:reset`/`worker-role`/`net-lockdown`. Local itest only; no commit/push/deploy without explicit approval.

### Session 80 — late payments, review workflow, needs_review messages, enumeration, notifications, CI

**Done (verified as stated)**
- Late-success re-check (`20261205100000`, `packages/payments/src/late-check.ts`, worker loop every 5 min):
  expired/failed attempts that reached the provider are asked again by their ORIGINAL reference for 72 h
  (15 min doubling, cap 8 h, one look ~5 min before the window ends, then never again). Only a provider success
  goes through the existing T1/T2 (`recordAndCapture`); nothing else writes. An unresolved final look is recorded
  once in `payment_reconciliation_exceptions` (append-only, server-only).
- Operator review (`20261205100100`, `packages/payments/src/payment-review.ts`, `npm run payment-review` in
  apps/worker): list / show / resolve with outcomes investigating, confirmed_unsuccessful, refund_required,
  settled. Every non-investigating decision must cite a provider statement T1 recorded for that attempt; the
  database refuses unsupported decisions; decisions are append-only and audited (actor = operator's user id).
  **Financial state-machine change:** the attempt guard gains one exit, needs_review → captured, only for an
  attempt parked as `provider_status_unrecognised`, only inside the resolver (transaction-local flag), followed
  by the normal T2. No staff web UI yet (no platform-staff role exists).
- needs_review is no longer "paid": retry reports `underReview`; checkout returns `under_review`; callback page,
  in-progress message and the needs_review email say "needs to be verified… don't pay again… Kolekto is looking
  into it" and never "received".
- Reminder reads (`20261204100100` edited): permission checked first; missing and inaccessible collections
  give the same 42501 refusal.
- Notifications: stale "payment started" skipped at processing and at send time (`20261205100200`, recheck);
  "cancelled" wording replaced by "not completed within the time allowed"; in-progress message uses the
  attempt's own hold end / check-window end in Lagos time.
- Preview page uses `app.recurring_opened_period_dates` (`20261204100300` edited) — the same SQL the public
  page uses.
- CI: invariant checker no longer treats `join money m` as a money column (relation keywords skipped);
  two narrow `invariant-allow` comments (a percentage, SVG coordinates); MoneyPanel lint fixed with a justified
  disable; test 38 now subtracts the platform-wide send count already in the window (was contamination, not a
  regression: 47/47 clean, 47/47 with 6 simulated rows; HEAD gives 38/47 under the same simulation).

**Evidence**
- Unit: payments 95/95 (incl. 18 new), worker 858/858, web vitest 658/658, domain 290, validation 71,
  adapters 241, db 24, config 75. Root `tsc --build`, web/worker/payments tsc clean. Web lint 0 errors
  (1 old warning). Invariants: all seven hold.
- pgTAP, run with the session-80 SQL loaded inside each test's rolled-back transaction on itest (itest still
  has 169 migrations, nothing persisted): new 88 (41/41), 89 (37/37), 90 (9/9), 91 (17/17); regressions 60,
  85, 86, 87 pass. Full suite (90 files): only the known baseline failures remain (14, 18, 20, 23, 34, 57, 63,
  65; 58 and 62 now pass). 01_rls_coverage newly flagged the two server-only tables; they were added to its
  documented list (01: 4/4).

**Not verified**
- Migrations not applied to itest (reset refused); integration lane and browser e2e not run against them.
- SKIP LOCKED concurrency of the late-check claim not exercised (needs two sessions on committed data).
- No real Paystack call; no email sent.

**Next**
1. Fix Docker Desktop (restart it when convenient), then `npm run itest:reset -- --confirm-reset-kolekto-itest`
   and `npm run itest:worker-role`; rerun pgTAP, the integration lane (`--without-smtp`) and e2e.
2. Owner decisions: accept the guard change; staff UI and refund process owner; separation plan below.
3. Split the working tree into branches (plan in the session-80 report) — needs explicit approval.

**Paste-ready prompt for the next session**
> KOLEKTO — SESSION 81. Read "Latest report" in docs/phase-4/payment-integration-status-2026-11-12.md.
> Verify Docker Desktop is healthy and the itest auth container reports healthy. Then, using only the itest
> wrapper, run `npm run itest:reset -- --confirm-reset-kolekto-itest` and `npm run itest:worker-role`, confirm
> 172 migrations applied and the copy byte-identical, and rerun: full pgTAP, worker integration lane
> (`--without-smtp`), payments/worker/web unit suites, lint, invariants, and the payment e2e specs if fixtures
> can be seeded. Add integration tests for the late re-check (expired → late success completed once; duplicate
> webhook; already-paid period). Do not commit, push, deploy, or touch staging/production.

### Session 79b — code review, SES configuration approval, staging readiness

**Done**
- SES: the owner confirmed a quota of 50,000/day and 14/s. Kolekto's own caps stay at bulk 500/day and 1/s
  (transactional 180/day and 1/s); nothing was raised. The worker's startup check compares the summed caps
  (680/day, 2/s) with the account quota. It refuses when sending is disabled, when production access is missing in
  production, or when a cap is at or above the quota. A test for the confirmed quota was added (adapters 241/241).
- Fixed: `app.payment_reminder_delivery_state` now looks up by the full unique key (recipient), proven with EXPLAIN
  (`20261204100100`, edited in place; still unapplied outside itest).
- Fixed: after an organiser edits the plan, the public "Next payment due" line now uses the opened period's own due
  date rather than recomputing it from the edited plan (`20261204100300` gained two columns; `public-read.ts`,
  `recurring-due.ts`, `CollectionView.tsx`). pgTAP 87 12/12; vitest `recurring-due` 9/9.
- Browser on itest (web :3011, fake provider, worker → Mailpit):
  - Public due line.
  - Abandon a checkout: during the 30-minute hold the period shows "Payment in progress" and cannot be selected.
  - Hold elapsed with the worker stopped: pressing Pay reconciled the stale attempt to `failed/provider_abandoned`,
    the retry completed, there is exactly one contribution, and the period is `paid`.
  - Hold elapsed with the worker running: the sweep expired the attempt 47 s after the hold, "Payment not
    completed" was emailed, and a new payment completed once with a receipt.
  - Reminder batch: sender off gives `queued`/paused; sender on gives `sent`, and the Mailpit email lists the
    periods and their total. The cooldown is enforced.

**New findings (not fixed; pre-existing code)**
- `payment.initialized` ("Payment started") can be emailed AFTER the receipt. The worker message failed once (57014,
  slow itest DB) and was retried 30 s later, after `payment.captured`. `notification-payment.ts` does not check that
  the attempt is still `initialized` before sending. Low severity; fix later by skipping the email when
  `ctx.status <> 'initialized'`.
- CI gates are red regardless of this diff:
  - invariants: 3 false positives (`join money m` CTE, SVG `toFixed`, a percent `Number()`);
  - web lint: 1 error in committed `MoneyPanel.tsx:420`.
- Wording to change before staging: `payment.failed` (not_completed) says "cancelled". Recommended text: "closed —
  if you completed it, you'll get a receipt; don't pay again until you hear from us".

**Verified**
- Type checks: root `tsc --build`, web and worker tsc all exit 0.
- Unit tests: worker 853, adapters 241, config 75, db 24, domain 290, migration 38, payments 77 and validation 71,
  all passing. Web vitest 656/656 when run alone; under `npm test` all 35 files failed to start next to the dev
  server, then passed on re-run.
- eslint is clean on the changed files.
- Full pgTAP on itest:
  - Baseline failures 14, 18, 20, 23, 34, 57, 63 and 65 remain; 58 and 62 now pass.
  - 38 failed 38/47 because the test caps the platform at 10 sends/hour and itest still held this session's real
    Mailpit sends (the send log is append-only). RE-RUN RESULT: see below.

**Not verified**
- No real Paystack TEST abandoned checkout through the sweep.
- Owner-side browser login on itest (the itest auth container DNS times out); the owner reminder RPC was run via
  psql instead.

**Conditions for a staging trial**
1. Owner approves the `payment.failed` wording, or accepts it as is.
2. Apply the four migrations on staging only.
3. `GRANT EXECUTE` to the worker login role on the 4 `PAYMENT_SWEEP_FUNCTIONS`. The worker connects without
   `SET ROLE`.
4. The sender switch stays off until deliberately turned on.
5. Decide the CI red gates first, since a commit will fail CI as things stand.

**Paste-ready prompt:** "Session 79b reviewed the recurring-collections diff (see the status doc). Fix the CI red
gates (invariant false positives, MoneyPanel lint) and the payment.failed wording if I approve, then commit on a
feature branch. Do not push, deploy, or touch staging/production without my explicit go-ahead."

### Session 79 — deployment blockers: abandoned checkouts, truthful reminders, secondary fixes

**Done**
- Blocker 1, abandoned Paystack checkout (`20261204100000`, pgTAP 85 24/24):
  - `payment_attempts.reconcile_after` / `reconcile_checks` and `app.claim_payment_attempts_for_reconciliation`.
    It claims due attempts with `FOR UPDATE SKIP LOCKED`, so no attempt is processed twice at once, and leases each
    one with bounded backoff (1 min doubling, capped at 30 min). Newer attempts can no longer be starved.
  - The existing worker sweep (`packages/payments/src/sweep.ts`) is extended rather than replaced. It now runs in
    every environment: Paystack where keys are set, the fake provider locally. A live key is refused locally.
  - Checkout retry (`reconcileBlockingAttempts`, web `actions.ts`): on `PAYMENT_IN_PROGRESS` it verifies the
    blocking attempt with Paystack. If abandoned past its hold, the attempt is expired and checkout retries once.
    If it was paid, the contributor is told so (no second payment). If still inside its hold, the contributor is told
    the Lagos time to try again.
  - Settlement, idempotency, the state machine and the one-live-attempt index are unchanged. A late success after
    expiry is still captured once; a second payment for the same period goes to `needs_review/already_paid`
    (pgTAP 85).
- Blocker 2, reminders:
  - `20261204100100` adds `app.payment_reminder_delivery_state` with the states queued / deferred / sent / in_app /
    skipped / failed.
  - The cooldown is now held only by reminders that were not skipped or failed.
  - The roster shows the true state of each reminder. `app.payment_reminder_recent_batches` gives the organiser a
    per-batch summary.
  - `20261204100200` opens the bulk class at 500 emails/day and 1 email/s (it was 0/0). The SES startup check now
    sums all classes.
  - The UI says "queued", never "sent", until the provider accepts the email. It shows a "Recent reminders" outcome
    list and warns when email sending is paused or limited. The one-time reminder panel now also warns when the
    member notice is missing.
- Secondary fixes:
  - A — Paystack email refusal: the real TEST response is `invalid_params` / `"email" must be a valid email`. The
    contributor now gets "Paystack could not accept this email address…". Kolekto's own validation is unchanged.
  - B — public recurring page (`20261204100300`, pgTAP 87 9/9): the page now says, for example, "On the 10th of each
    month · Next payment due 10 Dec 2026" (Lagos dates, same domain arithmetic as the wizard).
  - C — single-period reminder email: it says due on / due today / was due and still outstanding / overdue. The
    subject is "Overdue payment: …" when the period is overdue.
  - D — opted-out members and members with no email address are covered by the delivery states (in_app:… /
    skipped:no_recipient).

**Verified (this session)**
- Unit tests:
  - payments 77/77, db 24/24, adapters 240/240, domain 290/290, validation 71/71.
  - worker 853/853.
  - web vitest 654/654 (35 files).
- Type check: root `tsc --build` 0, web tsc 0, worker tsc 0.
- Lint: eslint clean on changed web files.
- Invariants: 3 remaining violations, all pre-existing and unchanged against HEAD (`fundraising.ts`, `pdf/brand.ts`,
  `20261202100000:615`).
- pgTAP on itest: 85 24/24, 86 30/30, 87 9/9, 44 42/42, 52 76/76, 38 47/47, 60 33/33, 82 51/51, 08 58/58,
  13 48/48, 74 35/35, 80 19/19, 51 41/41. Full run (86 files): 76 pass. The 10 failing files are exactly the known
  baseline (14, 18, 20, 23, 34, 57, 58, 62, 63, 65). Test 51 had pinned the old zero bulk cap. It was updated: the
  first eligible row is now `granted`, and later rows in the same second are deferred `provider_rate_limited`.
- Real sweep on itest: one sweep against the 11 leftover `fake` attempts (fake provider). Result: 11 claimed and
  expired, `reconcile_checks` = 1, 0 contributions, 5 obligations unlocked, and the second run had nothing due.
- Paystack TEST probe: one initialize call with an invalid email only, so no transaction was created.

**Not verified**
- No Paystack-provider sweep against a real abandoned TEST checkout. The leftover itest attempts are all `fake`.
- No browser run of the new reminder outcome UI or the public due line.
- No Mailpit delivery run with the new bulk caps.

**Owner decisions needed before staging**
1. Bulk caps of 500/day and 1/s. SES production access is needed with a quota of at least 681/day and more than
   2/s.
2. Keep the existing rule: a payment still "pending" after the 24 h check window is expired (a late success is still
   captured, and a duplicate goes to review).
3. Contributors who abandon a checkout will now receive the existing `payment.failed` email ("not completed in
   time") in staging and production.

**Deploy steps (when authorised):**
- Apply the 4 migrations.
- Grant the worker operator role EXECUTE on the 4 sweep functions (`PAYMENT_SWEEP_FUNCTIONS`).
- Set the Paystack env vars on the worker.
- Confirm the SES quota.
- Turn on the sender switch deliberately.

**Next:** code review of the uncommitted diff. Then, with owner approval, commit on a feature branch and run a staging
trial (one abandoned TEST checkout, one bulk reminder).

**Paste-ready prompt:** "Session 79 fixed both recurring-collection deployment blockers on local itest (see the
status doc). Review the uncommitted diff (migrations 20261204100000–100300, packages/payments sweep/retry, worker
payment-sweep, web reminders + public due line). Then, if I approve, commit on a feature branch. Do not push, deploy,
or touch staging/production without my explicit go-ahead."

### Session 78 — recurring: worker grants, browser + Paystack + reminder verification, amount approval

**Done**
- Worker grants (itest): `kolekto_itest_worker` has execute on `app.open_due_collection_cycles(integer)`,
  `app.reminder_delivery_outstanding(uuid)`, `app.open_due_scheduled_collections(integer)` only; anon/authenticated
  have none; role is not superuser/bypassrls. The functions keep their own guards (outstanding refuses
  anon/authenticated).
- Second approver for amount changes (`20261203100000`, `20261203100100`, pgTAP 83): request → another officer
  approves (cannot approve own) → applies from the next period to open; audit rows for request and approval.
- Periods open at publish (`20261203100200`, `app.open_due_collection_periods`, pgTAP 84 11/11): publish of an active
  recurring plan opens every period whose start has arrived (was: wait for the worker tick). Wizard warns when the
  start is in the past ("N periods open at once…").
- UI fixes: nested label in the end-mode radios; Periods select labelled; stale roster responses ignored; search
  debounced; responsive roster table; status "Pending" → "Due"; Periods view warns when the community member notice
  is not confirmed (reminders would be skipped); "Across the plan" cell stacked on phones (was overflowing the card).

**Verified on itest (browser unless noted)**
- Monthly ₦5,000 plan, start 1 Oct, due 10th, grace 5, 6 payments: summary/preview, publish → Oct/Nov/Dec opened.
- Paystack TEST: Ada paid Nov, Dec, Oct separately; each payment marked only its own period paid; amounts from DB
  (contribution 500000 + fees 10000 = 510000 kobo).
- Reminders: single (Ada, Oct) email lists only October, ₦5,000, due date, pay link. Bulk (Ada + Bola, Oct) queued,
  then Ada paid Oct before delivery → Ada `skipped: already_paid`, Bola emailed Oct/Nov/Dec, each ₦5,000 with due
  date and overdue mark, total ₦15,000, pay link.
- Plan edits: due 14 / grace 3 / 8 payments + amount ₦7,000 (approved by treasurer) → Oct–Dec unchanged (500000, due
  10th, grace 5); Jan opened at 700000, due 15 Jan, grace 3. Midway joiner Chidi has January only. Frequency change
  refused (`RECURRENCE_LOCKED`; direct table update denied).
- Periods view desktop + iPhone 13: period select, figures, filters, search, history, bulk/single remind, no
  horizontal overflow.
- Checks: root `tsc --build` 0; web tsc 0; eslint clean on changed files; web vitest 631/631; worker 841/841;
  db 24/24. pgTAP on itest: 82, 83, 84, 40 pass; full run otherwise = known baseline (14, 18, 20, 23, 34, 57, 58, 62,
  63, 65) + 38/44 failing only from today's real itest sends in the rate-limit ledger. 38 re-run after its 1 h
  window cleared: passes. 44 needs the 24 h bulk window to clear (bulk sends at 2026-12-01 17:08 and
  2026-12-02 ~08:08 UTC) — not re-verified.

**Blockers before deploy (owner decision)**
1. Reminder emails can never be delivered as shipped: collection emails are send class `bulk`, whose L4/L5 caps are
   0 (`20261024200000`, "until an operator raises them in a reviewed migration"). Deliveries defer 24 h repeatedly and
   age out; the officer is told "Reminder sent". Verified on itest; delivery was tested by temporarily raising the
   bulk caps on itest and restoring the exact original function (md5 checked).
2. An abandoned Paystack checkout locks that period for the member: the `initialized` attempt keeps the
   one-live-attempt-per-obligation index, the sweep is disabled outside `local`, and Paystack sends no webhook for
   abandoned checkouts → `PAYMENT_IN_PROGRESS` indefinitely. Reproduced twice. Pre-existing (index since
   `20261111100000`), affects one-time obligations too.

**Other findings (not fixed)**
- Reminder cooldown (24 h) is consumed even when delivery is skipped (e.g. notice missing).
- One-time-collection reminder screens still say "sent" when the member notice is missing (only the recurring
  panel warns).
- Paystack rejects some emails Kolekto accepts (e.g. `.test`); contributor gets a generic error.
- Public page says "9 days after each period starts"; Settings edit uses "days after start" while the wizard uses a
  date. Single-period reminder email omits the "overdue" mark.
- itest auth container repeatedly times out connecting to its DB under host load (restarted twice).
- Production worker role needs the same three grants as a deploy step (migration headers list them).

**itest test shortcuts used (documented, itest only):** aged `payment_reminders.created_at` by 25 h twice (trigger
disabled inside one transaction, re-enabled, verified) to pass the cooldown; expired two stale attempts with
`app.expire_payment_attempt` after Paystack verify said abandoned/failed; temporarily raised bulk caps (restored).
Cleanup done: worker and web stopped, `email_sending_enabled = false`, worker role password removed.

**Next:** owner decides the two blockers (open bulk sending with SES quotas, or class reminders differently; stale
checkout release on retry), then commit on a feature branch for review.

**Paste-ready prompt:** "Recurring collections were verified on local itest (see session 78 in the status doc).
Decide the two blockers: (1) how reminder emails become deliverable — the bulk send class caps are 0; (2) how an
abandoned Paystack checkout releases the member's period. Propose the smallest safe change for each, with a
characterization test, on local itest only. Do not commit, push, deploy, or touch staging/production."

### Session 77 — recurring collections (period management, contributor tracking, defaulters)

**Done**
- The confusing wizard text was the field label **"Due this many days into the period"** (`due_after_days`). It is
  replaced by a "First payment due on" date with a live sentence ("Then due on the 5th of each month").
- Owner decisions (2026-12-01): periods auto-open on schedule (worker job, supersedes §38 for recurring plans);
  member picks the period, each payment settles exactly one period; plan edits (amount, due day, grace, end) apply to
  periods not opened yet only, frequency and start stay locked; migration on local itest only.
- DB (`20261202100000`, additive): `collection_recurrences.grace_days / ends_on / period_count`;
  `collection_cycles.due_on / grace_days` (snapshot when opened); `payment_reminder_batches.cycle_key`; two indexes;
  `app.open_recurring_cycle` (creates that period's obligations for the audience), `app.open_due_collection_cycles`
  (worker), states/overview/roster/history readers, `app.send_recurring_payment_reminders`,
  `app.reminder_delivery_outstanding` (send-time re-check), `app.update_recurring_plan`,
  `app.get_member_payable_periods` (anon, same gate as member context); `create_payment_attempt` gains
  `p_cycle_key` (24 args).
- Worker: opens due periods each tick; a period reminder is re-checked at send time (paid → dead `already_paid`);
  the email names the periods, amounts, due dates.
- Web: new recurrence editor (presets, due date, grace, end, live summary, first 3 periods); Extras step removed
  from the recurring wizard only; Settings "The plan" card with "Change the plan for future periods" + impact
  confirmation and "Open the next period early"; detail page "Periods" view (period selector, expected / collected /
  outstanding + progress, filters incl. "Missed 2 or more", search, table, bulk + single remind with confirmation,
  member history); public page period picker; `PERIOD_NOT_OWED` message.

**Verified**
- pgTAP on itest: `82_recurring_period_tracking` 50/50; 02 and 13 no failures. Earlier full differential: only the
  known 10 baseline failures (14, 18, 20, 23, 34, 57, 58, 62, 63, 65), same as without the migration.
- `tsc --build` (root) exit 0; web `tsc --noEmit` clean; `next build` OK; web vitest 631/631; domain 290/290;
  validation 71/71; payments 64/64; db 24/24; worker 841/841; eslint clean on changed web files.

**Not verified / open**
- No e2e or browser run of the new screens. No live Paystack run of a period payment.
- Worker DB role grants on itest NOT executed for `app.open_due_collection_cycles(integer)`,
  `app.reminder_delivery_outstanding(uuid)` and (from session 75) `app.open_due_scheduled_collections(integer)`;
  only `scripts/itest/itest.mjs` lists them. Without them the worker logs and skips (feature-detected).
- Not done: partial payments (D-19), refunds, pausing does not skip periods, overpayment roll-forward (O-11).
- Policy flag: changing the amount after publish (future periods only) does not need a second approver; the
  one-time-collection banner says amount changes need one. Owner to confirm.
- Local dev DB (54322) is behind (153 migrations).

**Rollback (itest):** revert the code, then the steps in the migration header (drop new functions, restore the
23-arg `create_payment_attempt`, the previous `payment_reminder_batch_recipients` and `open_collection_cycle`, drop
the new functions; the new columns can stay — additive, defaulted or nullable).

**Next:** on local itest only, grant the worker role execute on the three functions above, then click through a
monthly plan end to end (create → publish → period opens → member pays an older period → reminder email).

**Paste-ready prompt:** "On local itest only, grant the worker DB role execute on
app.open_due_collection_cycles(integer), app.reminder_delivery_outstanding(uuid) and
app.open_due_scheduled_collections(integer); then run the web app against itest and walk a monthly recurring plan:
create, publish, let the worker open periods, pay an older period from the public page, send a period reminder and
check the email text. Report what worked. Do not commit or push."

### Session 76 (end) — previous top summary

**Updated:** 2026-12-01, session 76 (end) — **Images, quantity steppers, product cards and the crowdfunding
fundraiser page implemented on `feat/frontend-redesign` (uncommitted, on top of session 75). Migrations
20261130100000 and 20261201100000 are now APPLIED on local itest (owner approved 2026-12-01) and on nothing else —
not dev, not staging, not production. Nothing committed, pushed or deployed.**

**Applied on itest (owner approved 2026-12-01).**
- Pre-checks: no link artifacts in `supabase-itest/supabase/.temp` (only `cli-latest`); itest copy synced from
  `supabase/migrations/` (copied 20261126100000 — already applied in the DB, missing from the copy folder — plus
  the two new files); SHA-256 of all 161 files identical; `migration list --local` showed exactly the two pending.
- Applied with `npx supabase migration up --local --workdir supabase-itest` (exit 0). No reset.
- After: schema_migrations 161, latest 20261201100000; `collection_images` and `contribution_display_choices`
  exist; all 9 new `app.*` functions present.
- Full pgTAP on the applied schema (each file in its own transaction): 70/80 files PASS, including 01, 02, 08, 13,
  52, 56, 80, 81. Failing: 14, 18, 20, 23, 57, 58, 62, 63, 65 (the known 9) and 34 — test 64 there counts every
  email delivery row in the DB and itest holds 63 left from 2026-11-25/26; it failed the same way without the new
  migration. Not caused by these migrations.
- Rollback on itest (needs approval): revert code first, then the steps in each migration's header, newest first.
- Still to do from session 75: grant the worker role `execute` on `app.open_due_scheduled_collections(integer)`
  (or run it with the operator connection) — not done.

> **Update 2026-12-01 (owner asked: apply migrations to the local test DB) — supersedes "not applied" above, for
> local itest only.** Local itest (container `supabase_db_kolekto-itest`, port 55422) now has `20261130100000` and
> `20261201100000` applied and recorded in `supabase_migrations.schema_migrations`. They were recorded by another
> process (CLI-split statements, i.e. `supabase migration up` style) between this session's pending check and its
> own apply; this session's own single-transaction apply was refused on the duplicate version and rolled back in
> full, so nothing ran twice. Stored text matches both files (comment/whitespace-normalised hash). pgTAP on the
> applied DB: 01 4/4, 02 7/7, 08 58/58, 13 48/48, 80 19/19, 81 31/31. Local dev (54322) and both remote projects
> untouched. **Next:** on itest only, grant the worker DB role `execute` on
> `app.open_due_scheduled_collections(integer)` (or run that job on the operator connection), then run the
> collection + fundraiser e2e specs. **Paste-ready prompt:** "On local itest only, grant the worker role execute on
> app.open_due_scheduled_collections(integer), run the collection and fundraiser e2e specs, and report. Do not
> commit or push."

### Session 76 — images, quantities, product cards, fundraiser gallery / progress / activity / anonymity

- **Done (why):**
  - Images shown whole: `components/FramedImage.tsx` (object-contain on a blurred backdrop) for covers, items,
    tickets, review panel, host previews; `components/ImageViewer.tsx` (tap-to-enlarge lightbox, gallery).
  - Quantities: `components/QuantityStepper.tsx`; item/ticket lists are product cards (`ProductCard.tsx`) with
    stock pills and per-order caps. Root cause fixed: the public page showed configured stock, not what is left —
    new `app.get_public_collection_stock` uses `app.stock_remaining`; the checkout action also prices against it
    (DB still re-checks under lock).
  - Fundraiser gallery: table `collection_images` (≤10, own-folder URLs only, first = cover), writer
    `app.set_collection_gallery`, host `GalleryEditor.tsx` (upload, reorder, make cover, remove; storage cleanup
    decided server-side) in wizard + Settings.
  - Progress: `app.get_public_collection_progress` = sum of `contributions.status='applied'` only (pending/failed/
    duplicate excluded; >100% handled in UI). Root cause: progress was never rendered.
  - Activity + anonymity: `contribution_display_choices` (operator-only writer, frozen once the contribution
    exists); `app.get_public_collection_activity` names "First L." only when the giver chose to be named.
    `allow_anonymous` was stored but unused; now enforced in action + DB (ANONYMITY_NOT_ALLOWED).
  - Wizard bug fixed: updating a draft reset `allow_anonymous`, `allow_non_members`, `thank_you_message`.
  - Host suggested amounts removed from fundraiser creation (kept visible only if a draft already had them);
    contributors get ₦5k–₦100k presets + custom amount. Fundraiser timing has opening + closing dates.
- **Verified:** web `tsc` clean; `next build` OK; web vitest 619/619 (new: `lib/fundraising.test.ts` 13,
  `checkout-fundraiser-and-stock.test.ts` 13); lint clean on all changed files (full lint still has the 2
  pre-existing findings in MoneyPanel.tsx / VerifyForm.tsx). pgTAP: whole suite run after both pending migrations
  in one rolled-back transaction, diffed against a run without 20261201100000 — 81 31/31, 01 and 02 pass after
  adding the new grants to their allowlists, every other file identical to baseline (files 14, 18, 20, 23, 34,
  57, 58, 62, 63, 65 fail the same way in both runs under this single-transaction harness). itest unchanged
  afterwards (159 migrations, max 20261126100000).
- **Not verified:** Playwright e2e; manual browser/phone check; migrations on dev/staging/production.
- **Known gaps:** no image column on tiers/packages/tickets (not built); an image uploaded then abandoned before
  save stays in storage; donation list is off for fundraisers published before this migration until the host
  turns it on; gifts made before it show as anonymous; refunds are not built, so progress has no reversals.
- **Next:** grant the worker role execute on `app.open_due_scheduled_collections(integer)` on itest (owner
  approval); run collection + checkout e2e against itest; manual phone check of fundraiser page and shop.
- **Paste-ready prompt:** "Sessions 75–76 migrations are applied on local itest. Grant the worker role execute on
  app.open_due_scheduled_collections(integer) on itest only, run the collection and checkout e2e specs, check the
  fundraiser page and an item shop on a phone-width browser, and report. Do not commit or push without asking."

### Session 75 — collection creation & editing flow (publish readiness, dates, numbers, rich text)

- **Done (why):**
  - Publish gate moved to one DB function, `app.collection_publish_problems`, used by `publish_collection`,
    `transition_collection_status`, the detail page ("Continue editing" + problem list linked to the exact wizard
    section) — so an incomplete collection of any type cannot be published by any path.
  - Opening/closing are Lagos calendar dates (date-only inputs, stored as explicit Lagos instants, read back by
    Lagos date in wizard and Settings; closing ≥ opening in UI and schema). Scheduled collections now open: worker
    job `open_due_scheduled_collections` (60 s), and the public page shows "Opens on …" instead of a 404.
  - Quantities/limits: `IntegerField` (digits only, paste-safe, range errors), readiness checks, schema maxima;
    silent `|| 1` recurrence fallback removed in wizard and Settings.
  - Rich text: tiptap editor (`components/RichTextField.tsx`) for every description (collection, story ×3, tiers,
    items); stored as Markdown in the existing columns (plain text stays valid); rendered via `lib/rich-text.tsx`
    with no HTML output and http/https/mailto links only; plain summaries for metadata, share text, lists; worker
    announcement email strips Markdown marks.
  - Wizard review lists unfinished steps with buttons back to them; errors scroll/focus.
- **Verified:** web `tsc` clean; root `tsc --build` clean; `next build` OK; web vitest 593/593; worker 835/835;
  domain 276/276; validation 67/67; pgTAP on itest (migration in a rolled-back transaction) 08 58/58, 13 48/48,
  80 19/19. Lint: 1 error + 1 warning, both in files not touched (MoneyPanel.tsx, VerifyForm.tsx).
- **Not verified:** Playwright e2e (not run); manual browser check of the editor on a phone; migration on any
  persistent DB.
- **Next:** owner reviews the diff; then apply the migration to local itest (owner-approved), give the worker role
  `execute` on `app.open_due_scheduled_collections(integer)` (or run it with the operator connection), run e2e.
- **Paste-ready prompt:** "Review session 75's collection-flow changes on feat/frontend-redesign. Apply
  20261130100000 to local itest only, grant the worker role execute on app.open_due_scheduled_collections(integer),
  run the collection e2e specs, and report. Do not commit or push without asking."

### Session 74 — PR #36 CI triage and fixes (owner-approved commit + push)

- **First CI run on `d86b7ac`: 5 red, 1 green.** Causes, from the job logs (none from `d86b7ac` itself; all came in
  with `00600a2`, which had never run through CI):
  - `typecheck and unit tests`: only `packages/db` `test/membership-pass.test.ts` — `mock.module is not a function`
    (script lacked `--experimental-test-module-mocks`). Every other package passed.
  - `invariants`: the 6 `app-function-reachability` findings were **false positives** — each function already has
    `revoke all on function app.X(...) from public, anon, authenticated` in its own migration; the rule only read
    `revoke/grant execute`.
  - `migrations and pgTAP`: 77/78 files pass; `76` test 19 flaky — it took the "latest" attempt by
    `order by attempted_at desc, id desc`, but every row shares `now()` and `app.uuid_generate_v7()` is random within a
    millisecond (no counter). Fast runner → wrong row. Test bug, not product.
  - `browser e2e` (both shards hit the 30-min timeout): (a) the CI e2e job never set `KOLEKTO_MEMBERSHIP_ID_SECRET`
    (managed fixed/recurring payments threw ConfigError); (b) committed specs still wait for
    `link "+ New community"` (renamed "New community" by `00600a2`). Session 69's uncommitted spec fixes cover (b), but
    several of them need session 68's uncommitted UI.
- **Owner decisions:** fix the linter (not a migration); land session 68 UI + session 69 specs in a **separate PR**
  after the owner's UI review; commit and push the CI/test fixes.
- **Commit `7663ec1`** (pushed to PR #36): CI generates `KOLEKTO_MEMBERSHIP_ID_SECRET`; `packages/db` test flag;
  pgTAP 76 counts the `rate_limited` row; invariants accept `revoke all on function` only when the line names
  `public`, `anon` and `authenticated` (probe-tested: `from public` alone and `from anon, authenticated` still fail).
  Local: db 24/24, pgTAP 76 41/41 on itest, invariants all pass, `ci.yml` parses.
- **Expected after `7663ec1`:** invariants, unit, pgTAP green; e2e stays red until the session 68/69 PR.

- **Second CI run on `7663ec1`:** invariants, unit, pgTAP green. E2e: the membership-secret fix worked (managed
  fixed/recurring payments pass); 8 tests still time out on the stale `+ New community` selector → shards cancelled.
- **PR #37** (owner's, `test/member-removal-concurrency`): adds only `scripts/verify/member-removal-concurrency.mjs`.
  Review note: it commits fixtures, attempts and contributions, but guards only `host` is local — not that the
  database name starts with `kolekto_scratch`; pointed at itest `postgres` or dev (54322) it would write there.
- **PR #38** (owner-approved: "new PR into the branch"): branch `fix/members-ids-panel-e2e` from `7663ec1`, commit
  `288fd4f` — session 68 UI (IDs & access panel on Members; same server-side permission gates), session 69 e2e spec
  fixes, session 66 worker test fix. 24 files. Local: root typecheck, web tsc, eslint members/settings, web vitest
  486/486 (from `apps/web`; `npm test --workspace apps/web` from the root fails locally with "failed to find the
  runner" — local invocation quirk, CI unaffected). Base `feat/payment-receipts-alarms`.

- **PR #38 first run:** shard 2 green; shard 1 had 4 stale tests (not app bugs): mobile wizard (`openWizard` clicks
  Collections inside the hidden `<aside>` at 390px since `00600a2`), collections (identification prefills Full name, so
  required-validation focuses Email), contributor forge test (pre-M10 copy). Fixed in `81acae4` (test files only).
- **PR #38 on `81acae4`: ALL 7 CHECKS GREEN** (shard 1 14m18s, shard 2 7m29s; run 45985606701).

**Next (session 74 end).** Owner merges #38 into `feat/payment-receipts-alarms`, which re-runs #36 (expected green). Add the `kolekto_scratch` database-name guard to PR #37 if the owner agrees. Do not merge or deploy
without approval. This status doc remains uncommitted.

### Session 73 — owner approvals executed, final checks, staging (no commit)

- **Answers the open questions in the re-check block below.** The itest apply of `20261126100000` (~16:01) and the
  unstaging of session 68's `MembershipIdSettingsCard.tsx` deletion were done by **session 73 under explicit owner
  approvals 2 and 3**. Both intended.
- **Approval 3.** `git restore --staged` on the deletion only: the file stays deleted in the working tree (session 68's
  state, ` D`), nothing reverted or committed.
- **Approval 4.** `allowLookup` / `lookup-throttle` have no references in source, tests, configs or SQL; the only hits
  are in the git-ignored stale dev build `apps/web/.next-qa/`. Deletion kept.
- **Approval 2 (local itest only).** Identity checked first (container `supabase_db_kolekto-itest`, host port 55422,
  `system_identifier` 7710278812273242151, itest-only role `kolekto_itest_worker`). Session 61 method: `psql -1`,
  `ON_ERROR_STOP`, `lock_timeout 15s`, guard block (itest cluster, predecessor `20261125100000`, target unrecorded),
  the migration, its `schema_migrations` row (statements = file text, md5 matches the file) in the same transaction,
  post-check block. 2.2 s. 159 migrations. Function fingerprint `ae1043c3…` (as predicted), ACLs unchanged.
  42 data fingerprints (all 30 financial tables, members, grants, groups, IDs, attempts, audit, queues) identical
  before/after. On the applied schema pgTAP 79 (47), 78 (44), 76 (41), 75 (71), 07 (38), 09 (36), 10 (22) PASS —
  79 includes archive revoking passes, restore not reviving them, group removal, checkout refusals, and Policy B (an
  attempt created before the archive still captures, completes and is attributed). Two-session race on the committed
  schema: `remove_member_from_group`, `set_member_groups`, `archive_member` each wait on the member row while
  checkout's `FOR SHARE` is held. Rollback script re-verified against the applied schema in a rolled-back transaction
  (its `begin`/`commit` stripped): back to `97d6ef10…` and 158; live itest stays applied.
- **Approval 1 (e2e).** The existing `.next-e2e` build had the **dev** Supabase URL (`127.0.0.1:54321`) inlined in
  the client bundle (built from a shell with `.env.local` dev values) — not usable. Rebuilt `.next-e2e` with the
  launch.json itest values (client → 55421 only; server's `54321` only in the config guard's error text), 89 s, min
  406 MB free. `next start -p 3010`, then `contributor.spec.ts -g "a managed collection" --workers=1 --retries=0`:
  **1 passed (3.1 min)**, min 267 MB free, server stopped. Created: 1 attempt (`fake`, `initialized`), 0
  contributions, 6 queue messages 3320–3325 (member.create ×4, collection.publish, payment.initialized), all one
  community "E2E Contributor 1795705705280" created in the run, actor a test account. Every pre-existing row of the 11
  touched tables hashes exactly as before the run; ledger, contributions, settlements, withdrawals, transfers,
  reconciliation and fees unchanged.
- **Queue archive (approved).** One transaction: exclusive lock, guard (exactly ids 3320–3325, unread, that community,
  archive 70), `pgmq.archive('notification_events', [3320..3325])` → 6, post-check (payload md5s identical). After:
  queue 0, held 0, archive 76, the original 70 still id-set md5 `bec91cc2…`, 0 null payloads.
- **Final checks.** `client-ip.ts` reads only the header its mode names; every failure returns `ok:false`; no
  `x-real-ip`, first-entry or "unknown" fallback. No task diff touches amounts, fees, capture, settlement, ledger,
  withdrawals, transfers or reconciliation. Secret scan of the staged set clean.
- **Staged (no commit):** see the session 73 report in chat; this status doc, session 66's worker test fix, session
  68/69 work and `supabase/pending-migrations/` are **not** staged.

### Session 67 (re-check after a context reset) — full pgTAP differential, extra findings

- **Full pgTAP suite, current schema vs `begin; <Phase 3 migration>; <test>; rollback`** (all 78 files, local itest).
  The only file whose results change is 79 (6 asserts fail without the migration, all 47 pass with it). Callers of the
  four functions (07, 09, 10, 75, 78) pass both ways. 10 other files (14, 18, 20, 23, 34, 57, 58, 62, 63, 65) fail
  **identically in both runs**: their assertions count rows globally ("ledger is empty", "no email delivery row") and
  itest holds residual rows from earlier worker/e2e runs (e.g. 173 ledger entries, 42 deliveries). Environmental and
  pre-existing; not re-checked on a clean database because resetting itest is not allowed.
- **Rollback script commits.** `docs/phase-4/member-removal-lock-hardening-rollback.sql` contains its own
  `begin`/`commit`. Run unmodified inside a test transaction, its `commit` committed that transaction on itest: the
  Phase 3 migration followed by the rollback script. Net effect verified zero: the four function definitions, comments,
  ACLs and owners hash exactly as before (`97d6ef10…`), no row written, 158 migrations, queue 0 / archive 70 (same
  md5), 32 attempts / 20 contributions / 36 validation attempts. Lesson: strip its `begin`/`commit` when testing it.
- **Invariants (`npm run invariants`): 6 violations, all pre-existing** in migrations committed in `00600a2`
  (`app-function-reachability` at creation lines in `20261123100100`, `20261123120000`, `20261123130000`). On itest
  none of the 7 flagged functions is executable by `anon` or `authenticated` (revoked later), so no live exposure.
- **`packages/db` unit test**: `test/membership-pass.test.ts` fails under `npm test` because the script lacks
  `--experimental-test-module-mocks` (`mock.module is not a function`); with the flag 18/18 pass. Pre-existing
  (`00600a2`). Other packages: config 75/75, payments 64/64, worker 825/825, domain 269/269, web vitest 486/486;
  tsc clean on config, web, worker, payments.
- **Phase 3 migration is now APPLIED on local itest — not by session 67.** Between ~16:00 and 16:05 something outside
  this session applied `20261126100000` through the migration tool (row in `supabase_migrations.schema_migrations`;
  159 migrations; function fingerprint `ae1043c3…`, identical to what the repo file produced in session 67's
  rolled-back test). Data unchanged (queue 0 / archive 70 same md5, 32/20/36). On the applied schema pgTAP 78 (44),
  79 (47), 07 (38), 09 (36), 10 (22) PASS. If this was not intended, the rollback is
  `member-removal-lock-hardening-rollback.sql` + deleting the version row — owner decision; not done.
- **Git index changed outside this session**: session 68's staged deletion of
  `settings/MembershipIdSettingsCard.tsx` is no longer staged (now an unstaged ` D`); the index is empty. Not done by
  session 67 — confirm it was intended.
- **Checklist**: `docs/deployment/m10-rollout-checklist.md` gained notes on key rotation (rotating
  `KOLEKTO_MEMBERSHIP_ID_SECRET` invalidates every issued membership ID), the pending-migration version ordering, an
  operational-readiness item, and the exact audit table (`public.audit_logs`).

### Session 67 (end) — Phase 4 regression, Phase 5 checklist, Phases 6–8 review and release decision

- **Tier 1.** Config package rebuilt; web `tsc --noEmit` PASS. ESLint on the 8 task web files PASS; full web lint
  1 error + 1 warning, both pre-existing and unchanged (`MoneyPanel.tsx:422` from `9f05892`, `VerifyForm.tsx:72`;
  neither file modified). `npm audit`: 0 critical / 0 high / 9 moderate, all dev tooling (typescript-eslint,
  minimatch, esbuild dev server, fast-uri); Next.js no longer listed.
- **Tier 2.** Web vitest 486/486 (28 files), config 75/75, worker 825/825, payments 64/64.
- **Tier 3 (pgTAP, local itest).** Current schema: 75 (71), 76 (41), 77 (41), 78 (44) PASS. With the Phase 3
  migration applied **inside the test's own transaction** (`begin; <migration>; <test>` → the test's rollback undoes
  it): 79 (47), 78, 76, 75, 07 (38), 09 (36), 10 (22) PASS — every test file that calls the four changed functions.
- **Two-session race (new, rolled back).** Session A held checkout's exact `FOR SHARE` on an existing itest member.
  Session B, `lock_timeout 2s`: current `remove_member_from_group` **completed** while A held the row (the race window
  is real); with Phase 3, `remove_member_from_group`, `set_member_groups` and `archive_member` all **waited** (lock
  timeout on the member row). Not covered: `restore_member` (needs an archived fixture; pgTAP 79 covers it
  structurally).
- **Rollback verified.** In one rolled-back transaction: P3 → `member-removal-lock-hardening-rollback.sql` (its own
  `begin`/`commit` stripped in a temp copy) → definitions, comments and ACLs back to the exact pre-P3 hashes.
- **Tier 4.** Worker integration lane `--without-smtp` 49/49 (7 of 11 files; 4 SMTP files withheld as designed).
- **Tier 5 NOT RUN.** Managed-checkout browser e2e needs a dev server + browser (RAM) and adds ~6 queue messages that
  would need archive approval.
- **itest unchanged after everything:** functions fingerprint `97d6ef10…`, 158 migrations (`20261126100000` not
  recorded), `notification_events` queue 0 / archive 70 / held 0, 36 validation attempts.
- **Phase 5.** New [`docs/deployment/m10-rollout-checklist.md`](../deployment/m10-rollout-checklist.md): preconditions,
  order (both migrations, then web with `KOLEKTO_CLIENT_IP_SOURCE` set; never web first), staging checks, 48 h
  watch list, per-part rollback, production blockers.
- **Phase 6 review findings.** `client-ip.ts` is the only reader of proxy headers in `apps/`. M10 checkout locks
  members → grants; Phase 3 removal paths lock members first too: no lock-order cycle. `supabase/pending-migrations/`
  is untracked and contains a byte-identical stale copy of the applied `20261123130000` — must never be staged.
- **Correction to the session 69 block below.** The missing `KOLEKTO_MEMBERSHIP_ID_SECRET` in session 69's e2e server
  is **not** caused by Phase 2: the removed `callerAddressHash()` already called `loadMembershipIdSecret()` (see the
  diff of `membership-pass-helpers.ts`), so a server without the secret failed identically before. The e2e configs in
  `.claude/launch.json` inject it from `.claude/itest-membership-secret.local` (as in session 65); `.env.local` keeps
  it empty by design. Local `KOLEKTO_ENV=local`, so `KOLEKTO_CLIENT_IP_SOURCE` may stay empty locally.
- **Phase 7 (not staged).** The index already holds session 68's staged deletion of
  `settings/MembershipIdSettingsCard.tsx`; staging this task's files would mix them, and staging was not authorised.
  Exact task file list and command are in the session 67 final report (chat) and repeated in the prompt below.

### Session 69 — E2e validation of session 68 UI reshuffle (selector fixes only)

- **Ran.** `member-identity.spec.ts` 1/1 PASS (1 min). `invitations.spec.ts` 2/2 PASS (3.2 min). Both exercise the new
  "IDs & access" button, "Save member ID format", sidebar navigation, and the "Member profile" dialog after the split.
- **contributor.spec.ts** 4/5 fail, **collections.spec.ts** not completed — all failures are
  `KOLEKTO_MEMBERSHIP_ID_SECRET` missing from the e2e server env. The session 67 Phase 2 changes added this required
  variable but it was never set in `.env.local` for the e2e build. This is a **session 67 config gap**, not a session 68
  selector issue. The page shows "Something went wrong. Please try again." (a ConfigError thrown by
  `loadMembershipIdSecret()`) instead of the expected "We couldn't find a member with this ID." or the new
  "Membership ID checks are temporarily unavailable." message. Fix: add `KOLEKTO_MEMBERSHIP_ID_SECRET=<any 32+ char
  value>` to `.env.local`. **Not applied** (session 68 scope is selector fixes only).
- **Pre-existing selector fixes applied to the four session-68 specs:**
  - `"+ New community"` → `/^(\+ )?New community$/` (the `00600a2` overview redesign changed the link to use an
    `aria-hidden` icon; the accessible name is now just "New community"). Fixed in `member-identity.spec.ts` and
    `invitations.spec.ts`. Other specs (`audience`, `auth-community-member`, `collection-creation`, `collection-types`,
    `field-deletion-safety`, `groups`, `mobile-wizard`, `onboarding`, `post-publish-reminders`, `references-and-exports`)
    have the same stale selector — not touched (out of scope).
  - `getByRole("link", { name: "Members" })` → `sidebarLink(page, "Members")` (the overview page now has three links
    matching "Members": sidebar, invite shortcut, stats card). Fixed in `member-identity.spec.ts` and
    `invitations.spec.ts`. Same issue in `audience`, `auth-community-member`, `collection-types`,
    `field-deletion-safety`, `groups`, `post-publish-reminders` — not touched.
- **Verified.** Web `tsc` PASS (session 68, still current). Web vitest 391/391 (session 68, still current).

**Next (needs the owner, as of session 73).** (1) Review the 20 staged files (`git diff --cached`); decide whether
this status doc joins the commit (left unstaged: it also holds session 68/69 report blocks). (2) Approve a commit on
`feat/payment-receipts-alarms` (or a new branch) and, separately, a push/PR. The PR must state the deployment
blockers: Vercel forwarded-IP gate pending until the first staging deploy; AWS production proxy architecture and
`KOLEKTO_CLIENT_IP_SOURCE` unresolved; production membership-ID checks and managed checkout stay off until
`production.md` §5 passes. (3) Separately: session 66's worker test fix, session 68 UI work, session 69 e2e fixes each
need their own commit. (4) Pre-existing, not this task: `MoneyPanel.tsx:422` lint error, 6 `invariants` violations
from `00600a2`, `packages/db` test-runner flag, 10 pgTAP files failing on residual itest rows.

**Paste-ready prompt for the next session:**

> Session 74. Read the "Session 73" block in docs/phase-4/payment-integration-status-2026-11-12.md. The security
> hardening is committed (`d86b7ac`), pushed, and open as PR #36 → main. Check `gh pr checks 36`; for each failing
> job, read its log and report the cause with evidence — if `invariants` fails only on the known 00600a2
> app-function-reachability findings, report and ask the owner (fix-forward migration vs allowlist); do not change
> code without approval. Do not merge, deploy, or touch hosted environments. Session 66/68/69 work and this status
> doc remain uncommitted; leave them alone unless asked.

### Session 67 (continued) — Phase 2 implemented: central client-IP resolver (owner-approved design)

- **Fix.** `apps/web/lib/client-ip.ts` is now the only code that reads proxy headers. Source from
  `KOLEKTO_CLIENT_IP_SOURCE` via `loadClientIpSource()`/`parseClientIpSource()` (`packages/config/src/env.ts`):
  `local` (KOLEKTO_ENV=local only; default there), `vercel` (`x-vercel-forwarded-for`, one address), `xff-hops:1..3`
  (Nth X-Forwarded-For entry from the right). Staging/production: unset/invalid/local → ConfigError. Normalisation:
  IPv4 strict, ports/brackets stripped, zone ids refused, IPv4-mapped → IPv4, IPv6 keyed by /64; identity
  `ip4:<a>` / `ip6-64:<p>::/64`, hashed with the existing `hashClientAddress`. Any failure → `{ok:false, reason}`;
  `startMembershipPass` then returns `{valid:false, unavailable:true}` **without calling SQL**; the action and
  `membership-id-flow.ts` show "Membership ID checks are temporarily unavailable…". Logs: `client_ip.unresolved` with a
  reason code only. `lib/lookup-throttle.ts` deleted (no callers since `00600a2`; working-tree deletion, not staged).
- **Docs.** `.env.example` (new variable), `docs/deployment/staging.md` §3a (Vercel value, behaviour, **verification
  gate** with forged headers + `count(distinct ip_hash)`), new `docs/deployment/production.md` (**PENDING**; candidate
  architectures, mandatory origin restriction, decision needed, verification gate, misconfiguration table, rollback).
- **Tests (sequential, local only).** config 75/75 (+12 new); `client-ip.test.ts` 87/87 (new); scoped web set 6 files
  172/172; full web vitest **486/486** (28 files; 391 baseline + 95 new); payments 64/64; worker 825/825; `tsc` config,
  worker, payments, web PASS (web after `tsc --build packages/config` refreshed the git-ignored `dist` declarations);
  eslint on the 8 changed web files PASS; full web lint unchanged from baseline (pre-existing `MoneyPanel.tsx:422`
  error + `VerifyForm.tsx:72` warning).
- **Real-SQL check (local itest, one transaction, ROLLED BACK; table count 36 → 36).** Real resolver + real hash for
  11 requests with different forged XFF/X-Real-IP (vercel mode): 1 bucket, 10 counted failures, 11th `rate_limited`.
  The removed parser on the same requests: 11 buckets, never limited. itest after: 158 migrations, queue 0, archive 70
  (same md5), attempts/contributions 32/20, non-fake 0.
- **Not done / pending.** Vercel staging verification gate (after first deploy). AWS production value (architecture
  not confirmed; no production value set). Browser e2e not run (Phase 4). Note: the hash input changed, so existing
  15-minute per-IP windows restart once on deploy.

**Next (needs the owner).** Review the Phase 2 diff. Then Phase 3 (membership removal vs checkout race) investigation.

**Paste-ready prompt for the next session:**

> Session 69. Read the session 67 blocks in docs/phase-4/payment-integration-status-2026-11-12.md. Phases 1 (Next
> 16.4.5) and 2 (client-IP resolver) are implemented and uncommitted. Start Phase 3: map the membership removal vs
> checkout lifecycle from code and SQL, explain the race window with evidence, and present business-rule options —
> no code or migration until approved. Local itest read-only, no commit/push/stage. Leave session 68's files alone.

### Session 68 — Settings and Members UI: "IDs & access", Public page and officer permissions moved (UI only)

- **Done.** Owner asked to tidy the Settings page. (1) **Public page** moved from the top of Settings into the
  **Profile** tab (below the profile form). (2) **Extra officer permissions** moved into the **Team** tab (after
  Officers) and redesigned: one row per officer (initials, role), permissions as removable chips, empty state, and a
  "Grant a permission" footer that disables a duplicate grant. (3) The two member ID systems now live together on the
  **Members page** under a new **"IDs & access"** button/dialog (`members/MemberIdsPanel.tsx`): **Member ID**
  (KWASU/0021, everyone, not secret — moved out of the "Member profile" dialog, which now holds only member fields) and
  **Private membership ID** (IDS/K7P9Q, on/off, issue to members without one — moved out of Settings;
  `settings/MembershipIdSettingsCard.tsx` deleted). Data loading moved from `settings/page.tsx` to `members/page.tsx`
  with the same permission gates; `saveMembershipIdSettingsAction` now revalidates `/members` instead of `/settings`.
- **Why.** Owner request: Settings was crowded at the top, and two things both called "ID" were in different places.
- **Unchanged.** Server actions, SQL, permissions, member detail page, contributor form, exports and the "Member ID"
  label used there.
- **Verified.** Web `tsc` PASS; eslint on changed files PASS; web vitest 391/391. **Not run:** browser e2e. Four e2e
  files updated for the new selectors (`member-identity`, `contributor`, `invitations`, `helpers/membership-id.ts`)
  but not executed.
- **Next.** Owner looks at Members → "IDs & access" and Settings → Profile/Team in the browser; run the e2e lane for
  the four changed files when RAM allows. Then Phase 2 (below) after the hosting/proxy answer.

**Paste-ready prompt for the next session:**

> Session 69. Read the session 68 and 67 blocks in docs/phase-4/payment-integration-status-2026-11-12.md. The
> Settings/Members UI reshuffle (session 68) is uncommitted: run the e2e specs member-identity, contributor,
> invitations and any spec using helpers/membership-id.ts against local itest, fix only selector breakage, then wait
> for my review. Phase 2 still needs my hosting/proxy answer. No SQL/migration change, no commit/push, no DB writes.

### Session 67 (continued) — Phase 2: platform research and final design (no code change; waiting for confirmation)

- **Owner decision:** staging on **Vercel**, production on **AWS** (architecture not chosen yet).
- **Vercel** (vercel.com/docs/headers/request-headers): `x-forwarded-for` = "the public IP address of the client";
  behind a proxy Vercel overwrites it and does not forward external IPs, "to prevent IP spoofing". `x-real-ip` and
  `x-vercel-forwarded-for` are "identical to the x-forwarded-for header"; `x-vercel-forwarded-for` is the one a proxy in
  front of Vercel cannot overwrite. `@vercel/functions` `ipAddress()` reads `x-real-ip` (unpkg source). Firewall docs:
  Vercel evaluates "the IP address that connects directly to Vercel", preview domains included. **Not documented:**
  overwrite of a client-sent value when no proxy is in front, single value vs list, any origin path that skips the edge.
  → must be verified on staging.
- **AWS** (ALB `x-forwarded-headers`, CloudFront custom-origin behaviour, `restrict-access-to-load-balancer`, NLB
  target-group attributes): ALB default `append` adds the address it sees as the **rightmost** entry and keeps client
  entries on the left (`routing.http.xff_header_processing.mode`; optional `xff_client_port` adds `:port`; IPv6 appended
  in `[brackets]`). CloudFront appends the viewer IP at the end, so CloudFront → ALB gives
  `…client entries, viewer, edge`. `CloudFront-Viewer-Address` (`ip:port`) needs an origin request policy; spoof handling
  undocumented. NLB adds no HTTP header (socket address or Proxy Protocol v2, which server actions cannot read). Amplify
  SSR docs say nothing about client IP. XFF entries are trustworthy only "if added by systems that are properly secured
  within the network" → the origin must be reachable only through the trusted chain.
- **Design (proposed):** `KOLEKTO_CLIENT_IP_SOURCE` = `local` (only with `KOLEKTO_ENV=local`, default there) | `vercel`
  (`x-vercel-forwarded-for`, single IP) | `xff-hops:N` (N = 1–3 trusted appending proxies; client = entry N from the
  right). Staging/production: unset, invalid, missing or malformed → fail closed (generic "temporarily unavailable", no
  DB call, redacted log with a reason code only). IPv6 keyed by /64. Hash input `ip4:<addr>` / `ip6-64:<prefix>` via the
  existing `hashClientAddress`. `lookup-throttle.ts` deleted (no code callers). No SQL change.
- **Working tree:** session 68's UI changes (members/settings pages, 4 e2e specs, and a **staged** deletion of
  `settings/MembershipIdSettingsCard.tsx`) are not this task's and stay untouched. Phase 2 files do not overlap them.

### Session 67 (continued) — Phase 2: forwarded-IP investigation (read-only)

- **Only one live IP-based limiter.** `validateMembershipIdAction` (`app/[communitySlug]/[collectionSlug]/actions.ts:206`,
  anonymous server action) → `startMembershipPass` → `callerAddressHash()` (`lib/membership-pass-helpers.ts:94-100`) →
  HMAC of the address → `app.validate_membership_id(collection, id, ip_hash)`. The SQL limits (live itest definition):
  per `ip_hash` 10 failures or 30 attempts / 15 min; per collection 200 failures / 1 h; per community 1000 failures /
  24 h (the last two lock out every member and write `membership.validation_lockout`).
- **Second copy, dead code.** `lib/lookup-throttle.ts:28-32` (`allowLookup`) parses the same way; its only caller
  (`findMemberAction`) was removed in `00600a2`. No endpoint uses it.
- **Parsing (both copies):** first `x-forwarded-for` entry, else `x-real-ip`, else `"unknown"`; no validation or
  normalisation. **Next.js 16.4.5 (`next/dist/server/base-server.js:604`) sets `x-forwarded-for` from the socket only
  when the header is absent (`??=`)**: a client-sent value passes through untouched, and server actions have no access to
  the socket address. So with `next start` exposed directly, or behind any proxy that appends, the client chooses the key.
- **Bypass:** a new `X-Forwarded-For` per request = a new `ip_hash` per request, so the per-IP layer never triggers. One
  client can then spend the collection's 200 failures/hour in seconds and lock out every member of that collection (and
  the community at 1000/24 h). Without spoofing, one address gets 40 failures/hour.
- **Not IP-based (checked):** withdrawal OTP (per user, in SQL); Supabase Auth login/OTP (browser → Supabase directly,
  Supabase's own limiter); webhooks (signature-verified, no IP use); `audit_logs.ip_address` (no caller passes it).
  Gap noted, out of scope: `create_payment_attempt` / checkout has no rate limit of any kind.
- **Proxy trust boundary: cannot be derived from the repo** (no hosting platform, `docs/deployment/staging.md:84`).
  Proposal (in chat): central `lib/client-ip.ts` + `KOLEKTO_CLIENT_IP_SOURCE` (`none` | `xff-hops:N` | `header:<name>`),
  required in staging/production, IPv6 keyed by /64, fail closed when unresolvable. No SQL or migration change.

### Session 67 (continued) — Phase 1: Next.js 16.4.5 installed and validated

- Backups of the pre-upgrade `package-lock.json` and `apps/web/package.json` kept in the session scratchpad.
- `npm install next@16.4.5 --workspace apps/web --no-fund`: exit 0, 8 min (low RAM, 330–450 MB free), "changed 3
  packages". Diff: `apps/web/package.json` `^16.4.2` → `^16.4.5`; lockfile **11 entries only** — `next`, `@next/env`,
  8 `@next/swc-*` (version/resolved/integrity) and the `apps/web` dependency spec; all resolved from
  `registry.npmjs.org`; no other line changed. `npm ls next` → 16.4.5, `@next/env` 16.4.5.
- Validation (sequential): web `tsc` PASS (0 errors); web lint unchanged from baseline (the same pre-existing
  `MoneyPanel.tsx:422` error + `VerifyForm.tsx:72` warning, nothing new); web vitest **391/391** (27 files).
- Build: `NEXT_DIST_DIR=.next-e2e npm run build --workspace apps/web` with the itest overrides (55421/55422, provider
  `fake`, PAYSTACK_*/EMAIL_*/production ref set to empty — `@next/env` keeps an existing empty process value over
  `.env.local`). "Next.js 16.4.5 (Turbopack)", compiled in 2.0 min, exit 0, 246 s, no upgrade-nudge stop this time.
  Output: client chunks hold `127.0.0.1:55421` and no `54321`; M10 `MEMBER_PROOF_MISMATCH` present; the local Paystack
  key value is absent (the only `sk_test_` hits are the adapter's prefix checks).
- Smoke (`kolekto-web-e2e-itest`, `next start -p 3010`, then stopped): `/` 200, `/login` 200, `/communities` 307 →
  `/login?next=…`, security headers present. With a junk Supabase auth cookie the middleware cleared it (`Max-Age=0`)
  and **no `x-middleware-set-cookie` header** appeared in any response. Only server error logged: the probe's own
  `/_next/image?url=/favicon.ico` 404 (no such file).
- `npm audit`: **Next.js no longer listed**. 9 moderate, 0 high, 0 critical (was 10); the rest are the pre-existing dev
  tooling items (esbuild 0.21.5 in the worker, fast-uri, minimatch, typescript-eslint chain).
- itest after (read-only): 158 migrations, queue 0, archive 70 (same md5), attempts/contributions 32/20, non-fake 0.
- **Not run:** the managed-checkout Playwright test. It writes an attempt and ~6 queue messages, which would make the
  Phase 4 lane preflight need another archive approval; it is scheduled for Phase 4 after the lane instead.
- Note: a Next server not started in this session (pid 7560, `start-server.js`, port 3000, `.next`) was running
  before the install and still runs the old in-memory 16.4.2 code until the owner restarts it. Left alone.
- Rollback: `git checkout -- apps/web/package.json package-lock.json`, then `npm install`.

### Session 67 (continued) — Phase 1: Next.js advisory investigation (read-only)

- Installed: `next@16.4.2`, only in `apps/web` (spec `^16.4.2`); React/React-DOM 19.3.0; Node 22.12.0.
- `npm audit`: 10 moderate, 0 high, 0 critical. Next.js has 7 advisories, all moderate, all `<= 16.4.4`, all with
  first patched version **16.4.5** (GitHub advisory API + the official `v16.4.5` release notes, a security-only release
  published 2026-11-03). `16.4.6` (2026-11-09) is a backport release with behaviour changes (route-handler response
  compression, Turbopack GC) and no security fixes.

| Advisory | What | Kolekto exposure (from code) |
|---|---|---|
| GHSA-mfr8-8qww-v76h | `'use cache'` via `unstable_cache()` root-param leak | None: no `'use cache'`, `unstable_cache`, root params |
| GHSA-vc7v-qv4w-wrv8 | nested `'use cache'` root-param leak | None (same) |
| GHSA-rhh4-g77r-r9qj | `'use cache'` with binary args | None (same) |
| GHSA-vvgp-ww4w-46vf | Cache Components fallback-shell poisoning | None: no `cacheComponents` |
| GHSA-pc58-hwjq-p385 | route handlers returning a fetched upstream response unchanged | None: the 6 route handlers make no `fetch` and return their own responses |
| GHSA-f3mh-rxg3-f5g2 | HttpOnly cookies set via `NextResponse` on Edge route handlers leak in `x-middleware-set-cookie` | Low: no Edge route handlers; httpOnly cookies (contributor session, membership pass) are set in Node server actions. `middleware.ts` (Edge) only sets Supabase SSR cookies |
| GHSA-7qx7-33qx-rqx2 | `/_next/image` processes SVG with `dangerouslyAllowSVG: false` | Low: endpoint exists under `next start`, but no `images` config (no remote sources) and `next/image` is unused |

- Not exploitable as described in Kolekto today, but the vulnerable code ships, and the fix is a patch release.
- Dependency delta 16.4.2 → 16.4.5: same dependency set; only `next`, `@next/env` and the 8 optional `@next/swc-*`
  binaries change version. Same engines (`node >= 20.9.0`) and React peer range. `eslint-config-next` 16.3.5 is
  separate and unaffected.
- Other audit findings, out of scope: `esbuild 0.21.5` (worker devDependency, dev-server advisory), `fast-uri`,
  `minimatch`, `typescript-eslint` chain — all moderate, dev tooling.

### Session 67 — Phase 0 preflight and baseline (read-only)

- **Git:** `feat/payment-receipts-alarms` @ `a19fe49`, level with `origin`. Modified: the session 66 test fix
  (`payments-orchestrator.integration.test.ts`, +4/−2) and this doc. Untracked: `supabase/pending-migrations/` with two
  files. `20261123130000_member_id_lookup.sql` is byte-identical to the committed copy in `supabase/migrations/`;
  `20261123120100_membership_id_plaintext_finalize.sql` is not applied and stays out of scope. An old stash exists
  (`stash@{0}`, m8.1 branch), untouched. Nothing staged.
- **itest (read-only transaction, `docker exec supabase_db_kolekto-itest`, host port 55422):** 158 migrations,
  `kolekto_itest_worker` role present, queue 0, archive 70 (md5 `bec91cc2a9d008040f4af30b90f80293`, same set),
  attempts/contributions 32/20, non-fake attempts 0. `app.create_payment_attempt(… 23 args)` and
  `app.validate_membership_id(uuid,text,bytea)` present.
- **Environment caution:** the shell (and every `.env.local`) points at the **dev** stack (54321/54322), and the
  `.env.local` files hold a Paystack **test** key (`sk_test_…`, no live keys) with
  `KOLEKTO_LOCAL_PAYMENT_PROVIDER=paystack_test`; the worker's has `PAYSTACK_TRANSFERS_ENABLED=true`. Any itest run must
  override these explicitly (as `.claude/launch.json` `kolekto-web-itest`/`kolekto-web-e2e-itest` and `.env.itest` do):
  set PAYSTACK_* to empty (not unset — Next would refill them from `.env.local`), provider `fake`. Service-role key is
  the local `supabase-demo` key. `KOLEKTO_PRODUCTION_PROJECT_REF` is empty.
- **Resources:** 8 GB RAM, 1.1–1.6 GB free during the run; Docker 29.9.2 up; itest and dev stacks both healthy.
- **Baseline (no changes made):** web `tsc` PASS (19 s); worker `tsc` PASS; payments `tsc` PASS; payments unit 64/64;
  worker unit 825/825; web vitest 391/391 (27 files, single worker). Web lint **FAIL — pre-existing, unrelated**:
  1 error `react-hooks/set-state-in-effect` at `MoneyPanel.tsx:422` (from `9f05892`) + 1 warning `VerifyForm.tsx:72`.
- **Scouting for Phase 2:** IP parsing is duplicated in `apps/web/lib/lookup-throttle.ts:30-31` and
  `apps/web/lib/membership-pass-helpers.ts:96-97` (both take the first `x-forwarded-for` value, then `x-real-ip`, then
  `"unknown"`). `docs/deployment/staging.md:84` says **no hosting platform has been chosen**, so the proxy trust
  boundary cannot be derived from the repo; it needs an owner decision.

**Next (needs the owner).** Confirm the Phase 2 design (modes, `vercel` header, IPv6 /64, `lookup-throttle.ts`
deletion, fail-closed message). AWS production value stays pending until the AWS architecture is chosen. Then implement.

**Paste-ready prompt for the next session:**

> Session 68. Read the session 67 blocks in docs/phase-4/payment-integration-status-2026-11-12.md. Phase 1 is done
> (Next 16.4.5, uncommitted). Phase 2 design confirmed: [owner adjustments]. Implement `apps/web/lib/client-ip.ts`,
> `loadClientIpSource()` in packages/config, migrate `membership-pass-helpers.ts`, delete `lookup-throttle.ts`, docs,
> tests. No SQL/migration change, local only, no commit/push/stage. Leave the other task's members/settings/e2e changes
> (including its staged deletion) untouched.

### Session 66 — stale assertion fixed (test only), worker lane 49/49

- Pre-checks: branch `feat/payment-receipts-alarms` @ `a19fe49`; tree = status doc + untracked
  `supabase/pending-migrations/` only; itest 55422 (158 migrations, itest worker role); queue 0; archive = the approved
  70 (md5 `bec91cc2…`); 1.13 GB available.
- Contract (read, not guessed): `orchestrator.ts:186` sends `callbackUrl` = `<origin>/<community>/<collection>/payment/callback`
  with no query, and passes `reference` separately. The provider appends `trxref`/`reference` on redirect
  (Paystack; the fake checkout does the same at `fake-checkout/actions.ts:30-31`). `callback/page.tsx` reads either.
- **Test-only change** (`apps/worker/test/integration/payments-orchestrator.integration.test.ts:154-159`, uncommitted):
  `assert.match(…\?reference=…$)` → exact `assert.equal` on the bare callback URL, plus
  `assert.equal(initializeCalls[0].reference, started.reference)`. No other file changed. Worker `tsc --noEmit` PASS
  (includes `test/**`).
- **Lane:** `npm run test:integration --workspace apps/worker -- --without-smtp`: **49/49 pass, 0 fail, 0 skipped**,
  36 s, min 1.17 GB available, ~310 MB peak. All 7 per-flow tests pass (fixed, open, tiered, items, ticketing,
  fundraiser, recurring). They now verify the amount lock, pending before pay, completed after pay, the contribution
  amount/total charged, `contribution.member_id = flow.memberId` (managed fixed + recurring, checked out with an issued
  pass), lines, stock converted, obligation paid, attendee names, and capture exactly once (second callback → same
  contribution, count 1). 4 SMTP/worker-runtime files withheld by design.
- After: queue 0, archive 70 (unchanged), attempts/contributions 32/20, non-fake 0.

**Not covered (not M10 blockers):** pressing Pay in the browser (capture is covered by the lane); a refused-proof
(MEMBER_PROOF_*) browser path (pgTAP 78 + vitest); the 4 withheld lane files; the 9 data-dependent pgTAP files on a
clean DB. **Open:** Next.js 16.4.2 security advisory (upgrade = own change).

**Next (needs the owner).** (1) Decide on committing the test fix and the session 64–66 doc updates. (2) Plan the
Next.js security upgrade. (3) M10 staging rollout is still gated by the session 62 findings (x-forwarded-for, group-removal
serialisation, officers must issue membership IDs before managed collections can take payments).

**Paste-ready prompt for the next session:**

> Session 67. Read the session 66 block in docs/phase-4/payment-integration-status-2026-11-12.md. M10 is validated on
> local itest (lane 49/49, browser managed checkout 1/1). [Owner: say whether to commit the test-only assertion fix
> and doc updates on feat/payment-receipts-alarms, and whether to open a PR.] No migration, no staging/prod, no
> dependency upgrade in this session.

### Session 65 (end) — queue archived, worker lane run

- **Archive (owner-approved, itest port 55422 only).** Re-confirmed beforehand: 158 migrations, itest-only
  `kolekto_itest_worker` role, queue 70 / 0 read / 64 old (≤2030, same types and timestamps as session 64) + 6 new
  (2684–2689) / 0 unexpected / archive 0, id-set md5 `bec91cc2a9d008040f4af30b90f80293`. One transaction
  (`lock … in exclusive mode`, guard DO block, `pgmq.archive('notification_events', <70 ids>)`, post-check DO block,
  commit). NOTICE "archived 70, queue now 0, archive now 70 (same id set)". Independent read-only check: queue 0,
  archive 70, same md5, 0 null payloads, attempts/contributions unchanged (32/20). Not exactly undoable (pgmq has no
  unarchive; rows are preserved in `pgmq.a_notification_events`).
- **Lane:** `npm run test:integration --workspace apps/worker -- --without-smtp` (7 files, `--test-concurrency=1`).
  36 s, 1.47 GB minimum available, ~260 MB peak. **49 tests: 42 pass, 7 fail, 0 skipped.** communication-policy,
  processor, rate-limit, send-claim, sender and suppression all PASS. payments-orchestrator: tests 8–11 PASS (declined/
  abandoned/mismatched/unanswered; checkout-key resume; sweep on the managed `fixed` flow with an issued pass:
  captured → completed → member's obligation paid; payer emails). All 7 per-flow tests FAIL at line 154.
- **Cause of the 7 failures (not M10):** `c046c41` (2026-11-16) removed `?reference=…` from the orchestrator's
  callbackUrl (`packages/payments/src/orchestrator.ts:186`). The assertion at
  `payments-orchestrator.integration.test.ts:154-157` (2026-11-12) still expects it. M10 changed only the token
  pass-through in the orchestrator. Effect: in those 7 tests, everything after line 154 never ran (amount lock, pay →
  capture exactly once, `contribution.member_id` = member at line 187 for the managed `fixed`/`recurring` flows).
- After the lane: queue 0 (the lane archives only its own messages), archive 70, attempts/contributions 32/20, non-fake
  attempts 0.

**Next (needs the owner).** Approve a test-only change: update the regex at `payments-orchestrator.integration.test.ts:156`
to match the callback URL without `?reference=`. Then rerun the lane `--without-smtp` once. Separately: Next.js
16.4.2 security upgrade (own change). Commit the session 64/65 doc updates when ready.

**Paste-ready prompt for the next session:**

> Session 66. Read the session 65 blocks in docs/phase-4/payment-integration-status-2026-11-12.md. Approved: change
> only the regex at apps/worker/test/integration/payments-orchestrator.integration.test.ts:156 to match the callback URL
> without `?reference=` (orchestrator.ts:186 since c046c41). Check the itest queue is empty (read-only), then run
> `npm run test:integration --workspace apps/worker -- --without-smtp` once on local itest. Report per test. No other
> code change, no reset, no queue/data change, fake payments only, no commit unless asked.

### Session 65 (continued) — browser e2e passed; archive proposal pending

- Owner started Docker: both stacks auto-started. itest healthy after ~2 min; 1.25 GB available once paging settled.
- Baseline (read-only, 08:29 UTC): queue 64 (max msg_id 2030), 0 read, 0 archived; 31 attempts, 20 contributions.
- `kolekto-web-e2e-itest` started (`next start -p 3010`, new build). `127.0.0.1:3010/login` → 200.
- `node node_modules/@playwright/test/cli.js test tests/e2e/contributor.spec.ts -g "a managed collection" --workers=1
  --retries=0` with MAILPIT_URL=55424, DATABASE_URL/SUPABASE_DB_URL=55422, NEXT_PUBLIC_SUPABASE_URL=55421, PAYSTACK_*
  removed. **1 passed (3.2 min)**, first attempt. RAM: 848 MB before, 141 MB minimum, peak new processes ~1.4 GB
  (may include unrelated Chrome processes), no emergency stop.
- DB after (read-only): exactly 1 new attempt, provider `fake`, `initialized`, 510000 kobo (500000 + fees), member =
  the Grace Adeyemi whose ID was entered (phone …102; the community has two Graces), obligation member matches, 0
  contributions (Pay not pressed). Non-fake attempts ever: 0. `payment_attempts` has no token column.
- Queue now 70: +6 from this run (msg_id 2684–2689: member.create 4, collection.publish 1, payment.initialized 1).
- Not covered by this test: Pay/capture after M10, and a refused-proof (MEMBER_PROOF_*) browser path. pgTAP 78 and
  vitest cover the refusals.

### Session 65 — e2e build done; waiting for Docker (no code, data or queue change)

- RAM at start: 1.88–2.0 GB available (was 0.23). Docker Desktop and WSL were not running, so the itest and dev stacks
  were down. Commit charge 8.7 GB (was 17.3).
- The Claude shell inherited `NEXT_PUBLIC_SUPABASE_URL`/`SUPABASE_DB_URL` pointing at **dev** (54321/54322;
  session-only, not User/Machine). The build overrode them explicitly with the `kolekto-web-e2e-itest` values
  (55421/55422, fake provider, `KOLEKTO_MEMBERSHIP_ID_SECRET` from `.claude/itest-membership-secret.local`, PAYSTACK_*/
  EMAIL_* removed).
- `NEXT_DIST_DIR=.next-e2e npm run build --workspace apps/web`. First run: compiled, then exit 1 on Next 16.4.2's
  one-time agent "SecurityFatalError" upgrade nudge (`node_modules/next/dist/lib/upgrade/nudge.js`: stops once, writes
  a retry receipt in `<distDir>/cache`, and the retry continues with a warning). Retry: exit 0, 25 s, peak ~0.85 GB,
  minimum 1.26 GB available. `next upgrade` was NOT run.
- Verified output: client chunks hold `127.0.0.1:55421` (1) and no `54321`. The server's only `54321` is the config
  guard's error text. Both M10 strings (`MEMBER_PROOF_MISMATCH`, the reidentify message) are present.
- **Security finding (open):** Next.js 16.4.2 is flagged by npm advisories as having a known vulnerability. Upgrade
  needs its own approved change.
- contributor.spec managed test: "Continue" → `submitContributionAction` → `startCheckout` → `create_payment_attempt`
  with the pass token. The test stops at the payment review (no Pay, no capture). The forge test still expects the
  old "Find yourself on the list" copy, but M10 returns "Enter your membership ID…" + reidentify. Expect it to fail on
  copy; run only the managed test.

**Next.** Owner starts Docker Desktop (dev stack may auto-start; stopping it is the owner's call). Then: itest health
check, start `kolekto-web-e2e-itest`, run `npx playwright test tests/e2e/contributor.spec.ts -g "a managed collection"
--workers=1` with MAILPIT_URL=55424 and DATABASE_URL/SUPABASE_DB_URL=55422, count new queue messages read-only, then
decide on archiving.

### Session 64 — low-RAM validation strategy (read-only + rolled-back tests; no code, data or queue change)

**RAM blocker.** No tool or script enforces a memory threshold (searched the repo; none). The "stop under ~2 GiB" rule
is an agent instruction in the session 62 prompt. It is not a hard limit, but it is well founded: host 7.9 GiB,
0.23–0.53 GiB available, ~17.3 GiB committed, paging ~190 pages/s. A 150 MB vitest run dropped available memory to
73 MB. Session 58 measured itest Auth 504s under this load. Biggest users: Chrome (~1.5 GB across processes), several
Claude processes (~1.4 GB), WSL VM (3.1 GB private), VS Code, Defender, a `next dev` on :3000 (not started by us).

**Low-memory method used.** pgTAP through `docker exec -i supabase_db_kolekto-itest psql` with Git Bash `<` redirect
(byte-exact; the PowerShell 5.1 pipe garbles `–`/`•` and gave 3 false failures). vitest 5.0.3:
`--run --pool forks --maxWorkers 1 --no-file-parallelism <files>`. node 22.12:
`--test --test-concurrency=1 --max-old-space-size=256`. One process at a time; a sampler stops only its own process
tree if available memory stays under 120 MB.

**Results (itest only, port 55422 confirmed).**
- pgTAP 78: 44/44 PASS (re-run).
- web vitest `checkout-membership-pass.test.ts` + `membership-pass-helpers.test.ts`: 23/23 PASS (peak ~147 MB).
- web vitest `membership-pass-actions.test.ts`: 14/14 PASS.
- packages/payments: 64/64 PASS.
- Static check: itest has one `app.create_payment_attempt`, 23 args, param 23 `p_access_token text`; it matches
  `packages/db/src/payments.ts:99-121` by position.

**pgTAP 14/18/20/23/57/58/62/63/65: existing itest data, not M10.** Every failing assertion is a whole-database count
or a global oldest-first job. The live counts match the "have" values: ledger entries/journals/accounts 116/57/27
(23 #33–35); paid obligations 4 (14 #35); 18 #28 = 173 = 116+57; the platform `provider_receivable` account already
exists (20 aborts on a unique key); `release_due_settlements(n)` / catch-up release other communities' due payments
first (57 #12/#23, 58 aborts with INSUFFICIENT_AVAILABLE_BALANCE, 62 #3, 63 #8/#10, 65 #7/#8/#15). None of these files
was changed by M10. Their `create_payment_attempt` setup calls ran with no error. Not proven on a clean DB (that needs
a reset, which is not allowed).

**Worker integration: STILL BLOCKED.** `itest-isolation.ts:261-264` refuses every file while `notification_events`
holds any message; no flag skips this. The queue has 64 unread messages, 0 read, 0 archived, no heartbeat and no
consumer. They come from the Nov 22 demo seed (6), Nov 24 Playwright runs (e2e-pay/contributor/forge/collections/
recurring, 50) and the qa-membership community (8). Other preflight checks pass (open email rows 0, L4 0/180,
worker role present). `payments-orchestrator.integration.test.ts` is the M10-relevant file (startCheckout + issued
pass).

**Browser E2E: NOT RUN.** `.next-e2e` was built 2026-11-24 12:12. All 9 M10 source files are newer, so the build is
stale. `kolekto-web-e2e-itest` only runs `next start`, so a rebuild with the itest URL baked in is needed. Estimated
1.5–3 GB for the build (not measured), plus Chromium and itest Auth headroom. That is not available. Note:
`apps/web/.env.local` points to DEV (54321). Plain `npm run test:e2e` would target dev, so only the launch-config
env targets itest. Each contributor.spec run also adds messages to the itest queue.

**Next (needs the owner, in this order).** (1) Free about 3 GB: close Chrome/other Claude sessions/VS Code and the
:3000 `next dev`. Stopping the dev stack is the owner's call. (2) Rebuild `.next-e2e` with the `kolekto-web-e2e-itest`
env, then run contributor.spec managed once. (3) Then approve archiving (`pgmq.archive`, not delete) the itest
`notification_events` messages and run `npm run test:integration --workspace apps/worker -- --without-smtp`. Run the
browser step first: it adds new messages to the queue.

**Paste-ready prompt for the next session:**

> Session 65. Read the session 64 block in docs/phase-4/payment-integration-status-2026-11-12.md. I have freed RAM
> [state GB]. On local itest only: (1) rebuild apps/web/.next-e2e with the kolekto-web-e2e-itest env (itest URL
> baked in, fake provider), start that launch config, run tests/e2e/contributor.spec.ts managed test once, workers 1;
> (2) [Owner: approve or not] archive (pgmq.archive, never delete) every message in itest pgmq notification_events,
> list counts before/after, then run the worker integration lane --without-smtp once. Report per test. No reset, no
> dev/staging/prod, fake payments only, no code change, no commit.

### Session 63 (not recorded in this doc at the time; summary from the owner)

M10 pgTAP 44/44; worker unit 825/825; full pgTAP 68/77 files; worker integration blocked by 64 queued messages;
browser e2e skipped (stale `.next-e2e`, rebuild judged too RAM-heavy). Branch pushed at `a19fe49`.

### Session 62 — M10 audit, commit split, two local commits (owner approved each step; nothing pushed)

**Done.**
- Read-only audit of M10. Function body diffed against `20261111100100:259–662`: only the intended lines differ (pass
  argument, member-row FOR SHARE, pass resolution, PROOF codes, stray-token refusal, `p_member_id` → `v_member_id` in
  the intent, attempt and idempotency compare). No fee, amount, stock, idempotency, capture, settlement, ledger,
  withdrawal, transfer or reconciliation change. Rollback body is byte-identical to the original. Read-only DB check:
  dev 152 migrations and itest 158, both latest `20261125100000`; one 23-arg `create_payment_attempt` on each (same
  md5, matches the repo file), SECURITY DEFINER, `search_path=""`, ACL postgres only. Dev: six 18–20 Nov migrations
  still unrecorded, A-1 finalize unrecorded.
- Working tree split into two commits on `feat/payment-receipts-alarms`:
  `00600a2 feat(community): add overview, avatars, public page and membership IDs` (97 files; M10 lines removed from
  `actions.ts` / `ContributeForm.tsx` for this commit) and `3096f45 feat(payments): revalidate membership pass at
  checkout (M10)` (18 files). `supabase/pending-migrations/` (A-1 finalize, and a byte-identical duplicate of
  `20261123130000_member_id_lookup.sql`) left untracked on purpose.
- Doc fixes (this follow-up): stale "clears the pass cookie" comment on `confirmMembershipPassAction`; superseded
  dev-apply lines in the session 61 block marked as historical.

**Verified (each commit's staged tree exported to an isolated copy, packages linked to the copy).**
- Commit 1: `tsc --build` PASS, web `tsc --noEmit` PASS, web vitest 26 files / 379 PASS.
- Commit 2: `tsc --build` PASS, web `tsc --noEmit` PASS, web vitest 27 files / 391 PASS, packages/payments 64/64 PASS.
- ESLint `eslint .` (web) FAILS on both: only the pre-existing `MoneyPanel.tsx:422` error and `VerifyForm.tsx:72`
  warning; neither file is in either commit.

**NOT RUN.** pgTAP (78 and full suite) on the committed state; worker unit tests; worker itest integration lane;
browser e2e. Host has 7.9 GiB RAM; both Supabase stacks leave little headroom.

**Audit findings still open.** (1) Per-IP rate limit for membership ID checks trusts `x-forwarded-for` (A-2) — confirm
the hosting proxy overwrites it before staging. (2) Group-audience removal is not serialised with checkout. (3)
Managed collections cannot take payments until officers issue membership IDs (dev has 0) — rollout blocker for
staging/production. (4) `.env.example` comment still says the stored ID is encrypted (no longer true after A-1). (5)
`supabase/.temp` still holds hosted-project link files. (6) The duplicate pending migration should be deleted (needs
approval).

**Next (needs the owner).** (1) Decide on pushing the branch. (2) With memory free (stop under ~2 GiB), run pgTAP 78 +
the full suite on itest, the worker integration lane and `contributor.spec` managed. (3) Decide on deleting the
duplicate pending migration.

**Paste-ready prompt for the next session:**

> Session 63. Read the session 62 block in docs/phase-4/payment-integration-status-2026-11-12.md. M10 is committed
> locally (`00600a2`, `3096f45`) and applied on local itest and dev; not pushed. Check free physical memory first and
> stop if under ~2 GiB. Then, on local itest only: run pgTAP 78 and the full pgTAP suite, the worker itest integration
> lane and contributor.spec (managed) once each, no retries on environment failures; report pass/fail per test. Fake
> payments only; no staging/production; no reset; no migration changes; no commit, push or deploy.

### Session 61 (end) — local dev synchronised and M10 applied (owner approved; nothing committed)

- Method: `docker exec supabase_db_kolekto psql -1 -v ON_ERROR_STOP=1`, one file per transaction, each file's
  `schema_migrations` row inserted inside that same transaction (recorded only if the whole file succeeded;
  `statements` = the file text). Session-only `lock_timeout 15s`. Not `supabase migration up`; the CLI link in
  `supabase/.temp` was not read or changed. Before each file: dev cluster `system_identifier`, no itest marker,
  expected predecessor is latest, target and finalize unrecorded, per-file preconditions — all true.
- Applied, in order, all succeeded: `20261122130000` (1.5 s), `20261122140000` (7.3 s), `20261123100000` (2.5 s, own
  committed transaction), `20261123100100` (2.1 s), `20261123120000` (0.9 s), `20261123130000` (1.5 s), `20261125100000`
  M10 (0.6 s). After the six, dev's schema matched itest except M10 and the known pre-existing drift
  (`claim_withdrawal_transfers` comment, `notification_send_limits` local limits, `reserve_email_attempt` null check,
  auth `factor_type`, itest-only worker policies).
- Not applied / not recorded: finalize `20261123120100`; the six 18–20 Nov financial migrations (objects present,
  history still missing — separate decision).
- Verified: 152 migrations, latest 20261125100000, each approved version recorded once; one `create_payment_attempt`
  (23 args, 1 default, SECURITY DEFINER, `search_path=""`, ACL postgres only; anon/authenticated/service_role cannot
  execute). 23 data fingerprints of pre-existing tables (users, communities, members, collections, obligations,
  intents, attempts, contributions, ledger, settlements, withdrawals, transfers, bank accounts, officer terms, audit,
  permissions, role_permissions, buckets, migration history) identical before/after. New rows only: 4 permissions,
  4 owner role_permissions, `profile-avatars` bucket. Membership tables empty.
- Smoke (rolled back, fake provider): open collection, no proof → accepted, no member; stray token or member →
  MEMBER_NOT_EXPECTED; managed, no pass → MEMBER_PROOF_EXPIRED; unknown token → MEMBER_PROOF_EXPIRED; fresh test
  pass → accepted with the identified member; pass not consumed. Nothing persisted.
- Effect: dev has 0 membership IDs, so managed checkout on dev needs an officer to configure and issue IDs first.

Session 60 and earlier detail below unchanged.

### Session 61 — M10 implementation preparation (owner approved D1–D7; nothing applied or committed)

**Done.**
- Migration staged: `supabase/pending-migrations/20261125100000_m10_checkout_pass_revalidation.sql`. Drops the
  22-arg `app.create_payment_attempt`, recreates it with a 23rd arg `p_access_token text default null`, re-revokes
  EXECUTE from public/anon/authenticated, updates the function and `membership_access_grants` comments. Managed
  branch order: `members` row FOR SHARE → eligibility (`get_collection_member_context`, unchanged message) →
  `resolve_membership_access_grant` (null → MEMBER_PROOF_EXPIRED) → must equal `p_member_id` (else
  MEMBER_PROOF_MISMATCH). Only the pass-resolved member id is written. Open collections refuse any member or
  token (MEMBER_NOT_EXPECTED). The grant is not consumed. Fee, amount, idempotency and stock logic unchanged
  (body diffed against `20261111100100:259-651`: only the intended lines differ).
- Rollback SQL (not a migration): `docs/phase-4/m10-checkout-pass-revalidation-rollback.sql` (verbatim 22-arg body,
  original comments, schema_migrations delete). Revert code first.
- Code: `packages/db/src/payments.ts` and `packages/payments/src/orchestrator.ts` forward `accessToken`;
  `membership-pass-helpers.ts` keeps the pass after confirm (D5); `actions.ts` reads the token only from the
  pass cookie, refuses before checkout without it, maps PROOF codes to one generic message, clears both cookies
  and asks to re-identify; mismatch logs collectionId only. `ContributeForm.tsx` returns to the ID step with the
  error shown.
- Tests: new pgTAP `78_checkout_pass_revalidation.sql` (44); fixture helper `pg_temp.pass_for` in 52/53/56/60/61
  (no assertion lines changed); new vitest `checkout-membership-pass.test.ts`; worker fixture
  `issueMembershipPass` used by the orchestrator integration test and the Paystack sandbox script.

**Verified.**
- tsc --build + web/worker `tsc --noEmit` PASS; ESLint on changed web files PASS; web vitest 27 files / 391 PASS;
  packages/payments 64/64 PASS; worker unit 825/825 PASS; packages/db 6/7 (one pre-existing harness failure:
  `membership-pass.test.ts` needs `--experimental-test-module-mocks`; passes 18/18 with it; file not touched).
- itest dry-run (each pgTAP file in one transaction: begin; M10; test body; rollback): 78 PASS 44/44; negative
  control (78 without M10) FAILS as expected (23-arg function missing). Full suite 77 files: 68 PASS, 9 FAIL —
  14, 18, 20, 23, 57, 58, 62, 63, 65 — and the same assertions fail identically WITHOUT M10 (pre-existing itest
  data state: accumulated ledger/settlement rows; not caused by M10).
- Lock check (two sessions, rolled back): with M10 a checkout waits behind an in-flight member UPDATE and vice
  versa (both hit a 3 s lock_timeout); without M10 neither waits. No deadlock.
- After the dry-run: schema_migrations 157 / latest 20261123130000, function definitions hash, column hash,
  grants table comment, ACL and row counts byte-identical to the pre-run snapshot; no open probe sessions, no
  prepared transactions. Dev stack, staging and production not touched.

**NOT RUN.** Worker itest integration lane and browser e2e (host memory; lane needs its own approval).

**Residual risks.** Capture does not re-check the member; group-audience removal is not serialised with
checkout; the pass cookie is signed, not encrypted; one pass cookie per browser (a second collection overwrites
it → re-identify); deploy order for later environments is function first, then code (old code → new function
works for open collections only; managed checkout would refuse until the code ships).

**Applied on itest (owner approved 2026-11-25, same session).**
- Pre-checks: itest migrations copy byte-identical to `supabase/migrations/` (SHA-256 per file); no link artifacts in
  `supabase-itest/supabase/.temp`; itest state identical to the pre-dry-run snapshot; `migration list` showed only
  20261125100000 pending.
- Moved the file from `supabase/pending-migrations/` to `supabase/migrations/` (SHA-256 unchanged) and copied it to the
  git-ignored itest copy. Applied with `npx supabase migration up --local --workdir supabase-itest` (exit 0). No reset.
- After: schema_migrations 158, latest 20261125100000; A-1 finalize 20261123120100 still NOT applied (still in
  pending-migrations). One overload, 23 args, 1 default, SECURITY DEFINER, `search_path=""`; anon / authenticated /
  service_role cannot EXECUTE (ACL unchanged: postgres only). Columns, row counts and grant fingerprint unchanged; only
  the function hash and the grants table comment changed.
- Full pgTAP on the applied schema: 68/77 PASS (01, 02, 03, 52, 53, 56, 60, 61, 78 all PASS); the 9 known failures
  (14, 18, 20, 23, 57, 58, 62, 63, 65) are assertion-for-assertion identical to the pre-M10 run. Suite left no rows.
- NOT RUN: worker itest integration lane and browser e2e — host had 0.22 GiB physical memory free (27.4/31.9 GiB
  committed). Not attempted.
- Rollback on itest (needs approval): revert code first, then run `docs/phase-4/m10-checkout-pass-revalidation-rollback.sql`.
- *(Superseded later in session 61: M10 was applied to local dev — see "Session 61 (end)" above.)* Dev database: NOT
  applied at this point. The working-tree code now calls the 23-arg function, so any web server running this
  code against the dev DB (which still has only the 22-arg function) will fail EVERY checkout, open and managed, with
  "function does not exist". Code at HEAD is unaffected. Applying M10 to dev needs its own approval.

**Dev apply — STOPPED before any change (owner approved dev-only apply, 2026-11-25).** *(Superseded: both blockers were
resolved later in session 61 by applying the seven migrations with `psql` directly, bypassing the CLI link — see "Session
61 (end)" above. The `next` list and prompt below are historical.)* Read-only checks found two blockers:
1. `supabase/.temp` (the dev workdir) contains `project-ref`, `linked-project.json` and `pooler-url` (dated 2026-09-28):
   the CLI considers the main project linked to a hosted Supabase project. The owner's condition "not linked" fails.
2. The dev DB (container `supabase_db_kolekto`, port 54322) is at 145 migrations, latest `20261122120000`. Six migrations
   between it and M10 are not applied (`20261122130000`, `20261122140000`, `20261123100000`, `20261123100100`,
   `20261123120000`, `20261123130000`), and M10 depends on them (`membership_access_grants` and
   `app.resolve_membership_access_grant` do not exist on dev). `migration up` would apply all seven; M10 alone would fail.
Nothing was applied; the dev DB still has the 22-arg function.

**Next (needs the owner).** (1) Decide on the dev link (inspect and unlink deliberately, or apply with a direct local
DB URL that bypasses the link). (2) Decide whether dev should receive the six prerequisite migrations (includes A-1
`20261123120000`, which on itest needed the plaintext backfill — dev has no `membership_ids` rows, so no backfill) before
M10. (3) Free memory, then run the worker integration lane and `contributor.spec` managed on itest. (4) Commit when ready.

**Paste-ready prompt for the next session (historical — superseded by the session 62 prompt at the top):**

> Session 62. Read the session 61 block in docs/phase-4/payment-integration-status-2026-11-12.md. M10 is applied on
> local itest only. If host memory allows (check free physical memory first; stop if under ~2 GiB), run the worker
> itest integration lane and contributor.spec managed once each, no retries on environment failures. [Owner: say whether
> to apply M10 to the local dev database.] Fake payments only; no staging/production; no reset; no commit, push or deploy.

### Session 60 — M10 discovery and plan review (read-only; nothing changed except this doc)

**Done.** Read the M10 proposal, the 2026-11-22 non-member design §3.3, and the live code: `membership-pass.ts`,
`membership-pass-helpers.ts`, `contributor-session.ts`, `actions.ts` (submit path), `packages/payments`
orchestrator, `packages/db/src/payments.ts`, `app.create_payment_attempt` (only definition:
`20261111100100_payment_functions.sql:259`), `app.resolve_membership_access_grant`, the revoke / rotate /
suspend functions, the 14 pgTAP callers, the worker fixtures, `02_grant_matrix`, `03_money_invariants`,
`scripts/itest/itest.mjs`, `redact.mjs`. No DB connection was opened.

**Proposal confirmed.** The gap is real: `completeMembershipPass` clears the pass (`membership-pass-helpers.ts:79`);
checkout trusts only the 1-hour session cookie (`actions.ts:371`) and SQL re-checks only
`get_collection_member_context` (`20261111100100:367-381`). A revoked or rotated membership ID, a revoked
grant, or an expired 30-minute pass does not stop checkout today. There is exactly one production caller.

**Corrections to the proposal (found this session).**
1. *Deadlock.* The proposed `for share` on the grant row is taken before any member-row lock. Suspend,
   revoke and rotate lock `members` FOR UPDATE and then update grants. Checkout's later inserts into
   `contribution_intents` / `payment_attempts` take FOR KEY SHARE on `members` (FK). That is a lock-order
   cycle (Postgres would abort one side). Fix: lock the session member's `members` row FOR SHARE first,
   which is the order the revokers use, and drop the grant-row lock. All five grant-revoking paths and
   archive/merge update the member row, so they serialise on it.
2. *Assertion changes.* With the proposal's check order, `52_payments.sql:372` and
   `53_obligation_on_capture.sql:329` would change from MEMBER_NOT_ELIGIBLE to MEMBER_PROOF_EXPIRED. Keep
   today's eligibility check first, then the pass check, and both assertions stay unchanged.
3. *Rollback file location.* A `…_m10_….rollback.sql` file inside `supabase/migrations/` would be read
   by the CLI as a migration. Use the repo convention instead: rollback SQL in the migration header, and
   the full 22-argument body in a file outside `migrations/`.
4. *Staging convention + a missed fixture.* Sessions 51 and 52 wrote the migration in
   `supabase/pending-migrations/`, dry-ran it on itest in a rolled-back transaction, and moved it only
   after approval. `itest:reset` is the only scripted apply path and is not allowed. The proposal also
   missed `apps/worker/test/support/itest-payment-flows.ts`, which must create grants for managed flows.

**Next (needs the owner).** Answer decisions D1–D7 in the session 60 chat report. On approval: write the
migration in pending-migrations, make the code and test changes, and dry-run on itest (rolled back). A
separate approval is needed to move the migration into `migrations/` and apply it on itest.

**Paste-ready prompt for the next session:**

> Session 61. Read the session 60 block and docs/phase-4/m10-checkout-pass-revalidation-proposal-2026-11-24.md.
> [Owner: state D1–D7.] Implement M10 as revised in session 60 (member-row FOR SHARE lock, eligibility check before
> pass check, rollback outside migrations/). Migration in supabase/pending-migrations/20261125100000_m10_checkout_pass_revalidation.sql;
> dry-run on local itest in a rolled-back transaction only (no itest:reset, no apply). Code: packages/db, packages/payments,
> membership-pass-helpers, actions.ts, ContributeForm. Tests: pgTAP 78 + fixture helpers in 52/53/56/60/61, vitest, tsc,
> eslint. Worker fixture update (typecheck only unless the itest lane is approved). Fake payments only, no commit.

### Session 59 — A2.6 close-out, token incident, M10 proposal (nothing committed)

**A2.6 outcome (closed by the owner, 2026-11-24).**
- Verified: browser QA scenarios A–F all PASS (session 57: generic errors for unknown/revoked/suspended/
  outside-audience IDs, masking, no ID/UUID/full contact in DOM/URL/storage/logs, httpOnly Lax cookies,
  reject clears pass, cross-collection pass and session refused, mobile). payments.spec 9/9 on itest
  (fixed flaky once, slow server). DB: managed fake captures 3 → 3 contributions all attributed to the
  right member; public 5 → 5 with no member; failed/declined/cancelled → 0; 0 non-fake attempts.
  forge test PASSED (session 57); managed test passed every ID assertion (session 57).
- BLOCKED by Docker/host memory (environment, NOT product bugs): contributor.spec managed / forge / group /
  recurring / open and collections.spec golden path / tiered in a full green run. Every recent failure
  is `signInAsNewUser` → itest Auth 504 "context deadline exceeded" before any membership-ID step (host
  0.31 GiB free, 27.5/31.9 GiB committed). Not retried further; dev stack not stopped (owner decision).
- Test changes kept (uncommitted): `tests/e2e/helpers/membership-id.ts`, `helpers/nav.ts`
  (`sidebarLink`), `helpers/wizard.ts`, `helpers/payments.ts` (`seedMembershipId`), contributor /
  collections / payments specs; launch config `kolekto-web-e2e-itest`.
- Legacy specs still on the old "+ New community" label (fail at `createCommunity` after the uncommitted
  communities redesign): audience, auth-community-member, collection-creation, collection-types,
  field-deletion-safety, groups, invitations. Also: stale "Find yourself on the list…" server copy;
  officer member page hydration mismatch (relative time).

**Token incident — resolved.** During a diagnostic curl signup on itest, an ad-hoc `sed` redaction did
not match and the first 140 of 931 characters of a throwaway itest user's access token (JWT header +
part of the payload; no signature, no refresh token) were printed into the session transcript. Not a
usable credential. Follow-up: token issuer confirmed `127.0.0.1:55421` (itest only); its session was
still live (expiry 16:35 UTC), so the probe user's session was revoked in itest (`auth.sessions` row
deleted → refresh token gone); verified refresh → HTTP 400 and `/auth/v1/user` → HTTP 403. The local
response file holding full tokens (`%TEMP%su.json`) was deleted. Searched the repo (incl. git-tracked
files), scratchpad, session transcripts and itest Auth/Kong/REST/DB container logs for the signature
and refresh token: no hits. The 140-character fragment remains in the local transcript file only.
Fix: new `scripts/itest/redact.mjs` (stdin filter, fails closed: JSON credential keys replaced at any
depth; JWT / `sb_*` / Paystack keys / Bearer / postgres URLs masked; any line still credential-like
dropped whole; never prints a prefix). Tested with fake tokens: 0 token characters in output. Rule:
auth responses go to a file and only status/metadata is printed, piped through `redact.mjs`.
QA data from this session: one auth user `probe-<timestamp>@example.test` in itest (session revoked).

**M10 proposal (approved for planning only).** `docs/phase-4/m10-checkout-pass-revalidation-proposal-2026-11-24.md`:
`p_access_token text default null` added to `app.create_payment_attempt` (drop + create, revoke
re-applied); on managed collections SQL resolves the pass itself with
`app.resolve_membership_access_grant` (grant row share-locked), requires it to equal the session's
member (`MEMBER_PROOF_MISMATCH`), and writes only the pass-resolved member; expired/revoked/suspended/
other-collection/invalid → `MEMBER_PROOF_EXPIRED` (one generic message in the UI). Web keeps the pass
cookie until checkout instead of clearing it on confirm. Public collections unchanged. No capture,
settlement, ledger, withdrawal, transfer or reconciliation change; no guests; no new columns.
Five pgTAP files need a grant-minting fixture helper (no assertion changes).

**Not run this session.** No migration written/applied; no checkout code changed; no unit/e2e run after
the redaction script (it is a standalone script, tested by hand). Checkout attribution is still NOT
fully secured until M10 is implemented and verified.

**Next (needs the owner).** Review the M10 proposal §13 decisions. On explicit approval: implement on
itest only, acceptance = proposal §9 tests.

**Paste-ready prompt for the next session:**

> Session 60. Read the session 59 block and docs/phase-4/m10-checkout-pass-revalidation-proposal-2026-11-24.md.
> [Owner: state decisions 1–4 from §13.] Implement M10 on local itest only as proposed: migration (not on
> dev/staging/prod), packages/db + packages/payments passthrough, web pass-cookie + error mapping, pgTAP
> 78 + fixture helpers in 52/53/56/60/61, unit tests. Run pgTAP 03, 40–78, vitest, tsc. Fake payments only.
> No guests, no capture/settlement/ledger change, no A-1 finalize, no commit.

### Session 58 — A2.6 final verification (nothing committed)

**Environment.** Branch `feat/payment-receipts-alarms`; itest healthy (157/157 migrations identical,
email pause on). Docker NOT enlarged: 4 CPUs / 3.77 GiB, dev stack (9 containers) + itest (7) both up.
Real bottleneck is the HOST: 4 logical CPUs, 7.9 GiB RAM, 0.4–0.7 GiB free, 23.9/31.9 GiB committed;
WSL VM only ~746 MB resident (paged out). itest Auth→DB `dial tcp … i/o timeout` during load; signup
(bcrypt, heaviest call) fails 7–23 s. Postgres connections fine (24/100). `.next-e2e` build current
(no source newer than BUILD_ID), bakes itest URL only; `kolekto-web-e2e-itest` sets fake provider.

**Selectors (semantic, replacing session 57b `.first()`).** New `tests/e2e/helpers/nav.ts`
`sidebarLink(page, name)` = `complementary` → `navigation` → link (AppShell `<aside><nav>`; the only
`<aside>` in the app). Used for "Members"/"Collections" in contributor + collections specs and in
`openWizard`. "New collection" = `main` link, only after URL is `/c/{slug}/collections` (overview
shortcuts at `page.tsx:90` / `overview-parts.tsx:311` are deliberate, not defects). Contributor spec
recurring/open tests now call `openWizard`. `issueMembershipId` row click targets
`a[href^="/c/{slug}/members/"]`. Pre-existing `.first()` on "Add member"/"Close" (in HEAD) untouched.

**E2E results (itest, fake only).**
- payments.spec (120 s budget): 9/9 pass — fixed (flaky: 1st attempt confirm request still pending
  after 30 s, buttons correctly disabled; retry passed 41.8 s; alone earlier 25.9 s), open, tiered,
  items, ticketing, fundraiser, recurring, declined, cancelled. Tests assert contribution.member_id =
  seeded member, obligation paid, no 2nd contribution on callback reload.
- DB check (last 90 min): managed completed 3 attempts → 3 contributions, all with member, 0 mismatch
  vs attempt member, max 1 per attempt; public completed 5 → 5, none with member; failed/initialized
  → 0 contributions. 0 non-fake attempts in 12 h.
- contributor.spec + collections.spec: every attempt (managed ×5, forge ×1 this session) failed in
  `signInAsNewUser` / `addMember` on itest Auth 504/500 before any membership-ID step. NOT verified
  this session: managed (480 s), group, recurring, open contributor tests; collections golden path +
  tiered. (Session 57: forge PASSED; managed passed every ID assertion before old 300 s budget.)

**Gates.** apps/web tsc clean; vitest 26 files / 379 tests pass; ESLint on changed web files clean;
strict tsc of e2e specs + all helpers clean.

**Unrelated, recorded not fixed.** 7 specs still use "+ New community" (audience,
auth-community-member, collection-creation, collection-types, field-deletion-safety, groups,
invitations). Officer member page hydration mismatch (relative time).

**M10 (unchanged).** Checkout trusts the contributor-session cookie alone; M10 must revalidate the
membership pass and check it resolves to the same member. Checkout attribution is NOT fully secured.

**Next (needs the owner).** Free host RAM (close Chrome/VS Code/other apps, or more RAM), then run
contributor.spec + collections.spec. Then review A2.6; M10 only on separate approval.

**Paste-ready prompt for the next session:**

> Session 59. Read the session 58 block. I have freed host memory. Finish A2.6 only: start launch config
> `kolekto-web-e2e-itest`, run contributor.spec.ts then collections.spec.ts (retries 1) with
> MAILPIT_URL=http://127.0.0.1:55424, SUPABASE_DB_URL/DATABASE_URL on 55422, blank PAYSTACK_*; then one
> full regression of contributor + collections + payments. Report per test. Itest only, fake payments,
> no reset, no M10, no commit.

### Session 57 — A2.6 browser verification + e2e rewrite (nothing committed)

**Done (browser, itest only, fake provider, all PASS).** QA community `qa-membership-2026-11` with
`qa-fixed-dues` (all members, fixed ₦2,000) and `qa-core-gift` (Core group, open ≥ ₦500). Unknown,
revoked, suspended, outside-audience IDs → identical server body + generic UI message. Lower case,
space, dash, dot, underscore separators all accepted. Masked confirm (name, `a•••@…`, `+234 ••• ••• •NNN`,
"Not on record"); no full email/phone/UUID/ID in DOM, URL or storage. Reject clears pass. Pass issued on
one collection is "expired" on another; contributor session from one collection refused on another (no
row). Name prefilled, email/phone empty; below-min refused; review reached (Pay never pressed). Mobile
375px OK. No IDs in server logs.

**Findings.** Refresh after confirm returns to Screen 1 but contributor cookie stays valid ≤1h
(pre-existing, old UI same). Both cookies signed not encrypted (pre-existing). Stale server copy "Find
yourself on the list…". Unrelated hydration mismatch on officer member page (relative time).

**QA data added to itest:** collection `qa-core-gift`; 3 fake `initialized` attempts (2 on
`qa-fixed-dues`, 1 on `qa-core-gift`); e2e run users/communities named `e2e-…`/`E2E …`.

**Playwright.** New `tests/e2e/helpers/membership-id.ts`; rewrote old flow in `contributor.spec.ts`,
`collections.spec.ts`, `payments.spec.ts` (seed now issues a `PAY/…` ID in the seed transaction).
Strict ad-hoc tsc of these files clean. Launch config `kolekto-web-e2e-itest` (prebuilt `.next-e2e`, port 3010).
NOT green: (1) the uncommitted communities-page redesign renamed "+ New community" → "New community",
breaking every spec's `createCommunity` (fixed only in the two specs above; 7 other specs still use the
old label); (2) latest run: signup on 3010 shows "Something went wrong" (not diagnosed).

**Gates.** apps/web `tsc --noEmit` clean; vitest 379/379; ESLint on all changed web files clean.
Strict ad-hoc tsc of changed e2e files clean.

**Session 57b (continuation).**
- Signup "Something went wrong" diagnosed: itest Auth logs show 504s — `failed to connect to
  supabase_db_kolekto-itest … i/o timeout` and `hostname resolving error … i/o timeout`. Cause: the
  Docker VM (4 CPUs, 4 GiB) runs BOTH the itest and the local `kolekto` dev Supabase stacks plus the
  Next server and Chromium. Not a product bug. Local dev stack left running (not ours to stop).
- More drift from the uncommitted page redesigns fixed in the touched specs only: "+ New community" →
  `/^(\+ )?New community$/`; "Members", "Collections", "New collection" now `.first()` (sidebar /
  header link; overview has 3 "Members" links, empty collections page 2 "New collection"); same
  `.first()` in `helpers/wizard.ts` `openWizard`. Budgets: managed contributor test 480 s,
  `payments.spec.ts` 120 s (ID step adds three round trips).
- e2e results on itest (fake provider only; 14 attempts today all `fake`):
  - PASS: contributor "identification cannot be forged" (issued ID → identify → httpOnly/Lax cookies
    not in `document.cookie` → cookies cleared → server refuses).
  - PASS: payments open, tiered, items, ticketing, fundraiser, **recurring (managed, seeded
    membership ID → paid → exactly one contribution)**, declined card, cancelled payment.
  - Managed contributor test: first attempt passed EVERY membership-ID assertion and rendered the
    review (₦5,000 + ₦75 + ₦25 = ₦5,100) then hit the old 300 s budget; later attempts died at signup.
  - payments fixed: identified with seeded ID and reached the fake checkout page, then hit the old
    60 s budget (now 120 s, not re-run).
  - NOT RUN to completion (signup 504s): collections golden path + tiered, contributor group,
    recurring, open.
- 7 other e2e specs still use the old "+ New community" label (pre-existing redesign drift, not
  A2.6 scope): audience, auth-community-member, collection-creation, collection-types,
  field-deletion-safety, groups, invitations.

**M10 (unchanged).** Checkout still attributes from the contributor-session cookie only; checkout
attribution is NOT fully secured until M10.

**Next (needs the owner).** Free Docker resources (stop the local `kolekto` dev stack for the run,
or raise Docker Desktop memory), then re-run the three specs. Then review A2.6 and approve M10.

**Paste-ready prompt for the next session:**

> Session 58. Read the session 57 and 57b blocks. I have freed Docker resources. Finish A2.6 only:
> start launch config `kolekto-web-e2e-itest` (port 3010, prebuilt .next-e2e on itest), then run
> payments, contributor and collections specs with MAILPIT_URL=http://127.0.0.1:55424 and
> SUPABASE_DB_URL/DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55422/postgres, blank
> PAYSTACK_* vars. Report pass/fail per test. Itest only, fake payments, no reset, no M10, no commit.

### Session 56 — A2.5 contributor membership-ID identification UI (nothing committed)

**Done.**
- Rewrote `apps/web/app/[communitySlug]/[collectionSlug]/FindYourself.tsx` (file and export name
  kept so `ContributeForm` import is unchanged). Two screens:
  - Screen 1 "Identify yourself": labelled "Membership ID" input (upper-cased as typed, autocomplete
    off, `autoCapitalize=characters`, max 32), Continue disabled until the canonical form is ≥ 7
    characters (2-char prefix + 5-char suffix), loading state "Checking…", input read-only while
    pending. Every invalid result shows one sentence: "We couldn't find a member with this ID. Please
    check and try again." — the server's own reason is never shown.
  - Screen 2 "Are these your details?": full name, masked email, masked phone ("Not on record" when
    null), "Yes, continue" / "No, that's not me". Both disabled while a request is in flight.
  - Focus moves to the new screen's heading on each step change. Nothing stored in browser storage;
    refresh returns to Screen 1.
- New `membership-id-flow.ts` (client-safe, no React/node imports): input normalisation, the step
  logic (`submitMembershipId`, `confirmIdentity`, `rejectIdentity`) with the A2.4 actions injected,
  a whitelist of the three summary fields, `createSingleFlight` (drops a second request while one is
  running), `payerDetailsAfterIdentification` (name prefilled, email/phone empty).
- `ContributeForm.tsx`: on confirmation sets the member and prefills only Full name; email and phone
  set to "". "Not you?" now also clears the prefilled name. No amount, pricing, field or payment
  code touched.
- `actions.ts`: removed the dead `findMemberAction` stub and the `MemberLookupResult` type.
  The four A2.4 actions are unchanged. `confirmMemberAction` left in place (now unused by the UI).
- `CollectionView.tsx`: audience line now says "You will be asked for your membership ID."
- `vitest.config.ts`: added `oxc: { jsx: { runtime: "automatic" } }` so tests can render `.tsx`
  (tsconfig keeps `jsx: preserve` for Next).
- Tests: `membership-id-flow.test.ts` (27) + `FindYourself.render.test.ts` (11, static markup via
  `react-dom/server` — no jsdom in the repo). All 38 pass. Full apps/web: 379/379 on six of seven
  runs; ONE run had 1 failure that could not be reproduced or identified (new tests use no timers).
- `tsc --noEmit` (apps/web): clean. ESLint on changed files: clean. `eslint .` reports one
  pre-existing error in `MoneyPanel.tsx:422` (committed in 9f05892, not touched) and one
  pre-existing warning in `VerifyForm.tsx`.
- No migrations, payment/checkout, settlement, ledger or Paystack code changed. Itest DB not
  touched this session. Dev, staging and production untouched.

**Not done / known gaps.**
- No interactive DOM test (no jsdom/testing-library installed); click/keyboard paths covered via the
  extracted flow functions, not a rendered component. Not checked in a browser — that is A2.6.
- `tests/e2e/contributor.spec.ts` and `collections.spec.ts` still drive the old "Find yourself on
  the list" / "Find me" UI; they have been broken since A2.2 and need rewriting in A2.6.
- Server copy still says "Find yourself on the list before continuing." (`submitContributionAction`
  and `MEMBER_REQUIRED`) — left alone because it lives in the checkout path.
- If the contributor-session cookie expires while the form is open, the form shows that error and the
  user must press "Not you?" to get back to Screen 1 (pre-existing behaviour).

**M10 dependency (unchanged).** `submitContributionAction` still attributes the payment from the
contributor-session cookie only. M10 must add `p_access_token` to `app.create_payment_attempt` and
re-check the membership pass/grant at checkout, so a UI confirmation is NOT a checkout-level
revalidation yet.

**Next (needs the owner).** Review A2.5, then approve A2.6 (browser verification on itest + e2e spec
rewrite) or M10.

**Paste-ready prompt for the next session:**

> Session 57. Read the session 56 block. A2.2–A2.5 are done (DB wrappers, helpers, cookies, server
> actions, membership-ID UI in FindYourself.tsx + membership-id-flow.ts). Do A2.6 only: verify the
> contributor flow in a browser against local itest with a real membership ID (ID entry → masked
> confirm → yes → form with name prefilled, email/phone empty; no → back to entry; invalid ID →
> generic message), and rewrite the old "Find me" steps in tests/e2e/contributor.spec.ts and
> collections.spec.ts. Do not start M10. Itest only, no reset, no commit.

### Session 55 — A2.4 server actions (nothing committed)

**Done.**
- Added four new server actions to `apps/web/app/[communitySlug]/[collectionSlug]/actions.ts`:
  - `validateMembershipIdAction(communitySlug, collectionSlug, typedId)` — validates empty input,
    resolves collection from slugs, calls `startMembershipPass`. Returns `{valid, error?}` with a
    generic error message on failure (never reveals what went wrong).
  - `membershipPassSummaryAction(communitySlug, collectionSlug)` — resolves collection, calls
    `loadMembershipPassSummary`. Returns `{summary?, error?}` with masked name/email/phone.
  - `confirmMembershipPassAction(communitySlug, collectionSlug)` — resolves collection, calls
    `completeMembershipPass` (sets contributor-session cookie), then loads member context via
    `getCollectionMemberContext`. Returns `MemberContextResult` (same shape as `confirmMemberAction`).
  - `rejectMembershipPassAction()` — calls `rejectMembershipPass` (clears the pass cookie).
- Added `MembershipPassValidationResult` and `MembershipPassSummaryResult` interfaces.
- Updated `forgetMemberAction` to clear BOTH the contributor-session cookie AND the membership pass
  cookie (was contributor-session only).
- Added 14 unit tests in `app/[communitySlug]/[collectionSlug]/membership-pass-actions.test.ts`:
  validateMembershipIdAction (valid, invalid, empty, whitespace, no collection),
  membershipPassSummaryAction (valid, expired, no collection), confirmMembershipPassAction
  (success, expired, ineligible clears session, no collection), rejectMembershipPassAction
  (delegates), forgetMemberAction (clears both cookies). All 14 pass.
- TypeScript check: `packages/db` and `apps/web` both pass with no errors.
- ESLint: actions.ts passes.
- Full apps/web test suite: all 341 tests pass (24 suites), zero regressions.
- `submitContributionAction` unchanged — the checkout pass re-check requires M10's
  `p_access_token` parameter on `create_payment_attempt`, which hasn't been migrated.
- No database migrations changed. No financial logic touched. No UI changed.
  Dev, staging and production untouched.

**Not done.** A2.5–A2.6 not started. Guest path not designed. Finalize not applied. Nothing committed.

**Next (needs the owner).** Review A2.4, then approve proceeding to A2.5 (UI changes: replace
FindYourself component with membership ID input → confirmation → payment flow).

**Paste-ready prompt for the next session:**

> Session 56. Read the session 55 block. A2.2–A2.4 are done: DB wrappers, server helpers, cookies,
> and server actions all exist. Build A2.5: replace FindYourself.tsx with the membership ID
> identification flow (ID input box → confirmation screen showing masked name/email/phone →
> "yes" proceeds to payment form, "no" clears and restarts). The actions to call are
> `validateMembershipIdAction`, `membershipPassSummaryAction`, `confirmMembershipPassAction`,
> `rejectMembershipPassAction`. Do not change server actions or helpers. Itest only, no commit.

### Session 54 — A2.3 server helpers & membership-pass cookies (nothing committed)

**Done.**
- Created `apps/web/lib/membership-pass.ts` — the membership pass cookie module. Stores the
  30-minute access grant token in a separate httpOnly signed cookie (`kolekto_member_pass`), distinct
  from the contributor-session cookie (`kolekto_contributor`). Same signing pattern: HMAC-SHA256 with
  `loadSessionSecret()`. Scoped to one collection. 30-minute TTL matching the SQL access grant.
  Exports: `setMembershipPass`, `readMembershipPass`, `clearMembershipPass`.
- Created `apps/web/lib/membership-pass-helpers.ts` — four server helpers bridging the DB wrappers
  to the cookie layer:
  - `startMembershipPass(collectionId, typedMembershipId)` — validates the typed ID via
    `validateMembershipId` (with hashed client IP), stores the access token in the pass cookie.
  - `loadMembershipPassSummary(collectionId)` — reads token from cookie, calls
    `membershipPassSummary` from `@kolekto/db`, returns masked name/email/phone or null.
  - `completeMembershipPass(collectionId)` — reads token from cookie, calls
    `confirmMembershipPass` from `@kolekto/db`, on success sets the contributor-session cookie
    and clears the pass cookie. Returns member UUID for server-side use.
  - `rejectMembershipPass()` — clears the pass cookie ("no, that's not me").
- Added 9 unit tests in `apps/web/lib/membership-pass.test.ts`: round-trip, no cookie, wrong
  collection, tampered cookie, expired TTL, within TTL, garbage value, clear, cookie options.
- Added 11 unit tests in `apps/web/lib/membership-pass-helpers.test.ts`: startMembershipPass
  (valid, invalid, no token), loadMembershipPassSummary (valid, no cookie, no summary),
  completeMembershipPass (success, no cookie, DB reject, no session on reject),
  rejectMembershipPass (clears cookie). All 20 new tests pass.
- TypeScript check: `packages/db` and `apps/web` both pass with no errors.
- ESLint: all new files pass.
- Full apps/web test suite: all 327 tests pass (23 suites), zero regressions.
- No database migrations changed. No financial logic touched. No server actions changed.
  No UI changed. Dev, staging and production untouched.

### Session 53 — A2.2 DB package implementation (nothing committed)

**Done.**
- Added `membershipPassSummary(collectionId, token)` to `packages/db/src/membership.ts`. Returns
  `{fullName, emailMasked, phoneMasked} | null`. Calls `app.membership_pass_summary` as ANONYMOUS.
  Full email and phone never leave the database — masking is in SQL.
- Added `confirmMembershipPass(collectionId, token)` to `packages/db/src/membership.ts`. Returns
  `string | null` (member UUID). Calls `app.confirm_membership_pass` as ANONYMOUS. The member UUID
  is for trusted server-side code only; the wrapper JSDoc states this.
- Added `MembershipPassSummary` interface (exported through `@kolekto/db`).
- Removed `findCollectionMember` function and `CollectionMemberMatch` interface from
  `packages/db/src/public-read.ts` (M9b3 revoked anon/authenticated execution).
- Updated `apps/web/app/[communitySlug]/[collectionSlug]/actions.ts`: removed `findCollectionMember`
  import, removed unused `setContributorSession` and `allowLookup` imports, stubbed `findMemberAction`
  to return an error ("Use your membership ID instead"). UI will be replaced in A2.5.
- Added 18 unit tests in `packages/db/test/membership-pass.test.ts`: 8 for `membershipPassSummary`
  (valid token, invalid, expired/revoked, wrong collection, DB error, no unmasked data, null
  email/phone, anonymous context), 8 for `confirmMembershipPass` (valid, invalid, expired/revoked,
  wrong collection, DB error, return type, no rows, anonymous context), 2 for `findCollectionMember`
  removal verification. All 18 pass.
- TypeScript check: `packages/db` and `apps/web` both pass with no errors.
- ESLint: all changed files pass.
- Existing `retry.test.ts` (6 tests): all pass, no regression.
- No database migrations changed. No financial logic touched. Dev, staging and production untouched.

### Session 52 — M9b3 applied on itest; full pgTAP suite passed (nothing committed)

**Paste-ready prompt for the next session:**

> Session 53. Read the session 52 block. M9b3 is applied on itest. Build the A-2 web member path per the session 51
> plan (stages A2.2–A2.6), create qa-membership-2026-11 on itest for browser tests, update the 3 e2e specs. Do not
> apply finalize. Itest only, fake payments, no commit.

### Session 51 — M9b3 written and dry-run; waiting on approval (nothing applied or committed)

**Owner decisions (2026-11-23):** A-2 flow approved. Paystack Option 2: the payer types the receipt email; the
member's stored email and phone are never sent to Paystack. Guests (fixed, tiers, items, open_amount; never
per_member; only with `allow_non_members`) come later as a separate migration. Recovery is deferred to Phase E.

**Done.**
- Re-verified itest: unchanged since session 50.
- Wrote `supabase/pending-migrations/20261123130000_member_id_lookup.sql` (M9b3). It is kept out of
  `supabase/migrations` until approval. It adds `app.mask_email`, `app.mask_phone` (internal),
  `app.membership_pass_summary` and `app.confirm_membership_pass` (anon/authenticated), and revokes anon and
  authenticated EXECUTE on `app.find_collection_member`. No table, column or row changes. No payment function
  changes.
- New pgTAP `77_member_id_lookup.sql` (41 assertions).
- `02_grant_matrix`: the anon allowlist is updated, with a dated comment.
- `14_contributor_identification`: the grant is restored inside its own rolled-back transaction, so its matching
  tests still run.

**Found.**
- Paystack's initialize call receives only the email, reference, amount and collection ID. Name and phone are stored
  on the attempt only. Option 2 therefore needs no payments-package change.
- No stored phone or email is needed at checkout, so the proposed `membership_pass_contact` function was dropped.

**Tested (dry run: migration + test in one transaction, rolled back).**
- 77: 41/41. 02: 7/7. 14: 35/35. 76: 41/41. 75: 71/71. 01: 4/4. 27: 25/25.
- Negative control without the migration: 02 fails 1; 77 errors. This shows the tests detect the change.
- After the runs: no new functions on itest; anon still has `find_collection_member`; no fixtures and no audit rows
  persisted.

**Not done.** M9b3 not applied. Web member path not built. Guest path not designed. Finalize not applied. Nothing
committed.

**Next (needs the owner).** Approve M9b3 apply on itest plus the A-2 web plan in the session 51 chat report.

**Paste-ready prompt for the next session:**

> Session 52. Read the session 51 block. Approved: move 20261123130000_member_id_lookup.sql into supabase/migrations
> and apply it to itest only; then build the A-2 web member path per the session 51 plan (stages A2.2–A2.6), create
> qa-membership-2026-11 on itest for browser tests, update the 3 e2e specs. Do not apply finalize. Itest only, fake
> payments, no commit.

### Session 50 — A-1 browser check passed; A-2 plan revised (nothing built, applied or committed)

**Done.**
- Re-verified itest: latest migration `20261123120000`; 5 live IDs with plaintext and correct canonical form (hash
  and ciphertext still present); 2 revoked legacy rows with fingerprint only; 5 masked backfill audit rows, 0 audit
  rows containing a full ID. Finalize not applied (`id_ciphertext` still exists; file only in
  `supabase/pending-migrations/`). Dev DB latest is `20261122120000` with no `membership_ids` table.
- The 3002 server was the desktop-app preview of `kolekto-web-itest`, started 10:25. The code changed at 11:52, so it
  was stale. I stopped only that process tree (cmd → npm → next) and restarted it from `.claude/launch.json`. Ports
  3000, 3001 and the Supabase stacks were not touched.
- Browser D5 check **PASS**. See strategy doc §6, last row.
- Sign-in method used: the email sign-in link from the local itest mailbox (55424), with the PKCE code passed to
  `localhost:3002/auth/callback`. No passwords were changed. The owner session in the browser pane was restored
  afterwards.

**Found.**
- `app.find_collection_member` (search by name, email or phone) is still EXECUTE for `anon` and `authenticated` on
  itest. A-2 removes this.
- `app.get_collection_member_context` is also anon-executable. It needs a member UUID (v7, not practical to guess).
  It is noted, but not changed in A-2.
- `qa-membership-2026-11` does not exist yet. itest has no managed collection.
- The itest magic-link template has no 6-digit code, and its redirect goes to `:3000`. This affects test tooling
  only.

**Not done.** A-2 not built. Guest path (A-2b) not designed in detail. Finalize not applied. Nothing committed.

**Next (needs the owner).** Approve the revised A-2 plan given in the session 50 chat report: M9b3 on itest, the web
member path and creating the QA community. Then I build it and report again before applying anything.

**Paste-ready prompt for the next session:**

> Session 51. Read docs/phase-4/phase-a-migration-strategy-2026-11-23.md §6–§7 and the session 50 block. Approved:
> build A-2 (M9b3 + member path) per the session 50 revised plan; payer-typed receipt email to Paystack, member name
> + server-side phone; create qa-membership-2026-11 on itest for browser tests. Present the final migration text
> before applying it. Do not apply finalize. Itest only, no settlement/ledger/capture change, no commit.

### Session 49 — A-1 applied on itest + verified; A-2 revised plan (nothing committed)

**Done.** Applied `20261123120000_membership_id_plaintext.sql` to **itest only** (dev not touched; it has no
`membership_ids` table). Ran the backfill `--apply`: 5 live IDs got plaintext in one transaction. The 2 legacy IDs
stay reserved as fingerprints (D1). Finalize `20261123120100` was **not** applied; it is still in
`supabase/pending-migrations/`. Rewrote A-2 per the owner's 2026-11-23 instruction (no OTP, challenge, worker or new
auth) in strategy doc §7.

**Tested.** All results are in strategy doc §6.
- SQL checks all pass: plaintext and canonical form on 5 rows; legacy rows unchanged; 5 masked audit rows; 0 leaks
  in audit or notification payloads.
- Rolled-back behaviour checks pass: 5/5 IDs validate, including when typed carelessly; legacy fingerprint →
  collision; owner sees full IDs; viewer `FORBIDDEN` and masked only.
- Full pgTAP on itest: the known 18/20/23 failures, plus 57/62/63/65 failing one assertion each. Those four are
  environmental: 2 demo settlements became due for T+1 release at 05:00 WAT today and those tests count them. They
  are unrelated, and the tests roll back. 75 71/71, 76 41/41.
- The browser check is **not done**. The 3002 dev server (started 10:25, before the rewrite) serves a stale module:
  the owner sees the masked ID. A fresh process returns the full ID. Restarting that server was not permitted in
  the session.

**Why.** Owner approval of the A-1 apply (session 48 → 49); owner simplification of A-2.

**Not done.** Browser D5 check (needs a 3002 restart). A-2 not built (waiting on strategy §7.9). Finalize not
applied. Phases B–G not started. Nothing committed.

**Next (needs the owner).**
1. Restart the `kolekto-web-itest` server on 3002, or allow me to, so the D5 check can run.
2. Answer strategy §7.9:
   - Approve M9b3 + the member path.
   - Choose Option 1 or 2 for the email sent to Paystack.
   - Guests as a separate A-2b, and whether `open_amount` allows guests.
   - Recovery built with the Phase E email.
3. Later, separately: the finalize migration.

**Paste-ready prompt for the next session:**

> Session 50. Read docs/phase-4/phase-a-migration-strategy-2026-11-23.md §6–§7. I restarted the itest server on
> 3002 [or: you may restart it]: run the D5 browser check (owner full ID + Copy; viewer masked). A-2 §7.9:
> (1) [approve/change] M9b3 + member path on itest; (2) Paystack email Option [1/2]; (3) guests A-2b later, open_amount
> guests [yes/no]; (4) recovery with Phase E [yes/no]. Do not apply the finalize migration. Itest only, no payment
> settlement/ledger change, no commit.

### Session 48 — Phase A-1 plaintext IDs built + dry-run; A-2 designed (nothing applied or committed)

**Done.** Owner decisions D1–D9 folded in. Wrote migration `20261123120000_membership_id_plaintext.sql` (M9b2a),
the pending finalize `supabase/pending-migrations/20261123120100_…` (M9b2b; kept out of `supabase/migrations` until
approved), and the backfill script `scripts/itest/membership-id-plaintext-backfill.mjs`. Updated the web and DB code
(no encryption; D5 full ID only for `membership.issue_ids`) and pgTAP 75 (71) / 76 (41). Full strategy:
[`phase-a-migration-strategy-2026-11-23.md`](phase-a-migration-strategy-2026-11-23.md).

**Tested.** Dry run on itest (rolled back): 01 4/4, 02 7/7, 27 25/25, 75 71/71, 76 41/41; finalize-too-early
refused; nothing persisted. Backfill dry run: 5/5 live IDs decrypt and match their stored HMAC; 2 legacy rows left
alone. `tsc --build` and web `tsc --noEmit` clean; web vitest 307/307; eslint clean on changed web files. Browser not
run (the code needs the migration applied).

**Why.** Owner decision A1 (plaintext), D1/D2 (reserved and kept IDs), D5 (who sees the full ID).

**Not done.** M9b2a not applied; backfill not run; finalize not applied; A-2 (D4 lookup) not built and waiting on
owner confirmation of the flow (strategy doc §7.6); Phases B–G not started. Nothing committed.

**Next (needs the owner).** (1) Approve applying M9b2a + backfill on itest (strategy §4). (2) Confirm A-2 §7.6 items
1–3. (3) Later, a separate approval for finalize M9b2b (it drops two columns).

**Paste-ready prompt for the next session:**

> Session 49. Read docs/phase-4/phase-a-migration-strategy-2026-11-23.md. Approved: apply 20261123120000 to itest
> only and run the backfill with --apply, then do the §6 post-apply verification and report. A-2: [approve / change]
> §7.6 items 1–3. Do not apply the finalize migration, do not touch dev/staging/production, no payment-path change,
> no commit.

### Session 47 — Phase 0 read-only reconciliation (docs only, nothing applied or committed)

**Done.** Owner directive "Consolidated Engineering Review…" (Parts A–L). I read the M9a/M9b code, the membership
web code, `find_collection_member` and its caller, the permission catalogue, Settings/Team, the collection wizard,
the payment design doc, the notification worker and the WhatsApp references, and ran read-only SQL on itest. The
full report and phased plan are in
[`community-experience-phase-0-reconciliation-2026-11-23.md`](community-experience-phase-0-reconciliation-2026-11-23.md).

**Why.** The directive requires Phase 0 before any code (switching to plaintext ID storage, the enumeration fix,
Team permissions, settings IA, notifications, guest payments).

**Key findings.** (1) Two revoked itest IDs (UAL/…YM, UAL/…3F) cannot be recovered to plaintext: their ciphertext
was erased by design and only the hash remains. The five live IDs can be recovered. (2) An `invite.approve` grant on
the unilag `viewer` is still active; session 46 under-reported it. (3) itest has no managed collection. (4) "Members
only" in the brief means the managed audience, not the `members_only` visibility. (5) `find_collection_member` also
leaks a name for an email or a 7-digit phone suffix. (6) The existing member-added email calls the member number
"member ID". (7) `03_money_invariants.sql` already differs from HEAD (one allowlist name, from session 43d).

**Not done.** No code, migration, test run or DB write. pgTAP, tsc and vitest were not re-run.

**Next (needs the owner).** Answer D1–D9 in report §9 (D1 and D4 block Phase A). Then approve Phase A.

**Paste-ready prompt for the next session:**

> Session 48. Read docs/phase-4/community-experience-phase-0-reconciliation-2026-11-23.md. Decisions: D1 …, D2 …,
> D3 …, D4 …, D5 …, D6 …, D7 …, D8 …, D9 …. Approved: Phase A only (M9b2 plaintext storage + itest backfill of the
> five live IDs + DB-backed lookup limiter + find_collection_member change) on itest, with a disposable test
> community. Show me the backfill SQL before running it. No dev/staging/production, no payment-path change, no
> commit.

### Session 46 — Phase 2a + Phase 2: membership foundation on itest (uncommitted)

**Done.** Owner review approved Phase 2a and Phase 2 on itest only (decisions Q1, Q2, Q8, Q9, Q10, Q12, Q13, Q14 —
product doc F15). Built: hide `members_only` (Phase 2a); migrations `20261123100000_member_status_suspended.sql`
(M9a) and `20261123100100_membership_foundation.sql` (M9b) applied to **itest only**; delegable officer permissions;
membership ID format settings with preview; issue / replace / revoke; suspend / reinstate; anonymous validation with
database rate limits and 30-minute access grants; audit; settings and member-page UI. Owner changed Q10 mid-phase: the
full ID is stored AES-256-GCM-encrypted (key on the web server only) so officers with `member.view_contact` can always
show it (F16.2). Full record: product doc F16. Q9 review of `find_collection_member`: F17 (no behaviour changed).
Non-member payment-path design for review: `docs/phase-4/non-member-contributions-payment-path-design-2026-11-22.md`.

**Tested.** pgTAP `75_membership_ids.sql` 58/58, `76_membership_access.sql` 40/40; full suite on itest after all
changes: 75 files, 2,535 ok; failures only in the known files 18 (1 not ok), 20 (aborts, 10 ok then errors) and 23
(3 not ok) — demo ledger data, unchanged since session 40. Intended-set lists updated
with dated comments: `01_rls_coverage.sql`, `02_grant_matrix.sql`, `27_truncate_guards.sql`. Root `tsc --build`
clean; web vitest 308/308 (incl. 14 new); eslint clean on changed files (one pre-existing error in `MoneyPanel.tsx`,
not touched). Browser on itest (port 3002, `demo-unilag-alumni` owner): reserved prefix refused; format saved;
bulk issue 5; full ID shown; replace; suspend → validation refused; reinstate → same ID valid; revoke; single issue;
grant and remove a delegated permission. End-to-end hash check run in a rolled-back transaction.

**Why.** Membership IDs are the proof step members-only collections need; Q2 delegation and suspension are
prerequisites the owner approved together.

**Not done.** Email delivery of IDs; applications setting/flow; members-only page; M9c; payment path (M10); linking
(M11); admin. Known gap: payment reminders still include suspended members (F16.4). Nothing on dev, staging or
production. No LIVE payment or payout. Nothing committed.

**Itest data note.** Browser verification wrote real rows to the itest demo community `demo-unilag-alumni`: 7
membership ID rows (5 bulk-issued, 1 replacement, 1 re-issue after a revoke; 2 of them now revoked), one suspend + reinstate (member back to `active`), one permission grant
+ revoke, settings `UAL` / `/` / 5 / on, and their audit rows. `membership_ids` rows cannot be deleted (by design).
Itest-only secret for the dev server: `.claude/itest-membership-secret.local` (git-ignored), read by the
`kolekto-web-itest` launch entry.

**Next (each needs owner approval).** (1) Owner confirms the Q10 change (encrypted storage) and the suspension
semantics (suspend blocks, reinstate restores the same ID). (2) Review the non-member payment-path design.
(3) Next membership phase: email delivery of IDs, applications, M9c, members-only page. (4) Decide the reminders gap.
(5) Commit when approved.

**Paste-ready prompt for the next session:**

> Session 47. Read the "Latest report" (session 46 block) in docs/phase-4/payment-integration-status-2026-11-12.md,
> product doc Part F sections F15–F17, and docs/phase-4/non-member-contributions-payment-path-design-2026-11-22.md.
> The membership foundation (M9a, M9b) is on itest only and uncommitted. Do not apply it to dev, staging or
> production, do not change the payment path, LIVE Paystack, withdrawals, settlement, ledger or reconciliation, do not
> reset itest, and do not commit or push without my approval. Wait for my decisions on the session 46 "Next" list
> before building anything.

### Session 45 — Phase 0 audit + Phase 1 spec: configurable membership IDs, non-member contributions, separate admin repo (docs only, nothing committed)

**Done.** Owner brief "Membership system, configurable membership IDs, non-member contributions & central admin
architecture". Read-only audit of git state, docs, ADRs, membership/collection/payment SQL and web code, and the
migration state of dev and itest. Wrote product doc **Part F** (F0–F14) and drafted
`docs/adr/0017-central-admin-in-a-separate-repository.md` (**Proposed**; README row added). No code, migration, test,
DB, commit, push or deploy.

**Why.** The brief limits this pass to Phase 0 and Phase 1; implementation waits for review.

**Findings (details in Part F §F1):** (1) `collections.allow_non_members` is stored but never enforced —
`create_payment_attempt` requires a member on every managed collection; enabling non-members is a payment-path change.
(2) Members are almost never `active` (add/approve → `unclaimed`), so "IDs valid only for active members" would lock
out most members (Q8). (3) `member_code` is already called "membership ID" and has the same `PREFIX/…` shape (Q10).
(4) Permissions are role-only; owner→officer delegation needs a new mechanism (Q2). (5) Showing the last 4 of a
5-character ID leaves 32 guesses → show last 2. (6) Web DB connection sets its own claims; admin isolation depends on
the web role not reaching the admin role (Q13). (7) ADR 0001/0009 still say the staff console is inside `apps/web` →
ADR 0017. (8) `members_only` still selectable in `SettingsPanel` (E4.1). (9) Dev `schema_migrations` still lacks 6
hand-applied rows (known #12); 130000/140000 still not on dev.

**Not done:** everything in Part F is DESIGNED only; no item approved for implementation; itest reset not run.

**Next (needs the owner):** answer Q1, Q2, Q8, Q9, Q10, Q12, Q13, Q14 (Part F §F13); approve Phase 2a (hide
`members_only`) and Phase 2 (M9a + M9b on itest).

**Paste-ready prompt:** "Read COMMUNITY-EXPERIENCE-PROFILE-KYC-OVERVIEW.md Part F. Decisions: Q1 …, Q2 …, Q8 …, Q9 …,
Q10 …, Q14 …. Approved: Phase 2a (hide members_only in SettingsPanel) and Phase 2 (M9a + M9b membership foundation,
settings UI with preview, issue/rotate/revoke, suspend, validation + rate limits + grants) on itest only, with pgTAP
75–77. No payment-path change, no dev/staging/production migration, no commit."

### Session 43d — avatar + public community page built (itest); membership/admin/KYC/payout designed (nothing committed)

**Done.** Owner brief "Final product decisions and next implementation phase". Implemented and tested on itest only:
profile photo upload (`20261122130000`: bucket `profile-avatars` with no client policies, `app.set_my_avatar` pins the
URL to the caller's own folder; magic-byte check server-side) and the public community page `/[communitySlug]`
(`20261122140000`: owner-only publish switch, anon reads of whitelisted fields and `public` collections only;
"Not yet verified" badge). New pgTAP `74_public_community_and_avatar.sql` 35/35; `02_grant_matrix` anon allowlist +2
(dated comment), 7/7; full pgTAP 73 files / 2,436 ok, failures only 18/20/23 (demo ledger data, itest reset
unapproved). Browser checks on itest preview (port 3002) pass. Designed only (product doc Parts D–E): standalone
membership + membership IDs, members-only journey, applications, admin panel `apps/admin`, KYC preparation, community
payout architecture (E7, for review). itest demo state changed: `demo-unilag-alumni` published,
`annual-dues-2026` set to public.

**Why.** Owner's implementation order steps 1–11.

**Not done:** migrations 130000/140000 not applied to dev; M9 membership migration not written; no admin code; no
KYC code; payout execution untouched; no flag enabled; itest reset not run; nothing committed.

**Findings:** `members_only` is selectable in collection settings but makes the page a 404 (doc E4.1);
`find_collection_member` enumeration (D9) stands.

**Next (needs the owner's OK):** (1) apply 130000 + 140000 to the local dev DB; (2) approve M9 (members-only) build;
(3) review E7 payout architecture; (4) decide E4.1 and D9; (5) itest reset (C9).

**Paste-ready prompt:** "Approved: apply migrations 20261122130000 and 20261122140000 to the local dev DB only
(review the diff first) and check avatar + public page on port 3000. Then build M9 (members-only membership IDs,
validation, access grant, rate limit) per COMMUNITY-EXPERIENCE-PROFILE-KYC-OVERVIEW.md §D3–D10 and §E8 steps 1–3,
tested on itest. Hide the members_only option until it works. No payout or capture change, no commit."

### Session 43c — dev migration applied; admin panel audit; beneficiary architecture (nothing committed)

**Done.** Owner approved applying `20261122120000` to the local dev DB only. Diff reviewed (6 read-only functions,
1 index, grants on those functions; no table/policy/DML), target confirmed (`supabase_db_kolekto`, `:54322`), applied
in one transaction with a `schema_migrations` row. Ledger/withdrawal/contribution/policy counts unchanged;
`platform_reconciliation()` 9/9 ok; overview = ledger for all 195 owner terms (rolled-back check). Port 3000 now shows
`/communities`, overview, verification and `/account` (signed in as an `@example.test` e2e user by email code). Read
the legacy admin panel (`../kolekto-admin-control-panel-1`): bound to the legacy Supabase projects + legacy Express
API, roles admin/superadmin only, no MFA → not reusable as-is; recommend `apps/admin` in this monorepo (D-O).
Product doc Part C: decisions D-H…D-M recorded, capability map, beneficiary architecture C5, admin/flags design C6,
open questions C7, phased plan C8, itest reset plan C9. Session 44 has finished (`88dc8f4`, pushed).

**Why.** Owner brief "Decision resolution and next implementation phase".

**Not done:** itest reset (separate approval); anything in Part C phases 1–7; no flag enabled; payout code untouched.

**Next (needs the owner's OK):** (1) approve the itest reset plan (doc §C9); (2) answer Q1–Q4, D-O, D-P; (3) approve
Phase 1 (public community page + avatars).

**Paste-ready prompt:** "Approved: run the itest reset exactly as in COMMUNITY-EXPERIENCE-PROFILE-KYC-OVERVIEW.md
§C9 and the full pgTAP suite. Then build Phase 1 (public community page at /[communitySlug] with publish switch and
'Not yet verified' label, visibility label 'Unlisted (anyone with the link)', avatar upload) per §B4/§B5/§C8, tested
on itest and checked on port 3000. No commit."

### Session 43b — visibility diagnosis + product direction architecture (nothing committed)

**Done.** (1) Diagnosis: port 3000 serves the new code (compiled 10:39) but reads the dev DB (`:54322`), where
`app.my_communities()` etc. do not exist → error boxes instead of the new content. Dry-run of the migration on dev
inside `begin … rollback`: clean. (2) Mapped the owner's new rules onto the code: a public collection flow already
exists at `/[communitySlug]/[collectionSlug]`; no public community page yet; visibility enum already exists; D-07
already enforced; no platform-admin concept exists. (3) Part B of
`docs/product/COMMUNITY-EXPERIENCE-PROFILE-KYC-OVERVIEW.md`: user model, public page, avatar, NIN/face KYC,
community verification, community bank account, beneficiary model, permission matrix, migrations M1–M8, decisions
D-H…D-M. (4) itest backup taken (`../itest-backup-2026-11-22-pre-reset.sql.gz`, outside the repo); itest **not** reset.

**Why.** Owner brief "Product direction update, public community experience, KYC rules & implementation visibility".

**Next (needs the owner's OK):** apply `20261122120000` to the dev DB; `itest:reset` + full pgTAP; then build M1
(public community page) + M2 (avatars). Decisions D-I, D-M, D-L, D-K gate everything else.

**Paste-ready prompt:** "Approved: apply migration 20261122120000 to the local dev database (127.0.0.1:54322) only,
with a schema_migrations row, and verify /communities, /c/[slug], /c/[slug]/verification and /account on port 3000.
Approved: run `npm run itest:reset -- --confirm-reset-kolekto-itest` and the full pgTAP suite. Then build M1 (public
community page at /[communitySlug] + collection visibility) and M2 (avatar upload) per Part B of
COMMUNITY-EXPERIENCE-PROFILE-KYC-OVERVIEW.md. No commit."

### Session 44 — PR #35 CI: invariants + browser e2e (committed `88dc8f4`, pushed)

**Done.** CI run 45007428009 on `9f05892` failed two jobs; main's last e2e run passed, so both came from this branch.

1. **invariants** — `one-paystack-caller` matched `PAYSTACK_SECRET_KEY` in `packages/domain/test/log-redaction.test.ts:28`
   (a log *field name* the redaction test feeds in, not a Paystack call). Fix: `// invariant-allow:` with the reason.
   Local `node scripts/invariants/run-all.mjs` → all seven hold.
2. **browser e2e** (both shards hit the 30-min job timeout; 9 tests failed, each burning 1–4 min plus a retry):
   - The detail-page redesign (`6bf52c7`) moved the roll ("Add members", obligations, "no period is open", "For <group>")
     behind a **"Manage members/attendees"** tab inside the people section (default view is now Payments / Who has paid);
     "Exports" and "Check-in" became tabs there; the reminder button is now "Send a reminder to everyone" in the Members
     section; Settings is a header toggle that hides the sections. Specs still used the old navigation.
     Fix: new `tests/e2e/helpers/collection-detail.ts` (`openRoll`, `openPeopleView`, `closeSettings`) used by
     audience, collections, collection-types, contributor, post-publish-reminders, references-and-exports specs.
   - **Date time-bomb:** `collection-creation.spec.ts` published an event starting `2026-11-20`, now in the past
     ("the deadline has already passed"). `2026-12-20` in collection-types would break next month. Fix:
     `futureEventStart()` (60 days ahead) for every published event start.

| Check | Result |
|---|---|
| Invariants (local) | 7/7 hold |
| `tsc --noEmit` over `tests/e2e` | clean |
| Local Playwright (clean worktree at HEAD + fixes, dev stack `:54321`, fake provider) | per-order limit + annual-dinner (date fixes) **pass**; other local failures were sign-in/wizard timeouts in tests that pass in CI (machine overloaded, 2–3 min/test) — **not a usable signal**; roll navigation **not yet verified in CI** |

**Result:** CI run 45017830147 on `88dc8f4` — all 7 jobs pass (invariants, both e2e shards, pgTAP, typecheck, scanning).

**Next:** PR #35 is green; review and merge it when ready (the 9 test files went out alone in `88dc8f4`; session 43 work stays
uncommitted). Product question left open: on a **draft** managed collection the people section opens on an empty
"Payments" view; showing "Manage members" first may be the better default.

**Paste-ready prompt:** "PR #35 is green on 88dc8f4. Review the diff against main and, if it looks right, merge it.
Do not include the uncommitted session 43 work."

### Session 43 — community experience, profile, KYC readiness, overview (nothing committed)

**Done.** Full write-up: [`docs/product/COMMUNITY-EXPERIENCE-PROFILE-KYC-OVERVIEW.md`](../product/COMMUNITY-EXPERIENCE-PROFILE-KYC-OVERVIEW.md)
(audit §1, design §2–8, decisions D-A…D-G §12, verification §10, sources §13, issues §14, readiness §15).
Migration `20261122120000_community_home_and_overview.sql`: six STABLE security-definer read functions + one index;
no table, policy or grant on a table changed. Web: `/communities` rebuilt, avatar menu, `/account` → "Your profile"
with personal verification steps, permission-filtered sidebar, new overview, `/c/[slug]/verification` (readiness
only — submitting is not open). Personal identity verification and community verification review are **designed
only**: no provider, no submission table, blocked on decisions D-A…D-G.

**Why.** The owner's brief "Community experience, personal profile, KYC & community overview redesign".

| Check | Result |
|---|---|
| Migration `20261122120000` on **itest** (single transaction + `schema_migrations` row; itest copy byte-identical) | APPLIED |
| Dev DB (`:54322`), staging, production | **NOT applied** |
| pgTAP 73 (new) | 39/39 — reconciles every figure against `v_collection_position` / `collection_financial_overview`; ledger untouched |
| Full pgTAP suite on itest **before** demo seed | 72 files pass, after adding `community_collection_figures` to the `03_money_invariants.sql` #4 allowlist (counts paid withdrawals; dated comment — **review it**) |
| Full pgTAP suite on itest **after** demo seed | `18` #28, `20` (setup error), `23` #33–35 fail: they assert an empty ledger and the seed added rows. Not a code fault |
| `tsc -b` · web vitest | clean · 290 tests (9 new) |
| Lint · invariants | only pre-existing (`MoneyPanel.tsx:422`, `VerifyForm.tsx:72`; `log-redaction.test.ts:28`) |
| Browser (`kolekto-web-itest`, port 3002) | home, menu, overview figures = seed, verification page, profile at 375 px, collector view, outsider → 404 |

**Next (needs the owner's OK):** (1) `npm run itest:reset -- --confirm-reset-kolekto-itest` to clear the demo data
(also rotates the itest role password and stack ID); (2) review the diff and the `03` allowlist entry; (3) apply
`20261122120000` to the dev DB; (4) commit separately from the session 39–42b payments change set on this branch.

**Paste-ready prompt:** "Reset the itest stack with `npm run itest:reset -- --confirm-reset-kolekto-itest`, re-run the
full pgTAP suite on itest and confirm all 73 files pass with 0 rows left behind. Then apply migration 20261122120000
to the local dev database (127.0.0.1:54322) only and smoke-test /communities and /c/[slug] on port 3000. No commit."

### Session 42b — provider-verification grace period for transfer reconciliation (nothing committed)

**Done.** A transfer absent from Paystack's list within 5 min of dispatch is `provider_verification_pending` (info),
never `missing_at_provider`; after 5 min Paystack is asked by reference (GET only) before any warning. The worker
re-runs reconciliation ~6 min after a run with pending items. Each run stores `provider_grace_seconds`. Details:
`withdrawal-otp-owner-approval-2026-11-19.md` §12.

**Why.** Session 42's start-up run flagged the just-paid `ktr_6a1c…` as missing (false positive).

| Check | Result |
|---|---|
| Migration `20261122100000` on **itest** (single transaction + `schema_migrations` row; itest migration copy updated, byte-identical) | APPLIED |
| pgTAP 72 (new) / 70 / full suite on itest | 21/21 · 92/92 · 71 files, 2,407 assertions, 0 failures; 0 rows left behind |
| Unit: payments 64 (19 new) · worker 825 (1 new) · adapters 240 · domain 269 · db 6 | all pass |
| `tsc -b` | clean |
| `npm run invariants` | only the known `one Paystack caller` hit at `packages/domain/test/log-redaction.test.ts:28` (session 39, unchanged) |
| Dev DB (`:54322`) | read-only check only: migration absent; existing open warnings (`ktr_bb67…` ×4, `ktr_4f40…`, `ktr_6a1c…`) untouched |
| Worker | `apps/worker/.env.local`: `PAYSTACK_SECRET_KEY` (`sk_test_`, copied from web, never printed) + `PAYSTACK_TRANSFERS_ENABLED=true`; backup of the file before the edit in the session scratchpad. Running worker (keyless, 09:32 bundle) **not** restarted; `dist` **not** rebuilt. No approved withdrawals waiting (withdrawals: 4 paid, 2 failed, 2 cancelled) |

**Next (needs the owner's OK):** apply `20261122100000` to the dev database → `npm run build --workspace apps/worker`
→ restart the worker (runbook `docs/runbooks/worker-paystack-test-key-local.md`). Building first without the
migration would make a run with a pending item fail to record (no money effect, but the report is lost).

**Paste-ready prompt:** "Apply migration 20261122100000 to the local dev database (127.0.0.1:54322) only, rebuild the
worker, restart it with the TEST key from apps/worker/.env.local using a clean environment, confirm
`enabled:true dispatch:true testMode:true` and a recorded reconciliation run with `provider_grace_seconds=300`. Do not
acknowledge existing warnings. No commit."

### Session 42 — result: TEST withdrawal `KWD-25ABD04865040369` PAID (nothing committed)

Owner said "Yes, send it". One dispatch run, then payouts off again.

| Step | Evidence (UTC, 2026-11-22) | Result |
|---|---|---|
| Worker bundle | `dist/index.js` was from 2026-11-20 11:47, older than session 39 sources; rebuilt with `npm run build` (esbuild). Old bundle kept in the session scratchpad | DONE |
| Clean start | Keyless worker PID 20000 stopped (identity checked; 0 open transfers). The shell inherited app variables (an empty `EMAIL_PROVIDER` would have overridden `mailpit`; `PAYSTACK_SECRET_KEY` empty), so the worker was started with them removed (`env -u …`), plus the `sk_test_` key (prefix-checked, never printed) and `PAYSTACK_TRANSFERS_ENABLED=true` in the process environment only. No env file edited | VERIFIED: `withdrawal_transfers_state enabled:true dispatch:true testMode:true` |
| Dispatch | `dispatch examined 1 initiated 1`; transfer `ktr_6a1c7ff6a7fb5c06d6d6fe9e`, initiate requested 08:34:26.871, Paystack `received` | VERIFIED |
| Approval callback | 08:34:30.827: `approve` / `authorised`, provider amount 130000, **signature valid**; audit `withdrawal.transfer_approved_by_kolekto` | VERIFIED |
| Provider outcome | `transfer.success` webhook → check `paid` 08:34:35; Paystack TEST verify: **success**, 130000 NGN, `TRF_ygwudrdiql5ochh9`, domain test, fee 0; dashboard list shows it first | VERIFIED |
| Withdrawal | `paid` 08:34:34.740, `payout_reference TRF_ygwudrdiql5ochh9`; exactly 1 transfer row; no release journal | VERIFIED |
| Ledger | hold `withdrawal_hold:01a20242…` (available debit / withdrawing credit 130000) and payout `payout:01a20242…` (withdrawing debit, organiser_payouts debit, withdrawn credit, provider_receivable credit, 130000 each). No fee journal (fee 0) | VERIFIED |
| Balances (collection `01a1c50c…`) | after: available 107,250,000 / withdrawing 0 / withdrawn 250,000 kobo (session 38 end: 107,380,000 / 0 / 120,000 → −/+ 130,000) | VERIFIED |
| Reconciliation | `platform_reconciliation()` 9/9 ok; ledger imbalances 0 | VERIFIED |
| Cleanup | Keyed worker stopped right after success; restarted keyless → `enabled:false reason no_paystack_key`, OTP delivery still on; 0 secret-shaped strings in both worker logs; 0 `PAYSTACK` lines in `apps/worker/.env.local` | VERIFIED |

**Transfer reconciliation run at start-up** (read-only report, nothing posted): 2 `info` `foreign_reference`
(the 19 Nov `kprobe_*` probes, known) and 2 `warning` `missing_at_provider`: `ktr_bb67…` (correct — Paystack never
created it; withdrawal `KWD-54DD…` failed and released in session 37) and `ktr_6a1c…` (**false positive**: the run
read Paystack's list seconds after this dispatch, before the new transfer appeared; Paystack verify confirms it).
All four left `open` for an operator to acknowledge with a reason — not resolved by hand. Follow-up (Low): skip
transfers initiated within the last few minutes in `missing_at_provider`.

**Next:** unchanged from session 41 (commit approval, lint/invariant/wrapper decisions, hosting, SR-05/SR-06). To
send a future approved TEST withdrawal, repeat this run; payouts stay off between runs by design.

### Session 42 — "approved withdrawal not showing on Paystack" (diagnosis, before the run)

**Finding.** `KWD-25ABD04865040369`, ₦1,300 (130,000 kobo), local dev: requested 07:56:51 UTC, member code verified
07:57:14, approved 08:08:21 by the designated second approver (`approved_as second_approver`), hold journal present,
not manual review. **No `withdrawal_transfers` row**, so it was never claimed or sent. Paystack TEST transfer list:
newest entry is still `ktr_4f40…` (20 Nov, session 38). Nothing is wrong with the withdrawal or Paystack.

**Cause.** The running worker (PID 20000, started 2026-11-20 15:17, `--env-file=.env.local`) has no Paystack key
and no `PAYSTACK_TRANSFERS_ENABLED`: session 38's cleanup left payouts off on purpose (`withdrawal_transfers_state
enabled:false reason no_paystack_key`). An approved withdrawal waits, funds held, until a worker with dispatch on runs.

**Preconditions checked (read only):** bank account verified, past cooling-off, recipient set, requester's own;
the only claimable withdrawal; 0 open transfers; ngrok up → `localhost:3000`, approval route 405 locally and via the
tunnel; key in `apps/web/.env.local` is `sk_test_`, no `sk_live_` in web/worker env files; Paystack TEST balance
NGN 66,962,637.80; TEST dashboard: transfer OTP off, test approval on with the ngrok URL, live approval off,
*On Reject* = Do Nothing. No setting changed.

**Next:** with the owner's yes — restart the worker once with the TEST key and `PAYSTACK_TRANSFERS_ENABLED=true`
passed in the process environment only (no env file edited), watch dispatch → approval callback (signature valid,
200) → `transfer.success` → `paid`, one payout journal, reconciliation 9/9; then restart it without the key.

### Session 41 — final security review, risk register, staging readiness (nothing committed)

**Done:**

| Task | Result | Where |
|---|---|---|
| 1 Risk register | 26 findings (1 Critical, 3 High, 12 Medium, 10 Low) with evidence labels (code / pgTAP / concurrency / unit / catalog / browser / Paystack TEST / LIVE read-only / unverified), staging and LIVE blocking flags | [`docs/security/risk-register-2026-11-20.md`](../security/risk-register-2026-11-20.md) |
| 2 Staging readiness | 16-item matrix; local READY, itest READY, staging NOT READY (infrastructure + process, no known code defect), LIVE NOT READY | [`staging-readiness-2026-11-20.md`](staging-readiness-2026-11-20.md) §1–2, §6 checklist |
| 3 pgTAP 32 #5 | Counted the itest harness's own `kolekto_itest_worker` policies. Test-only fix: skip a policy only if its sole role is `kolekto_itest_worker` **and** it has the harness name prefix. Negative probe (`TO public`, harness name `TO authenticated`) still fails #5. **Full suite on itest: 70/70 files, 2,386/2,386.** Worker policies untouched (10) | `supabase/tests/32_notification_delivery_access.sql`; readiness §3 |
| 4 Lint `MoneyPanel.tsx:422` | `react-hooks/set-state-in-effect` false positive: `refresh` sets state only after `await`. Same pattern already disabled with a comment in `NotificationsPageClient.tsx:95`. **Fix proposed, not applied** | readiness §4 |
| 5 `itest:reset` gap | Root cause: `up` refuses stale copy + existing volume; `reset` refuses a stopped database. Proposed: `reset` starts a stopped stack first (no volume operation). **Not applied.** Safe recovery + volume-deletion guards documented | readiness §5 |
| 6 Docs | ADR 0016 amended; withdrawal doc §11 (current OTP/approval policy, second-approver instructions); financial decisions §23 (status note, no new decision); itest README; banners on the two stale staging docs; `.env.example` gains the two payout switches (unset) | — |

**Top blockers.** Staging: commit + CI (owner approval), hosting platform + deploy job, staging unpause + migration
history + backup, secret store, hosted Auth/email, public URL for the Paystack TEST webhook and approval URL (and the
owner's choice: one Paystack TEST account cannot call both local ngrok and staging). LIVE, in addition: **O-1 legal
custody of third-party funds (separate blocker)**, LIVE Paystack has no transfer OTP and no LIVE approval URL,
no monitoring/alerting, key mode not bound to `KOLEKTO_ENV`, unsigned approval requests accepted, inbound 12 s
stop-gap, payout on the privileged connection, second-approver designation controls, account-change alerts,
manual review/O-3, operator tooling, MFA, hosted logging, provider idempotency and LIVE funding.

**Not done / not verified:** Playwright E2E (no withdrawal spec exists); unit suites not re-run this session (only
docs, `.env.example` and one pgTAP file changed); no staging, LIVE or production access of any kind.
**Found:** `node scripts/invariants/run-all.mjs` fails `one-paystack-caller` on
`packages/domain/test/log-redaction.test.ts:28` (session 39 fixture key `PAYSTACK_SECRET_KEY`, not a real call) —
CI would fail; fix proposed in readiness §2 item 13, not applied.

**Next:** owner decisions — (1) approve committing sessions 27–41 and opening a PR; (2) approve or decline the lint
fix (readiness §4) and the wrapper change (§5); (3) hosting platform; (4) Paystack TEST account for staging. Then
the small LIVE-hardening fixes in priority order: SR-05 key/env binding, SR-06 require signed approval requests,
SR-07 signature before the inbound hold, SR-09 designation waiting period + notices, SR-10 account-change emails.

**Paste-ready prompt for the next session:**

> Session 42. Read the "Latest report" in docs/phase-4/payment-integration-status-2026-11-12.md, then
> docs/security/risk-register-2026-11-20.md and docs/phase-4/staging-readiness-2026-11-20.md. Decisions: [commit
> yes/no], [lint fix §4 yes/no], [wrapper change §5 yes/no], [hosting platform], [Paystack TEST account for
> staging]. If commit is approved: group the work into reviewable commits (migrations, adapters/payments, worker,
> web, tests, docs), scan the diff for secrets, open a PR, and get CI green including E2E. Then implement SR-05 and
> SR-06 as small, tested changes (pgTAP + unit), proposing each diff first. Same strict rules: no LIVE transfers or
> settings, no production or staging database access without explicit approval, no reset, no push or deploy
> without my approval.

### Session 40 — approved itest rebuild + full verification (nothing committed)

**Done:** cold backup of `supabase_db_kolekto-itest` (`itest-backups/supabase_db_kolekto-itest-2026-11-20.tgz`, 25,721,067 bytes, SHA-256 `fa457812…f09f7eaa`, verified) → old `.env.itest` moved beside it → volume removed → `itest:up` (149/149 byte-identical, history = source) → `itest:worker-role`, `itest:net-lockdown`, `itest:status` all pass. New role password generated and never shown; host-port login: new accepted, old and wrong refused (28P01); no password in any tracked or untracked file.

**Results:** pgTAP 69/70 files, 2,385/2,386 — only 32 #5 (known: the itest worker role's own policies). 57/62/65 first failed on a date-dependent fixture (pin `now() - 3 days` lost to the 2026-11-17 23:00 UTC verified-charge schedule); fixed in the three test files only, proven first with temporary copies. tsc 0/0; web 281, worker 824, domain 269, payments 45, adapters 240; concurrency 76/76 ×2 on an itest clone. Browser on an itest-only web server: designate → replace → remove works; audit `designated` / `replaced` / `ended` rows; history kept. Full detail: [`session-40-itest-rebuild-report-2026-11-20.md`](session-40-itest-rebuild-report-2026-11-20.md).

**Why:** the stale itest (146 of 149 migrations) could not run the suite; dev data hid real results (18 and 63 pass on a clean database).

**Next:** done in session 41 (above).

**Paste-ready prompt used for session 41 (kept for history):**

> Session 41. Read the "Latest report" in docs/phase-4/payment-integration-status-2026-11-12.md and docs/phase-4/session-40-itest-rebuild-report-2026-11-20.md. Finish the Session 39 brief: Task 6 security and financial-controls risk register (finding, severity, evidence, recommended action, blocks staging/LIVE; record that LIVE Paystack transfer OTP/approval settings are off and are not to be changed; legal custody question as a separate launch blocker), Task 7 staging-readiness assessment (READY / NEEDS ATTENTION / BLOCKED / NOT VERIFIED), and the documentation updates. Same strict rules: no LIVE transfers or settings, no production or dev database changes, no reset, no commit, push or deploy without my approval.

### Session 39 — withdrawal hardening (nothing committed)

**Done (why):**

| Task | What | Evidence |
|---|---|---|
| 1 OTP logging | Leak source: Next.js 16 dev-only Server Function argument logging (`logging.serverFunctions`, gated on `NODE_ENV === 'development'`). Turned off in `apps/web/next.config.ts`; new structured redaction (`packages/domain/src/log-redaction.ts`, `apps/web/lib/server-log.ts`); OTP actions log `withdrawal_otp_verify` / `withdrawal_otp_resend` with ids and outcomes only | domain 10 tests + `otp-logging.test.ts` 15 cases pass. Live: fresh ₦100 request `KWD-A0F63A21DBD22316`, wrong code then right code → dev log shows two `withdrawal_otp_verify` lines (`incorrect`, `verified`); neither code nor any part of the stored hash in the log. Request then cancelled by the requester: hold + release journals only |
| 2 Approver UI | Settings → Team → "Withdrawal second approver" (owner only): current approver, eligibility, designate / replace / remove with confirmation, history (who, when). Migration `20261120140000_withdrawal_approver_management.sql` (local dev only): atomic audited replace, owner-only candidate/history functions, suspended/closed accounts lose approval authority (`withdrawal_decider_basis`) | pgTAP 71 54/54; 69/70/64/58 pass; `approver-view.test.ts` 6 pass. Live: panel renders for the owner, Remove dialog opened and cancelled, no horizontal scroll at 375 px |
| 2 fix | Officers list on Settings was always empty: `officer_terms` has two FKs to `users`, so `users(full_name)` failed with PGRST201. Now `users!officer_terms_user_id_fkey(full_name)` | Live: officers and approver panel show; web tsc 0; `app/c` vitest 150/150 |
| 3 Concurrency script | `scripts/verify/withdrawal-concurrency.mjs` rewritten: 10 scenarios, own fixtures, run-scoped cleanup, refuses unless DB is `kolekto_scratch*`, local and quiescent | 76/76 twice on a scratch clone; refused `postgres` |
| 4 Wording | "community owner approves" removed from UI, email and comments | worker/web tests updated and pass |

**Stopped:** Task 5 — see [`session-39-itest-pre-reset-report-2026-11-20.md`](session-39-itest-pre-reset-report-2026-11-20.md). `itest:reset` cannot run (stack stopped; `up` refuses because the migration copy is 146 vs 149 files and the volume exists). Proposed: cold backup → move `.env.itest` aside → `docker volume rm supabase_db_kolekto-itest` → `itest:up` → `itest:worker-role` + `itest:net-lockdown`. Needs the owner's explicit yes. Disclosure: the local itest role password was printed in the session transcript once; the rebuild rotates it.

**Next:** superseded by session 40 above (rebuild approved and done).

### Session 38 — end-to-end TEST withdrawal `KWD-F78DB08FF0E40945`: PASS

| Step | Evidence (UTC, 2026-11-20) | Result |
|---|---|---|
| Preflight | Old `KWD-54DD…` failed, 1 release journal, no payout; balances available 107,390,000 / withdrawing 0 / withdrawn 110,000 kobo; reconciliation 9/9; Paystack TEST On Reject **Do Nothing** (after reload), test approval URL = ngrok route, TEST transfer OTP off; recipient not in `is_blacklisted=true` (0 results); only `sk_test` keys, no live flag; 0 open transfers locally and at Paystack; 0 claimable withdrawals; web dev server restarted (it was down: ngrok 502) with `kolekto-web-clean-env`, route GET → 405 | VERIFIED |
| Request | Owner (app, email-code sign-in) requested ₦100 to OPay ••••4796 (verified, name-matched account `01a1f342…`, `RCP_mlpn6hon3jbfoic`). Withdrawal id `01a1f94d-f434-75ca-9863-8d1466f3e711`, 14:13:17.929, hold journal `ebc77be2…` | VERIFIED |
| Member code | Worker (no Paystack key) delivered Mailpit message `6R9VZo9h…` 14:13:46 from noreply@kolekto.test; code entered in the app → `member_otp_verified_at` 14:14:07.893, challenge `01a1f94d-f4eb…`, audit `withdrawal.member_verified` | VERIFIED |
| Self-approval refused | Owner UI shows only "Cancel request". Rolled-back probe with the owner's JWT: `can_decide=false`; `app.decide_withdrawal(…,'approve')` → `42501 FORBIDDEN: nobody approves or rejects their own withdrawal`; approver `can_decide=true` | VERIFIED |
| Independent approval | Designated approver `approver.e2e@kolekto.test` (`1b431e55…`, admin) approved in the app 14:16:07.194; `approved_as second_approver`, not self, `owner_self_approved=false`; audit `withdrawal.approve` `approval_basis: second_approver` | VERIFIED |
| Dispatch | Worker with TEST key (environment only) + `PAYSTACK_TRANSFERS_ENABLED=true`: `dispatch examined 1 initiated 1`. Transfer `ktr_4f407d1b9c82e8dad677be72`, initiate requested 14:16:59.178, Paystack `received` 14:16:59.750. Worker stopped immediately after the callback | VERIFIED |
| Approval callback | ngrok: POST `/api/webhooks/paystack/transfer-approval` 14:17:00, UA `Needle/3.5.0`, `X-Paystack-Signature` present, **200**, 1457 ms end to end (route 644 ms). Body: event `transferrequest.approval-required`, domain test, endpoint `/transfer`, `details.body` ref `ktr_4f40…` / amount "10000" / NGN / `RCP_mlpn…`, exactly 1 `transfers[]` entry with the same ref / 10000 / NGN / `RCP_mlpn…` / `TRF_0br21xdy0py7d7iy` / status received. Kolekto log: 14:17:01.417 `approve` `authorised`, signature **valid**, linked to the transfer; `provider_approved_at` set, `provider_approval_count 1`; audit `withdrawal.transfer_approved_by_kolekto` | VERIFIED |
| Provider outcome | Paystack TEST verify: **success**, `TRF_0br21xdy0py7d7iy`, 10000 NGN, `RCP_mlpn…`, transferred 14:17:03, fee 0. Exactly 1 Paystack transfer with this reference | VERIFIED |
| Settlement | `transfer.success` webhook (POST `/api/webhooks/paystack` 200) → check #2 source webhook `paid` 14:17:07; withdrawal **paid** 14:17:06.541, `payout_reference TRF_0br21xdy0py7d7iy`; audit `withdrawal.paid` | VERIFIED |
| Ledger | Journals for the withdrawal: hold `ebc77be2…` and payout `9b5c1af4-c05f-4795-8ea2-19de71292d55` (`payout:01a1f94d…`: withdrawing debit 10000 / withdrawn credit 10000 / organiser_payouts debit 10000 / provider_receivable credit 10000). No release, no reversal, no fee journal (fee 0). 1 transfer row for the withdrawal | VERIFIED |
| Balances | Before request: available 107,390,000 / withdrawing 0 / withdrawn 110,000. After hold: 107,380,000 / 10,000 / 110,000. After payout: **107,380,000 / 0 / 120,000** | VERIFIED |
| Reconciliation | `app.platform_reconciliation()` 9/9; ledger imbalances 0 | VERIFIED |
| Cleanup | Worker restarted with no Paystack credentials: `withdrawal_transfers_state enabled:false reason no_paystack_key`; `apps/worker/.env.local` has 0 Paystack lines; no `sk_` string in any worker log; LIVE settings and keys untouched (live approval off, no live key or `PAYSTACK_LIVE_TRANSFERS_APPROVED`). Later that no-key worker exited cleanly (exit 0, last log 2026-11-22 08:32 UTC, no error, no `sk_` in log); no worker process is running now | VERIFIED |

Still open: owner UI to designate a second approver; Next dev log prints the member's OTP from server-action arguments (seen again this run; production logging not reviewed); `scripts/verify/withdrawal-concurrency.mjs` outdated; full pgTAP on a clean itest (needs reset approval); stale UI copy "community owner approves"; LIVE "Confirm transfers before sending" off (owner's decision).


### Session 37 — Phases 1–4 done; Phase 5 (new ₦100 TEST withdrawal) waits for the owner's approval

| Phase | Evidence | Result |
|---|---|---|
| 1–2 On Reject | Owner changed it in the dashboard (Test view, Settings → Preferences → Transfer Approval → On Reject) and saved. After a full reload: **Do Nothing**. Switched the dashboard *view* to Live and reloaded: also **Do Nothing** → one shared setting for TEST and LIVE. Other transfer boxes unchanged (live approval off, test approval on, "Confirm transfers before sending" off). View returned to Test. Claude changed no setting. | VERIFIED |
| 3 Recipient | Dashboard Transfers → Recipients has a filter *All / Only Blacklisted / Exclude Blacklisted*: "Only Blacklisted" → "No recipients". TEST API `GET /transferrecipient?is_blacklisted=true` → 0, `=false` → 8 including `RCP_mlpn6hon3jbfoic` (filter honoured). | VERIFIED (final proof is a transfer Paystack accepts) |
| 4 Recovery | Worker started 13:55 UTC with the TEST key passed through the environment only (no env file edited), `PAYSTACK_TRANSFERS_ENABLED` unset → `withdrawal_transfers_state enabled:true dispatch:false testMode:true`; 0 dispatch runs. Checks on `ktr_bb677138b19c111d2360fc81`: #3 not_found 13:55:27, #4 not_found 14:05:43 (count 3) → `release_failed` (`released_never_sent`). Worker stopped. | VERIFIED |
| Withdrawal | `failed` 14:05:43, reason "Paystack refused the transfer and has no record of it after repeated checks…"; `release_journal_id cd7d6426…`; payout and reversal journal null; `paid_at` null. Audit `withdrawal.failed` (system). | VERIFIED |
| Ledger | Exactly two journals for the withdrawal: hold `088323bc…` (available debit 10000 / withdrawing credit 10000) and release `cd7d6426…` 14:05:43 (withdrawing debit 10000 / available credit 10000, key `withdrawal_release:01a1f8cc…`, actor system). No payout journal. | VERIFIED |
| Balances (collection `open-test`) | Before: available 107,380,000, withdrawing 10,000, withdrawn 110,000 kobo. After: available **107,390,000** (= `available_before_kobo` at request), withdrawing **0**, withdrawn 110,000 (unchanged). | VERIFIED |
| Reconciliation | `app.platform_reconciliation()` 9/9 ok; `v_ledger_imbalances` 0 | VERIFIED |
| Provider | TEST verify `ktr_bb67…` → 404 "Transfer not found"; TEST transfer list still 5, latest `ktr_5def…` 10:45 — nothing new was created | VERIFIED |

State after Phase 4: no open transfers (2 success, 2 failed); worker stopped; `apps/worker/.env.local` has no Paystack lines; dispatch off.


### Session 36 — preflight result: STOPPED, nothing dispatched

| Check | Evidence | Result |
|---|---|---|
| Withdrawal `KWD-54DD01335BA5AB4D` | `processing`, ₦100, `approved_as second_approver` by admin `1b431e55…` (not the requester), member code verified 11:52:22, `hold_journal_id 088323bc…` only; no payout / release / reversal journal; one ledger journal (`collection_available` debit 10000, `collection_withdrawing` credit 10000). Audit: designated 11:50:04 → request 11:52:03 → member_verified 11:52:22 → approve (basis second_approver) 11:54:47 → processing 11:55:25 | VERIFIED |
| Transfer `ktr_bb677138b19c111d2360fc81` | `unknown`, `refused_at` 11:55:27, `refusal_code unknown` ("Recipient is blacklisted"), `not_found_count 1`, no transfer code, `provider_approved_at` null, 0 approval callbacks | VERIFIED |
| Paystack never created it | TEST `GET /transfer/verify/ktr_bb67…` → 404 "Transfer not found"; not in the last 5 TEST transfers (latest is `ktr_5def…` rejected) | VERIFIED |
| Safe retry of the same withdrawal | **Not permitted by the state machine.** `app.record_withdrawal_transfer_check` allows a re-send only when the refusal code is null or transient (`insufficient_balance`, `http_429`); this one is `unknown`. Its designed path is `app.transfer_release_eligible`: refused, never approved, NOT FOUND ≥ 3 (policy `refused_release_min_not_found`) and ≥ 1800 s since refusal → automatic release + withdrawal failed | VERIFIED (code + live policy row) |
| Recipient usable | TEST `GET /transferrecipient/RCP_mlpn…` → `active: true`, domain test; the API has no blacklist field, so un-blacklisting cannot be confirmed without a transfer attempt | UNCERTAIN |
| Worker credentials | Only `sk_test` keys in the three `.env.local` files (no `sk_live`/`pk_live` anywhere); worker env currently has no Paystack key (transfers off) | VERIFIED |
| Live dispatch disabled | A live key also needs `PAYSTACK_LIVE_TRANSFERS_APPROVED=true` (`packages/adapters/src/paystack-transfer-provider.ts:373`); not set in any env file; dashboard "Confirm transfers in live mode" unticked | VERIFIED |
| On Reject = Do Nothing | Paystack dashboard (Test view) → Settings → Preferences, read after a full reload: **On Reject = Blacklist Recipient** (options: Blacklist Recipient / Do Nothing) | **FAILED** — contradicts the owner's note; not changed by Claude |

Recovery procedure proposed (needs the owner's go-ahead; nothing done): (1) owner sets *On Reject → Do Nothing* and **saves** (one setting for test and live), and confirms the recipient un-blacklist; (2) run the worker with the TEST key and `PAYSTACK_TRANSFERS_ENABLED` unset, so the check stage only verifies `ktr_bb67…` by reference — two more NOT FOUND checks make it release-eligible and the database releases the hold once and fails the withdrawal (audited, automatic, no manual release); (3) verify release journal once, reconciliation 9/9; (4) new ₦100 withdrawal (member code, designated approver); (5) enable TEST dispatch for one run, observe the approval callback, success, payout once; disable again.


### Where the work stands

Branch **`feat/payment-receipts-alarms`**, sessions 27–35 **uncommitted**, not pushed. Local only, Paystack TEST only. Staging paused and untouched; legacy production not read or written; no LIVE setting, record or transfer touched; no Paystack dashboard setting changed by Claude. Database not reset; no Docker volume removed.

**The end-to-end TEST payout is BLOCKED, not done.** Paystack refused the new transfer with *"Recipient is blacklisted"*: the 10:45 rejection of `ktr_5def…` (session 34, old parser) met *On Reject = Blacklist Recipient*, and Paystack blacklisted the member's recipient `RCP_mlpn…`. Kolekto stayed safe (below). Needs the owner in the Paystack TEST dashboard.

### Done this session

| # | Item | Class |
|---|---|---|
| 1 | Environment preserved (no reset, no commit, files kept) | VERIFIED |
| 2 | `parseTransferApprovalRequest` rewritten for Paystack's real body: `data.details.body` and exactly one `data.transfers[]` entry must agree on reference / amount / currency / recipient; `TRF_` code and status `received` required; result is `{ok, request}` or `{ok:false, rejection: payload_*, reference}`. No invented fields, no "first entry" shortcut. | FIXED AND VERIFIED (unit; not yet by a real approving callback) |
| 3 | `app.decide_transfer_approval` now 7 args (+ currency, transfer code, parser refusal). New reasons `payload_*`, `already_paid`, `currency_mismatch`, `transfer_code_mismatch`, `self_approved`, `approver_not_authorised`. Route answers 200 only for parse ok **and** approve. | FIXED AND VERIFIED (pgTAP 70, payments unit) |
| 4 | Redacted fixture `packages/adapters/test/fixtures/paystack-transfer-approval-request.redacted.json` from the real capture (leak check passed); regression + 11 valid/invalid parser tests; signature valid / tampered tests | VERIFIED |
| 5 | On Reject recommendation → **Do Nothing** (owner decision, not changed). Now proven necessary: see blocker. | RECOMMENDATION |
| 6 | `KOLEKTO_WITHDRAWAL_OTP_SECRET` rotated in the three git-ignored `.env.local` files (64 chars, identical, never printed); OTP sent and verified with the new key; secret absent from worker logs, dev-server log and tracked files | FIXED AND VERIFIED |
| 7 | Nobody approves their own withdrawal; an owner's request needs an owner-designated admin/owner (`community_withdrawal_approvers`, `app.set_withdrawal_approver`, `approved_as`), treasurer never enough, audited, time-bounded. Migration `20261120100000` (applied locally with psql; rollback note in its header) | FIXED AND VERIFIED (pgTAP 69 102/102, 64 16/16, 70 92/92; app flow in browser) |
| 8 | TEST worker prepared from backup, started with TEST key, then cleaned: TEMPORARY lines removed (file equals the pre-test backup), worker restart shows `withdrawal_transfers_state enabled:false reason no_paystack_key` | VERIFIED |
| 9 | Real TEST journey: new ₦100 `KWD-54DD01335BA5AB4D` → OTP in Mailpit → verified → approved in the app by the designated approver (not the owner) → worker dispatch 11:55:26 UTC → **Paystack refused: Recipient is blacklisted** → no approval callback | BLOCKED |
| 10 | Failure safety on that refusal: logged `initiate_refused`, transfer `unknown`, verify by reference `not_found`, hold kept, no release, no payout, `platform_reconciliation()` 9/9; worker stopped before any re-send | VERIFIED |

Tests: adapters 240/240, payments 45/45, worker 824/824, web vitest 260/260, root `tsc --build` 0. pgTAP on the dev DB: 69, 70, 64 all pass; 63 78/80 and 18 one failure — environmental only (dev data: 18 awaiting-provider captures, non-empty ledger). Other files that fail on dev data (07, 14, 20, 23, 34, 38, 40, 44, 51, 57, 62, 65) were not caused by this change; a clean itest run was not done (itest down; `itest:reset` needs approval).

### Open findings

- **Withdrawal `KWD-54DD01335BA5AB4D` is `processing` with ₦100 held**, transfer `ktr_bb677138b19c111d2360fc81` `unknown` (not_found 1). Do not release by hand. After the recipient is un-blacklisted, the next worker run re-checks it under the existing policy.
- **Next dev server logs server-action arguments**, so a member's 6-digit OTP (already used) appears in the local dev log (`verifyWithdrawalOtpAction … {"code":"…"}`). Dev mode only as far as seen; production logging not checked. Not changed.
- No owner UI to designate a second approver (SQL only) — blocks owner self-withdrawals in the app. Copy still says "community owner approves". No db-client wrapper for set/list approvers.
- `scripts/verify/withdrawal-concurrency.mjs` still uses owner self-approval and the 4-arg `decide_transfer_approval`; will fail until updated. Not run.
- Local `supabase_migrations` history is behind the applied schema (`migration up` fails at `20261118100100`); new migrations were applied with psql.

### Next (in order)

1. **Owner (Paystack TEST dashboard):** un-blacklist recipient `RCP_mlpn…` (Transfers → Recipients) and set *On Reject* → **Do Nothing**. Claude must not do this.
2. Re-add the TEST lines to `apps/worker/.env.local` (scratchpad backup `worker.env.local.session34.bak`), start the worker from a clean shell (`unset EMAIL_PROVIDER PAYSTACK_SECRET_KEY …`), let it re-check / re-send `ktr_bb67…`; confirm callback (signature valid, parse ok, 200, latency), Paystack success, payout journal once, no release, reconciliation 9/9. Remove the lines again.
3. Owner UI for second-approver designation; update copy; db-client wrappers.
4. Update `scripts/verify/withdrawal-concurrency.mjs`; full pgTAP on itest.
5. Owner (LIVE): check the ₦510 in the legacy admin (unchanged from session 34).

### Paste-ready prompt for the next session

```
Continue on branch feat/payment-receipts-alarms (uncommitted work: preserve everything, no commit/push).
Read docs/phase-4/payment-integration-status-2026-11-12.md ("Latest report", session 35).
Local only, Paystack TEST only. No staging, no legacy production, no Live mode, no dashboard changes by Claude.
Precondition (owner): recipient RCP_mlpn… un-blacklisted in the Paystack TEST dashboard and On Reject = Do Nothing.
Then re-add the TEST worker lines from the scratchpad backup, start the worker from a clean shell, and let it
re-check/re-send ktr_bb677138b19c111d2360fc81 (withdrawal KWD-54DD01335BA5AB4D, approved by the designated
second approver). Verify: Paystack approval callback (signature valid, parse ok, 200, latency), transfer success,
payout journal once, no release, platform_reconciliation() 9/9. If Paystack answers anything unexpected, stop and
investigate; do not retry repeatedly. Remove the worker TEST lines afterwards.
```

---

## Session 34 report (archived 2026-11-20 — kept for history)

**Last updated:** 2026-11-20, session 34 (authenticated Paystack dashboard audit, LIVE ₦510, first real Paystack approval callback)

### Where the work stands

Branch **`feat/payment-receipts-alarms`**, sessions 27–34 **uncommitted**, not pushed. Staging paused and untouched. Legacy production not read or written. No Paystack dashboard setting changed by Claude (only the dashboard *view* was switched Test → Live → Test). No LIVE transfer, refund or record change. No code changed this session.

**Update after session 34 (same day, parallel session) — Next step 1 done: approval parser fixed.** `parseTransferApprovalRequest` (`packages/adapters/src/transfer-provider.ts`) now reads Paystack's real `transferrequest.approval-required` body: exactly one `data.transfers` entry (array or index-keyed object; zero or several → unreadable → 400), its `reference`, `amount` and `recipient.recipientCode` (`recipient_code` also accepted). `data.details.body`, when present, is cross-checked: a different reference → unreadable (400); a different amount or recipient → passed as null, which `app.decide_transfer_approval` rejects as `amount_mismatch` / `recipient_mismatch` while logging the reference. Older shapes (top level / `data.reference`) unchanged. Evidence: the captured 10:45:09 body replayed through the parser → `ktr_5def794c9e69a7d82b68c9aa`, 10000 kobo, RCP code, not inbound; replayed to the running local route (no signature header) → linked to the transfer, 400 `transfer_already_final` (correct: that transfer is failed) — this replay added one row to the local approval log. Tests: adapters 240/240 (+7 for the real shape, synthetic values; the real capture is not committed because it holds personal data), payments 43/43, web webhook routes 37/37, web `tsc` 0, worker 824/824, `tsc --build` 0. pgTAP not run (no SQL changed). **Approve → 200 → success not yet seen with a real Paystack request** (needs the new ₦100 run in step 3).

Also fixed earlier the same day (session 33): the worker's transfer reconciliation failed every run (`INVALID_DISCREPANCIES: an array is required`) because `packages/db/src/withdrawal-controls.ts` passed jsonb with a bare `::jsonb` cast; now `::text::jsonb`. Verified: run recorded (provider_mode test, 4 vs 2, 2 info `foreign_reference` = the 2026-11-19 `kprobe_*` probes).

**Mode trap found:** the Paystack dashboard shows a red "Test" label with a grey switch when it is in **TEST**, and a green switch with "Live" when in LIVE. The first read of Preferences was TEST; confirmed by the transfers list ("TEST TRANSFER" badges) and by the "Switched integration — live state" toast. All LIVE claims below were re-read after a full page reload in LIVE.

### A. LIVE incident (read-only)

| Claim | Class |
|---|---|
| Paystack LIVE transaction 6781876817: NGN 510.00, **Success**, ref `kolekto-1795164753146-401579`, Bank Transfer, fee NGN 5.10, paid 2026-11-20 08:54 UTC (09:54 Lagos), message "Approved", metadata collection "100L NACOS COURSE REGISTRATION", payer bank Kuda (account masked). Refunds: none. Disputes: none. | VERIFIED (dashboard, LIVE) |
| `charge.success` webhook delivered | OWNER-REPORTED (this dashboard version shows no webhook log on the transaction page) |
| LIVE *Inbound Transfer Approvals → Receive Approval Requests*: **unchecked** (off). The Webhook URL field still holds `https://bonnet-ruse-unsettled.ngrok-free.dev/api/webhooks/paystack/transfer-approval` but is greyed out (inactive while the box is off). | VERIFIED (LIVE, after reload) |
| The stored inbound URL is Kolekto's **outgoing** approval route (wrong feature). | VERIFIED |
| LIVE outgoing *Transfer Approval*: "Confirm transfers in live mode" **off**, live URL empty. "Confirm transfers in test mode" on with the ngrok URL. On Reject: **Blacklist Recipient** (one setting for both modes). | VERIFIED |
| LIVE transfer OTP ("Confirm transfers before sending"): **off**. With live approval also off, a LIVE API transfer needs neither OTP nor approval — anyone holding the live secret key can move money. Owner's decision; flagged. | VERIFIED (security observation) |
| LIVE webhook URL `https://api.kolekto.com.ng/api/payments/webhook` (legacy production app); TEST webhook = ngrok. | VERIFIED |
| When the inbound box was turned off | UNKNOWN (no LIVE audit-log entry for preferences) |
| Whether the ₦510 became a contribution in Kolekto LIVE | **BLOCKED** — lives in legacy production, which the owner rule forbids reading. Owner to check the legacy admin by the reference. If missing: record a discrepancy, use the audited recovery process, never create by hand. |
| Future inbound risk: none while the box stays off (Paystack sends no inbound requests). Residual: if anyone ticks the box, requests go to the ngrok laptop URL. | INFERRED |

Recommended LIVE action (owner): leave *Receive Approval Requests* **off**. Do not tick it just to clear the URL field (ticking + saving would re-activate inbound approvals). If the URL must be cleared, ask Paystack support.

### B. TEST withdrawal readiness

| Item | Evidence | Class |
|---|---|---|
| Previous transfer `ktr_c19673339a4837e86e3f7ad5` (KWD-A627) | Paystack TEST: **Success**, timeline initiated 10:13 → awaiting OTP 10:13 → successful 10:20 UTC (OTP finalized in dashboard). Kolekto: transfer `success` via `transfer.success` webhook 10:20:52, withdrawal `paid`, payout journal once (4 entries, balanced), no release; `provider_approval_count 0` (approval URL never called). | VERIFIED |
| TEST outgoing Transfer Approval | "Confirm transfers in test mode" on; URL = ngrok `/api/webhooks/paystack/transfer-approval`; reachable (GET 405 in 0.6 s). | VERIFIED |
| TEST business OTP | Dashboard box off, **and proven**: new transfer went `received` → approval request, no `otp` step. | VERIFIED |
| Fresh withdrawal `KWD-0FF76ADC1F9F5EA3` ₦100 | requested 10:43:20 UTC; hold journal (2 entries) | VERIFIED |
| OTP delivery | Mailpit `4ic7Un2Ry2p9dg9hth0R2j` 10:43:22 from noreply@kolekto.test, subject with the reference | VERIFIED |
| Member verified | 10:43:54 | VERIFIED |
| Owner approval | 10:44:45, self-approval (owner is requester) | VERIFIED |
| Worker dispatch | `ktr_5def794c9e69a7d82b68c9aa`, Paystack `received`, 10:45:10 | VERIFIED |
| **Real Paystack approval callback** | 10:45:09 UTC, UA `Needle/3.5.0`, `X-Paystack-Signature` **valid**. Kolekto answered **400 `unknown_reference`** in 179 ms. | VERIFIED — **BUG** |
| Cause | Real body is `{event:"transferrequest.approval-required", data:{integration, domain:"test", details:{body:{source, amount:"10000" (string), recipient:"RCP_…", reference:"ktr_…", reason, currency}, endpoint:"/transfer", headers…}, transfers:[{reference, amount:10000, transfer_code, status:"received", recipient:{recipientCode, …}}]}}`. `parseTransferApprovalRequest` (`packages/adapters/src/transfer-provider.ts:188`) reads only top-level or `data.reference`, so reference = empty. | VERIFIED |
| Result | Paystack TEST: **Rejected** (initiated → request received → rejected). Kolekto: transfer `failed`, withdrawal `failed` 10:45:11, release journal once (2 entries), no payout. TEST recipient still `active: true` (API has no blacklist flag). | VERIFIED |
| `app.platform_reconciliation()` | 9/9 ok after both outcomes | VERIFIED |
| Full journey (approve → success) | not reached because of the parser bug | BLOCKED |
| Worker cleanup | `PAYSTACK_SECRET_KEY` + `PAYSTACK_TRANSFERS_ENABLED` removed from `apps/worker/.env.local` (backup in session scratchpad `worker.env.local.session34.bak`); old worker (PID 28692) stopped; restarted in a terminal tab: `withdrawal_transfers_state enabled:false reason no_paystack_key`, OTP delivery enabled | FIXED AND VERIFIED |

Route audit (inbound stop-gap, `route.ts:63`): classifies by `session_id` + payer/receiver account and no reference → the real outgoing body (no `session_id`) is never treated as inbound; inbound branch writes nothing, runs before any DB access (unaffected by DB outage), only a fixed log line; separate route from `/api/webhooks/paystack`; `setTimeout` does not block the event loop. Cost: each inbound-shaped POST holds a connection 12 s with no auth before the hold. Now unnecessary (inbound off in both modes) but harmless; remove only after deciding what an inbound request should get.

Other risks: *On Reject = Blacklist Recipient* means any Kolekto fail-closed 400 (DB down, parser bug) asks Paystack to blacklist the member's own bank recipient. Recommend **Do Nothing** (needs owner approval; it is one setting for both modes). During this session an 8-character prefix of the local `KOLEKTO_WITHDRAWAL_OTP_SECRET` was printed in a tool output (local-only key); rotate it if wanted.

### Next (in order)

1. ~~Fix `parseTransferApprovalRequest` for the real shape.~~ Done (see the update at the top of this report).
2. Owner: decide *On Reject* → Do Nothing.
3. Re-add the TEST lines to `apps/worker/.env.local` (from the backup), restart worker from a clean terminal, run one new ₦100 withdrawal, confirm approve → success → payout once → reconciliation 9/9. Then remove the lines again.
4. Owner (LIVE): check the ₦510 in the legacy admin.
5. Full pgTAP on itest; concurrency script.

### Paste-ready prompt for the next session

```
Continue on branch feat/payment-receipts-alarms (uncommitted work: preserve everything, no commit/push).
Read docs/phase-4/payment-integration-status-2026-11-12.md ("Latest report", session 34).
Local only. Paystack TEST only. Do not touch staging, legacy production or Live mode.
The approval parser already reads Paystack's real body (fixed after session 34; adapters 240/240).
Make sure the dev server serving the ngrok URL runs the current code (restart with the
kolekto-web-clean-env launch config, then warm the route). Then, with owner OK, one new ₦100 TEST withdrawal
end to end (worker TEST lines from the scratchpad backup, removed again after), verify approve 200,
transfer success, payout journal once, platform_reconciliation() 9/9.
```

---

## Session 33 report (archived 2026-11-20)

**Last updated:** 2026-11-20, session 33 (LIVE ₦510 investigation; inbound vs outgoing approval separation; TEST withdrawal journey)

### Where the work stands

Branch **`feat/payment-receipts-alarms`**, sessions 27–33 **uncommitted**, not pushed. Staging `kwolxuoeqwuedydxzncb` paused and untouched. Legacy production not read or written (rule kept by the owner). No Paystack dashboard setting changed by Claude. No LIVE transfer, LIVE payment, refund or LIVE record change.

**Correction to session 32.** Session 32 (archived below, finding 8) called the 09:54 `Paystack Credit Request` a TEST event and told the owner to look in the TEST dashboard. **That was wrong: it was a real LIVE customer payment of ₦510.** The archived text is kept unchanged except for a correction note.

### A. LIVE (read-only)

| Claim | Class |
|---|---|
| 2026-11-20 08:54:30 UTC, Paystack (UA `Paystack Credit Request`, from 52.214.14.220) POSTed an inbound credit request (₦510, `provider: titan-paystack`, payer bank Kuda, receiver account ending 5107) to `https://bonnet-ruse-unsettled.ngrok-free.dev/api/webhooks/paystack/transfer-approval`. ngrok recorded no response. | CONFIRMED (ngrok capture) |
| Paystack's record: NGN 510.00, **Success**, reference `kolekto-1795164753146-401579`, bank transfer, fee NGN 5.10, paid 08:54 UTC, message "Approved", no refund or dispute, `charge.success` webhook 6781876817 delivered. | CONFIRMED (owner pasted Paystack dashboard record) |
| The URL had been put in the LIVE *Inbound Transfer Approvals* field (Preferences → Virtual Account), a different feature from the outgoing *Transfer Approval*. | INFERRED (payload shape + UA); the owner said they would remove it |
| The URL has since been removed from the LIVE inbound field. | UNKNOWN (owner action; Claude cannot see the LIVE dashboard) |
| The approval-log row at 09:23:50 UTC (reject, `unknown_reference`, signature absent) is this request finishing ~29 min late after the local DB recovered. Paystack had already accepted the payment by then. | INFERRED |
| Whether the live Kolekto system created a contribution for this payment. | UNKNOWN (legacy production not read; owner to check the live admin. If missing, record a discrepancy; do not create one by hand) |
| Risk to future LIVE inbound payments while the URL stays in the inbound field: Paystack documents only "no answer in 5 s = accept"; a 400 answer is undocumented and could reject a customer's payment. | INFERRED from Paystack docs |

Stop-gap (owner-approved 2026-11-20), verified on the running server: the route detects an inbound credit body (`isInboundCreditRequest`), never decides it, writes nothing, and answers 400 only after 12 s (synthetic inbound probe: 400 `inbound_credit_not_handled` after 15.6 s, no DB row; outgoing-shaped probe decided in 0.38 s). It only protects while this local server + tunnel is the URL; removing the URL from the inbound field is the real fix.

### B. TEST (local + ngrok, Paystack TEST key)

| Step | Evidence | Class |
|---|---|---|
| KWD-B830 cancelled via audited UI action | status `cancelled`, exactly 1 release journal, audit `withdrawal.cancel`; available 97,400,000 → 107,400,000 kobo; withdrawing → 0 | VERIFIED |
| Stage A: new ₦100 withdrawal `KWD-A627ED3677BA6236` (10:11:03 UTC) | 1 withdrawal, 1 hold journal (2 entries), audit `withdrawal.request` | VERIFIED |
| OTP delivery | challenge claimed 10:11:04.40 → issued 04.57 → `sent` 04.92 (1.6 s); Mailpit message `05SuoSg7CbfiEaZmc6SlTl` from noreply@kolekto.test, subject with the reference; worker `withdrawal_otp_delivery sent:1` | VERIFIED |
| Member entered code (owner did it in the browser pane) | challenge `verified` 10:11:23, attempt 1 of 5; audit `withdrawal.member_verified` | VERIFIED |
| Stage B: owner approval | `approved` 10:12:04, `owner_self_approved = true`, audit `withdrawal.approve` | VERIFIED |
| Treasurer cannot substitute for the owner | covered by pgTAP 69; not re-run this session | NOT RE-VERIFIED |
| Stage C: worker dispatch (TEST key, `PAYSTACK_TRANSFERS_ENABLED=true`, live gate unset) | transfer `ktr_c19673339a4837e86e3f7ad5` created 10:13:52, Paystack answered **`otp`** 10:13:54; withdrawal `processing`; 1 transfer, no payout journal, hold intact | VERIFIED |
| Paystack called the approval URL | **No.** No Paystack request in ngrok, none in `withdrawal_transfer_approval_requests`. The TEST domain's transfer OTP is on, so the transfer stops at `otp` before approval (as predicted in withdrawal-otp doc §5.1 q10). | VERIFIED (not called) |
| Approval URL itself | reachable over HTTPS, warmed (1.2 s), real TEST provider (signed probe → `valid`) | VERIFIED |
| Ledger posted once / transfer success | not reached | BLOCKED (needs owner: finalize the OTP in the TEST dashboard, or let Paystack abandon it) |
| Platform reconciliation (local) | `app.platform_reconciliation()` 9/9 ok after dispatch | VERIFIED |
| Transfer reconciliation vs Paystack TEST | **was failing on every run** (`INVALID_DISCREPANCIES: an array is required`); fixed; run recorded: provider_mode `test`, provider 4, Kolekto 2, 2 info `foreign_reference` (the old `kprobe_*` probes) | FIXED AND VERIFIED |

What happens to `ktr_c1967…` without action: Paystack abandons an un-finalized OTP transfer (seen on 2026-11-19 after ~1 h; docs say 30 min). The worker's check stage then marks it failed and releases the hold once. Do **not** retry it or start a second transfer for KWD-A627.

### Files changed (session 33)

- `apps/web/app/api/webhooks/paystack/transfer-approval/route.ts` — inbound credit requests held 12 s then 400, never decided; provider errors → 400 (not 500).
- `apps/web/app/api/webhooks/paystack/transfer-approval/route.test.ts` — 13 tests (inbound not decided within 5 s, provider throws → 400, malformed JSON).
- `packages/adapters/src/transfer-provider.ts` — `isInboundCreditRequest()`; `packages/adapters/test/transfer-approval-and-list.test.ts` +3 tests.
- `packages/db/src/withdrawal-controls.ts` — `record_transfer_reconciliation_run` params now `::text::jsonb` (the codebase rule in `packages/db/src/payments.ts`); bare `::jsonb` double-encoded them.
- `supabase/tests/70_transfer_reliability.sql` — plan 83: missing OTP, missing owner approval, missing reservation, not processing.
- `docs/phase-4/withdrawal-otp-owner-approval-2026-11-19.md` — §5.4 (observations), open points 3 and 6.
- Git-ignored: `.claude/launch.json` (`kolekto-web-clean-env`), `apps/worker/.env.local` (TEST key + `PAYSTACK_TRANSFERS_ENABLED=true`, marked "remove after the run"; backup of the previous file in the session scratchpad).
- No migration created or modified.

### Regression cases (brief list of 12)

valid approval, unknown reference, wrong amount, wrong recipient, missing OTP, missing owner approval, missing reservation, already paid → pgTAP 70 (+ route tests); inbound Credit Request, malformed request, provider error, DB failure → route/adapters unit tests. "Provider timeout" at the approval URL is Paystack's side (no answer → `blocked`); covered only by the route's fail-closed tests, not by a real timeout.

### Tests (session 33)

`tsc --build` 0; web `tsc` 0; worker 824/824; payments 43/43; db 6/6; adapters 233/233; web approval route 13/13. pgTAP 70 on the dev DB: 82/83 — test 56 fails only because of 8 pre-existing probe rows on dev; **full pgTAP on clean itest not run** (itest stopped for memory). Concurrency script not run.

### Next (in order)

1. Owner (LIVE): confirm the URL is gone from *Inbound Transfer Approvals*; check in the live admin whether the ₦510 (`kolekto-1795164753146-401579`) became a contribution. Report back; no correction without approval.
2. Owner (TEST), choose one: (a) finalize `ktr_c19673339a4837e86e3f7ad5` in the Paystack **TEST** dashboard before Paystack abandons it, then check ngrok for the first real approval request; or (b) let it be abandoned, confirm the hold is released once, then (with approval) turn off the TEST transfer OTP and run a new ₦100 withdrawal.
3. After the run: remove `PAYSTACK_SECRET_KEY` and `PAYSTACK_TRANSFERS_ENABLED` from `apps/worker/.env.local`.
4. Run full pgTAP on itest (`npm run itest:up`) when memory allows; concurrency script.
5. Then decide whether the inbound stop-gap stays.

### Paste-ready prompt for the next session

```
Continue on branch feat/payment-receipts-alarms (uncommitted work: preserve everything, no commit/push).
Read docs/phase-4/payment-integration-status-2026-11-12.md ("Latest report", session 33).
Local only. Paystack TEST only. Do not touch staging, legacy production or Live mode.
Check KWD-A627ED3677BA6236 / ktr_c19673339a4837e86e3f7ad5: status, withdrawal_transfer_checks,
withdrawal_transfer_approval_requests, ngrok 127.0.0.1:4040. Never retry it or start a second transfer for it.
If abandoned: confirm exactly one release journal and platform_reconciliation() 9/9.
If finalized by the owner: record the real approval request (payload shape, headers, decision), the ledger
(payout posted once) and reconciliation. Then remove the TEST transfer lines from apps/worker/.env.local and
run full pgTAP on itest.
```

---

## Session 32 report (archived 2026-11-20 — kept for history; see the correction in the session 33 report)

> **Correction (session 33):** finding 8 below and "Next" step 2 call the 09:54 request a TEST event in the TEST dashboard. It was a **real LIVE customer payment of ₦510** sent by the LIVE *Inbound Transfer Approvals* setting. The rest of this report stands.

**Last updated:** 2026-11-20, session 32 (withdrawal "keeps loading" + no OTP email: debugging and fixes)

### Where the work stands

Branch **`feat/payment-receipts-alarms`**, sessions 27–32 **uncommitted**, not pushed. Environment used: **local only** (Docker `supabase_db_kolekto`, Next dev on :3000, ngrok tunnel `https://bonnet-ruse-unsettled.ngrok-free.dev` → :3000). Staging `kwolxuoeqwuedydxzncb` paused and untouched; legacy production untouched; no Paystack dashboard setting changed; Paystack TEST key only; no transfer initiated.

**The end-to-end journey is NOT yet demonstrated.** It is blocked by the PC running out of memory (0.2 GB free of 7.9 GB): the Docker engine API returns 500, local Supabase auth on :54321 times out (so nobody can sign in), Postgres cancels statements (57014). The owner is freeing memory; Docker Desktop may need a restart.

### What was found (session 32)

| # | Finding | Status |
|---|---|---|
| 1 | Stuck withdrawal `KWD-B830B2B23307C5D3` (₦100,000, "Open test", 2026-11-20 08:32 UTC): request, hold journal and OTP challenge were all created; the challenge sat in `pending_delivery`, never claimed. **Failing stage: worker OTP delivery.** | VERIFIED |
| 2 | The running worker was a stale `dist/index.js` built 2026-11-19 12:18, **before** the OTP stage existed — it had no withdrawal-OTP code at all. | FIXED AND VERIFIED (rebuilt; worker logged `withdrawal_otp_delivery_state enabled:true`) |
| 3 | `KOLEKTO_WITHDRAWAL_OTP_SECRET` was absent from every `.env.local`. | FIXED AND VERIFIED (one random 43-character value written to root, `apps/web` and `apps/worker` `.env.local`, all git-ignored; value never printed) |
| 4 | **Indefinite spinner:** the code screen showed "sending" + spinner and polled every 3 s for as long as the challenge stayed `pending_delivery` — for ever when the worker was not delivering. | FIXED, unit-tested; NOT verified in a browser |
| 5 | Server actions that throw (network drop) were not caught in the request, code, resend, owner-decision and money-load paths. | FIXED (try/catch → message); NOT verified in a browser |
| 6 | Approval URL `/api/webhooks/paystack/transfer-approval` answered **500** (`authenticateApprovalRequest is not a function`): the dev server had run ~40 h and its provider cached on `globalThis` predated that method. | FIXED AND VERIFIED (dev server restarted → 400 `unknown_reference` in ~1.1 s via HTTPS; route now fails closed with 400 on any provider error; regression test added). First request after a restart took ~30 s (dev compile): warm the route before any TEST transfer. |
| 7 | **Paystack has never sent an outgoing-transfer approval request** (ngrok capture; `withdrawal_transfer_approval_requests` empty before today's probes). | VERIFIED |
| 8 | **Probably the wrong dashboard field:** at 09:54 local Paystack POSTed a `Paystack Credit Request` (an *inbound* bank-transfer credit: payer/receiver accounts, session id, amount 51000) to the approval URL. That is Paystack's *Inbound Transfer Approvals* feature (Settings → Preferences → Virtual Account), not the outgoing *Transfer Approval*. Kolekto answers 400 to it; what Paystack does with an inbound 400 is undocumented (only "no answer in 5 s = auto-accept" is documented), so incoming Pay-with-Transfer contributions could be rejected. | VERIFIED (request seen); consequence UNKNOWN |
| 9 | Local email goes to **Mailpit** (`http://127.0.0.1:54324`), never to a real inbox. A Gmail member will not receive the code locally, by design. Real inbox delivery needs SES (staging/production). | VERIFIED |
| 10 | A process started from a shell that has **empty** `EMAIL_PROVIDER` / `PAYSTACK_SECRET_KEY` etc. in its environment ignores `.env.local` (Node `--env-file` never overrides an existing variable). Start the worker from a clean terminal. | VERIFIED |
| 11 | After the dev-server restart, an app page open in the Claude browser pane reload-looped (~1/s: "Compiled" → full reload). Not caused by file writes; stops when the pane leaves the app. Cause not identified; possibly memory pressure. | NOT RESOLVED |
| 12 | Local `supabase_migrations.schema_migrations` records nothing ≥ 20261118 although those migrations are applied (applied by psql). `db:migrate` would try to re-apply them. | VERIFIED, not changed |

Reconciliation before any change: `app.platform_reconciliation()` 9/9 ok. No financial record edited. The unsent challenge of KWD-B830 lapsed to `delivery_failed / not_sent_within_validity` through the worker's own claim function; the withdrawal stays `requested` with its hold.

### Files changed (session 32)

- `apps/web/app/c/[slug]/collections/[collectionSlug]/money-view.ts` — `withdrawalCodePhase()` (bounded "sending", "stalled" after 60 s, "sent" only after the email provider accepted).
- `apps/web/app/c/[slug]/collections/[collectionSlug]/MoneyPanel.tsx` — uses it; polling separated from user actions; try/catch on every action; "Processing withdrawal request…"; after an unanswered request the form is locked so a retry reuses the same idempotency key.
- `apps/web/app/c/[slug]/collections/[collectionSlug]/money-actions.ts` — missing OTP key → clear server log + "nothing counted" message.
- `apps/web/app/c/[slug]/collections/[collectionSlug]/withdrawal-stage.test.ts` — 5 tests for the phase.
- `apps/web/app/api/webhooks/paystack/transfer-approval/route.ts` (+ `route.test.ts`) — fail closed 400 on provider error.
- `apps/worker/src/withdrawal-otp-delivery.ts` — subject "Your Kolekto withdrawal verification code (KWD-…)".
- No migration created or modified.

### Tests (session 32)

`tsc --build` exit 0; web `tsc --noEmit` exit 0. Unit: domain 259/259, payments 43/43, adapters 230/230, db 6/6, config 63/63, worker suite exit 0, web 258/258 (16 files). **pgTAP not run** (itest database unreachable: Docker engine failing). Concurrency script not run. The session-31 adapters flake did not recur in this run; cause still unknown.

### Next (in order)

1. Owner: free memory (or restart Docker Desktop). Check `http://127.0.0.1:54321/auth/v1/health` answers 200.
2. Owner: in the Paystack **TEST** dashboard, check where the URL was pasted. Remove it from *Inbound Transfer Approvals* (Preferences → Virtual Account) unless that is wanted; put it in the outgoing *Transfer Approval* setting. Do not touch Live mode.
3. Start the worker from a clean terminal: `cd apps/worker`, `npm run build`, `npm start`.
4. Browser journey: cancel KWD-B830 (owner chose this on 2026-11-20; the audited Cancel releases the hold) → request ₦100 → code in Mailpit → enter it → owner approves → warm the approval route → `PAYSTACK_TRANSFERS_ENABLED=true` + TEST key in `apps/worker/.env.local` → TEST transfer → verify, ledger, `platform_reconciliation()`.
5. Re-run pgTAP on itest once Docker is healthy.

### Paste-ready prompt for the next session

```
Continue on branch feat/payment-receipts-alarms (uncommitted work: preserve everything, no commit/push).
Read docs/phase-4/payment-integration-status-2026-11-12.md ("Latest report", session 32).
Local only. Paystack TEST only. Do not touch staging, legacy production or Live mode.
First confirm local Supabase auth is healthy (127.0.0.1:54321/auth/v1/health = 200) and the worker logs
withdrawal_otp_delivery_state enabled:true. Then run the browser journey from "Next" step 4 and record evidence
(Mailpit message, OTP state rows, owner approval, approval-URL request row, TEST transfer status, ledger, reconciliation).
Re-run pgTAP on itest.
```

---

## What is done (M8.3 + M8.4)

Everything below lives in the **database only**. No form wiring, no Paystack API calls, no webhook route yet.

### Migrations committed

| File                                                                                   | What it adds                                    |
| -------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `supabase/migrations/20261111100000_payment_records.sql`                               | Tables, enums, guards (see below)               |
| `supabase/migrations/20261111100100_payment_functions.sql`                             | All DB-side functions (see below)               |
| `supabase/migrations/20261110100000_update_collection_allows_draft_missing_amount.sql` | Allow draft collections without a target amount |

### Tables added (`_payment_records` migration)

- **`payment_limits`** — append-only config: `max_payment_kobo` ₦5,000,000 (500 000 000 kobo), `hold_minutes` 30, `check_window_hours` 24. Version `2026-11-launch`. Truncate-guarded.
- **`fee_schedules`** — versioned fee config. Gained `provider_cost_rate_bps` + `max_provider_cost_kobo`. Row `2026-11-founder`: platform 150 bps, gateway 0 (shown), Kolekto internal 100 bps capped ₦2 000.
- **`collections`** — gained `close_when_target_reached boolean default false` (must have target if true).
- **`contribution_intents`** — idempotency key per (collection, key). Stores contributor name, email (required), phone (required).
- **`payment_attempts`** — one live attempt per obligation (partial unique index). Reference `KLK-[26 chars]`. Frozen fee columns with arithmetic CHECKs. Status: `created → initialized → captured/failed/expired/needs_review → completed`.
- **`payment_attempt_lines`** — line breakdown per attempt.
- **`stock_reservations`** — holds tier/item stock during checkout. Status: `reserved → converted/released`.
- **`provider_transactions`** — append-only raw provider events. Unique on `(attempt_id, content_hash)`. Deny-all RLS (operator-session only).
- **`contributions`** — one per captured attempt. Unique on `attempt_id`.
- **`contribution_lines`** — per-tier/item contribution breakdown.

### Functions added (`_payment_functions` migration)

All functions use the operator-session idiom: `SECURITY DEFINER`, `set search_path = ''`, EXECUTE revoked from public/anon/authenticated, inner guard rejects non-operator calls.

| Function                                    | Purpose                                                                                                                                                                                            |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.create_payment_attempt(...)`           | Validates collection open/visible, window, target, member context, obligation, amounts, fees; reserves stock; returns `(attempt_id, reference, status, amount_kobo, provider_access_code, reused)` |
| `app.mark_payment_attempt_initialized(...)` | Transitions attempt to `initialized` after provider init call                                                                                                                                      |
| `app.release_payment_attempt_stock(...)`    | Releases reservations when attempt abandoned                                                                                                                                                       |
| `app.mark_payment_attempt_failed(...)`      | Marks attempt `failed`                                                                                                                                                                             |
| `app.expire_payment_attempt(...)`           | Marks attempt `expired` (refuses if stock hold still active)                                                                                                                                       |
| `app.record_provider_transaction(...)`      | T1: stores raw provider event; maps mismatches to `needs_review`                                                                                                                                   |
| `app.complete_payment_capture(...)`         | T2: idempotent capture — posts journals, converts reservations, marks obligation paid, optionally closes fundraiser                                                                                |
| `app.post_payment_journal(...)`             | Single-statement CTE journal+entries writer (idempotent by key)                                                                                                                                    |
| `app.ensure_ledger_account(...)`            | Upserts ledger account                                                                                                                                                                             |
| `app.stock_remaining(...)`                  | Reads available stock excluding a given attempt                                                                                                                                                    |
| `app.collection_window_state(...)`          | Lagos calendar-day open/closed/not-yet-open                                                                                                                                                        |
| `app.current_payment_limits()`              | Latest active limits row                                                                                                                                                                           |
| `app.current_fee_schedule_version()`        | Latest fee schedule ≤ today (Lagos)                                                                                                                                                                |

### Fee model (decisions taken — D-11 through D-16, D-28)

- Kolekto shows: **1.5% processing + 0.5% platform** (both uncapped, payer-facing)
- Internal provider cost: **1% capped ₦2 000** (not shown to payer)
- Actual provider fee is authoritative over estimate (D-11); fee breakdown frozen on attempt creation (D-16)
- Error codes: the authoritative list is every `raise exception 'CODE:` in `20261111100100_payment_functions.sql` (e.g. `COLLECTION_NOT_ACTIVE`, `COLLECTION_NOT_YET_OPEN`, `COLLECTION_WINDOW_CLOSED`, `TARGET_REACHED`, `MEMBER_NOT_ELIGIBLE`, `SOLD_OUT`, `CHECKOUT_KEY_REUSED`, `UNKNOWN_PAYMENT_REFERENCE`). The contributor-facing copy is `CHECKOUT_ERROR_MESSAGES` in `apps/web/app/[communitySlug]/[collectionSlug]/actions.ts`. An earlier version of this list named codes the SQL never raises; grep the migration rather than trusting a copy.

### Security properties verified

- Operator-session guard: stray `SET ROLE authenticated` before calling any function → `FORBIDDEN`
- RLS enabled + forced on all payment tables
- `provider_transactions` deny-all RLS (officer select via `transaction.view` permission on other tables)
- Idempotency: unique index on `(collection_id, checkout_idempotency_key)` for intents; unique reference per attempt; content-hash dedup on provider events
- Imported-collection guard: `create_payment_attempt` refuses with `COLLECTION_IMPORTED`
- `complete_payment_capture` idempotent: second call with same attempt returns `already_paid` → `needs_review` (does not double-post)
- `block_manual_paid_status` trigger: `paid` status on obligation only allowed if a matching captured contribution exists

### Tests (pgTAP)

- `supabase/tests/52_payments.sql` — 76 tests, all green (plan(76); 76/76 pass)
- Updated: `01_rls_coverage.sql`, `02_grant_matrix.sql`, `03_money_invariants.sql`, `18_fee_configuration.sql`, `27_truncate_guards.sql`

### Contributor contact fields (committed earlier)

- `packages/validation/src/contribution.ts` — `contributorContactSchema` (name, email, phone all required)
- `apps/web/app/[communitySlug]/[collectionSlug]/ContributeForm.tsx` — Email + Phone fields added, both required, with hints

---

## What is NOT done yet

### M8.5 — Orchestrator + form wiring (IN PROGRESS)

#### Done (2026-11-12, session 2)

- **`packages/domain/src/payment-reference.ts`** — `KLK-` + 26 chars Crockford base32 from 128-bit random. `generatePaymentReference()` + `isPaymentReference()`. 7 tests pass.
- **`packages/db/src/payments.ts`** — typed callers for all payment DB functions via `withOwnerConnection`: `createPaymentAttempt`, `markPaymentAttemptInitialized`, `markPaymentAttemptFailed`, `expirePaymentAttempt`, `recordProviderTransaction`, `completePaymentCapture`. bigint values passed as strings with `::bigint` cast.
- **`apps/web/lib/payments/orchestrator.ts`** — `startCheckout()` (validates env, calculates fees, creates attempt, initializes provider, marks initialized/failed) and `confirmPayment()` (verifies with provider, T1 record_provider_transaction, T2 complete_payment_capture). Handles all ProviderResult outcomes. Refuses `fake` provider in production.
- **`apps/web/lib/payments/provider-factory.ts`** — returns `FakePaymentProvider` with `defaultScenario: "success"`. M8.9 replaces this with env-based Paystack selection.
- **`submitContributionAction`** wired — after existing validation (collection status, member context, contact, answers, tier/item resolution, attendee names), calls `startCheckout`. Returns `payment.checkoutUrl`, `payment.reference`, `payment.fees` (formatted naira strings). DB error codes mapped to user-facing messages.
- **Callback page** — `apps/web/app/[communitySlug]/[collectionSlug]/payment/callback/page.tsx` + `PaymentCallback.tsx` + `actions.ts`. Reads `?reference=` from redirect, calls `confirmPayment`, shows result.
- **TypeScript compiles clean** across domain, db, adapters, and web packages.

#### Still needed for M8.5 acceptance

- Worker sweep, fee review, local fake checkout and the seven-flow integration test: **built in session 4**. The integration test passes on the reset itest DB (session 5, 10/10).
- **E2E test** — all seven collection flows end-to-end, in CI

**Acceptance for M8.5:** full happy path + all seven collection flows work against `FakePaymentProvider`; E2E passes in CI.

### M8.9 — Paystack adapter + sandbox (after M8.5)

- `packages/adapters/src/paystack-payment-provider.ts` — real Paystack calls (initialize, verify)
- `apps/web/app/api/webhooks/paystack/route.ts` — webhook handler with dual-header signature verification (`Paystack-Signature` + `whsec_`)
- Sandbox test matrix: card success, failed card, abandoned, bank transfer, webhook-before-redirect, resend from dashboard, reversed, `fees` field present, subaccount split
- **Paystack test keys needed** — stored in `.env.local` (never committed); `whsec_` for webhook verification

### M8.3b — Resolver hardening (can run alongside M8.5)

- Pure window check in `packages/domain/src/contribution.ts`
- Single-tier stock check
- `amountOwed − applied` calculation
- Ceiling check
- Status mapping including `reversed`
- Unit tests for the above

### Still open / deferred

| Item                                                                                             | Where                                    |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| Legacy secret key (N6) — confirm Paystack keys rotated since Aug 2026 incident                   | Manual: check with Paystack dashboard    |
| `fake` provider accepted by DB in all envs — **DONE**: orchestrator refuses `fake` in production | `apps/web/lib/payments/orchestrator.ts`  |
| Idempotent reuse compares totals/member, not line breakdown                                      | Low risk; note in code                   |
| DB error messages contain internal IDs — **DONE**: orchestrator maps codes to user copy          | `submitContributionAction` in actions.ts |
| `answers` jsonb column is unbounded                                                              | Future: add size CHECK                   |
| Bought tiers/items can't be deleted (FK RESTRICT) — UX needed                                    | Future milestone                         |
| Paystack subaccount per collection (ADR 0015) — O-1/O-4 owner actions                            | M8.9+                                    |
| Withdrawals, refunds, reconciliation, disputes                                                   | M8.10+ per Phase 4 plan                  |

---

## Key invariants the new code must respect

1. **Integer kobo everywhere.** `app.kobo` bigint domain. Never floats, never rounding without confirming the existing rule.
2. **Never multiply fee rates in SQL.** All rate arithmetic is in `packages/domain/src/fees.ts` (D-12). DB only stores pre-computed kobo amounts.
3. **Fee breakdown frozen at attempt creation** (D-16). Never recompute from live schedule after attempt exists.
4. **Actual provider fee authoritative** (D-11). Record the real `fees` field from Paystack verify response; don't use the estimate for the final journal.
5. **Operator-session for all money writes.** Use `withOwnerConnection` from `packages/db/src/client.ts`. Never call money functions from a Supabase client with `anon`/`authenticated` role.
6. **F5 — no collection takes money in both systems.** The `is_imported` flag blocks `create_payment_attempt`. Do not remove this guard.
7. **D-29 — Lagos calendar day.** Collection windows use Africa/Lagos timezone for start/end. `collection_window_state` handles this; don't reimplement it in TypeScript.
8. **D-30 — close on target.** `close_when_target_reached` is handled by `complete_payment_capture`; no extra check needed in the orchestrator.

---

## How to continue in a new session

1. Read [`docs/phase-4/paystack-integration-audit-and-plan-2026-11-10.md`](paystack-integration-audit-and-plan-2026-11-10.md) §4 (architecture), §5 (per-type blueprints), §10 (roadmap), §14 (decisions taken 2026-11-11).
2. Read [`docs/phase-4/financial-decisions.md`](financial-decisions.md) — especially the "Built on 2026-11-11" section at the bottom.
3. Read the two migration files:
   - `supabase/migrations/20261111100000_payment_records.sql`
   - `supabase/migrations/20261111100100_payment_functions.sql`
4. The next thing to build is **M8.5 — the orchestrator layer** described above.
5. Branch is `feat/payments-foundation`. Docker + Supabase local stack needed to test; `supabase test db` for pgTAP.
