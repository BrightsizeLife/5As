/**
 * ============================================================================
 * DECISION — reading a verdict off a belief, using rules set beforehand
 * ============================================================================
 *
 * WHY THE RULES MUST BE WRITTEN DOWN FIRST
 * ----------------------------------------
 * If you decide what counts as success after seeing the results, you will
 * decide that whatever happened counts as success. Not through dishonesty —
 * through the ordinary human capacity to find the reading of the data that
 * agrees with the effort already invested. This is why clinical trials must
 * register their outcomes before they start.
 *
 * So the Apply step makes the user commit three numbers before any data
 * arrives, and this file does nothing but compare a belief against them. It has
 * no access to the outcome data, no way to reconsider, and nothing to tune.
 *
 * WHAT THIS FILE IS NOT
 * ---------------------
 * It is not advice. It returns "what your own stated rule says about your
 * current belief", which is a arithmetic fact about numbers the user chose. The
 * decision remains theirs, and the wording throughout says so. Updraft
 * structures reasoning; it does not recommend treatment.
 */

import type {
  DecisionAssessment,
  DecisionRule,
  DecisionVerdict,
  Distribution,
} from './types';
import { credibleInterval, probabilityAbove } from './grid';

export class DecisionRuleError extends Error {
  override name = 'DecisionRuleError';
}

/**
 * Below this many check-ins, we refuse to call it at all.
 *
 * Three is not a magic number, it is a floor. Two points make a line and a line
 * always looks like a trend. Reading a verdict off one or two check-ins would
 * be the app inviting exactly the over-interpretation it exists to prevent.
 */
export const MINIMUM_OBSERVATIONS_FOR_VERDICT = 3;

export function validateDecisionRule(rule: DecisionRule): void {
  if (!Number.isFinite(rule.threshold)) {
    throw new DecisionRuleError('The threshold must be a number.');
  }
  const { continueIfProbabilityAbove: go, stopIfProbabilityBelow: stop } = rule;
  if (!(go > 0 && go < 1)) {
    throw new DecisionRuleError('The confidence needed to continue must be between 0 and 1.');
  }
  if (!(stop > 0 && stop < 1)) {
    throw new DecisionRuleError('The confidence that triggers stopping must be between 0 and 1.');
  }
  if (!(stop < go)) {
    throw new DecisionRuleError(
      'The stop threshold must be below the continue threshold, otherwise there is no middle ' +
        'ground where you would adapt rather than commit or quit.',
    );
  }
}

/**
 * A starting point offered in the interface, which the user is expected to
 * change. The gap between 0.30 and 0.65 is deliberately wide: most real cycles
 * end in "keep going but change something", and a rule with no middle ground
 * pretends that a decision this consequential is binary.
 */
export const SUGGESTED_RULE: Omit<DecisionRule, 'threshold'> = {
  continueIfProbabilityAbove: 0.65,
  stopIfProbabilityBelow: 0.3,
};

export function assessDecision(
  belief: Distribution,
  rule: DecisionRule,
  observationCount: number,
): DecisionAssessment {
  validateDecisionRule(rule);

  const probabilityMeaningful = probabilityAbove(belief, rule.threshold);
  const [lo, hi] = credibleInterval(belief, 0.95);

  if (observationCount < MINIMUM_OBSERVATIONS_FOR_VERDICT) {
    return {
      verdict: 'insufficient-evidence',
      probabilityMeaningful,
      rule,
      observationCount,
      rationale:
        `You have logged ${observationCount} check-in${observationCount === 1 ? '' : 's'}. ` +
        `That is not enough to say anything yet — at least ${MINIMUM_OBSERVATIONS_FOR_VERDICT} ` +
        'are needed before a short run of good or bad days stops looking like a trend. ' +
        `For what it is worth so far, your belief puts the chance of a worthwhile result at ` +
        `${percent(probabilityMeaningful)}.`,
    };
  }

  const verdict: DecisionVerdict =
    probabilityMeaningful > rule.continueIfProbabilityAbove
      ? 'continue'
      : probabilityMeaningful < rule.stopIfProbabilityBelow
        ? 'stop'
        : 'adapt';

  return {
    verdict,
    probabilityMeaningful,
    rule,
    observationCount,
    rationale: explain(verdict, probabilityMeaningful, rule, [lo, hi]),
  };
}

function explain(
  verdict: DecisionVerdict,
  p: number,
  rule: DecisionRule,
  interval: readonly [number, number],
): string {
  const range = `Your current belief puts the true effect somewhere between ${round(interval[0])} and ${round(interval[1])}.`;
  const chance = `The chance it clears the ${round(rule.threshold)} you set as worthwhile is ${percent(p)}.`;

  switch (verdict) {
    case 'continue':
      return (
        `${chance} That is above the ${percent(rule.continueIfProbabilityAbove)} you decided in ` +
        `advance would justify carrying on. ${range} By your own rule, this one keeps going.`
      );
    case 'stop':
      return (
        `${chance} That is below the ${percent(rule.stopIfProbabilityBelow)} you set in advance ` +
        `as the point to stop. ${range} By your own rule, this is where you stop — which is a ` +
        'result, not a failure. Knowing something does not work here is worth having.'
      );
    case 'adapt':
      return (
        `${chance} That sits between the ${percent(rule.stopIfProbabilityBelow)} and ` +
        `${percent(rule.continueIfProbabilityAbove)} you set in advance. ${range} By your own ` +
        'rule, this is the middle ground: something is worth changing — the approach, how ' +
        'faithfully it is being delivered, or what you are measuring — before deciding.'
      );
    case 'insufficient-evidence':
      return range;
  }
}

function percent(p: number): string {
  return `${Math.round(p * 100)}%`;
}

function round(x: number): string {
  return x.toFixed(2);
}

/**
 * The plain-language label shown next to a verdict. Deliberately phrased as an
 * observation about the user's own rule rather than as an instruction.
 */
export const VERDICT_LABELS: Readonly<Record<DecisionVerdict, string>> = {
  continue: 'Your rule says: keep going',
  adapt: 'Your rule says: change something',
  stop: 'Your rule says: stop here',
  'insufficient-evidence': 'Not enough check-ins yet',
};
