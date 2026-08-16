/**
 * ============================================================================
 * ENGINE TYPES — the vocabulary of belief
 * ============================================================================
 *
 * WHY THIS FILE HAS NO IMPORTS
 * ----------------------------
 * Every file in `src/engine` is pure TypeScript with zero dependencies: no
 * React, no Firebase, no network, no clock, no randomness. That is a deliberate
 * architectural choice, not an accident.
 *
 * Math you can test in isolation is math you can trust. If the belief engine
 * imported a database, then to test "does a low-quality study widen the prior?"
 * you would first have to stand up a database. You wouldn't do it often, so you
 * wouldn't do it at all, and the most important code in the product would be
 * the least tested. By keeping the engine pure, every claim it makes is one
 * fast unit test away from being proven.
 *
 * The rule: data flows IN as plain objects, results flow OUT as plain objects.
 * The engine never knows who is calling it.
 */

// ---------------------------------------------------------------------------
// What kind of thing are we measuring?
// ---------------------------------------------------------------------------

/**
 * Updraft supports two shapes of outcome, because nearly every practical
 * question is one of them:
 *
 * - `continuous`: a measured quantity that moves up or down — hours of sleep,
 *   a depression score, minutes of on-task behaviour. The unknown quantity we
 *   reason about is the *standardised effect size* (see `EffectScale`).
 *
 * - `proportion`: a yes/no event that either happens or doesn't — did they
 *   attend, did they complete the homework, did the incident recur. The
 *   unknown quantity is the underlying *probability* of the good outcome.
 */
export type OutcomeKind = 'continuous' | 'proportion';

/**
 * The parameter we hold a belief about, and the units it lives in.
 *
 * For `continuous` outcomes the parameter is a standardised mean difference
 * (often written *d*): how many standard deviations of improvement the
 * intervention produces. Standardising matters because it lets a study
 * measuring sleep in minutes and a study measuring sleep on a 1-7 scale
 * contribute to the same belief. Rough public anchors: 0.2 is a small effect,
 * 0.5 moderate, 0.8 large.
 *
 * For `proportion` outcomes the parameter is a probability in (0, 1).
 */
export interface EffectScale {
  kind: OutcomeKind;
  /** Lowest value the parameter can take (grid lower bound). */
  min: number;
  /** Highest value the parameter can take (grid upper bound). */
  max: number;
}

export const CONTINUOUS_SCALE: EffectScale = { kind: 'continuous', min: -3, max: 3 };

/**
 * Probabilities live strictly inside (0, 1). We stop just short of the
 * endpoints because the working scale used for widening is the log-odds
 * (logit) scale, and logit(0) and logit(1) are infinite.
 */
export const PROPORTION_SCALE: EffectScale = { kind: 'proportion', min: 0.001, max: 0.999 };

export function defaultScale(kind: OutcomeKind): EffectScale {
  return kind === 'continuous' ? CONTINUOUS_SCALE : PROPORTION_SCALE;
}

// ---------------------------------------------------------------------------
// How we represent a belief
// ---------------------------------------------------------------------------

/**
 * A `Distribution` is how Updraft stores "what I currently believe, and how
 * sure I am".
 *
 * WHY A GRID INSTEAD OF A FORMULA
 * -------------------------------
 * A textbook would store a belief as a named formula — "a Normal distribution
 * with mean 0.4 and standard deviation 0.2". That is compact, but it forces
 * every belief into a tidy bell-curve shape.
 *
 * Real evidence is not always tidy. If two good studies flatly disagree, the
 * honest belief has *two humps* — "either this works well or it doesn't work
 * at all, and I can't yet tell which". A bell curve cannot express that. It
 * would average the two into a confident-looking middle value that nobody
 * actually believes.
 *
 * So instead we chop the range of possible values into several hundred slices
 * and store how much belief sits on each slice. Any shape at all can be
 * represented: humped, flat, lopsided, two-peaked. It is also exactly the data
 * a chart needs, so what you see on screen is literally the belief itself, not
 * a redrawing of it.
 *
 * The cost is a small approximation error, which we control by using enough
 * slices, and which the test suite pins down by checking the grid against
 * textbook formulas that have exact answers.
 */
export interface Distribution {
  readonly scale: EffectScale;
  /** Midpoint of each slice. Evenly spaced, ascending, length >= 2. */
  readonly points: readonly number[];
  /**
   * Probability density at each point, normalised so that
   * `sum(density) * step === 1`. Density, not probability: the probability of
   * landing in one slice is `density[i] * step`.
   */
  readonly density: readonly number[];
}

