/**
 * ============================================================================
 * POOLING — turning a pile of studies into one honest belief
 * ============================================================================
 *
 * This file powers the Prior Studio. It takes the appraised evidence table and
 * produces a belief, plus the step-by-step record of how each study moved it,
 * so the user can watch their prior being built rather than being handed one.
 *
 * There are three ideas here, in order of importance:
 *
 * 1. QUALITY CONTROLS INFLUENCE. Each study's likelihood is tempered by its
 *    grade and applicability (see quality.ts). Weak evidence nudges; strong
 *    evidence moves.
 *
 * 2. DISAGREEMENT WIDENS. If the studies contradict each other, that conflict
 *    is information and it must end up as uncertainty, not be averaged away.
 *    Without this, ten mediocre studies pointing in ten directions would
 *    produce a narrow, confident, completely unjustified curve.
 *
 * 3. THE ANSWER IS A PREDICTION, NOT A SUMMARY. A published meta-analysis
 *    estimates the average effect across studies. That is not the question the
 *    user is asking. They are asking "what will happen in MY setting?", which
 *    is a prediction about a new, unstudied case. Predictions are always wider
 *    than summaries, and this engine returns the wider, correct one.
 *
 * Idea 3 is the one most likely to be got wrong by a system that reached for
 * a standard meta-analysis routine, and getting it wrong would understate
 * uncertainty in exactly the situation the user cares about most.
 */

import type {
  AppraisedStudy,
  Distribution,
  DistributionSummary,
  EffectScale,
  StudyResult,
} from './types';
import { defaultScale } from './types';
import {
  DEFAULT_GRID_SIZE,
  DistributionError,
  neutralPrior,
  summarise,
  updateWithLogLikelihood,
  widen,
  workingSpread,
} from './grid';
import { binomialLogPmf, logit, normalLogPdf, requirePositive } from './special';
import { evidenceWeight, type WeightBreakdown } from './quality';

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

export type ExclusionReason =
  | 'unverified'
  | 'excluded-by-user'
  | 'invalid-numbers'
  | 'wrong-outcome-kind';

export interface ExcludedStudy {
  id: string;
  label: string;
  reason: ExclusionReason;
  /** Shown to the user, so nothing disappears from the maths silently. */
  explanation: string;
}

/** One study's visible contribution, which is what the Prior Studio animates. */
export interface PoolingStep {
  id: string;
  label: string;
  weighting: WeightBreakdown;
  /** The belief after this study has been folded in. */
  belief: Distribution;
  summary: DistributionSummary;
  /** How far this study moved the centre of the belief. */
  meanShift: number;
  /**
   * Change in the standard deviation. Negative means the study made the belief
   * tighter (which good evidence does). The Prior Studio shows this number
   * directly — it is the signature idea made visible.
   */
  sdChange: number;
  /** What this study's own numbers say, standardised for display. */
  studyEstimate: number;
  studyStandardError: number;
}

export interface Disagreement {
  /** Cochran's Q: total weighted scatter of the studies around their average. */
  q: number;
  degreesOfFreedom: number;
  /**
   * I-squared: the share of the scatter that looks like real variation between
   * settings rather than ordinary sampling noise. 0% = the studies agree as
   * well as chance allows; 75%+ is conventionally called considerable.
   */
  iSquared: number;
  /** Estimated standard deviation of true effects between settings (tau). */
  tau: number;
  /** How much extra spread was added to the final belief because of all this. */
  extraSpread: number;
  /** True when we had too few studies to measure disagreement and assumed some. */
  assumed: boolean;
  explanation: string;
}

export interface PooledEvidence {
  /** The final belief: quality-weighted, disagreement-widened, predictive. */
  belief: Distribution;
  summary: DistributionSummary;
  /**
   * What was believed before any of this evidence was folded in — the
   * weakly-informative starting point, or a belief carried from a previous
   * cycle. The Prior Studio animates forward from here, so the user watches
   * their prior being built rather than being handed one.
   */
  startingBelief: Distribution;
  /** The belief before the disagreement adjustment, kept so the UI can show both. */
  beforeDisagreement: Distribution;
  steps: PoolingStep[];
  excluded: ExcludedStudy[];
  disagreement: Disagreement;
  includedCount: number;
  /** True when nothing survived filtering, so the belief is just the starting prior. */
  isEmpty: boolean;
}

