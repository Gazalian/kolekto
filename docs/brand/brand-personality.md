# Kolekto brand personality and voice

Status: **Proposed (2026-11-27).** Companion to
[brand-palette.md](brand-palette.md).

## The insight

In most Nigerian community groups, whoever holds the money also holds the
suspicion. Treasurers keep records in notebooks and WhatsApp screenshots,
members wonder where the money went, and when leadership changes the record
leaves with the old treasurer.

Kolekto changes who owns the record: the community, not the person. That
does two things at once:

- **Members can see** their contribution counted.
- **Honest treasurers can prove** they are honest.

The brand exists to make shared money feel safe to share.

## Brand essence

> **The community's money, in the open.**

Tagline candidates (pick one later, with the logo):

| Line | Strength | Risk |
|---|---|---|
| **Every naira, accounted for.** (recommended) | Concrete, memorable, money-honest | Naira-specific if Kolekto expands beyond Nigeria |
| The community's money, in the open. | States the whole idea | Longer, less punchy |
| Collect together. Keep the record. | Names both jobs | Plainer |

## Archetype: the steward

Kolekto is the trusted steward of the group: the person everyone agrees
should hold the money. Calm, careful, fair to everyone, and keeps the books
so clean nobody has to ask.

It is part **caregiver** (looks after the community and protects the
treasurer's name) and part **sage** (clear, exact, explains why).

## Personality traits

| Kolekto is | But not |
|---|---|
| **Honest:** says exactly where money is | Blunt or cold |
| **Warm:** speaks to people as a community | Chummy, slangy, or jokey about money |
| **Calm:** steady even when something fails | Dull or robotic |
| **Clear:** short sentences anyone can follow | Childish or over-simplified |
| **Respectful:** of elders, officers, and every member equally | Stiff or bureaucratic |
| **Lasting:** dependable across generations of leaders | Old-fashioned |

## Values

1. **Transparency.** Every member can see what the community can see.
2. **Shared ownership.** The record belongs to the community, never to one
   person.
3. **Accountability.** Every action has a name and a time attached.
4. **Respect.** Every contributor matters, whether they give ₦500 or ₦500,000.
5. **Continuity.** Leaders change. The record stays.

## Who we speak to

| Person | What they feel | What Kolekto gives them |
|---|---|---|
| Treasurer / officer | Burdened, sometimes suspected | Proof, order, a clean handover |
| Contributor | "Did my money count?" | Instant, visible confirmation |
| The community | "Where is our money?" | One shared, open record |
| Next leader | "What did they leave me?" | The full history, intact |

Many contributors are older, on low-cost phones, reading outdoors, arriving
from a WhatsApp link. Write for them first.

## Voice principles

The app's existing copy already does much of this well. These principles
make it the rule. "Good" examples are real strings from `apps/web`.

### 1. Say exactly where the money is

Never blur paid, pending, received and withdrawable.

- Good: "Not yet paid, not money received"
- Good: "No payments have been received yet, so there is nothing to withdraw."
- Avoid: jargon such as "T+1 period" or "settled money" in user-facing copy.

### 2. Explain the why

When something cannot be done, say why in plain words.

- Good: "Fixed, because members agreed to it. Close this collection and start
  another if it has to change."

### 3. Never hide anything

Calm about problems, specific about what happened and what to do next.

- Good: "That did not save. Your earlier steps are still saved — try again."
- Good: "An unexpected error happened. Nothing was silently retried or hidden."

### 4. Credit the community, not the app

The community is the subject. Kolekto is the record-keeper.

- Prefer: "Recorded for Unity Estate Residents"
- Avoid: "Kolekto has saved your payment"

### 5. Write for every member

Short sentences. Common words. Nigerian English is the default reader; no
slang, no Americanisms that read as foreign.

- Use the words communities already use: **dues, levy, contribution,
  members, officers, community**.
- Avoid platform words: users, customers, transactions, wallet, onboarding.
- Money is always `₦25,000`: naira sign, comma thousands, no kobo unless
  kobo are non-zero.

### 6. Celebrate together, quietly

When a goal is reached, it is the community's win. One warm line, a gold
moment in the UI, no confetti or exclamation storms.

- Prefer: "Unity Estate reached its goal. Thank you, everyone."

## Tone by moment

| Moment | Tone | Example |
|---|---|---|
| Contributor paying | Reassuring, brief | "You're paying ₦15,000 to Unity Estate Residents." |
| Payment confirmed | Warm, certain | "Received. Your ₦15,000 is on the record." |
| Treasurer managing | Precise, efficient | "48 paid · 29 pending · ₦720,000 received" |
| Something failed | Calm, specific, next step | "Your bank didn't confirm this payment. You haven't been charged. Try again." |
| Withdrawal / approval | Formal, exact | "Approved by Ada Okafor, 14 Nov, 3:42 pm." |
| Leadership handover | Respectful, continuous | "You now look after the record for Unity Estate Residents." |
| Goal reached | Warm, communal | "Unity Estate reached its goal. Thank you, everyone." |

## Mechanics

- Sentence case for buttons, headings and labels.
- Buttons start with a verb: "Pay ₦15,000", "Share link", "Approve withdrawal".
- No "please", no "successfully", no "e.g." (use a real example instead).
- No exclamation marks in system copy.
- Contractions are fine ("you're", "didn't") except in formal records
  (approvals, audit entries, receipts).

## How the personality shows up visually

| Trait | Visual expression |
|---|---|
| Honest, calm | Deep emerald and evergreen, generous space, no visual noise |
| Warm, communal | Cream backgrounds, harvest gold for shared wins |
| Clear | Big readable numbers, one primary action per screen |
| Lasting | Restrained, timeless shapes over trendy effects |

For the logo, the mark should suggest **coming together** (a circle of
contributors, gathering) and **a lasting record**. Avoid clichés: handshakes,
piggy banks, coins stacking, cash icons.

## Open questions

- **Local languages.** Should Pidgin, Yoruba, Hausa and Igbo versions come
  later? English first is assumed for now.
- **Tagline.** Choose alongside the logo.

## Next

- Typography
- Logo
- Copy sweep of `apps/web` against these principles (after this is approved)
