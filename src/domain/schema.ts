/**
 * ============================================================================
 * DATA SHAPES — what Updraft stores, and what it refuses to
 * ============================================================================
 *
 * Every shape here is defined twice: once as a TypeScript type (checked when
 * the code is compiled) and once as a Zod schema (checked when data actually
 * arrives). That is not duplication, it is two different jobs.
 *
 * TypeScript disappears at runtime. It stops you writing code that mishandles
 * data; it does nothing at all about data that arrives malformed from a
 * database, a stale browser tab, or a hand-edited export file. Zod is the check
 * that survives into the running program.
 *
 * The discipline is: parse at the boundary, trust inside. Anything crossing
 * into the app from storage, the network or a file goes through a schema first,
 * and everything downstream can then assume the shape is real.
 *
 * ---------------------------------------------------------------------------
 * DATA MINIMISATION
 * ---------------------------------------------------------------------------
 * There is no field here for a client's name, age, diagnosis, or any other
 * identifying detail, and that absence is deliberate. The cheapest way to keep
 * sensitive data safe is not to have it: a field that does not exist cannot
 * leak, cannot be subpoenaed, and cannot be exposed by a future bug.
 *
 * People will type sensitive things into free-text fields anyway — that is a
 * fact about people, not a flaw to be scolded — so those fields are treated as
 * sensitive throughout, and `privacy.ts` warns before anything is saved.
 */

import { z } from 'zod';

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

/** An ISO timestamp. Stored as a string so exports are readable and portable. */
export const isoTimestamp = z.string().datetime({ offset: true });

export const idSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, 'Ids may only contain letters, numbers, dashes and underscores');

/**
 * Free text the user typed. Length-capped because an unbounded string is an
 * unbounded storage bill and an unbounded attack surface, and because a
 * research question that needs 10,000 characters is not yet a question.
 */
export const userText = (max: number) => z.string().trim().max(max);

export const outcomeKindSchema = z.enum(['continuous', 'proportion']);
export const qualityGradeSchema = z.enum(['high', 'moderate', 'low', 'very-low']);
export const applicabilitySchema = z.enum(['direct', 'close', 'partial', 'distant']);
export const similaritySchema = z.enum([
  'very-similar',
  'similar',
  'somewhat-different',
  'very-different',
]);
export const expectationSchema = z.enum([
  'much-worse',
  'worse',
  'as-studied',
  'better',
  'much-better',
]);

/**
 * Marks who wrote a piece of text.
 *
 * This is not decoration. Failure Mode #2 (hallucinated evidence) and #3
 * (rubber-stamping) both depend on the user being able to tell, at a glance,
 * which words came from a machine and whether a human has actually looked at
 * them. Making that a required field on every AI-touched record means the
 * interface cannot forget to show it.
 */
export const authorshipSchema = z.enum([
  'user', // The user typed it.
  'ai-draft', // A model wrote it and nobody has confirmed it yet.
  'ai-confirmed', // A model wrote it and the user explicitly accepted it.
  'ai-edited', // A model wrote it and the user changed it before accepting.
  'template', // The offline fallback produced it.
]);

export type Authorship = z.infer<typeof authorshipSchema>;

/** True only when a human has signed off. Nothing else may reach the maths. */
export function isHumanApproved(authorship: Authorship): boolean {
  return authorship === 'user' || authorship === 'ai-confirmed' || authorship === 'ai-edited';
}

// ---------------------------------------------------------------------------
// Ask — the structured question
// ---------------------------------------------------------------------------

/**
 * PICO: Population, Intervention, Comparison, Outcome.
 *
 * The framing exists because "does this work?" cannot be answered or searched
 * for, while "for people like this, does doing this rather than that change
 * this measurable thing?" can be. Filling it in is most of the work of asking a
 * good question, which is why it is the first stage rather than a form.
 *
 * `comparison` is the field people most often want to skip, and the one that
 * most often reveals the question was underspecified — better than what?
 */
export const picoSchema = z.object({
  population: userText(500),
  intervention: userText(500),
  comparison: userText(500),
  outcome: userText(500),
  /** How the outcome will actually be measured. Vague here means unmeasurable later. */
  measure: userText(500),
  outcomeKind: outcomeKindSchema,
  /**
   * The smallest change that would matter in practice. Set during Ask, used as
   * the decision threshold during Apply. Asking for it early, before any data
   * exists, is what stops it drifting toward whatever the results happen to be.
   */
  meaningfulChange: z.number().finite(),
  authorship: authorshipSchema,
  /** The model's visible reasoning, when a model drafted this. */
  reasoning: userText(4000).optional(),
});

