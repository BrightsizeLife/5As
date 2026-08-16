# Data dictionary

Every field Updraft stores. Definitions live in `src/domain/schema.ts` (shapes)
and `src/domain/events.ts` (the log).

**Two things are not in this document, and their absence is the point:**

- **No field identifies a person.** No name, date of birth, contact detail,
  record number or address. Data that is never collected cannot leak.
- **No belief curve is stored.** Every distribution is recomputed from the
  events that produced it. There is no second copy of the maths to drift from
  the first, and an export stays readable.

---

## Storage layout

```
users/{userId}                        preferences only
users/{userId}/cycles/{cycleId}       metadata for listing — derived, updatable
users/{userId}/cycles/{cycleId}/events/{eventId}
                                      the source of truth — create-only, never updated
```

Ownership is part of the path, so a user cannot even name a document belonging
to someone else. Enforced by `firestore.rules` and re-checked in both storage
adapters.

---

## Cycle metadata

| Field | Type | Notes |
|---|---|---|
| `id` | id | Immutable. Pinned by the rules on update. |
| `ownerId` | id | Must match the path. Pinned on update, so a cycle cannot change hands. |
| `title` | text ≤ 200 | User-supplied. Sensitive: people name cycles after situations. |
| `createdAt` / `updatedAt` | ISO timestamp | `createdAt` pinned on update. |
| `status` | enum | `active` · `awaiting-outcomes` · `complete` · `abandoned` |
| `stage` | enum | Last stage reached. Navigation only; not a lock. |
| `previousCycleId` | id? | Set when continuing from a completed cycle. |
| `schemaVersion` | `1` | Rejected by the rules if anything else. |

**`status` is derived, never set directly.** A cycle with a plan and no outcomes
is `awaiting-outcomes` however long ago it started and however much the user
would like to move on. `complete` requires a written review. This is the data
model refusing to let a cycle quietly finish at the interesting part.

---

## The event log

Every event carries `id` (matching its document id), `at` (ISO timestamp) and
`type`.

| Type | Payload | Notes |
|---|---|---|
| `cycle.started` | `title`, `previousCycleId?`, `carriedPrior?` | |
| `question.set` | `question: Pico` | A later one supersedes; both stay in the log. |
| `search.strategySet` | `strategy: SearchStrategy` | |
| `source.added` | `source: EvidenceSource` | |
| `source.appraised` | `sourceId`, `appraisal`, `result?` | Re-appraising is a new event. |
| `source.verified` | `sourceId`, `verified` | The gate into the maths. |
| `source.included` | `sourceId`, `included`, `reason?` | Set aside without deleting. |
| `source.removed` | `sourceId`, `reason?` | Removed from the table, not from history. |
| `prior.committed` | `prior: CommittedPrior` | |
| `plan.committed` | `plan`, `revisionReason?` | Revision requires a reason. |
| `observation.logged` | `observation: ObservationRecord` | |
| `observation.corrected` | `observationId`, `observation`, `reason` | Reason required. |
| `cycle.reviewed` | `review: CycleReview` | |
| `stage.advanced` | `stage` | |
| `cycle.abandoned` | `reason` | Honest ending, distinct from silence. |

**Corrections never destroy.** Fixing a mis-typed grade appends a superseding
event; both remain. In an editable system, correcting a mistake erases the
evidence you ever thought otherwise — which is precisely what makes "I committed
that threshold in advance" checkable or not.

---

## Pico — the question

| Field | Type | Notes |
|---|---|---|
| `population` | text ≤ 500 | **Sensitive.** Describe the situation, not the person. |
| `intervention` | text ≤ 500 | |
| `comparison` | text ≤ 500 | The field people skip. |
| `outcome` | text ≤ 500 | |
| `measure` | text ≤ 500 | How it will actually be measured. |
| `outcomeKind` | `continuous` \| `proportion` | Fixes the parameter and its scale. |
| `meaningfulChange` | number | The smallest change worth having. Set during Ask, used as the Apply threshold. |
| `authorship` | enum | See below. |
| `reasoning` | text ≤ 4000? | The assistant's visible reasoning, when it drafted this. |

`meaningfulChange` is captured in **Ask**, before any evidence is gathered, so it
cannot drift toward whatever the results turn out to be.

---

## Authorship — who wrote this

Present on every artefact a model can touch. Not decoration: it is how the
interface can always show what a machine wrote and whether a human has looked.

| Value | Meaning | Counts as approved? |
|---|---|---|
| `user` | The user typed it | ✅ |
| `ai-draft` | A model wrote it; nobody has confirmed | ❌ |
| `ai-confirmed` | A model wrote it; user accepted as-is | ✅ |
| `ai-edited` | A model wrote it; user changed it, then accepted | ✅ |
| `template` | The offline fallback produced it | ❌ |

---

## EvidenceSource

