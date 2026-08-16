# Updraft

**Think clearly about whether it worked.**

Updraft walks you through the evidence-based practice cycle — Ask, Acquire,
Appraise, Apply, Assess — and keeps track of what you believe and how sure you
are, as evidence and results come in.

It is built for people who are trying to make something better for someone: a
social worker, a teacher, a clinician, a service manager. You do not need
statistics to use it. This README explains everything it does, in order, without
assuming any.

---

## Contents

- [The problem it solves](#the-problem-it-solves)
- [The one idea](#the-one-idea)
- [The five stages](#the-five-stages)
- [How the maths works, in plain language](#how-the-maths-works-in-plain-language)
- [What the assistant does, and what it is not allowed to do](#what-the-assistant-does-and-what-it-is-not-allowed-to-do)
- [Privacy](#privacy)
- [Running it](#running-it)
- [How the code is arranged, and why](#how-the-code-is-arranged-and-why)
- [What is verified, and what is not](#what-is-verified-and-what-is-not)

---

## The problem it solves

The evidence-based practice cycle is decades old and almost nobody completes it.
Not from laziness — from cost. Steps two and three (find the evidence, judge how
good it is) take hours of specialist work, so in practice people either skip
them or lean on whatever they read last.

Two things follow. First, most practice decisions are made on evidence nobody
appraised. Second — and worse — the last step, checking what actually happened,
gets skipped almost entirely. Plans get made and never revisited, so nothing is
ever learned from them.

Updraft collapses the cost of the middle steps and puts real weight on the last
one, while leaving every judgement to you.

---

## The one idea

**How good your evidence is should control how sure you are allowed to be.**

That sounds obvious and is almost never implemented. Most tools — and most
heads — treat "there is a study" as roughly equivalent to "we know". Updraft
makes the link mechanical:

- Strong, directly relevant evidence → a **narrow** belief. You are entitled to
  be confident.
- Weak or distant evidence → a **wide** belief. You are not.
- Sources that **disagree** with each other → **wider still**, because their
  disagreement is itself telling you something.

You never see a single number without the range around it. There is no way to
make the app show one — the chart component has no setting that hides the
interval.

You can watch this happen. The **Prior Studio** steps through your sources one
at a time and shows the belief move. In the test run recorded in
`scripts/e2e-cycle.mjs`, a before-and-after study claiming an effect of 0.8 —
nearly double what the randomised trial found — shifts the belief by 0.03,
because it is low-certainty evidence and counts for about a quarter of its face
value. Nobody has to take that on trust; it is on screen, with the arithmetic
next to it.

---

## The five stages

### 1. Ask

Turn a vague goal into a question that can actually be answered. The format is
**PICO**:

| | |
|---|---|
| **P**opulation | Who exactly? Not "clients" — "adults over 60 with disrupted sleep after a bereavement". |
| **I**ntervention | What change are you considering? |
| **C**omparison | Compared with *what*? Usually "what we do now". |
| **O**utcome | What would change, and how would you measure it? |

Comparison is the field everyone wants to skip, and skipping it is usually the
moment you discover the question was not answerable. "Does mindfulness help?"
cannot be searched for or tested. "For these people, does mindfulness rather
than the waiting list change this measurable thing?" can.

You also commit here to **how big a change would be worth having** — before any
data exists. See [Apply](#4-apply) for why that timing matters so much.

### 2. Acquire

Find what is already known, and record how you looked. Every source gets a
citation and a note of how you found it. A source with no trail is a rumour.

Version 1 works from what you paste in — an abstract is enough. It does not
search databases for you.

### 3. Appraise

Decide honestly how much each source is worth. Two separate judgements, because
they fail independently:

- **Certainty** (high / moderate / low / very low) — how much you trust what
  this study found. Based on its design and its flaws.
- **Applicability** (direct / close / partial / distant) — how much the people
  and setting resemble yours.

A flawless trial of people unlike yours is high-certainty and low-applicability,
and it should inform you less than its methods alone suggest.

**You type the numbers.** The assistant grades quality; the effect size and its
margin of error are typed by the person who read the paper. This is not a
policy — the assistant's reply has no field for a number, so there is nothing
for it to fill in wrongly.

### 4. Apply

Two things happen here.

First, the **Prior Studio** builds your belief in front of you, source by
source, then asks how well the evidence transfers to your situation. That last
step can only make you *less* certain, never more. Deciding your clients differ
from the studied ones is a reason to widen, not narrow — otherwise the app would
become a machine for laundering hunches into confident numbers.

Second, you commit a **decision rule**: what counts as worthwhile, how sure you
would need to be to continue, how unsure to stop.

Committing that rule *before* the results exist is the single most important
discipline in the whole app. In six weeks you will have data, and data is
persuasive. A bar set afterwards lands just below whatever happened — not
through dishonesty, but because it is genuinely hard to judge a number you
worked for against a standard you have not written down. This is why clinical
trials must register their outcomes before they start, and it is why Updraft's
records cannot be edited: a threshold with a timestamp is a commitment; one
without is a story.

### 5. Assess

The step everyone skips. Log what actually happened; the belief updates and you
watch it move.

Three things push against skipping it:

- A check-in that is overdue says so, visibly, until you do it.
- A cycle with no outcomes logged is **"waiting on outcomes"**, never
  "complete". You can abandon it explicitly, which is honest. You cannot let it
  quietly finish.
- The app will not read a verdict off fewer than three check-ins. Two points
  make a line, and a line always looks like a trend.

Then the cycle closes: what you believe now becomes the starting point for the
next question, widened slightly because time will have passed.

---

## How the maths works, in plain language

You do not need this section to use Updraft. It is here because you should be
able to find out what the app is doing to your evidence, and because the
owner is learning this alongside building it.

### A belief is a shape, not a number

Updraft never stores "the effect is 0.4". It stores something more like *"most
likely around 0.4, but realistically anywhere from 0.05 to 0.75, and almost
certainly not above 1.0"* — a whole shape describing how much you believe in
each possible answer.

It stores that shape by chopping the range of possible answers into several
hundred slices and recording how much belief sits on each. That sounds crude and
is deliberate. The obvious alternative is to store a tidy bell curve, which is
smaller and neater — and which cannot represent the most important case there
is: **two good studies that flatly disagree**. The honest belief there has two
humps ("either this works well or it doesn't, and I can't yet tell which"). A
bell curve would average them into a confident middle value that nobody actually
holds.

### Bayes' rule, in one paragraph

You believe something. New evidence arrives. For every possible answer, ask: *if
that answer were the true one, how likely was I to see what I just saw?* Multiply
your existing belief by that, then rescale so it all adds to 1.

Answers that predicted the data well gain belief; answers that predicted it badly
lose belief. Nothing is ever ruled out completely unless the evidence says it is
impossible. That is the entire mechanism, and it runs every time you add a
source or log a check-in.

### How a grade becomes arithmetic

Each source's evidence is raised to a power between 0 and 1 before it is folded
in. That power is its weight:

| Certainty | Weight | Which is the same as saying… |
|---|---|---|
| High | 1.00 | its margin of error was as reported |
| Moderate | 0.60 | its margin of error was 1.3× wider |
| Low | 0.30 | its margin of error was 1.8× wider |
| Very low | 0.10 | its margin of error was 3.2× wider |

That equivalence is not a metaphor — it is proved as a unit test in
`src/engine/grid.test.ts`. Treating a study as "worth 30%" is mathematically
identical to saying its error bars were 1.8 times wider than the authors
claimed, which is a fair description of what a serious methodological flaw does.

Applicability multiplies on top, so a high-certainty but distant study
(1.00 × 0.25) ends up counting slightly *less* than a low-certainty but directly
relevant one (0.30 × 1.00). That is intended: you need a source to be both sound
and relevant.

### Why disagreement widens the answer

If four studies find roughly the same thing, their agreement is evidence that the
effect is stable, and combining them gives you a tight answer.

If they find wildly different things, something real is going on — the effect
depends on the setting, or somebody's methods are wrong — and the honest response
is to become **less** sure, not more. Updraft measures how much the sources
scatter beyond what chance explains, and widens the belief accordingly.

One subtlety worth stating, because getting it wrong is easy and invisible: that
scatter is measured against each study's **originally reported** precision, not
its quality-discounted precision. Otherwise discounting weak studies would also
excuse their contradictions — "of course they disagree, we already said they were
noisy" — and a pile of weak, flatly contradictory sources would come back
reporting no disagreement at all. How much effects genuinely vary between
settings is a fact about the world; how much you trust each write-up is a fact
about the write-ups. Discounting the second must not erase the first.

### The answer is a prediction, not a summary

A published meta-analysis estimates the average effect across the studies it
pooled. That is not your question. You are asking what will happen in **your**
setting, which is a new one that nobody studied.

Predictions are always wider than summaries, so Updraft returns the wider,
correct one. This has a consequence worth knowing: **evidence about other
settings saturates.** No number of external studies can tell you precisely what
will happen with your clients, because you never observe your own setting by
reading about somebody else's. Only your own outcomes can narrow that last gap —
which is another reason the Assess stage matters.

Full detail, including the formulas and where they came from, is in
[`docs/MATH.md`](docs/MATH.md).

---

## What the assistant does, and what it is not allowed to do

Updraft can use Claude to draft four things: a structured question, a search
strategy, a quality appraisal, and questions to ask yourself about how well the
evidence transfers.

**Everything it produces is a draft you must confirm, one item at a time.**
There is no "accept all" button. That absence is deliberate and permanent: a user
who accepts twelve grades with one tap has not appraised twelve sources.

Three hard limits, each enforced by structure rather than by instruction:

**1. It cannot supply a number.** The appraisal response has no field for an
effect size. A prompt change cannot introduce one, and there is a test asserting
the field does not exist.

**2. It must quote its evidence.** Every factual claim it makes about a source
comes with the exact wording from *your* pasted text that supports it, and the
app checks that wording is really there. A quote that is not found is flagged
loudly, next to the claim it was meant to support.

The check is strict — it forgives only differences that carry no meaning
(spacing, curly quotes, capitalisation). Fuzzy matching would be worse than
nothing, because "close to the source" is exactly where a fabricated statistic
hides. There is a test for the hard case: a sentence lifted from the abstract
with one number changed. It is caught.

**3. Nothing reaches the maths unverified.** A source only counts once you tick
the box saying you read it and the record is accurate. Until then it sits in the
table, visible, contributing nothing.

**The app works with no assistant at all.** Every assisted step has a template
path, and the end-to-end test runs with no API key configured — every step falls
back, and the cycle still completes. Templates give you structure (the right
questions, in the right order) rather than a worse guess.

---

## Privacy

**Updraft has no field for anyone's name, and you should not type one.**

The cheapest way to keep sensitive information safe is not to have it. A field
that does not exist cannot leak, cannot be subpoenaed, and cannot be exposed by
a bug written next year. Updraft works perfectly well with "a client in their
sixties with disrupted sleep" and gains nothing from a name.

People will type sensitive things into free-text boxes anyway — that is a fact
about being busy, not a character flaw — so:

- Every free-text field is treated as sensitive, whatever it was meant to hold.
- Before saving, the app scans your text for things that look like they identify
  someone (email addresses, dates of birth, ID numbers, titled names) and warns
  you. **That check runs in your browser**; nothing is sent anywhere to perform
  it. It warns rather than blocks, because a tool that refuses to save gets
  worked around within a week.
- **Export everything** and **delete everything** are on the front page, not
  buried in settings. Delete means the records are gone — not a flag, not a
  thirty-day holding area.

**Where your writing is stored** depends on how you run it. With no Firebase
project configured, everything stays in your browser and nothing is sent to a
server. Note what that does and does not buy you: browser storage is not
encrypted, so it is private from the network, not from anyone with access to
your computer.

With Firebase configured, cycles are stored in your account, and the security
rules deny everything by default and allow only the owner. Those rules are
tested against a real emulator — 22 tests organised around what an attacker
would try — because rules that have only been read are rules whose behaviour is
a guess.

**When you use the assistant**, the text for that one step is sent to Anthropic
for processing. The key lives on the server and never in your browser. The
assistant never sees your other cycles.

---

## Running it

```bash
npm install
npm run verify        # typecheck + all tests
npm run dev           # http://localhost:3000
```

No configuration is needed. With no `.env`, Updraft runs entirely in your
browser with template-based assistance — a fully supported way to use it.

To enable the assistant, create `.env.local`:

```bash
ANTHROPIC_API_KEY=sk-ant-...
```

That variable has no `NEXT_PUBLIC_` prefix, and that is the whole security
boundary. In Next.js, a variable named `NEXT_PUBLIC_ANYTHING` is compiled into
the JavaScript sent to every visitor. There is no warning if you get it wrong:
the app works perfectly and your key is in the page source. `src/lib/config.ts`
is the only file that reads environment variables, and it is split into two
clearly labelled halves so that putting a secret in the wrong one looks wrong.

To store cycles in Firebase instead of the browser, add the
`NEXT_PUBLIC_FIREBASE_*` variables from your project config. Those *are* public
by design — they identify the project and authorise nothing. What protects the
data is `firestore.rules`.

### Tests

```bash
npm test              # 200 unit tests
npm run test:rules    # security rules, against the Firestore emulator (needs Java)
npm run test:e2e      # one full cycle in a real browser (see the script header)
```

---

## How the code is arranged, and why

```
src/engine/     the maths. zero dependencies, zero imports from outside itself
src/domain/     what a cycle is: the event log, the schemas, the privacy scanner
src/ai/         the four assistants, their prompts, and the quote checker
src/lib/        configuration, storage, identifiers
src/components/ the interface
src/app/        pages and the one server route that talks to the model
```

Three arrangements are load-bearing.

**The engine imports nothing.** No React, no Firebase, no network, no clock, no
randomness. Same input, same output, always. That is what makes it possible to
say the maths has been *checked* rather than *looked at*: every claim in this
README is one fast test away from being proved or disproved. Had the engine
imported a database, testing "does a low-quality study widen the prior?" would
mean standing up a database — so it would be done rarely, so it would not be
done, and the most important code in the product would be the least tested.

**History is append-only.** A cycle is not a record that gets edited; it is the
list of things that happened, replayed to work out the current state. Correcting
a mistake adds a new event that supersedes the old one, and both stay visible.
This is what turns "I committed that threshold before I saw the results" from a
claim the interface makes about itself into a checkable fact. The Firestore
rules enforce it on the server — event documents can be created and never
updated — so the guarantee does not depend on the app behaving.

**Beliefs are never stored, only derived.** Because the engine is deterministic,
the event log fully determines every curve. There is no second copy of the maths
that can drift from the first, and an export stays readable by a human rather
than being pages of numbers.

---

## What is verified, and what is not

Being straight about this is part of the point of the app.

**Verified:**

- 200 unit tests; 96%+ coverage of the engine.
- The engine's grid arithmetic is checked against textbook formulas with exact
  answers (Normal–Normal and Beta–Binomial conjugate updates), so the
  approximation is pinned, not assumed.
- Every claim in [The one idea](#the-one-idea) is a test that can fail.
- Security rules run against a real Firestore emulator: 22 tests covering
  cross-user reads and writes, ownership forgery, and attempts to edit history.
- One complete cycle driven through a real browser at phone size, with no API
  key, producing the screenshots the Prior Studio section describes.
- `tsc --noEmit` clean; production build clean.

**Not verified:**

- **The live model call.** No API key was available in the environment where
  this was built, so the request to Anthropic is written against the documented
  API shapes but has never been executed. Its *failure* behaviour is tested, and
  the architecture is built so that any failure — unreachable, refused,
  malformed, misconfigured — degrades to the template path with the reason shown
  to the user. But the happy path is unrun. Set a key and try it before relying
  on it.
- **Firestore in production.** The adapter and the rules are written and the
  rules are emulator-tested, but no live Firebase project was connected. Local
  browser storage is the path that has actually been exercised end to end.
- **Real users.** Nobody who is not the author has used this on a real question.

---

## Documentation

- [`docs/MATH.md`](docs/MATH.md) — the engine in full, including where it
  departs from standard practice and why
- [`docs/DATA_DICTIONARY.md`](docs/DATA_DICTIONARY.md) — every stored field
- [`docs/DECISIONS.md`](docs/DECISIONS.md) — the choices made, with reasoning
  and what would change them

---

## What Updraft is not

It is a thinking tool, not advice. It does not know your situation, cannot
examine anyone, and nothing it produces is a clinical recommendation. Every
output is a summary of *your* evidence and *your* judgements. The decisions, and
the responsibility for them, stay with you.

One more thing worth naming: there are two well-known frameworks called "the
5 A's". This app implements the evidence-based practice cycle (Ask, Acquire,
Appraise, Apply, Assess). The other one is a smoking-cessation counselling model
(Ask, Advise, Assess, Assist, Arrange). They are unrelated.