export type Pico = z.infer<typeof picoSchema>;

// ---------------------------------------------------------------------------
// Acquire — sources and their provenance
// ---------------------------------------------------------------------------

/**
 * Where a piece of evidence came from.
 *
 * Every field here exists so that a claim can be traced back to something a
 * human could go and read. A source with no provenance is a rumour, and the
 * app treats it as one.
 */
export const provenanceSchema = z.object({
  citation: userText(1000),
  url: z.string().url().max(2000).optional().or(z.literal('')),
  /** When the user actually looked at it. */
  accessedAt: isoTimestamp,
  /**
   * How it was found — which search, which database, or "a colleague sent it".
   * Recording this is what makes a search reproducible rather than a story
   * about a search.
   */
  foundVia: userText(500),
});

export type Provenance = z.infer<typeof provenanceSchema>;

export const continuousResultSchema = z.object({
  kind: z.literal('continuous'),
  estimate: z.number().finite(),
  se: z.number().finite().positive(),
});

export const proportionResultSchema = z.object({
  kind: z.literal('proportion'),
  successes: z.number().int().nonnegative(),
  trials: z.number().int().positive(),
});

export const studyResultSchema = z.discriminatedUnion('kind', [
  continuousResultSchema,
  proportionResultSchema,
]);

export type StudyResult = z.infer<typeof studyResultSchema>;

export const appraisalSchema = z.object({
  grade: qualityGradeSchema,
  applicability: applicabilitySchema,
  /** The five GRADE domains, in the user's or the model's words. */
  design: userText(500),
  sampleSize: userText(200),
  riskOfBias: userText(1000),
  directness: userText(1000),
  precision: userText(500),
  authorship: authorshipSchema,
  reasoning: userText(4000).optional(),
});

export type Appraisal = z.infer<typeof appraisalSchema>;

export const evidenceSourceSchema = z.object({
  id: idSchema,
  label: userText(300),
  provenance: provenanceSchema,
  /** What the user pasted in. The model may structure this; it may not invent it. */
  extract: userText(20000),
  result: studyResultSchema.optional(),
  appraisal: appraisalSchema.optional(),
  /**
   * The user's confirmation that they have actually read this source and that
   * it says what the record claims. Nothing without this reaches the maths.
   */
  verified: z.boolean(),
  included: z.boolean(),
  addedAt: isoTimestamp,
});

export type EvidenceSource = z.infer<typeof evidenceSourceSchema>;

// ---------------------------------------------------------------------------
// Apply — the committed prior and the plan
// ---------------------------------------------------------------------------

/**
 * A summary of a belief, stored for display and audit.
 *
 * NOTE WHAT IS NOT STORED: the distribution itself.
 *
 * The engine is pure and deterministic, so the full curve can always be
 * recomputed from the event log that produced it. Storing only the inputs means
 * the saved summary and the live maths can never disagree — there is no second
 * copy to drift. It also keeps documents small and makes an export readable by
 * a human rather than being pages of numbers.
 */
export const beliefSummarySchema = z.object({
  mean: z.number().finite(),
  sd: z.number().finite().nonnegative(),
  median: z.number().finite(),
  ci95Low: z.number().finite(),
  ci95High: z.number().finite(),
});

export type BeliefSummary = z.infer<typeof beliefSummarySchema>;

export const contextAdjustmentSchema = z.object({
  similarity: similaritySchema,
  expectation: expectationSchema,
  /** Required, and required to be substantive. Enforced again in the engine. */
  rationale: userText(4000),
});

export const committedPriorSchema = z.object({
  adjustment: contextAdjustmentSchema,
  summary: beliefSummarySchema,
  committedAt: isoTimestamp,
});

export type CommittedPrior = z.infer<typeof committedPriorSchema>;

/**
 * The plan, including the decision rule.
 *
 * The rule is stored as part of the plan, timestamped, in an append-only log,
 * precisely so that it cannot be quietly revised once results start arriving.
 * A later change is a new event, visible next to the original.
 */
