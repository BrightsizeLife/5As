/**
 * ============================================================================
 * CONTEXT — from "what the literature found" to "what I should expect"
 * ============================================================================
 *
 * The pooled literature belief answers a question nobody actually has: what
 * happened, on average, to the people in those studies. The user's question is
 * what will happen with the person, team or setting in front of them.
 *
 * Bridging that gap is a judgement, and it is the user's judgement to make.
 * This file gives that judgement somewhere principled to go.
 *
 * ---------------------------------------------------------------------------
 * THE RULE THAT SHAPES THIS ENTIRE FILE
 * ---------------------------------------------------------------------------
 *
 * Deciding your situation differs from the studied one can only ever make you
 * LESS certain. Never more.
 *
 * This is not a stylistic preference, it is the difference between a reasoning
 * tool and a confidence-laundering machine. If "my clients are different" could
 * narrow a belief, then every user would discover that their own experience
 * happens to justify exactly the confidence they wanted, and the app would
 * become an elaborate way of writing down a hunch and calling it evidence.
 *
 * So `applyContext` can widen and it can shift, and it has no mechanism at all
 * for narrowing. The type signature simply does not offer one.
 *
 * ---------------------------------------------------------------------------
 * "BUT MY OWN EXPERIENCE IS WORTH SOMETHING"
 * ---------------------------------------------------------------------------
 *
 * It is, and there is a right place for it: the evidence table. Practitioner
 * experience enters as a source like any other — usually graded 'low' or
 * 'very-low' with 'direct' applicability, which is an honest description of
 * what it is: highly relevant, weakly controlled. It then flows through exactly
 * the same maths as everything else, and it can narrow the belief, because
 * observations legitimately do.
 *
 * What it does not get is a private slider that bypasses appraisal.
 */

import type { Distribution, DistributionSummary, EffectScale } from './types';
import { shift, summarise, widen } from './grid';

export type Similarity = 'very-similar' | 'similar' | 'somewhat-different' | 'very-different';

export type Expectation = 'much-worse' | 'worse' | 'as-studied' | 'better' | 'much-better';

export const SIMILARITY_LEVELS: readonly Similarity[] = [
  'very-similar',
  'similar',
  'somewhat-different',
  'very-different',
];

export const EXPECTATION_LEVELS: readonly Expectation[] = [
  'much-worse',
  'worse',
  'as-studied',
  'better',
  'much-better',
];

/**
 * The guided elicitation questions. Kept here rather than in the interface so
 * that the wording and the arithmetic it drives cannot drift apart.
 */
export const SIMILARITY_QUESTION =
  'How close are the people and setting in those studies to yours?';

export const SIMILARITY_OPTIONS: Readonly<Record<Similarity, string>> = {
  'very-similar': 'Very close — much the same people, setting and version of the approach.',
  similar: 'Fairly close — some differences, none that obviously matter.',
  'somewhat-different': 'Noticeably different in ways that could matter.',
  'very-different': 'Quite different people, setting or version of the approach.',
};

export const EXPECTATION_QUESTION =
  'Setting certainty aside, do you expect a bigger or smaller result than the studies found?';

export const EXPECTATION_OPTIONS: Readonly<Record<Expectation, string>> = {
  'much-worse': 'Clearly less — there are real obstacles here the studies did not face.',
  worse: 'Somewhat less.',
  'as-studied': 'About what they found.',
  better: 'Somewhat more.',
  'much-better': 'Clearly more — conditions here are unusually favourable.',
};

/**
 * How much extra uncertainty each similarity answer adds, on the working
 * scale (the effect size itself, or log-odds for a probability).
 *
 * Note that even "very close" adds a little. Two settings are never identical,
 * and a user who has just been asked to think hard about transferability
 * should not be rewarded with a claim of perfect transfer.
 */
const WIDENING: Readonly<Record<EffectScale['kind'], Record<Similarity, number>>> = {
  continuous: {
    'very-similar': 0.05,
    similar: 0.15,
    'somewhat-different': 0.3,
    'very-different': 0.5,
  },
  // Log-odds are a stretched scale, so equivalent doubt is a bigger number.
  proportion: {
    'very-similar': 0.1,
    similar: 0.25,
    'somewhat-different': 0.5,
    'very-different': 0.85,
  },
};

/**
 * How far each expectation answer moves the centre.
 *
 * Deliberately modest. A user should be able to register "I think this will go
 * a bit better for us" without being able to overrule a body of evidence by
 * feel. The largest available nudge is smaller than the gap between a small and
 * a moderate effect.
 */