export interface PoolingOptions {
  scale?: EffectScale;
  gridSize?: number;
  /** Where to start before any evidence. Defaults to the weakly-informative prior. */
  startingBelief?: Distribution;
  /**
   * Between-setting variation assumed when there are too few studies to
   * measure it. With one or two studies you have no information about whether
   * effects vary by setting, and assuming they do not would be a confident
   * claim made from no data. Defaults are modest but non-zero.
   */
  assumedTau?: number;
  /** Set false to see the un-widened, fixed-effect belief. Off-label; tests use it. */
  accountForDisagreement?: boolean;
}

/**
 * Below this many studies, Cochran's Q carries essentially no information
 * about between-setting variation, so we fall back to `assumedTau`.
 */
export const MIN_STUDIES_FOR_HETEROGENEITY = 3;

/** Defaults chosen to be modest: enough to stop false precision, not enough to swamp. */
export const DEFAULT_ASSUMED_TAU: Readonly<Record<EffectScale['kind'], number>> = {
  // On the effect-size scale. Published meta-analyses commonly land at 0.1-0.3.
  continuous: 0.15,
  // On the log-odds scale, where the equivalent scatter is naturally larger.
  proportion: 0.25,
};

// ---------------------------------------------------------------------------
// Working-scale summaries
// ---------------------------------------------------------------------------

/**
 * Every study is reduced to a point and a variance on the "working scale" —
 * the unbounded scale on which adding and comparing is meaningful (the effect
 * size itself, or the log-odds of a probability).
 *
 * This is only used to measure disagreement between studies. The actual belief
 * update uses each study's exact likelihood, not this approximation, so the
 * simplification here cannot distort the main result.
 */
interface WorkingSummary {
  y: number;
  variance: number;
}

function workingSummary(result: StudyResult): WorkingSummary {
  if (result.kind === 'continuous') {
    return { y: result.estimate, variance: result.se * result.se };
  }
  // The 0.5 additions are the standard continuity correction. Without them a
  // study where everybody succeeded gives log-odds of infinity, which is not a
  // useful thing to average.
  const s = result.successes + 0.5;
  const f = result.trials - result.successes + 0.5;
  return { y: Math.log(s / f), variance: 1 / s + 1 / f };
}

