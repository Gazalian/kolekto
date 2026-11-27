Kolekto brand guide and front-end redesign plan
Status: Phases 1–3 applied, 4–7 first pass applied (2026-11-27, branch feat/brand-system). Builds on the approved brand-palette.md and the proposed brand-personality.md.

Latest report — read this first
Last updated: 2026-11-27, brand session 2 (implementation).

Done (branch feat/brand-system, 5 commits on top of fix/members-ids-panel-e2e):
- Phase 1: tokens.css replaced (light + both dark blocks), missing tokens added (D1, D2), Manrope + JetBrains Mono self-hosted with next/font/local from app/fonts (D3), favicon / icon / apple-icon / manifest / Open Graph + Twitter card (D4).
- Phase 2: lib/status-display.ts + <StatusBadge>; every Badge has icon + word (D6); raw values gone (D7); tones unified (D8); 81 unit tests for the map.
- Phase 3: @kolekto/ui gains KolektoMark/KolektoWordmark/KolektoLogo, Illustration (22 drawings), Button variants + buttonClasses(), Badge icon/dot, Card recipes, StatTile/HeroMoney, Tabs, ProgressBar (gold "Goal reached"), one SpinnerGlyph (D11), Banner warning/neutral, Dialog icon close + bottom sheet (D14).
- Phases 4–7 (first pass): landing page, split auth layout, logo in shells, payment result page (copy D15, art, one spinner), public community page pattern (D5), empty-state illustrations, not-found, D13, D16, D19, stat tile styling (D9), PDFs (D17), emails (D18).
- Brand assets: docs/brand/kit regenerates every logo file, icon, pattern, the social card, the email header and the illustrations from one geometry source. The same files are on the "Kolekto Brand Assets" page of the claude.ai design canvas.

Decisions taken (section 13), following the Kolekto Brand Book canvas the owner named as the design system:
- Typography: Manrope (Brand Book), not Inter. JetBrains Mono for references and codes. Manrope has no ₦, no ṣ and no combining tone marks; the fallback stack draws those.
- Logo: the Brand Book chevron K (separate bars + gold contribution bar), not the three directions in section 8. Wordmark "Kolekto", outlined Manrope ExtraBold.
- Tagline: "Together, it adds up." (Brand Book, retained). "Every contribution counts." used as the campaign line.
- Payment label: "Successful" → "Received"; payout "Successful" → "Paid out". Payment-result headings follow section 11. e2e specs updated.
- Public pages: emerald for every community (no per-community accent yet).
- Illustrations: built in-house from the Brand Book graphic language (the Bar, the Count, the mark), abstract, no people. AI people illustrations (section 10) remain optional for marketing.
- Dark mode: first-class everywhere.
- Shape follows the Brand Book: pill buttons and badges, 8 px inputs, 16 px cards, 28 px dialogs.

Verified: typecheck (tsc --build) clean; lint unchanged (1 pre-existing error in MoneyPanel.tsx, 1 pre-existing warning in VerifyForm.tsx); web unit tests 567/567; worker tests 827/827; production build succeeds; landing, sign-in, sign-up and verify screenshotted light, dark and at 390 px; every token text pair measured AA in light and dark.
NOT run: the Playwright e2e suite (needs the local Supabase stack). Run it before merging: payments.spec.ts and helpers/payments.ts were updated for the new payment-result copy.

Next thing to do:
1. Run `npm run test:e2e` on feat/brand-system and fix anything it finds.
2. Phase 3 follow-up: move the collection detail tabs to the <Tabs> component (role="tab"); update the three specs that click them as buttons ("Overview").
3. Phase 5 remainder: contributor pay flow stepper and option cards, collection detail layout, settings layout, new-collection purpose cards (purpose-* illustrations exist), share card image per collection (Next OG image).
4. Confirm the settlement wording ("usually the next working day") against the settlement rule.

1. How to use this guide
You want to	Go to
Know what is wrong with the current UI	Section 2
Get exact colors, radii, shadows	Section 3
Choose and load the typeface	Section 4
Know how a button, card, tab or input must look	Section 5
Know which color/icon/word every status gets	Section 6
See every page and what changes on it	Section 7
Brief the logo	Section 8
Brief illustrations and imagery	Section 9
Copy AI prompts	Section 10
Apply it to code safely, in order	Section 12
Rule of thumb: tokens first, components second, pages last. Almost every screen re-skins itself once sections 3 and 5 are in packages/ui.

2. What the front end is today (audit)
All findings below were read from the live code on branch fix/members-ids-panel-e2e on 2026-11-27.