const SHIFT: Readonly<Record<EffectScale['kind'], Record<Expectation, number>>> = {
  continuous: {
    'much-worse': -0.3,
    worse: -0.15,
    'as-studied': 0,
    better: 0.15,
    'much-better': 0.3,
  },
  proportion: {
    'much-worse': -0.5,
    worse: -0.25,
    'as-studied': 0,
    better: 0.25,
    'much-better': 0.5,
  },
};

export interface ContextAdjustment {
  similarity: Similarity;
  expectation: Expectation;
  /**
   * Why. Required, and required to be substantive.
   *
   * A committed prior without a written reason is a number with no argument
   * behind it, which is precisely the thing this app exists to replace. It is
   * also what makes the cycle review readable months later, when the reasoning
   * has been forgotten but the decision still has to be explained.
   */
  rationale: string;
}

export const MINIMUM_RATIONALE_LENGTH = 15;

export class ContextError extends Error {
  override name = 'ContextError';
}

export interface ContextualisedPrior {
  /** The belief after adjustment — this is what gets committed. */
  belief: Distribution;
  summary: DistributionSummary;
  /** The literature belief, kept so the UI can show the before and after. */
  fromLiterature: Distribution;
  literatureSummary: DistributionSummary;
  adjustment: ContextAdjustment;
  appliedWidening: number;
  appliedShift: number;
  /** How much less certain the adjustment made you, as a plain multiplier. */
  uncertaintyMultiplier: number;
  explanation: string;
}

/**
 * Applies the user's context judgement to the literature belief.
 *
 * Order matters: widen first, then shift. Widening on the log-odds scale keeps
 * a probability inside 0 and 1, and shifting afterwards moves the whole
 * widened shape rather than smearing an already-moved one, so the two effects
 * stay independently interpretable — "this much less sure, this far over".
 */
export function applyContext(
  fromLiterature: Distribution,
  adjustment: ContextAdjustment,
): ContextualisedPrior {
  const rationale = adjustment.rationale.trim();
  if (rationale.length < MINIMUM_RATIONALE_LENGTH) {
    throw new ContextError(
      'Write a sentence about why your situation is or is not like the studied ones. ' +
        'A committed prior needs a reason attached to it.',
    );
  }

  const kind = fromLiterature.scale.kind;
  const appliedWidening = WIDENING[kind][adjustment.similarity];
  const appliedShift = SHIFT[kind][adjustment.expectation];

  const widened = widen(fromLiterature, appliedWidening);
  const belief = shift(widened, appliedShift);

  const literatureSummary = summarise(fromLiterature);
  const summary = summarise(belief);
  const uncertaintyMultiplier = literatureSummary.sd > 0 ? summary.sd / literatureSummary.sd : 1;

  return {
    belief,
    summary,
    fromLiterature,
    literatureSummary,
    adjustment: { ...adjustment, rationale },
    appliedWidening,
    appliedShift,
    uncertaintyMultiplier,
    explanation: explain(adjustment, uncertaintyMultiplier, appliedShift),
  };
}

function explain(
  adjustment: ContextAdjustment,
  uncertaintyMultiplier: number,
  appliedShift: number,
): string {
  const parts: string[] = [];

  const percentWider = Math.round((uncertaintyMultiplier - 1) * 100);
  if (percentWider <= 1) {
    parts.push('You judged your situation very close to the studied ones, so the range barely changed.');
  } else {
    parts.push(
      `You judged your situation ${SIMILARITY_WORD[adjustment.similarity]} the studied ones, ` +
        `so the range is about ${percentWider}% wider than the literature alone would give.`,
    );
  }

  if (appliedShift > 0) {
    parts.push('You also expect a somewhat larger result here, so the whole range has moved up.');
  } else if (appliedShift < 0) {
    parts.push('You also expect a somewhat smaller result here, so the whole range has moved down.');
  }

  parts.push(
    'Adjusting for context can only ever make this belief less certain, never more — ' +
      'confidence has to be earned from evidence, not from judgement about fit.',
  );

  return parts.join(' ');
}

const SIMILARITY_WORD: Readonly<Record<Similarity, string>> = {
  'very-similar': 'very close to',
  similar: 'fairly close to',
  'somewhat-different': 'noticeably different from',
  'very-different': 'quite different from',
};
