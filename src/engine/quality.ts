/**
 * ============================================================================
 * QUALITY → WEIGHT — where judgement becomes arithmetic
 * ============================================================================
 *
 * This is the smallest file in the engine and arguably the most consequential.
 * It is the join between a human judgement ("this study is low quality") and a
 * number that determines how much that study is allowed to move a belief.
 *
 * Because it is a translation between two different kinds of thing, it is also
 * the easiest place in the product to be quietly dishonest. Set these numbers
 * too high and weak evidence produces confident conclusions — Failure Mode #1,
 * false precision. Set them to zero and the app refuses to learn from anything
 * imperfect, which is every real body of evidence there has ever been.
 *
 * So the numbers are stated here, in one place, with their reasoning attached,
 * rather than scattered through the code as magic constants.
 */

import type { Applicability, QualityGrade } from './types';

/**
 * How much of a study's evidential force survives its quality rating.
 *
 * These are "tempering powers": a weight of 0.3 means the study's likelihood
 * is raised to the power 0.3, which — as grid.test.ts proves — is exactly
 * equivalent to saying its error bars were 1/sqrt(0.3) ≈ 1.8 times wider than
 * reported. That equivalence is the useful way to sanity-check these numbers:
 *
 *   high      1.00  → error bars as reported. We believe the study.
 *   moderate  0.60  → error bars ~1.3x wider than reported.
 *   low       0.30  → error bars ~1.8x wider than reported.
 *   very-low  0.10  → error bars ~3.2x wider. Contributes a nudge, not a verdict.
 *
 * The shape is deliberately steep. GRADE's own definitions describe "low" as
 * "our confidence in the effect estimate is limited: the true effect may be
 * substantially different" and "very low" as "the true effect is likely to be
 * substantially different". A system that let very-low evidence move a belief
 * even a third as much as high evidence would not be honouring those words.
 *
 * These are conventions, not discoveries. They are exported and configurable
 * so that a user or a reviewer can disagree with them explicitly rather than
 * having to find them buried in a calculation.
 */
export const GRADE_WEIGHTS: Readonly<Record<QualityGrade, number>> = {
  high: 1.0,
  moderate: 0.6,
  low: 0.3,
  'very-low': 0.1,
};

/**
 * How much of a study's force survives the question "was this about people
 * like the ones I'm working with?"
 *
 * GRADE calls this directness. It is kept separate from quality because they
 * fail independently: a perfectly conducted trial in a population unlike yours
 * is high-quality and low-applicability. Multiplying the two means a flawless
 * but distant study and a sloppy but on-point study can end up carrying
 * similar weight, which is the right answer.
 */
export const APPLICABILITY_WEIGHTS: Readonly<Record<Applicability, number>> = {
  direct: 1.0,
  close: 0.8,
  partial: 0.5,
  distant: 0.25,
};

/** The floor we never go below, so that no study is silently erased entirely. */
export const MINIMUM_WEIGHT = 0.01;

export interface WeightBreakdown {
  gradeWeight: number;
  applicabilityWeight: number;
  /** The product — the tempering power actually applied to the likelihood. */
  weight: number;
  /** How much wider this study's error bars effectively become. */
  errorBarMultiplier: number;
  /** One sentence the UI can show verbatim, so the number is never unexplained. */
  explanation: string;
}

/**
 * Combines the two judgements into the single number the maths consumes.
 *
 * Multiplication, not averaging, and that choice matters. Averaging would let
 * a high grade rescue a distant population: "excellent study of nobody like
 * you" would score 0.6. Multiplying says the two problems compound, because
 * they do — you need the study to be both sound AND relevant for it to tell
 * you much, and failing either is enough to make it weak evidence for your
 * decision.
 */
export function evidenceWeight(grade: QualityGrade, applicability: Applicability): WeightBreakdown {
  const gradeWeight = GRADE_WEIGHTS[grade];
  const applicabilityWeight = APPLICABILITY_WEIGHTS[applicability];
  const weight = Math.max(MINIMUM_WEIGHT, gradeWeight * applicabilityWeight);
  const errorBarMultiplier = 1 / Math.sqrt(weight);

  return {
    gradeWeight,
    applicabilityWeight,
    weight,
    errorBarMultiplier,
    explanation:
      `${GRADE_LABELS[grade]} certainty and ${APPLICABILITY_LABELS[applicability]} to your ` +
      `situation, so this source counts for about ${Math.round(weight * 100)}% of its face ` +
      `value — the same as if its margin of error were ${errorBarMultiplier.toFixed(1)}x wider ` +
      `than reported.`,
  };
}

/** Plain-language names, used in the UI and in the explanation string above. */
export const GRADE_LABELS: Readonly<Record<QualityGrade, string>> = {
  high: 'High',
  moderate: 'Moderate',
  low: 'Low',
  'very-low': 'Very low',
};

