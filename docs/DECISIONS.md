# Decision log

What was decided, why, and what would change it. Entries are append-only —
superseding a decision adds a new entry rather than editing the old one, for the
same reason cycle history is append-only.

---

## D1 — The name is Updraft

**Decided.** The project plan listed the name as an open decision and flagged
that it had to be settled before UI copy was written. It has been: Updraft
(updating + lift).

Kept because it is short, unclaimed in this space, and describes the mechanism
rather than the domain — so it does not narrow the audience to clinicians.

Cheap to reverse: the name lives in one constant, `BRAND` in `src/lib/config.ts`.
Changing it is a one-line edit, not an archaeology exercise.

---

## D2 — Auth is local-first, with Firebase as an option

**Decided.** The plan recommended Firebase Auth from day one, reasoning that
security rules need an identity to secure against. That reasoning is right, and
the rules do key off `request.auth.uid`.

But an app that cannot run without a configured Firebase project cannot be
tried, developed, or tested without credentials — and some people should not put
this data on someone else's computer at all. So storage is an interface with two
implementations, and local-only is a **supported way to run**, not a degraded
mode: same interface, same ownership checks, same export and delete.

Local mode generates a real random identifier rather than hardcoding
`"local-user"`, so the ownership code paths run in both modes and are exercised
by every test.

**What would change this:** wanting the same cycles on a phone and a laptop.
That needs an account, and the Firestore path is written and rules-tested for
exactly that.

**Not verified:** no live Firebase project was connected. See README,
"What is verified".

---

## D3 — Neutral "change" language, not clinical language

**Decided,** per the plan's recommendation. Copy says "your question", "your
evidence", "your situation". The examples use a sleep-after-bereavement case
that reads naturally for social work, nursing, therapy or teaching.

Two reasons. It serves the actual audience — the same cycle is run by people who
would be put off by clinical framing. And it keeps the app away from
medical-advice drift: an app that says "your synthesised belief given your
evidence" is doing something different from one that says "recommended
treatment", and the language is most of that difference.

Tested: no decision rationale may contain "you should", "we recommend", or
"prescrib".

---

## D4 — No live literature APIs in v1

**Decided,** per the plan's recommendation. V1 takes pasted text.

The forcing function matters more than the convenience. Pasting makes the user
read the source, which is the moment provenance becomes real rather than
administrative. It also makes the grounding check possible at all: the assistant
must quote *your* pasted text, which only works if there is pasted text.

**What would change this:** it is the most requested feature this app does not
have. A v2 integration should keep the paste path, and anything auto-imported
should arrive unverified, exactly like anything else.

---

## D5 — Warm cream and sage, reused from the owner's existing system

**Decided,** per the plan's recommendation.

Not only continuity. This app asks people to sit with uncertainty and sometimes
to conclude that something they hoped would work does not. A cold clinical
interface makes that read as a verdict; a warm one makes it read as thinking.

Three colours carry meaning and are never used decoratively: `--belief`,
`--prior`, `--caution`. Dark mode lightens them rather than swapping them, so a
curve does not change identity between themes.

---

## D6 — Grid distributions rather than parameterised ones