2.1 Good news: the app is already fully tokenized
Every color in apps/web goes through a CSS variable from packages/ui/src/tokens.css. There are zero hard-coded hex colors and only two raw Tailwind colors (text-white, both in the design system).
That means a re-theme is mostly a token swap: change ~25 values in one file and every page changes.
Shared components live in packages/ui/src/components: Button, Badge, Card, Dialog, Field (text, textarea, select, checkbox), States (Spinner, Skeleton, EmptyState, ErrorState, Banner) and Table.
The Playwright e2e suite finds elements by text and role, not by CSS classes. Visual changes will not break it. Changing visible labels will (see 2.4).
2.2 Current palette vs approved palette
Token	Today	Approved direction
--color-bg	#f7f8f6 cool grey-white	#FAF7F2 shea cream
--color-primary	#14532d dark forest	#047857 deep emerald
--color-primary-strong	#0d3b20	#0F4C3A evergreen
--color-accent	#b45309 amber	#E5A230 harvest gold (fill only)
--color-text	#14231b	#1A2420 deep ink
--color-warning	#92400e amber-brown	#B54708 burnt orange
Dark primary	#4ade80 bright lime	#34D399 emerald light
2.3 Defects found (fix during the redesign)
#	Where	Problem
D1	app/(onboarding)/welcome/WelcomeOptions.tsx, app/(onboarding)/setup/type/TypePicker.tsx	Use --radius-card and --color-surface-hover, which do not exist. The onboarding option cards render with square corners and no hover color.
D2	app/c/[slug]/collections/CollectionsClient.tsx:98	Uses --radius-chip (not defined; falls back to 9999px, so it works by accident).
D3	apps/web/app/globals.css	Declares font-family: "Inter" but never loads Inter. Every user sees their system font.
D4	apps/web/app	No favicon, app icon, Apple touch icon or Open Graph image. WhatsApp link previews show no image. The "logo" is the word "Kolekto" in AuthenticatedTopBar.tsx.
D5	app/[communitySlug]/page.tsx:58	Community header uses a gradient; tokens.css says "no gradients".
D6	packages/ui/src/components/Badge.tsx	Badges are color + word only, no icon. Palette rule 3 requires icon + word because paid (emerald) and pending (orange) have the same luminance (1.01:1) and look identical to color-blind users.
D7	MembersClient.tsx:264, MemberDetailClient.tsx:84, c/[slug]/page.tsx:71, MembersClient.tsx:703	Status badges print the raw database value (pending approval, suspended, active) in lower case instead of a label.
D8	Several	Same meaning, different tone: "In review" is info on community verification but warning in PersonalVerification.tsx:101; "Exempt" is warning in obligations but neutral in reminders; "Not yet paid" is neutral in obligations but "Not paid" is warning in reminders.
D9	Overview, financial overview	Three different stat-tile designs (overview-parts.tsx Stat, MoneyFigure; FinancialOverview.tsx Figure, Stat).
D10	24 files	Cards are hand-written divs (rounded… border… bg-surface) instead of <Card> (used in 11 files). Radii mix --radius-md and --radius-lg for the same kind of card.
D11	PaymentCallback.tsx, WelcomeOptions.tsx, Button.tsx, States.tsx	Four separate spinner implementations.
D12	CollectionDetailClient.tsx, RemindersPanel.tsx, NewCollectionForm.tsx	Tabs are hand-built three times with different markup.
D13	app/page.tsx, app/not-found.tsx	<Link> wraps <Button>: a button inside a link (invalid nested interactive element).
D14	packages/ui/src/components/Dialog.tsx	Close button is the "✕" text glyph, not an icon.
D15	PaymentCallback.tsx	Copy breaks the voice rules: "Payment Successful" (title case), "Thank you!", "Please try again", "successful".
D16	FinancialOverview.tsx	"becoming available for withdrawal after the T+1 period" (jargon the personality doc already flags).
D17	apps/web/lib/pdf/receipt.ts, report.ts	PDFs use their own grey/black palette (INK, MUTED, RULE, BAND).
D18	apps/worker/src/notification-email-templates.ts	Emails use their own greys (#111, #f5f5f5, #fafafa). Not on brand.
D19	overview-parts.tsx verification card	Uses --color-accent for an icon. With gold as the new accent, a gold icon on white is only 2.2:1 (fails the 3:1 rule for icons). Must move to --color-warning.
D20	packages/ui	info tone (blue) is used 44 times but the approved palette has no info color. Section 3 adds one.
2.4 Things that must not change by accident
Money wording is a product rule, not decoration. ADR 0006: nothing may show "raised", "collected" or "paid" before real contributions exist (see the comment in CollectionView.tsx about fundraiser targets). Keep those rules when restyling.
Status labels are asserted in e2e (tests/e2e/payments.spec.ts, collections.spec.ts, audience.spec.ts, post-publish-reminders.spec.ts, helpers/payments.ts). Any label change in section 6 means updating those specs in the same change.
No money logic is touched by this redesign. Formatting stays in @kolekto/domain (formatNaira).
3. Design tokens (target)
Keep the existing token names, so Phase 1 is a values-only change. New tokens are marked new. All text pairs were measured with the WCAG 2.1 formula; every listed text pair passes AA (4.5:1) and every listed UI/icon pair passes 3:1.

3.1 Light mode
Token	Value	Use	Contrast
--color-bg	#FAF7F2	Page background (shea cream)	
--color-surface	#FFFFFF	Cards on cream	
--color-surface-raised	#FFFFFF	Dialogs, menus (use shadow)	
--color-surface-hover new	#F4F0E8	Hover on rows, option cards	Fixes D1
--color-surface-sunken new	#F1EEE8	Stat tiles, code blocks, neutral badge	
--color-border	#E7E1D6	Card and divider lines (decorative)	
--color-border-strong	#8A938D	Input borders, checkbox outlines	3.16:1 on white
--color-text	#1A2420	Body text	14.92:1 on cream
--color-text-muted	#5C6761	Secondary text	5.51:1 on cream
--color-text-faint	#67716B	Hints, timestamps	4.73:1 on cream
--color-primary	#047857	Primary buttons, links, active nav	white on it 5.48:1
--color-primary-strong	#0F4C3A	Hover/pressed, small brand text	white on it 9.93:1
--color-primary-fg	#FFFFFF	Text on primary	
--color-accent	#E5A230	Harvest gold. Fill only, never text or icons on white	ink on it 7.24:1
--color-accent-fg	#1A2420	Text on gold	
--color-accent-bg new	#FBEFD5	Honey: celebration backgrounds	
--color-accent-text new	#8A570F	The only gold allowed as text	5.33:1 on honey
--color-success	#047857	Paid / received icon, stat number	5.48:1 on white
--color-success-bg	#DCF2E8	Emerald mist	
--color-success-text new	#0F4C3A	Text on success tint	8.47:1
--color-warning	#B54708	Pending icon, stat number	5.43:1 on white
--color-warning-bg	#FDEBD8		
--color-warning-text new	#8A3606	Text on warning tint	6.91:1
--color-danger	#B42318	Failed, destructive	6.57:1 on white
--color-danger-bg	#FDE8E6		danger on it 5.59:1
--color-info	#1F5F8B	Being checked, processing, scheduled	6.84:1 on white
--color-info-bg	#E4EEF6		info on it 5.82:1
--focus-ring	0 0 0 2px var(--color-bg), 0 0 0 4px var(--color-primary)	Unchanged	primary vs cream 5.13:1
3.2 Dark mode
Token	Value	Contrast
--color-bg	#0B1A15 night forest	
--color-surface	#12241D	
--color-surface-raised	#183028	
--color-surface-hover	#1B342B	
--color-surface-sunken	#1B2C25	
--color-border	#24392F	
--color-border-strong	#5A7664	3.25:1 on surface
--color-text	#F3EFE7	14.13:1 on surface
--color-text-muted	#9AA6A0	6.43:1 on surface
--color-text-faint	#84918A	4.94:1 on surface
--color-primary	#34D399	8.43:1 on surface
--color-primary-strong	#6EE7B7	
--color-primary-fg	#0B1A15	9.31:1 on primary
--color-accent	#F0B65A	8.91:1 on surface
--color-accent-fg	#0B1A15	
--color-accent-bg	#2E2210	
--color-accent-text	#F0B65A	8.54:1 on accent-bg
--color-success / -bg / -text	#34D399 / #0F2E22 / #34D399	7.62:1
--color-warning / -bg / -text	#F59E5B / #33200F / #F59E5B	7.33:1
--color-danger / -bg	#F87171 / #361615	5.92:1
--color-info / -bg	#7DB7E8 / #12263A	7.19:1
Remember to write the dark block twice in tokens.css (the prefers-color-scheme block and the [data-theme="dark"] block), as it is today.

3.3 Shape, depth and motion
Token	Value	Use
--radius-sm	8px	Badges, small controls
--radius-md	12px	Buttons, inputs, inner panels
--radius-lg	16px	Cards, dialogs
--radius-card new	var(--radius-lg)	Alias, fixes D1
--radius-pill new	9999px	Filter chips, status badges, avatars
--radius-chip new	var(--radius-pill)	Alias, fixes D2
--shadow-sm	0 1px 2px rgb(26 36 32 / 0.06)	Cards
--shadow-md	0 6px 16px rgb(26 36 32 / 0.10)	Menus, dialogs, payment status card
--duration-fast new	120ms	Hover, press
--duration-base new	200ms	Dialogs, progress bar
--ease-standard new	cubic-bezier(0.2, 0, 0, 1)	
Rules: no gradients (fix D5 with a pattern, section 9), no glassmorphism, no glow. Respect prefers-reduced-motion (spinners keep spinning; everything else stops animating).

4. Typography
Recommendation: one family for the whole product, Inter (variable), self-hosted through Next.js font loading so it costs no third-party request on a low-end phone. It is already the declared font (D3); it simply was never loaded. Use tabular numerals for every money figure (tabular-nums is already used in most places).

Alternative if the owner wants more warmth in headings: Plus Jakarta Sans for headings only, Inter for body. One family is cheaper and calmer; two is more distinctive. Decide in section 13.

Before shipping, check that the chosen font draws the naira sign ₦ (U+20A6) on Android Chrome. If it does not, the browser silently swaps in another font for that one character. PDFs keep DejaVu Sans (apps/web/public/fonts) unless the chosen font's TTF is embedded instead, because pdf-lib needs a font file that contains ₦.

Role	Size / line height	Weight	Current usage to map
Display (public collection name, payment result)	28/34 mobile, 32/40 desktop	600	text-2xl/text-3xl h1 on public pages
Page title (dashboard h1)	24/32	600	text-xl/text-2xl h1 in /c/...
Section title	16/24	600	the many text-sm font-semibold h2s (go up one step)
Card title	15/22	600	CardTitle
Body	15/24	400	text-sm body (go up 1px for outdoor phone reading)
Small / hint	13/18	400	text-xs
Overline label	12/16, +0.04em, upper case	500	uppercase tracking-wide labels
Money hero	32/40	600, tabular	Available balance, amount to pay
Money figure	22/28	600, tabular	stat tiles
5. Components (how each thing must look)
5.1 Buttons (packages/ui/src/components/Button.tsx)
Usage today: secondary 68, ghost 21, danger 8, primary mostly by default. Sizes: sm 50, md default, lg 2.

Variant	Rest	Hover	Pressed	Use
Primary	bg primary, text primary-fg	bg primary-strong	bg primary-strong, 1px inset shadow	The one main action per screen: "Pay ₦15,000", "Publish", "Withdraw"
Secondary	bg surface, 1px border-strong, text text	bg surface-hover	bg surface-sunken	Everything else
Ghost	transparent, text text-muted	bg surface-hover, text text		Toolbar and low-priority actions ("Do this later")
Danger	bg danger, white text	darken 8%		Irreversible: remove member, reject withdrawal. Always inside a confirm dialog
Danger-ghost new	transparent, text danger	bg danger-bg		Trash icons in editors (7 Trash2 uses)
Link-button new	text primary, underline on hover			Inline actions in sentences
States for all variants:

Focus: the existing --focus-ring, never removed.
Disabled: 50% opacity, not-allowed cursor, and a reason shown nearby in words (Kolekto explains why).
Loading: keep the width, show the spinner and a verb in progress ("Paying…", "Publishing…"). aria-busy is already set.
Sizes: sm 32px, md 40px, lg 48px. On the contributor pay page the pay button is lg and full width on mobile (thumb reach).
Buttons start with a verb, sentence case (personality doc).
Fix D13: a link that looks like a button is an <a> styled with button classes (export a buttonClasses() helper), never a <Link> around a <button>.
5.2 Cards
One base, five recipes. All use <Card> (fixes D10).

Recipe	Look	Where
Base card	surface, 1px border, radius-lg, shadow-sm, 16px padding (20px ≥ sm)	Settings sections, member detail sections, panels
Interactive card	Base + hover border-strong and surface-hover, whole card is the link, focus ring	Community list, collection list, public collection cards, onboarding options
Selectable option card	Base; selected = 2px primary border + success-bg tint + check icon top-right; sold out = 60% opacity + "Sold out" neutral badge	Tier / item / amount pickers in ContributeForm.tsx, TypePicker.tsx, AudiencePicker.tsx
Stat tile	surface-sunken, no border, radius-md; overline label, money/number figure, one hint line; optional status icon left of the label	Replace all four tile variants (D9): overview StatGrid, MoneyFigure, FinancialOverview Figure and Stat
Hero money card	Base, larger padding; the one figure that matters (Available balance) in primary at money-hero size, with the Withdraw button under it	Collection overview, community money panel
Status result card	Base + shadow-md, centered 56px status medallion (icon in tinted circle), title, one-paragraph explanation, one action	PaymentCallback.tsx, invite errors, verify email
Record card (receipt)	White even in dark mode feel: surface, dashed top/bottom edges like a tear-off slip, mono reference number, two-column dl	ReceiptView.tsx, withdrawal detail dialog
A collection card always shows: cover image (or the brand pattern fallback, section 9, never a flat green bar), name, status badge, amount description, date. Progress is shown only when a real collected figure exists.

5.3 Status badges
See section 6 for the full mapping. Anatomy:

Height 22px, radius-pill, 8px horizontal padding, 12px/500 text.
Leading 14px icon is mandatory (fixes D6). The word is always shown; the icon never replaces it.
Background = tone -bg, text = tone -text (or tone color where no -text token exists), no border, except neutral (1px border).
Sentence case label from a label map, never a raw database value (D7).
Optional dot style (6px dot + word, no fill) for dense tables.
5.4 Banners (inline feedback)
Tones: success, info, warning (new; today warnings fall back to info), danger. Look: tone -bg, 3px left bar in tone color, icon, text. danger keeps role="alert". Copy follows "say what happened, then what to do".

5.5 Forms
Inputs 44px tall on mobile (touch), radius-md, 1px border-strong, white surface, focus ring, error = danger border + message with icon.
Naira input: the ₦ prefix already exists (TextField leading); keep it and use money-figure size on the pay page.
Checkbox and radio: draw them with accent-color: var(--color-primary) so they match the brand.
Required star stays danger.
5.6 Navigation
Sidebar (AppShell.tsx): white surface, community logo/initial avatar
name at the top, active item = success-bg tint + primary-strong text + 3px left bar (softer than today's solid green block), inactive = muted.
Mobile header: logo symbol left, community name, bell, menu.
Top bar outside a community (AuthenticatedTopBar.tsx): the real wordmark replaces the text "Kolekto".
Tabs (fix D12): one Tabs component in packages/ui; underline style, 2px primary underline on the active tab, horizontal scroll on phones (the current behaviour is right; keep it).
Filter chips (CollectionsClient.tsx): pill, active = primary fill, inactive = surface with border.
5.7 Feedback and loading
Spinner: one component (fix D11), in primary, always with a word.
Skeleton: surface-sunken with a slow shimmer; shapes match the real layout (the two loading.tsx files already do this; add skeletons for the collection detail page and the public collection page).
Empty state: illustration (section 9) + title + one sentence + one action. Used in activity, collections, obligations, members, notifications.
Error state: danger tint, icon, honest copy, retry action.
Toast: none. Kolekto uses inline banners so nothing disappears before it is read. Keep it that way.
5.8 Progress bars
Track: surface-sunken; fill: primary; height 8px; rounded.
Goal reached (≥ 100%): fill turns accent (harvest gold) with a 1px #9A6212 outline (gold alone is only 1.8:1 against the track) and a "Goal reached" label with a trophy-free icon (PartyPopper is too loud; use Sparkles or a custom gathered-circle icon). This is the one "gold moment" the personality doc asks for. Today it turns success green.
Always show the percentage as text next to the bar.
5.9 Dialogs
Native <dialog> stays (good for accessibility). Restyle: radius-lg, shadow-md, 20px padding, title 18/26, icon close button (fix D14), footer with secondary left and primary/danger right; on phones the dialog becomes a bottom sheet (full width, rounded top corners).

5.10 Tables
Keep the responsive stacked layout in globals.css. Header row surface-sunken, overline text; row hover surface-hover; money columns right-aligned, tabular; status column uses the badge dot style.

5.11 Avatars
Avatar.tsx: initials fallback today is solid primary. Change to a set of 6 warm tints derived from the palette (emerald mist, honey, warning tint, info tint, sunken, accent-bg) picked by a hash of the name, text in the matching -text color. Communities without a logo get the same treatment in a rounded square.

6. Status system (one source of truth)
Today status → tone/label lives in at least nine places (lib/collection-display.ts, lib/community-display.ts, money-view.ts, MembersClient.tsx, MemberDetailClient.tsx, PayoutAccounts.tsx, overview-parts.tsx, PersonalVerification.tsx, inline in CheckInPanel.tsx, RemindersPanel.tsx, WithdrawalApprovers.tsx, MembersClient.tsx). Plan: one lib/status-display.ts that returns { label, tone, icon } for every status, and a StatusBadge component.

6.1 Semantic tones (what each color means, everywhere)
Tone	Color	Means	Icon family (lucide)
success	Emerald	Money came in, or a thing is done and good	CheckCircle2
pending (warning)	Burnt orange	Waiting on a person or on time. Not a problem yet	Clock
review (info)	Blue	Being checked by someone (Kolekto, the organiser, the bank)	Search / Hourglass
danger	Red	Failed, overdue, needs action now	XCircle / AlertTriangle
neutral	Stone	Not started, ended, archived, cancelled, inactive	Circle / MinusCircle
celebrate	Gold	Goal reached only. Never a badge on a list row	Sparkles
6.2 Every status in the app
"Today" shows the current tone where it differs from the target.

Payments (money-view.ts PAYMENT_STATUS_LABEL, PaymentActivity.tsx, ContributorsPanel.tsx)

Status	Label	Tone	Icon
successful	Received	success	CheckCircle2
pending	Pending	pending	Clock
under_review	Being checked	review	Search
failed	Failed	danger	XCircle
Label change "Successful" → "Received" follows the voice doc ("Received. Your ₦15,000 is on the record."). Optional; it touches e2e.

Payment result page (PaymentCallback.tsx, 8 states)

State	Title (sentence case)	Medallion	Action
verifying	Checking your payment	Spinner in primary	none
completed	Received	success check	Receipt below; "Download receipt"
pending / waiting	Not received yet	pending clock	"Start a new payment" only for waiting
review	Being checked	review hourglass	"You do not need to pay again."
failed	Payment did not go through	danger X	"Try again"
abandoned	Payment timed out	neutral clock (no money moved, so not red)	"Start a new payment"
error	We could not find this payment	danger alert	Contact organiser link
Withdrawals (WITHDRAWAL_STATUS_LABEL, withdrawalStageLabel, MoneyPanel.tsx, overview-parts.tsx:332)

Status / stage	Label (today)	Tone
stage awaiting_member_verification	Waiting for the requester's code	pending
stage awaiting_owner_approval	Waiting for administrator review	pending
stage ready_for_transfer	Approved — queued for transfer	review
requested	Awaiting approval	pending
approved, processing	Processing	review
paid	Paid out (today "Successful")	success
failed	Failed — returned to balance	danger
reversed	Reversed — returned to balance	danger
rejected	Rejected	neutral
cancelled	Cancelled	neutral
overview tag	Withdrawal pending	pending
Collections (lib/collection-display.ts)

Status	Label	Tone
draft	Draft	neutral (icon PencilLine)
scheduled	Scheduled	review (icon CalendarClock)
active	Open	success (icon CircleDot)
paused	Paused	pending (icon PauseCircle)
closed	Closed	neutral (icon Lock)
suspended	Suspended	danger (icon Ban)
archived	Archived	neutral (icon Archive)
Member obligations (OBLIGATION_TONE) and reminders (RemindersPanel.tsx:230) — unify (D8)

Status	Label	Target tone	Today
paid	Paid	success	same
in_installments	Paying in installments	review	same
unpaid	Not yet paid	pending	neutral (obligations), warning (reminders)
overdue	Overdue	danger	same
exempt	Exempt	neutral	warning (obligations), neutral (reminders)
cancelled	Cancelled	neutral	same
Members (MembersClient.tsx:52, MemberDetailClient.tsx:79 — these two disagree)

Status	Label	Tone
active	Active	success
invited	Invited	review
pending_approval	Waiting for approval	pending
unclaimed	Not yet joined	neutral
suspended	Suspended	danger (today warning)
archived	Archived	neutral
merged	Merged	neutral
Community (communities/page.tsx, c/[slug]/page.tsx:71)

Value	Label	Tone
verification verified	Verified	success (BadgeCheck)
verification pending	In review	review
verification rejected	Not approved	danger
verification expired	Verification lapsed	pending
verification none	Not verified	neutral
status archived	Archived	neutral
status restricted	Restricted	pending
status suspended	Suspended	danger
role owner/admin/treasurer	Owner / Admin / Treasurer	neutral with ShieldCheck (managing)
role collector/viewer	Collector / Viewer	neutral
The public community header's hand-made verified/unverified chips (app/[communitySlug]/page.tsx:92–98) become StatusBadge.

Personal and payout (lib/community-display.ts, PersonalVerification.tsx, PayoutAccounts.tsx)

Value	Label	Tone
identity_verified	Identity verified	success
contact_verified	Email confirmed	review
none	Not verified	neutral
personal check waiting	In review	review (today warning, D8)
personal check locked	Not available yet	neutral
bank verified	Verified	success
bank needs_review	Being reviewed	review (today warning)
bank rejected	Not accepted	danger (today neutral)
Smaller tags

Where	Label	Tone
CheckInPanel.tsx	Inside / Left / Not arrived	success / neutral / neutral
WithdrawalApprovers.tsx	Active / Not eligible	success / danger
MembersClient.tsx:703 invite link (invite_status)	Active / Expired / Used up / Revoked (today raw value)	success / neutral / neutral / neutral
GroupsManager.tsx	Archived / Joinable	neutral / review
MemberIdsPanel.tsx	On / Off; "Everyone · not secret"	success / neutral; review
ContributorsPanel.tsx	Member	neutral with UserCheck
activity/page.tsx	Kolekto staff	review with ShieldCheck
7. Page-by-page inventory
For each route: the sections on it, the components in them, and what the redesign changes. Paths are under apps/web/app.

7.1 Public, contributor-facing (highest priority: this is the brand most people see)
Route	Sections	Redesign
/ (page.tsx)	Title, one-line pitch, sign-in button	Becomes a real landing page: wordmark, tagline, hero illustration "community gathering", three "how it works" steps, trust strip (verified communities, receipts, community-owned record). Fix D13.
/[communitySlug]	Header banner (gradient), logo or initial, name, location, verified chip, description, contact links; "Open" collections grid; "Ended" grid; footer "Kolekto" link	Banner becomes the brand pattern (section 9) tinted with the community's color or emerald; logo square with avatar tints; StatusBadge for verified; collection cards per 5.2 with cover fallback pattern; footer "Recorded with Kolekto" + logo symbol.
/[communitySlug]/[collectionSlug] (CollectionView.tsx)	Who is asking (community line), name, who it is for, kind of collection, fundraiser story, recurring schedule dl, "Working toward" target, description, paused notice (warning tint), closed notice (neutral), contribute form	Cover image as a wide header with rounded bottom; name at display size; "who is asking" as an avatar + name row; schedule and target as stat tiles; paused/closed become Banner warning/neutral with icon.
ContributeForm (ContributeForm.tsx, FindYourself.tsx)	Identify (membership ID entry, confirm details), choose ("What are you paying for?", "Which tickets?", "What are you ordering?", "Common amounts"), "Your details", review and pay summary	Step indicator (1 Identify · 2 Choose · 3 Pay) at the top; option cards per 5.2; amount chips as pills; summary as record card; full-width lg pay button "Pay ₦15,000"; "Secured by Kolekto" line with lock icon under the button.
/payment/fake-checkout	Dev-only checkout	Keep plain; add a "Test checkout" neutral badge so it is never mistaken for the real thing.
/payment/callback (PaymentCallback.tsx)	Status card (icon, title, message, reference, action), receipt, "Secured by Kolekto"	Status result card per 5.2 with the state table in 6.2, illustration per state (section 9), copy fixed (D15), one spinner (D11).
/payment/receipt, ReceiptView.tsx, receipt/pdf	Receipt section, PDF link	Record card; PDF gets logo, emerald rule, cream band, same type hierarchy (D17).
7.2 Sign in and joining
Route	Sections	Redesign
/login	Title, form (email/password and code modes), banners	Split layout ≥ md: left brand panel (pattern + one line of voice copy + illustration), right form card. Phone: logo + form only.
/signup, /verify, /forgot-password, /reset-password	Same pattern	Same layout; verify gets a "check your email" illustration; code input as 6 large boxes.
/accept-invite, /invite/[token] (JoinForm.tsx)	Invite summary, join form, "This link does not work"	Community avatar + "You're invited to join Unity Estate Residents"; broken link uses status result card.
7.3 Onboarding
Route	Sections	Redesign
/welcome (WelcomeOptions.tsx)	Title, two option cards (Create a collection / Set up a community), "Do this later"	Interactive cards with small spot illustrations; fix D1 tokens.
/setup/type (TypePicker.tsx)	Grid of 11 community types	Selectable cards with one icon each (estate = house, cooperative = linked hands avoided → use Users, fellowship, PTA = school, etc.); fix D1.
/setup/create, /communities/new	Name/details form	Form card, live preview of the community avatar.
7.4 Signed in, outside a community
Route	Sections	Redesign
/communities	Top bar; "Communities you manage", "Communities you help with", "Your personal space"; community cards with role, verification and status badges; New community	Interactive cards with community avatar, StatusBadges; empty state illustration.
/account	Profile header + identity badge, profile form, avatar uploader, password form, personal verification, payout accounts list with status	Settings layout: left section nav ≥ lg, cards per section; payout accounts as rows with bank logo placeholder + status badge.
/notifications	List of notification items, empty state	Unread = success-bg left bar; icon per type in a tinted circle; empty state illustration.
7.5 Community workspace (/c/[slug], officers)
Area	Sections	Redesign
Shell (AppShell.tsx)	Sidebar: back link, community name, role; nav (Overview, Collections, Members, Activity, Settings); bell; user footer. Mobile header + slide-out	Section 5.6. Add the community avatar.
Overview (page.tsx, overview-parts.tsx)	Header (name, type, since, status); verification card (verified strip or call-to-action with left bar); stat grid (Members, Officers, Collections, Live now); money panel; collections panel with progress bars and "Withdrawal pending"; recent activity	Stat tiles unified (D9); money panel uses hero money card; progress per 5.8; verification card icon to warning (D19).
Collections list (CollectionsClient.tsx)	Title, New collection, filter chips (All, Open, Drafts, Closed, Archived), list, empty state	Interactive collection cards with cover thumbnail; chips per 5.6.
New collection wizard (new/NewCollectionForm.tsx, ReviewPanel.tsx, editors in collections/*.tsx)	Purpose step, then flow steps (flows.ts), step list, editors: amount, audience, cover, event, fee, items, questions, recurrence, story, suggested amounts, tiers; review panel per type (event, campaign, catalogue, plan, collection)	Stepper with numbered dots and labels; each editor in a base card; the review panel shows a phone-frame preview of the public page; purpose step uses selectable cards with spot illustrations per category (dues, contribution, event, fundraiser, items, other).
Collection detail ([collectionSlug]/CollectionDetailClient.tsx)	Header (name, status badge, transition buttons Publish/Pause/Resume/Close/Archive, preview, settings); tabs Overview, Activity, Who has paid / Contributors, Payments, Check-in, Export	One Tabs component; transitions as primary (forward) + secondary (pause/close) per 5.1.
— Overview tab (FinancialOverview.tsx)	Total raised, Available (with Withdraw), Pending, Total withdrawn; target progress; people stats (expected, paid, yet to pay, still expected); "How these figures fit together"; withdrawals in progress	Available as hero money card; others stat tiles with status icons (Paid = success, Yet to pay = pending); fix D16 copy.
— Payments (MoneyPanel.tsx)	Withdraw dialog, code entry (OTP), owner review, withdrawals list with stage badges, ledger	Withdrawal rows as a timeline (requested → code confirmed → approved → paid) with the status colors in 6.2; OTP boxes as on verify page.
— Activity (PaymentActivity.tsx)	Filters (All, Successful, Pending, Failed, Withdrawals), rows, detail dialog (fees, withdrawal)	Rows: direction icon (ArrowDownLeft money in = success, ArrowUpRight money out = neutral), amount right-aligned, dot badge.
— Who has paid (ObligationsPanel.tsx, ContributorsPanel.tsx, RemindersPanel.tsx)	Obligation table, contributor list with "Member" tag, export, reminders with paid/exempt/not paid	Unified obligation tones (D8).
— Check-in (CheckInPanel.tsx)	Search, attendee list Inside/Left/Not arrived	Large tap targets, big success state when someone checks in.
— Export (ExportPanel.tsx)	Field picker, privacy banner, download	Base card, info banner with Lock icon.
— Settings drawer (SettingsPanel.tsx, CodeSettingsPanel.tsx)	Collection settings sections, member code settings	Base cards; read-only record banner for closed collections.
— Share (ShareCollection.tsx)	Copy link, WhatsApp, email, other	WhatsApp first and largest (most contributors arrive from WhatsApp); add a downloadable share card image (section 9).
— Preview, Continue (preview/, continue/page.tsx)	Phone-frame preview; continue-draft page	Keep; restyle frame.
Members (members/MembersClient.tsx, GroupsManager.tsx, InviteLinkDialog.tsx, MemberIdsPanel.tsx, MemberProfileConfig.tsx)	Members table, pending approval, add member, groups, invite links, member IDs, profile fields	Status labels fixed (D7); table per 5.10; empty state.
Member detail (members/[memberId]/*)	Header + status, edit buttons, Identity, Contact, Groups, Activity, Membership panel	Base cards; badge tones unified with the list.
Settings (settings/*)	General, member email notifications, officers, pending invitations, officer permissions, public page control, withdrawal approvers	Section nav + base cards; danger zone card at the bottom with a danger border.
Verification (verification/page.tsx)	Status badge, checklist (describe, location, contact, owner email, payout account)	Checklist with success/neutral circle icons and a progress count "3 of 5 done".
Activity / audit (activity/page.tsx)	Audit list, "Kolekto staff" tag, empty state	Timeline layout: avatar, actor, action, time (the "every action has a name and a time" value).
7.6 System pages
Route	Redesign
loading.tsx (2)	Skeletons per 5.7; add for collection detail and the public collection page.
error.tsx	Error state with an illustration; copy is already on voice.
not-found.tsx	Illustration + two actions; fix D13.
7.7 Outside the web app
Asset	File	Redesign
Receipt PDF	apps/web/lib/pdf/receipt.ts	Logo top-left, emerald hairline, cream header band, amount in large tabular figure, reference in mono, "Recorded for {community}" footer.
Report PDF	apps/web/lib/pdf/report.ts	Same system; table header band cream; status words, never color alone (prints in black and white).
Emails	apps/worker/src/notification-email-templates.ts, withdrawal-otp-delivery.ts	600px table layout, cream background, white card, logo header (hosted PNG, not SVG — many mail clients drop SVG), emerald button, OTP in large spaced digits.
8. Logo brief
What it must say: coming together (a circle of contributors) and a lasting record. What it must not show: handshakes, piggy banks, stacked coins, cash, wallets (personality doc).

Hard requirements

Works as a 16×16 favicon and a 512×512 app icon.
Works in one color (emerald, evergreen, white on emerald, black for print).
Symbol + wordmark lockup, and symbol alone.
Wordmark: "Kolekto", lower case or title case, custom-adjusted letters, not a default font typed out.
Clear space = height of the "K" on all sides. Minimum symbol size 16px, minimum wordmark width 72px.
Three directions to generate

The circle. A ring of 6–8 rounded segments or dots (members) that close into a complete circle; the gap where the last one joins forms a subtle "K". Reads as "everyone counted".
The ledger K. A "K" built from three horizontal rounded bars (lines in a record book) meeting one vertical bar. Reads as "the record".
The woven mark. A circle of interlocking strands, inspired by the geometry of aso-oke weaving and adire patterns, abstract, not a cultural cliché. Reads as "many threads, one cloth".
Deliverables (Next.js app-router file conventions; read the installed Next.js docs before adding them, per apps/web/AGENTS.md):

File	Size
logo-symbol.svg, logo-wordmark.svg, logo-lockup.svg (+ white versions)	vector
apps/web/app/icon.svg or icon.png	32, 192, 512
apps/web/app/apple-icon.png	180
apps/web/app/favicon.ico	16 + 32
apps/web/app/opengraph-image.png	1200×630
Email header PNG	2× retina, 240px wide displayed
Important about AI and logos: image models produce raster images, often misspell words, and their output may not be protectable as a trademark. Use AI for concept exploration only, then have the chosen mark redrawn as clean vector (by a designer, or traced and corrected by hand in Figma or Illustrator). Do a trademark search on the final mark and name before launch. Never feed competitors' logos into a generator as reference.

9. Illustration and imagery system
9.1 Style
Flat, warm, geometric. Rounded shapes, no outlines or a single 2px evergreen outline, no gradients, soft paper grain at most.
Palette locked to the tokens: emerald #047857, evergreen #0F4C3A, harvest gold #E5A230, honey #FBEFD5, emerald mist #DCF2E8, cream #FAF7F2, ink #1A2420, plus 2–3 skin tones (deep, medium, light brown).
People: Nigerian communities as they really are: elders and young people, aso-ebi, gele, kaftans, agbada, school uniforms, office wear, estate residents. Respectful, never caricature. Faces simple (no detailed features) so they age well and stay consistent across generations of AI output.
Scenes: gathering, sharing a phone, a meeting under a canopy, a treasurer at a table with members around, a WhatsApp-style chat bubble.
Never: cash piles, coins, piggy banks, handshakes, vaults, padlocks as hero objects, stock-photo business people.
Format: SVG in the app (crisp, tiny, can be recolored for dark mode by swapping fills to CSS variables). If AI gives PNG, vectorize, then clean up. Keep each empty-state SVG under 15 KB.
9.2 Where illustrations go
Slot	Size	Subject
Landing hero (/)	560×420	A circle of diverse community members around one phone showing a collection
Login/sign-up brand panel	480×640	Treasurer and members at a canopy meeting, calm
Welcome options	96×96 each	"Create a collection" (a gathering basket of envelopes); "Set up a community" (circle of people)
Collection purpose cards	64×64 × 6	Dues (calendar + check), contribution (hands joining a circle), event (canopy/ticket), fundraiser (rising circle), items (aso-ebi fabric fold), other
Empty: collections	200×160	An empty canopy with chairs being set out
Empty: members	200×160	One person beckoning others to join
Empty: activity	200×160	A fresh open record book
Empty: notifications	200×160	A quiet phone with a leaf
Empty: obligations	200×160	A neat checklist
Payment received	160×160	A circle closing with a gold piece (the gold moment)
Payment pending	160×160	An hourglass with a small circle of people
Payment being checked	160×160	A magnifier over a record line
Payment failed	160×160	A broken link, calm (no red alarm)
Goal reached	240×160	Community celebrating, gold confetti shapes (subtle)
404 / error	240×180	A path that loops back home
Verification	160×160	A badge being stamped on a record
Brand pattern	tileable 240×240	Geometric adire-inspired tile in emerald on evergreen, and gold on cream. Replaces the gradient header (D5) and the flat green bar on cover-less collection cards
Share card (WhatsApp)	1080×1080 and 1200×630	Collection name, community, amount, "Pay on Kolekto" — generated by code (Next.js OG image), not by AI, so the text is always correct
10. AI generation playbook
Works with any image model (Midjourney, Ideogram, DALL·E/GPT image, Imagen, Firefly, Recraft). Recraft and Ideogram are the strongest for vector-style output and readable text; Midjourney for mood exploration.

10.1 Process
Generate the brand pattern and one hero illustration first.
Pick the best one and save it as the style reference for every later prompt (most tools accept an image reference / style reference / seed).
Generate the rest in batches with the same reference, so the set looks like one family.
Vectorize, then fix colors to the exact hex values in 9.1.
Put SVGs in packages/ui/src/illustrations/ (or apps/web/public/brand/) and render them through EmptyState's icon slot.
Never put text inside an AI image; text belongs in HTML.
10.2 Style anchor (paste at the start of every illustration prompt)
Flat vector illustration, warm and calm, geometric rounded shapes, no outlines, no gradients, subtle paper grain, limited palette: deep emerald #047857, evergreen #0F4C3A, harvest gold #E5A230, honey #FBEFD5, emerald mist #DCF2E8, cream background #FAF7F2, ink #1A2420, natural brown skin tones. Nigerian community members, diverse ages, respectful, simple faces without detailed features. Lots of breathing room, centered composition, no text, no logos, no money, no coins, no cash.

10.3 Negative prompt (where supported)
text, letters, words, watermark, logo, cash, coins, banknotes, piggy bank, handshake, vault, gradient, glow, 3D render, photorealistic, glossy, neon, purple, blue, caricature, exaggerated features, cluttered background

10.4 Prompts
Logo direction 1 (circle):

Minimal logo symbol for a community finance app called Kolekto. A ring of seven rounded segments of equal size forming a closed circle, one segment slightly offset so the negative space suggests the letter K. Solid deep emerald #047857 on cream #FAF7F2. Flat vector, geometric, balanced, works at 16 pixels, no text, no gradients, no shadows.

Logo direction 2 (ledger K):

Minimal logo symbol, the letter K constructed from one vertical rounded bar and three horizontal rounded bars like lines in a record book, evergreen #0F4C3A on cream. Flat vector, geometric, strong silhouette, legible at 16 pixels, no text, no gradients.

Logo direction 3 (woven):

Minimal circular logo mark made of interlocking strands woven together, inspired by the geometry of West African aso-oke weaving, abstract and modern, two colors: deep emerald #047857 and harvest gold #E5A230 on cream. Flat vector, simple enough for a favicon, no text.

Wordmark (exploration only, will be redrawn):

Custom wordmark "kolekto" in lower case, friendly geometric sans serif, rounded terminals, slightly open letterforms, evergreen #0F4C3A on cream, flat vector, generous letter spacing.

App icon:

App icon, rounded square, deep emerald #047857 background, a simple cream circular symbol of seven rounded dots forming a ring in the center, flat, no text, no gradient, centered, iOS and Android style.

Brand pattern (tileable):

Seamless tileable geometric pattern inspired by Nigerian adire textile motifs, abstract circles, interlocking rings and dots, evergreen #0F4C3A background with deep emerald #047857 and a few harvest gold #E5A230 accents, flat vector, low contrast so text can sit on it, no text.

Landing hero:

[style anchor] A circle of eight community members of different ages standing together, one elder woman in a gele holding a phone that shows a simple card, a young man in a kaftan, a woman in office wear, a student, all looking at the phone with calm smiles, a soft canopy behind them.

Login panel:

[style anchor] A treasurer seated at a small table under an event canopy with an open record book and a phone, three members standing around looking on with trust, tall vertical composition, lots of cream space at the top.

Empty states (one prompt each, same anchor):

[style anchor] An empty event canopy with a few plastic chairs being set out, one person carrying a chair, sense of something about to begin.

[style anchor] One person waving others over to join a small circle, two people walking toward them.

[style anchor] A fresh open record book on a table with a pen beside it, a small plant, morning light feeling.

[style anchor] A phone lying face up, the screen calm and empty, a single leaf beside it, quiet mood.

Payment states:

[style anchor] A ring of small rounded shapes closing into a full circle, the final piece in harvest gold slotting into place, celebratory but calm, icon-like, square.

[style anchor] A simple hourglass with sand half fallen, a small circle of dots around it, patient mood, icon-like, square.

[style anchor] A magnifying glass over a single line in an open record book, careful mood, icon-like, square.

[style anchor] Two chain links gently separated, calm not alarming, muted stone grey accent, icon-like, square.

Goal reached:

[style anchor] A community group celebrating together, hands raised, simple geometric gold confetti shapes floating, joyful but restrained, wide composition.

404:

[style anchor] A winding path that loops back to a small house with a green door, a signpost with no text, gentle and friendly.

10.5 Licensing and safety checklist
Use a paid plan whose terms grant you commercial rights to the output.
Keep the prompt, tool, date and seed for every asset you ship (a docs/brand/assets-log.md table) in case its origin is questioned.
Do not prompt with "in the style of" a named living artist or another brand.
Check every person image for distorted hands, extra fingers or stereotyped features before use.
11. Voice in the UI (copy fixes found in this audit)
Where	Today	Proposed
PaymentCallback.tsx heading	Payment Successful	Received
PaymentCallback.tsx message	Your payment was successful. Thank you!	Received. Your {amount} is on the record for {community}.
PaymentCallback.tsx failed	Your payment was not successful. Please try again.	Your bank did not confirm this payment. You have not been charged. Try again.
PaymentCallback.tsx headings	Payment Pending / Payment Failed / Payment Abandoned / Payment Under Review / Error	Not received yet / Payment did not go through / Payment timed out / Being checked / We could not find this payment
FinancialOverview.tsx pending hint	…after the T+1 period	Received. Ready to withdraw from tomorrow. (Confirm with the settlement rule before wording a date.)
PaymentCallback.tsx footer	Secured by Kolekto	Keep, add lock icon
"You have not been charged" must only be shown when the code knows no money moved. Check the outcome mapping before changing that sentence.

12. Implementation plan (phased, smallest safe steps)
Each phase is its own branch and PR, reviewable on its own. None of them changes money logic.

Phase 0 — Decide. Owner answers section 13. Generate logo concepts and the pattern with section 10 (no code).

Phase 1 — Tokens and font. packages/ui/src/tokens.css values per section 3, add missing tokens (fixes D1, D2), load the font (D3). No markup changes. Verify: typecheck, lint, unit tests, full e2e; light + dark screenshots of /, /login, /communities, /c/{slug}, a collection detail, a public collection page, and the payment callback; spot-check contrast with a browser tool. Rollback: revert one file plus the layout.

Phase 2 — Status system. Add icon support to Badge, add StatusBadge and lib/status-display.ts (section 6), replace every status map and raw status print (D6, D7, D8). Update e2e specs whose labels change in the same PR. Add unit tests for the status map (every database value has a label, tone and icon).

Phase 3 — Components. In packages/ui: card recipes, stat tile, tabs, one spinner, button variants and buttonClasses(), dialog close icon, warning banner (D9–D14). Then swap the call sites file by file.

Phase 4 — Brand assets. Logo files, favicon, app icon, OG image, brand pattern replacing the gradient (D4, D5), illustrations into empty states and the payment result page.

Phase 5 — Pages. Landing page, auth layout, contributor pay flow stepper, collection detail layout, settings layout (section 7). Do the public pay flow first: it is what most people see.

Phase 6 — Copy sweep. Section 11 and the personality doc's principles, with e2e updates.

Phase 7 — PDFs and emails. D17, D18. Test emails in the local email catcher (npm run email:local) and in Gmail on Android.

After each phase: run typecheck, lint, unit, e2e; screenshot light, dark and 360px-wide mobile; check prefers-reduced-motion.

13. Open questions for the owner
Typography: one family (Inter) or Inter + a heading face?
Logo direction: circle, ledger K, or woven (or generate all three first)?
Tagline: "Every naira, accounted for." (recommended in the personality doc)?
Payment label: keep "Successful" or move to "Received" (touches e2e)?
Should communities be able to set their own accent color for their public page, or is every public page emerald?
Illustrations: AI-generated and cleaned up in-house, or AI concepts handed to an illustrator for a final consistent set?
Dark mode: keep it first-class (it is today) or light-only for the public pages?