export const GRADE_DESCRIPTIONS: Readonly<Record<QualityGrade, string>> = {
  high: 'Further research is very unlikely to change what this suggests.',
  moderate: 'Further research could well change what this suggests.',
  low: 'Further research is very likely to change what this suggests.',
  'very-low': 'Any estimate from this is very uncertain.',
};

export const APPLICABILITY_LABELS: Readonly<Record<Applicability, string>> = {
  direct: 'directly applicable',
  close: 'closely applicable',
  partial: 'partly applicable',
  distant: 'distantly applicable',
};

export const APPLICABILITY_DESCRIPTIONS: Readonly<Record<Applicability, string>> = {
  direct: 'The people, setting and intervention closely match yours.',
  close: 'Broadly similar, with some differences that probably do not matter much.',
  partial: 'Meaningful differences in who was studied, where, or how.',
  distant: 'A different population, setting or version of the intervention.',
};

/**
 * The five questions behind a grade.
 *
 * These exist so the interface can ask a non-specialist for a defensible grade
 * without requiring them to have read the GRADE handbook, and so that an
 * AI-drafted grade has a fixed set of claims it must justify rather than a
 * free-form opinion it can wander around in.
 */
export interface AppraisalChecklist {
  /** Randomised trial, cohort, case series, single case, expert opinion... */
  design: string;
  /** How many people or observations. */
  sampleSize: string;
  /** Blinding, dropouts, conflicts of interest, selective reporting. */
  riskOfBias: string;
  /** Do the outcomes measured match the outcome you care about? */
  directness: string;
  /** Wide confidence intervals, small numbers of events. */
  precision: string;
}

export const APPRAISAL_QUESTIONS: Readonly<Record<keyof AppraisalChecklist, string>> = {
  design: 'What kind of study is it? (randomised trial, comparison group, before/after, single case, opinion)',
  sampleSize: 'How many people or observations were involved?',
  riskOfBias: 'What could have skewed the result? (who knew what, who dropped out, who funded it)',
  directness: 'Does it measure the outcome you actually care about, in a comparable way?',
  precision: 'How wide is the reported margin of error, or how few events did it rest on?',
};

/**
 * A transparent default grade derived from the checklist, used when the AI is
 * unavailable and as the starting point the AI has to argue away from.
 *
 * The logic is intentionally crude and intentionally pessimistic: it starts
 * from the study design (the one thing a non-specialist can nearly always
 * identify correctly) and only ever moves downward. A heuristic that can
 * promote evidence would be a heuristic that can manufacture confidence.
 */
export function heuristicGrade(input: {
  design: StudyDesign;
  smallSample?: boolean;
  seriousBiasRisk?: boolean;
  indirect?: boolean;
}): { grade: QualityGrade; reasons: string[] } {
  const ladder: QualityGrade[] = ['high', 'moderate', 'low', 'very-low'];
  let level = DESIGN_STARTING_LEVEL[input.design];
  const reasons: string[] = [`Starts at ${GRADE_LABELS[ladder[level] as QualityGrade].toLowerCase()} because of the study design (${DESIGN_LABELS[input.design]}).`];

  if (input.smallSample) {
    level += 1;
    reasons.push('Downgraded for a small number of people or observations.');
  }
  if (input.seriousBiasRisk) {
    level += 1;
    reasons.push('Downgraded because something could plausibly have skewed the result.');
  }
  if (input.indirect) {
    level += 1;
    reasons.push('Downgraded because it does not directly measure the outcome you care about.');
  }

  const grade = ladder[Math.min(level, ladder.length - 1)] as QualityGrade;
  return { grade, reasons };
}

export type StudyDesign =
  | 'systematic-review'
  | 'randomised-trial'
  | 'controlled-study'
  | 'observational'
  | 'before-after'
  | 'single-case'
  | 'expert-opinion';

export const DESIGN_LABELS: Readonly<Record<StudyDesign, string>> = {
  'systematic-review': 'systematic review of trials',
  'randomised-trial': 'randomised controlled trial',
  'controlled-study': 'study with a comparison group',
  observational: 'observational study',
  'before-after': 'before-and-after study without a comparison group',
  'single-case': 'single case or small case series',
  'expert-opinion': 'expert opinion or narrative review',
};

/** Index into ['high','moderate','low','very-low']. Higher index = weaker. */
const DESIGN_STARTING_LEVEL: Readonly<Record<StudyDesign, number>> = {
  'systematic-review': 0,
  'randomised-trial': 0,
  'controlled-study': 1,
  observational: 2,
  'before-after': 2,
  'single-case': 3,
  'expert-opinion': 3,
};