export const interventionPlanSchema = z.object({
  whatWillBeDone: userText(4000),
  howItWillBeMeasured: userText(2000),
  /** e.g. "weekly for six weeks". Vagueness here is why Assess gets skipped. */
  measurementSchedule: userText(500),
  /** Measurements taken before starting, so there is something to compare to. */
  baselineNote: userText(2000).optional(),
  threshold: z.number().finite(),
  continueIfProbabilityAbove: z.number().gt(0).lt(1),
  stopIfProbabilityBelow: z.number().gt(0).lt(1),
  /** When the first check-in is due. Drives the Assess reminder. */
  firstCheckInDue: isoTimestamp,
  committedAt: isoTimestamp,
});

export type InterventionPlan = z.infer<typeof interventionPlanSchema>;

// ---------------------------------------------------------------------------
// Assess — what actually happened
// ---------------------------------------------------------------------------

export const observationRecordSchema = z.object({
  id: idSchema,
  at: isoTimestamp,
  result: studyResultSchema,
  note: userText(2000).optional(),
  /**
   * Whether the plan was actually followed. An outcome from an intervention
   * that was never really delivered says nothing about the intervention, and
   * recording this is what separates "it did not work" from "we did not do it".
   */
  adherence: z.enum(['as-planned', 'partly', 'not-really']).optional(),
});

export type ObservationRecord = z.infer<typeof observationRecordSchema>;

export const cycleReviewSchema = z.object({
  whatTheEvidenceSaid: userText(4000),
  whatWeBelieved: userText(4000),
  whatHappened: userText(4000),
  whatWeBelieveNow: userText(4000),
  /** What the next cycle should ask. This is what makes it a loop. */
  nextQuestion: userText(2000).optional(),
  reviewedAt: isoTimestamp,
});

export type CycleReview = z.infer<typeof cycleReviewSchema>;

// ---------------------------------------------------------------------------
// The cycle itself
// ---------------------------------------------------------------------------

export const cycleStageSchema = z.enum([
  'ask',
  'acquire',
  'appraise',
  'prior',
  'apply',
  'assess',
  'review',
]);

export type CycleStage = z.infer<typeof cycleStageSchema>;

export const CYCLE_STAGES: readonly CycleStage[] = [
  'ask',
  'acquire',
  'appraise',
  'prior',
  'apply',
  'assess',
  'review',
];

export const STAGE_LABELS: Readonly<Record<CycleStage, string>> = {
  ask: 'Ask',
  acquire: 'Acquire',
  appraise: 'Appraise',
  prior: 'Prior Studio',
  apply: 'Apply',
  assess: 'Assess',
  review: 'Review',
};

export const cycleMetaSchema = z.object({
  id: idSchema,
  ownerId: idSchema,
  title: userText(200),
  createdAt: isoTimestamp,
  updatedAt: isoTimestamp,
  /**
   * A cycle without an Assess entry is visibly incomplete, never quietly
   * finished. This is Failure Mode #4 encoded in the data model rather than
   * left to the interface to remember.
   */
  status: z.enum(['active', 'awaiting-outcomes', 'complete', 'abandoned']),
  stage: cycleStageSchema,
  /** Set when this cycle continues from a previous one, carrying its posterior. */
  previousCycleId: idSchema.optional(),
  schemaVersion: z.literal(1),
});

export type CycleMeta = z.infer<typeof cycleMetaSchema>;

/** The complete state of one cycle, derived by replaying its events. */
export interface CycleState {
  meta: CycleMeta;
  question: Pico | null;
  searchStrategy: SearchStrategy | null;
  sources: EvidenceSource[];
  prior: CommittedPrior | null;
  plan: InterventionPlan | null;
  observations: ObservationRecord[];
  review: CycleReview | null;
  /** The belief carried in from a previous cycle, if any. */
  carriedPrior: BeliefSummary | null;
}

export const searchStrategySchema = z.object({
  terms: z.array(userText(200)).max(50),
  sources: z.array(userText(200)).max(50),
  inclusionCriteria: z.array(userText(500)).max(50),
  exclusionCriteria: z.array(userText(500)).max(50),
  authorship: authorshipSchema,
  reasoning: userText(4000).optional(),
});

export type SearchStrategy = z.infer<typeof searchStrategySchema>;