| Field | Type | Notes |
|---|---|---|
| `id` / `label` | id / text ≤ 300 | |
| `provenance.citation` | text ≤ 1000 | Enough to find it again. |
| `provenance.url` | url ≤ 2000? | |
| `provenance.accessedAt` | ISO timestamp | |
| `provenance.foundVia` | text ≤ 500 | Which search, which database, or who sent it. Turns a search into a repeatable one. |
| `extract` | text ≤ 20000 | What the user pasted. The **only** text the assistant may use, and what quotes are checked against. |
| `result` | StudyResult? | **Typed by the user.** No assistant field can produce it. |
| `appraisal` | Appraisal? | |
| `verified` | boolean | User confirms they read it and the record is accurate. |
| `included` | boolean | Parked without deleting (duplicate, superseded). |

**A source reaches the maths only when `verified && included && result && appraisal`.**
Checked in the domain layer *and* independently in the engine, so calling the
engine directly cannot bypass it.

### StudyResult

| Kind | Fields | Constraint |
|---|---|---|
| `continuous` | `estimate`, `se` | `se > 0`; estimate within the scale range |
| `proportion` | `successes`, `trials` | integers; `0 ≤ successes ≤ trials`; `trials > 0` |

### Appraisal

`grade` (high · moderate · low · very-low), `applicability` (direct · close ·
partial · distant), plus the five domains in the user's words — `design`,
`sampleSize`, `riskOfBias`, `directness`, `precision` — with `authorship` and
optional `reasoning`.

---

## CommittedPrior

| Field | Notes |
|---|---|
| `adjustment.similarity` | very-similar · similar · somewhat-different · very-different |
| `adjustment.expectation` | much-worse · worse · as-studied · better · much-better |
| `adjustment.rationale` | text ≤ 4000, **required**, minimum 15 characters |
| `summary` | `mean`, `sd`, `median`, `ci95Low`, `ci95High` |
| `committedAt` | ISO timestamp |

The rationale is required by the engine, not just the form. A committed prior
without a reason is a number with no argument behind it — and it is what the
user reads back in Review.

Only the **summary** is stored. Reconstructing the curve assumes a bell shape; a
two-humped posterior returns as one wide hump with the same centre and spread.
Documented in [`MATH.md` §7](MATH.md#7-updating-from-your-own-outcomes).

---

## InterventionPlan

| Field | Notes |
|---|---|
| `whatWillBeDone` | text ≤ 4000. **Sensitive** — most likely place a name gets typed. |
| `howItWillBeMeasured` | text ≤ 2000 |
| `measurementSchedule` | text ≤ 500. Vagueness here is why Assess never happens. |
| `baselineNote` | text ≤ 2000? |
| `threshold` | number — what counts as worthwhile |
| `continueIfProbabilityAbove` | 0–1 exclusive |
| `stopIfProbabilityBelow` | 0–1 exclusive; must be **below** the continue threshold |
| `firstCheckInDue` | ISO timestamp — drives the overdue notice |
| `committedAt` | ISO timestamp |

The three rule numbers land in an append-only log with a timestamp. That is the
entire mechanism separating a commitment from a rationalisation.

---

## ObservationRecord

| Field | Notes |
|---|---|
| `id`, `at` | |
| `result` | StudyResult, same shapes as evidence |
| `note` | text ≤ 2000? **Sensitive** — free text about what happened. |
| `adherence` | `as-planned` · `partly` · `not-really` |

`adherence` separates "it did not work" from "we did not do it". An outcome from
an intervention that was never really delivered says nothing about the
intervention.

---

## CycleReview

`whatTheEvidenceSaid`, `whatWeBelieved`, `whatHappened`, `whatWeBelieveNow`
(each ≤ 4000), plus `nextQuestion?` and `reviewedAt`.

Pre-filled from the record so the user edits a true account rather than
reconstructing one. The pre-fill is derived from events, so it cannot flatter: if
the belief went down, the draft says so.

---

## Export

`exportAll()` returns every cycle's metadata and complete event list as readable
JSON, with a note explaining that curves are recomputed from events and this is
therefore the complete record.

Two tested properties: it is **complete** (a real answer to "what do you hold on
me?"), and it is **readable** rather than an opaque backup blob.

`deleteAll()` removes the documents. Not a flag, not a holding area. In
Firestore, events are deleted before their parent, because Firestore does not
cascade — deleting a parent would leave the entire history orphaned and
invisible but stored, which is the worst kind of privacy bug: one that looks
like it worked.

---

## Fields deliberately absent

| Not stored | Why |
|---|---|
| Client name, initials, DOB, contact, record number | Never needed; cannot leak if never collected |
| Practitioner name, employer, caseload | Not needed to reason about evidence |
| Analytics, telemetry, usage events | No third-party analytics, no ad tech |
| Belief distributions | Derived from events; storing them creates a second copy that can drift |
| Assistant request/response logs | Would duplicate the user's sensitive text into a second store |
