/**
 * ============================================================================
 * UPDATE — the Assess step, where belief meets what actually happened
 * ============================================================================
 *
 * This is the step everybody skips. Practitioners ask good questions, find
 * evidence, appraise it, apply it — and then never check. The cycle stays open
 * forever and nothing is ever learned from it.
 *
 * Mechanically this file is the simplest in the engine: it is Bayes' rule
 * applied once per check-in. What makes it matter is what it produces — a
 * record of a belief changing in response to reality, which is the only thing
 * that turns a plan into knowledge.
 *
 * ONE IMPORTANT ASYMMETRY
 * -----------------------
 * Evidence from the literature is tempered by its quality grade. Your own
 * observations are not: they enter at full weight.
 *
 * That is not favouritism, it is what the weights mean. Tempering answers "how
 * much should this study, about those people, tell me about my situation?" Your
 * own measurements are of your situation, so there is no transfer to discount.
 * Their remaining uncertainty is ordinary measurement noise, and that is
 * already carried in the standard error you supply.
 *
 * (Measurement noise is where the honesty lives here. Three sessions of
 * self-report is a small, noisy sample, and `observationSe` will say so.)
 */

import type { Distribution, DistributionSummary, Observation } from './types';
import { summarise, updateWithLogLikelihood, widen } from './grid';
import { binomialLogPmf, normalLogPdf, requirePositive } from './special';

export class ObservationError extends Error {
  override name = 'ObservationError';
}

export interface UpdateStep {
  index: number;
  observation: Observation;
  /** The belief after this check-in. */
  belief: Distribution;
  summary: DistributionSummary;
  meanShift: number;
  sdChange: number;
  /**
   * How surprising this check-in was, given what you believed just before it.
   * Large positive values mean reality disagreed with you — which is the most
   * informative thing that can happen, and worth surfacing rather than burying.
   */
  surprise: number;
}

export interface UpdatedBelief {
  /** What you believed before your own data. */
  prior: Distribution;
  priorSummary: DistributionSummary;
  /** What you believe now. */
  posterior: Distribution;
  summary: DistributionSummary;
  steps: UpdateStep[];
  observationCount: number;
  /** Total people/sessions/attempts behind the update, for honest reporting. */
  totalObservations: number;
  /** How much your own data narrowed things, as a plain multiplier. */
  uncertaintyMultiplier: number;
}

function logLikelihoodFor(observation: Observation): (x: number) => number {
  if (observation.kind === 'continuous') {
    if (!Number.isFinite(observation.estimate)) {
      throw new ObservationError('The measured change must be a number.');
    }
    requirePositive(observation.se, 'observation standard error');
    return (x) => normalLogPdf(observation.estimate, x, observation.se);
  }
  const { successes, trials } = observation;
  if (!Number.isInteger(trials) || trials <= 0) {
    throw new ObservationError('The number of attempts must be a whole number above zero.');
  }
  if (!Number.isInteger(successes) || successes < 0 || successes > trials) {
    throw new ObservationError('Successes must be a whole number between zero and the attempts.');
  }
  return (p) => binomialLogPmf(successes, trials, p);
}

function sampleSizeOf(observation: Observation): number {
  return observation.kind === 'proportion' ? observation.trials : 1;
}

/**
 * Folds each check-in into the belief, in the order they happened.
 *
 * The order does not change the final answer — that is a property of Bayes'
 * rule, and `update.test.ts` proves it — but it does change the story, and the
 * story is what the cycle review shows.
 */
export function updateBelief(
  prior: Distribution,
  observations: readonly Observation[],
): UpdatedBelief {
  const priorSummary = summarise(prior);
  const steps: UpdateStep[] = [];
  let belief = prior;
  let totalObservations = 0;

  observations.forEach((observation, index) => {
    const before = summarise(belief);
    const logLikelihood = logLikelihoodFor(observation);

    // "Surprise" is how much less likely this result was than a typical result
    // under the current belief. Formally it is the difference between the
    // log-likelihood at the belief's centre and at the observation itself.
    const surprise = surpriseOf(belief, observation);

    belief = updateWithLogLikelihood(belief, logLikelihood);
    const after = summarise(belief);
    totalObservations += sampleSizeOf(observation);

    steps.push({
      index,
      observation,
      belief,
      summary: after,
      meanShift: after.mean - before.mean,
      sdChange: after.sd - before.sd,
      surprise,
    });
  });

  const summary = summarise(belief);
  return {
    prior,
    priorSummary,
    posterior: belief,
    summary,
    steps,
    observationCount: observations.length,
    totalObservations,
    uncertaintyMultiplier: priorSummary.sd > 0 ? summary.sd / priorSummary.sd : 1,
  };
}

function surpriseOf(belief: Distribution, observation: Observation): number {
  const expected = summarise(belief).mean;
  const observed =
    observation.kind === 'continuous'
      ? observation.estimate
      : observation.successes / observation.trials;
  const spread =
    observation.kind === 'continuous'
      ? observation.se
      : Math.sqrt(
          Math.max(1e-6, (observed * (1 - observed)) / observation.trials),
        );
  return Math.abs(observed - expected) / spread;
}

// ---------------------------------------------------------------------------
// Turning real measurements into the numbers the engine wants
// ---------------------------------------------------------------------------

/**
 * The standard error of an average, from a sample.
 *
 * This is the formula that keeps small samples honest. Four sessions with a
 * spread of 1.2 gives a standard error of 0.6 — an enormous margin of error,
 * and the engine will treat it as such. Users are often surprised that their
 * data moved the belief so little; this is why, and the app should say so
 * rather than hide it.
 */
export function observationSe(sampleSd: number, sampleSize: number): number {
  requirePositive(sampleSd, 'sample standard deviation');
  if (!Number.isInteger(sampleSize) || sampleSize < 2) {
    throw new ObservationError(
      'You need at least two measurements before a standard error means anything.',
    );
  }
  return sampleSd / Math.sqrt(sampleSize);
}

/**
 * Converts a before-and-after measurement into the standardised units the
 * engine reasons in, so a sleep diary and a mood scale can share a belief.
 */
export function standardisedChange(
  before: number,
  after: number,
  typicalSpread: number,
): number {
  requirePositive(typicalSpread, 'typical spread');
  return (after - before) / typicalSpread;
}

// ---------------------------------------------------------------------------
// Carrying belief between cycles
// ---------------------------------------------------------------------------

/**
 * Today's posterior becomes tomorrow's prior. That sentence is the whole
 * reason the 5 A's is drawn as a circle rather than a list.
 *
 * The `drift` parameter exists because time passes between cycles and the
 * world moves: the client changes, the team changes, the season changes. A
 * belief carried forward unchanged after six months claims that nothing did.
 * A small widening is the honest way to say "this is what I learned, and it is
 * a few months old now".
 */
export function carryForward(posterior: Distribution, drift = DEFAULT_DRIFT): Distribution {
  if (drift <= 0) return posterior;
  return widen(posterior, drift);
}

/**
 * Modest by design. Big enough that a stale belief loosens its grip, small
 * enough that a hard-won posterior is not thrown away between cycles.
 */
export const DEFAULT_DRIFT = 0.1;