/** Plain-language summary of a distribution, for display. */
export interface DistributionSummary {
  mean: number;
  sd: number;
  median: number;
  /** Central 95% credible interval: 2.5th and 97.5th percentiles. */
  ci95: readonly [number, number];
  /** Central 50% credible interval — the "most of the time" range. */
  ci50: readonly [number, number];
}

// ---------------------------------------------------------------------------
// Evidence quality
// ---------------------------------------------------------------------------

/**
 * GRADE-inspired certainty rating. The real GRADE system rates a *body* of
 * evidence across five domains (risk of bias, inconsistency, indirectness,
 * imprecision, publication bias). We ask the user to rate each source, which
 * is a simplification — see docs/MATH.md for exactly where we depart from
 * GRADE and why that departure is safe.
 */
export type QualityGrade = 'high' | 'moderate' | 'low' | 'very-low';

export const QUALITY_GRADES: readonly QualityGrade[] = ['high', 'moderate', 'low', 'very-low'];

/**
 * How close the studied situation is to *your* situation. GRADE calls this
 * "directness". It is tracked separately from quality because they are
 * genuinely different failures: a flawless study of a population unlike yours
 * is high-quality and low-applicability, and it should inform you less than
 * its methodology alone would suggest.
 */
export type Applicability = 'direct' | 'close' | 'partial' | 'distant';

export const APPLICABILITY_LEVELS: readonly Applicability[] = [
  'direct',
  'close',
  'partial',
  'distant',
];

// ---------------------------------------------------------------------------
// What a study tells us
// ---------------------------------------------------------------------------

/**
 * A continuous result: "the intervention group improved by `estimate`
 * standardised units, and our uncertainty about that number is `se`".
 *
 * `se` is the standard error — how much the estimate would bounce around if
 * the study were repeated. Bigger studies have smaller standard errors. If a
 * source only reports a confidence interval, `seFromConfidenceInterval` in
 * `evidence.ts` converts it.
 */
export interface ContinuousResult {
  kind: 'continuous';
  estimate: number;
  se: number;
}

/** A proportion result: `successes` good outcomes out of `trials` attempts. */
export interface ProportionResult {
  kind: 'proportion';
  successes: number;
  trials: number;
}

export type StudyResult = ContinuousResult | ProportionResult;

/**
 * One row of the evidence table, reduced to just what the maths needs.
 *
 * `verified` is load-bearing for the product's integrity, not a UI flag. An
 * unverified source is one the user has not confirmed they actually read and
 * that actually says this. Unverified sources are excluded from the
 * calculation entirely — they cannot move a belief. This is the structural
 * defence against hallucinated evidence: even if something invented a study
 * and it reached this layer, it cannot reach the maths without a human having
 * ticked the box.
 */
export interface AppraisedStudy {
  id: string;
  label: string;
  grade: QualityGrade;
  applicability: Applicability;
  verified: boolean;
  /** User can park a source without deleting it (e.g. duplicate, superseded). */
  included: boolean;
  result: StudyResult;
}

// ---------------------------------------------------------------------------
// Observations from your own cycle (the Assess step)
// ---------------------------------------------------------------------------

/**
 * A batch of your own measurements. One check-in might be a single reading or
 * a week's worth summarised.
 *
 * For `continuous`, supply the observed standardised change and its standard
 * error (`observationSe` in `update.ts` computes it from a sample). For
 * `proportion`, supply successes out of trials.
 */
export type Observation =
  | { kind: 'continuous'; at: string; estimate: number; se: number; note?: string }
  | { kind: 'proportion'; at: string; successes: number; trials: number; note?: string };

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------

/**
 * A rule written down *before* the data arrives, so that the data cannot talk
 * you into a rule that flatters it. This is the single most important
 * discipline in the Apply step, and it is why the app makes you commit
 * thresholds before you start measuring.
 */
export interface DecisionRule {
  /** The value that counts as "worth it" — the minimum meaningful difference. */
  threshold: number;
  /** Confidence needed to keep going: e.g. 0.6 = "at least 60% sure". */
  continueIfProbabilityAbove: number;
  /** Confidence below which you stop: e.g. 0.2 = "less than 20% sure". */
  stopIfProbabilityBelow: number;
}

export type DecisionVerdict = 'continue' | 'adapt' | 'stop' | 'insufficient-evidence';

export interface DecisionAssessment {
  verdict: DecisionVerdict;
  /** P(effect > threshold) under the current belief. */
  probabilityMeaningful: number;
  rule: DecisionRule;
  /** Plain-language explanation, safe to render directly. */
  rationale: string;
  /** How many of your own observations fed this. Below 3, we refuse to call it. */
  observationCount: number;
}