**Decided.** See [`MATH.md` §1](MATH.md#1-how-a-belief-is-represented).

The deciding factor: a `{mean, sd}` pair cannot represent two credible studies
that disagree, and honest representation of conflicting evidence is a core
product claim. A representation that cannot express the claim cannot support it.

**Cost accepted:** approximation error, controlled by 401 slices and by tests
checking the grid against closed-form conjugate answers.

---

## D7 — GRADE is adapted per-source, which is a real simplification

**Decided, with a caveat that should be read.**

GRADE rates a **body** of evidence across five domains. Updraft asks the user to
rate **each source**. That is a genuine departure and worth being honest about.

Why it is acceptable here: the user is not producing a guideline, they are
deciding how much each thing they read should move them, and per-source
judgement is what that decision actually requires. The domains are asked in
plain language, and the fallback heuristic can only ever downgrade.

**Where it distorts:** GRADE's "inconsistency" domain is about disagreement
*between* studies and cannot be assessed per-source. Updraft handles it
separately and mechanically, via the heterogeneity calculation, which is
arguably better than asking a non-specialist to eyeball it — but it means a
Updraft grade is not a GRADE rating and should not be reported as one.

**Publication bias is not modelled at all.** See
[`MATH.md` §9](MATH.md#9-what-is-not-modelled).

---

## D8 — The assistant cannot supply numbers, structurally

**Decided.** The appraisal response schema has no field for an effect size.

A prompt saying "do not invent statistics" is an instruction, and instructions
are followed *most* of the time — a poor standard for the one part of the
product where being wrong is indistinguishable from being right. A schema with
no such field is followed every time, and a test asserts the field does not
exist so a future edit cannot quietly add one.

The same reasoning produced the quote-grounding requirement: every factual claim
arrives with verbatim supporting text, and the app checks it is really there.

---

## D9 — Default model is `claude-opus-5`

**Decided.** Configurable via `UPDRAFT_ASSISTANT_MODEL`.

The assistant's jobs are judgement-heavy: reading a methods section for risk of
bias, noticing a question has no comparison group. Those are exactly the tasks
where a weaker model produces confident, plausible, wrong answers. Since every
output is human-confirmed anyway, the cost of a bad draft is paid in the user's
attention, which is the most expensive resource in the system.

---

## D10 — Append-only history, enforced server-side

**Decided.** A cycle is the list of things that happened, replayed. Corrections
are new events; both stay visible.

The reason is narrow and important: the app's central discipline is committing a
decision rule *before* results exist. That is only meaningful if it provably
happened. Editable records make the guarantee unfalsifiable.

The Firestore rules have no update rule for event documents — the absence *is*
the feature — so it does not depend on the client behaving. Deleting a whole
cycle is still allowed, because erasing your own data is a right, not a rewrite.

---

## D11 — No "accept all", ever

**Decided, and treated as permanent.**

It is the single most obvious convenience this app could add, and it would
destroy the thing the app is for. The per-item confirmation is not paperwork
between the user and their answer — it *is* the appraisal. A user who accepts
twelve grades with one tap has not appraised twelve sources; they have laundered
a model's opinion into a number that then drives a decision about a real person.

Recorded here because the pressure to add it will recur, and the note in
`ui.tsx` next to `ConfirmRow` says the same thing at the point of temptation.

---

## D12 — Charts share one fitted axis per sequence

**Decided during browser testing**, replacing the original full-range axis.

Rule: a chart's scale must not be refitted per curve, or a belief doubling in
width would look identical to one halving — the animation would show nothing.
But drawing the full theoretical −3..3 range squeezed every real belief into a
sliver of a phone screen.

Resolution: one axis per sequence, fitted to the widest belief that will appear.
Comparability preserved, space used. Implemented as `sharedDomain()`.

---

## D13 — The evidence list is an accordion

**Decided during browser testing.** Originally every source card stayed
expanded.

With three sources on a phone that was already a wall of near-identical
appraisal forms, and it was not obvious which fields belonged to which paper —
a live confusion, since the fields decide what the maths does. One card open at
a time; it collapses on save.

Found by driving the app rather than by reading it, which is the argument for
having done that.

---

## Open, and deliberately not decided here

- **Check-in reminders beyond the in-app overdue notice.** Real notifications
  need a service worker or email, and both need infrastructure decisions the
  owner should make. The data model supports it: `firstCheckInDue` is stored,
  and status derivation already treats an un-assessed cycle as unfinished.
- **The research workstream.** The plan called for a verified annotated
  bibliography and a design-implications memo before UI copy was finalised. UI
  copy has been written from the frameworks as generally documented; the
  verification pass has not happened. `MATH.md` §10 lists working references,
  labelled as such.
- **Multiple outcomes per cycle.** Currently one. Harms, in particular, deserve
  a second tracked outcome rather than a note.