/** The exact likelihood of a study's observed result, for each candidate truth. */
function logLikelihoodFor(result: StudyResult): (x: number) => number {
  if (result.kind === 'continuous') {
    return (x) => normalLogPdf(result.estimate, x, result.se);
  }
  return (p) => binomialLogPmf(result.successes, result.trials, p);
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

function validationProblem(result: StudyResult, scale: EffectScale): string | null {
  if (result.kind !== scale.kind) {
    return `This source records a ${result.kind} result, but the question is about a ${scale.kind} outcome.`;
  }
  if (result.kind === 'continuous') {
    if (!Number.isFinite(result.estimate)) return 'The effect estimate is not a number.';
    if (!Number.isFinite(result.se) || result.se <= 0) {
      return 'The margin of error must be a positive number.';
    }
    if (result.estimate < scale.min || result.estimate > scale.max) {
      return `The effect estimate (${result.estimate}) is outside the plausible range ${scale.min} to ${scale.max}.`;
    }
    return null;
  }
  if (!Number.isInteger(result.trials) || result.trials <= 0) {
    return 'The number of attempts must be a whole number above zero.';
  }
  if (!Number.isInteger(result.successes) || result.successes < 0) {
    return 'The number of successes must be a whole number of zero or more.';
  }
  if (result.successes > result.trials) {
    return 'There cannot be more successes than attempts.';
  }
  return null;
}

// ---------------------------------------------------------------------------
// The main routine
// ---------------------------------------------------------------------------

export function poolEvidence(
  studies: readonly AppraisedStudy[],
  options: PoolingOptions = {},
): PooledEvidence {
  const scale = options.scale ?? defaultScale(inferKind(studies));
  const gridSize = options.gridSize ?? DEFAULT_GRID_SIZE;
  const startingBelief = options.startingBelief ?? neutralPrior(scale, gridSize);
  const accountForDisagreement = options.accountForDisagreement !== false;
  const assumedTau = options.assumedTau ?? DEFAULT_ASSUMED_TAU[scale.kind];

  // -- Step 1: decide what is allowed to count -----------------------------
  //
  // The `verified` check is the structural defence against hallucinated
  // evidence (Failure Mode #2). A source the user has not confirmed cannot
  // reach the maths, full stop. It is checked here, in the engine, and not
  // only in the interface, because a check that lives only in the UI is a
  // check that disappears the moment anything else calls this function.
  const excluded: ExcludedStudy[] = [];
  const usable: AppraisedStudy[] = [];

  for (const study of studies) {
    if (!study.verified) {
      excluded.push({
        id: study.id,
        label: study.label,
        reason: 'unverified',
        explanation:
          'You have not confirmed you checked this source, so it is not affecting the maths.',
      });
      continue;
    }
    if (!study.included) {
      excluded.push({
        id: study.id,
        label: study.label,
        reason: 'excluded-by-user',
        explanation: 'You set this source aside.',
      });
      continue;
    }
    const problem = validationProblem(study.result, scale);
    if (problem) {
      excluded.push({
        id: study.id,
        label: study.label,
        reason: study.result.kind !== scale.kind ? 'wrong-outcome-kind' : 'invalid-numbers',
        explanation: problem,
      });
      continue;
    }
    usable.push(study);
  }

  // -- Step 2: measure how much the usable studies disagree -----------------
  const disagreement = measureDisagreement(usable, {
    assumedTau,
    enabled: accountForDisagreement,
    priorSpread: workingSpread(startingBelief),
  });

  // -- Step 3: fold each study in, one at a time ---------------------------
  const steps: PoolingStep[] = [];
  let belief = startingBelief;

  for (const study of usable) {
    const weighting = evidenceWeight(study.grade, study.applicability);
    const before = summarise(belief);
    belief = updateWithLogLikelihood(belief, logLikelihoodFor(study.result), weighting.weight);
    const after = summarise(belief);
    const ws = workingSummary(study.result);

    steps.push({
      id: study.id,
      label: study.label,
      weighting,
      belief,
      summary: after,
      meanShift: after.mean - before.mean,
      sdChange: after.sd - before.sd,
      studyEstimate: study.result.kind === 'continuous' ? study.result.estimate : ws.y,
      studyStandardError: Math.sqrt(ws.variance),
    });
  }

  const beforeDisagreement = belief;

  // -- Step 4: widen for disagreement, and for the leap to your setting -----
  const final =
    accountForDisagreement && disagreement.extraSpread > 0
      ? widen(beforeDisagreement, disagreement.extraSpread)
      : beforeDisagreement;

  return {
    belief: final,
    summary: summarise(final),
    startingBelief,
    beforeDisagreement,
    steps,
    excluded,
    disagreement,
    includedCount: usable.length,
    isEmpty: usable.length === 0,
  };
}

function inferKind(studies: readonly AppraisedStudy[]): EffectScale['kind'] {
  const first = studies[0];
  return first ? first.result.kind : 'continuous';
}

// ---------------------------------------------------------------------------
// Disagreement
// ---------------------------------------------------------------------------

/**
 * Measures how much more the studies scatter than sampling noise alone would
 * explain, and converts that into the extra spread the final belief needs.
 *
 * THE ARITHMETIC, IN WORDS
 * ------------------------
 * Cochran's Q adds up how far each study sits from the weighted average,
 * counting a study that claims to be precise as further out for the same
 * distance. If the studies only disagreed by chance, Q would land near the
 * number of studies minus one. Anything above that is excess — real variation
 * between settings. DerSimonian and Laird's estimator converts that excess
 * into tau, a standard deviation of true effects across settings.
 *
 * Then the crucial move. We compute two spreads:
 *
 *   - the spread of our estimate of the AVERAGE effect across settings, and
 *   - the spread of the effect IN A NEW SETTING, which is the average's own
 *     uncertainty plus a whole tau of genuine setting-to-setting variation.
 *
 * The user's setting is a new setting. So the second is the honest answer, and
 * the difference between it and what the un-widened pooling produced is the
 * extra spread we return.
 */
function measureDisagreement(
  usable: readonly AppraisedStudy[],
  opts: { assumedTau: number; enabled: boolean; priorSpread: number },
): Disagreement {
  const k = usable.length;

  if (!opts.enabled || k === 0) {
    return {
      q: 0,
      degreesOfFreedom: Math.max(0, k - 1),
      iSquared: 0,
      tau: 0,
      extraSpread: 0,
      assumed: false,
      explanation:
        k === 0
          ? 'No sources are contributing yet, so there is nothing to disagree about.'
          : 'Disagreement adjustment is switched off.',
    };
  }

  // Quality-weighted variance for each study: tempering by weight w is the
  // same as multiplying the variance by 1/w (proved in grid.test.ts).
  const entries = usable.map((study) => {
    const ws = workingSummary(study.result);
    const { weight } = evidenceWeight(study.grade, study.applicability);
    return { y: ws.y, rawVariance: ws.variance, variance: ws.variance / weight };
  });

  // ---------------------------------------------------------------------
  // WHICH VARIANCES TO MEASURE DISAGREEMENT WITH — a subtle, load-bearing choice
  // ---------------------------------------------------------------------
  //
  // Disagreement is measured on the studies' RAW reported variances, not on the
  // quality-tempered ones, and the difference is not cosmetic.
  //
  // Tempering says "this report is less reliable than it claims". If we then
  // measured scatter against those inflated error bars, genuine contradiction
  // would look unremarkable: of course they disagree, we already said they were
  // noisy. Ten weak studies reporting effects from -0.4 to +1.1 would come back
  // as "no excess disagreement" and receive no extra uncertainty at all.
  //
  // That is exactly backwards. How much true effects vary between settings is a
  // fact about the world. How much we trust each write-up is a fact about the
  // write-ups. Discounting the second must not quietly erase the first.
  //
  // So: tau (between-setting variation) comes from the raw numbers, while our
  // uncertainty about the average effect keeps the quality discount. The test
  // "quality tempering must not mask genuine disagreement" pins this down.
  const rawInverse = entries.map((e) => 1 / e.rawVariance);
  const sumRawInverse = rawInverse.reduce((a, b) => a + b, 0);
  const sumRawInverseSquared = rawInverse.reduce((a, b) => a + b * b, 0);
  const rawWeightedMean =
    entries.reduce((acc, e, i) => acc + e.y * (rawInverse[i] as number), 0) / sumRawInverse;

  const q = entries.reduce(
    (acc, e, i) => acc + (rawInverse[i] as number) * (e.y - rawWeightedMean) ** 2,
    0,
  );
  const df = k - 1;

  // These keep the quality discount, because they describe how sure WE are.
  const inverseVariances = entries.map((e) => 1 / e.variance);
  const sumInverse = inverseVariances.reduce((a, b) => a + b, 0);

  let tau: number;
  let assumed = false;

  if (k < MIN_STUDIES_FOR_HETEROGENEITY) {
    // With one or two studies, Q tells us essentially nothing. Assuming the
    // effect is identical everywhere would be a strong claim from no evidence,
    // and it is exactly the claim that produces overconfident priors, so we
    // assume a modest amount of variation instead.
    tau = opts.assumedTau;
    assumed = true;
  } else {
    // DerSimonian-Laird. The denominator is the standard correction that makes
    // the estimator unbiased for the between-study variance.
    const denominator = sumRawInverse - sumRawInverseSquared / sumRawInverse;
    const tauSquared = denominator > 0 ? Math.max(0, (q - df) / denominator) : 0;
    tau = Math.sqrt(tauSquared);
  }

  const iSquared = q > df && q > 0 ? (q - df) / q : 0;

  // -----------------------------------------------------------------------
  // FROM "THE AVERAGE STUDY" TO "MY SETTING"
  // -----------------------------------------------------------------------
  //
  // Pooling the studies estimates the AVERAGE effect across the settings that
  // were studied. The user is not in one of those settings. They are in a new
  // one, and the effect there is a fresh draw from the same spread of settings.
  // So the honest answer carries two sources of uncertainty: how well we know
  // the average, plus a whole tau of setting-to-setting variation on top.
  //
  // That has a consequence worth stating plainly: literature about OTHER
  // settings saturates. No number of external studies can pin down what will
  // happen here more tightly than tau allows, because you never observe your
  // own setting by reading about somebody else's.
  //
  // AND THE PART THAT IS EASY TO GET WRONG
  // --------------------------------------
  // The widening applies to what the LITERATURE contributes, not to everything
  // the user already knew. When a belief is carried forward from a previous
  // cycle it is knowledge about this setting, obtained by measuring it — it
  // must not be blurred because studies of other settings disagree.
  //
  // Getting this wrong is not subtle in its effects: folding a good new study
  // into a hard-won posterior would make the user LESS certain than before they
  // read it, which is nonsense. Evidence cannot subtract knowledge.
  //
  // So we work in precisions (one over variance), which simply add for
  // independent sources:
  //
  //     final precision = what the prior knew + what the literature can offer
  //
  // and derive the extra spread as whatever gets the un-widened pooled result
  // to that final precision. When the prior is the broad neutral one this
  // reduces to the plain predictive spread; when the prior is informative it
  // automatically widens less.
  const fixedVariance = 1 / sumInverse;
  const randomVariance = 1 / entries.reduce((acc, e) => acc + 1 / (e.variance + tau * tau), 0);
  const literatureVariance = randomVariance + tau * tau;

  const priorPrecision =
    opts.priorSpread > 0 && Number.isFinite(opts.priorSpread) ? 1 / opts.priorSpread ** 2 : 0;

  const finalVariance = 1 / (priorPrecision + 1 / literatureVariance);
  const unwidenedVariance = 1 / (priorPrecision + 1 / fixedVariance);

  // Non-negative by construction: literatureVariance >= fixedVariance always,
  // because randomVariance >= fixedVariance and tau^2 >= 0.
  const extraSpread = Math.sqrt(Math.max(0, finalVariance - unwidenedVariance));

  return {
    q,
    degreesOfFreedom: df,
    iSquared,
    tau,
    extraSpread,
    assumed,
    explanation: explainDisagreement({ k, iSquared, tau, assumed, extraSpread }),
  };
}

function explainDisagreement(input: {
  k: number;
  iSquared: number;
  tau: number;
  assumed: boolean;
  extraSpread: number;
}): string {
  if (input.assumed) {
    return (
      `With ${input.k === 1 ? 'only one source' : 'only two sources'} there is no way to tell ` +
      'whether the effect varies between settings. Rather than assume it does not, the belief ' +
      'has been widened a little to allow for the possibility.'
    );
  }
  const pct = Math.round(input.iSquared * 100);
  if (pct < 25) {
    return `Your sources agree with each other about as closely as chance allows (I² ≈ ${pct}%), so little extra uncertainty was added.`;
  }
  if (pct < 60) {
    return `Your sources disagree moderately (I² ≈ ${pct}%). Some of that looks like real variation between settings, so the belief has been widened to match.`;
  }
  return (
    `Your sources disagree substantially (I² ≈ ${pct}%). That disagreement is itself evidence ` +
    'that the effect depends on the setting, so the belief has been widened considerably. ' +
    'A narrow answer here would not be honest.'
  );
}

// ---------------------------------------------------------------------------
// Helpers for entering evidence
// ---------------------------------------------------------------------------

/**
 * Converts a reported 95% confidence interval into a standard error.
 *
 * Papers report intervals far more often than they report standard errors, so
 * without this the user would have to do arithmetic to enter their evidence,
 * and people who are made to do arithmetic to enter evidence enter less of it.
 */
export function seFromConfidenceInterval(low: number, high: number, level = 0.95): number {
  if (!(high > low)) {
    throw new DistributionError('The upper end of an interval must be above the lower end.');
  }
  const z = Z_FOR_LEVEL[level];
  if (!z) {
    throw new DistributionError(`Unsupported confidence level ${level}. Use 0.90, 0.95 or 0.99.`);
  }
  return (high - low) / (2 * z);
}

const Z_FOR_LEVEL: Readonly<Record<number, number>> = {
  0.9: 1.6448536269514722,
  0.95: 1.959963984540054,
  0.99: 2.5758293035489004,
};

/**
 * Converts a difference in raw units into a standardised effect size.
 *
 * Standardising is what lets a study measuring sleep in minutes sit in the same
 * table as one measuring it on a 1-7 scale: both become "how many typical
 * person-to-person differences of improvement".
 */
export function standardisedEffect(difference: number, populationSd: number): number {
  requirePositive(populationSd, 'populationSd');
  return difference / populationSd;
}

/** The log-odds of a proportion, exposed for display of proportion evidence. */
export function proportionToWorking(p: number): number {
  return logit(p);
}
