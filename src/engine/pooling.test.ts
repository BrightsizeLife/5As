/**
 * Tests for evidence pooling.
 *
 * These are the tests the whole product stands on. Updraft's central claim is
 * that evidence quality controls how confident the resulting belief is. That is
 * not a claim you can settle by looking at a chart and nodding — a chart will
 * look plausible whatever the numbers do. So each half of the claim is written
 * here as an assertion that can fail.
 */

import { describe, expect, it } from 'vitest';
import type { Applicability, AppraisedStudy, QualityGrade, StudyResult } from './types';
import { CONTINUOUS_SCALE, PROPORTION_SCALE } from './types';
import { betaDistribution, mean, neutralPrior, probabilityAbove, sd } from './grid';
import {
  DEFAULT_ASSUMED_TAU,
  poolEvidence,
  seFromConfidenceInterval,
  standardisedEffect,
} from './pooling';
import { evidenceWeight } from './quality';

let counter = 0;
function study(
  partial: Partial<AppraisedStudy> & { result: StudyResult },
): AppraisedStudy {
  counter += 1;
  return {
    id: `s${counter}`,
    label: `Study ${counter}`,
    grade: 'high',
    applicability: 'direct',
    verified: true,
    included: true,
    ...partial,
  };
}

function continuous(estimate: number, se: number): StudyResult {
  return { kind: 'continuous', estimate, se };
}

/** A realistic standard error for a modest trial, used as the default. */
const TYPICAL_SE = 0.25;

function graded(grade: QualityGrade, estimate = 0.5, se = TYPICAL_SE): AppraisedStudy {
  return study({ grade, result: continuous(estimate, se) });
}

// ===========================================================================
// THE SIGNATURE CLAIM
// ===========================================================================

describe('evidence quality controls the belief (the signature claim)', () => {
  const prior = neutralPrior(CONTINUOUS_SCALE);

  it('a high-quality study moves the belief further than a very-low-quality one', () => {
    const strong = poolEvidence([graded('high')]);
    const weak = poolEvidence([graded('very-low')]);

    // Both point at the same effect of 0.5, with the same reported precision.
    // The only difference is how much we trust them.
    expect(strong.summary.mean).toBeGreaterThan(weak.summary.mean);
    expect(Math.abs(strong.summary.mean - mean(prior))).toBeGreaterThan(
      Math.abs(weak.summary.mean - mean(prior)) * 2,
    );
  });

  it('a high-quality study tightens the belief; a very-low-quality one barely does', () => {
    const priorSd = sd(prior);
    const strong = poolEvidence([graded('high')]);
    const weak = poolEvidence([graded('very-low')]);

    // Both must leave you at least as sure as you started...
    expect(strong.summary.sd).toBeLessThan(priorSd);
    expect(weak.summary.sd).toBeLessThan(priorSd);
    // ...but the weak one barely moves the needle at all.
    expect(weak.summary.sd).toBeGreaterThan(priorSd * 0.85);

    // The sharp, scale-free version of the claim: measured as "how much
    // uncertainty did this buy away", the good study is worth several times the
    // weak one. If grades did not propagate into width, this ratio would be 1.
    const boughtByStrong = priorSd - strong.summary.sd;
    const boughtByWeak = priorSd - weak.summary.sd;
    expect(boughtByStrong).toBeGreaterThan(boughtByWeak * 3);
  });

  it('grades order the belief monotonically', () => {
    const grades: QualityGrade[] = ['high', 'moderate', 'low', 'very-low'];
    const results = grades.map((g) => poolEvidence([graded(g)]).summary);

    for (let i = 1; i < results.length; i++) {
      const stronger = results[i - 1] as (typeof results)[number];
      const weaker = results[i] as (typeof results)[number];
      // Each step down the ladder moves the belief less...
      expect(weaker.mean).toBeLessThan(stronger.mean);
      // ...and leaves it wider.
      expect(weaker.sd).toBeGreaterThan(stronger.sd);
    }
  });

  it('applicability orders the belief monotonically too', () => {
    const levels: Applicability[] = ['direct', 'close', 'partial', 'distant'];
    const results = levels.map(
      (a) => poolEvidence([study({ applicability: a, result: continuous(0.5, 0.15) })]).summary,
    );
    for (let i = 1; i < results.length; i++) {
      expect((results[i] as (typeof results)[number]).mean).toBeLessThan(
        (results[i - 1] as (typeof results)[number]).mean,
      );
      expect((results[i] as (typeof results)[number]).sd).toBeGreaterThan(
        (results[i - 1] as (typeof results)[number]).sd,
      );
    }
  });

  it('a flawless study of a distant population counts for less than its grade alone implies', () => {
    const onPoint = poolEvidence([
      study({ grade: 'low', applicability: 'direct', result: continuous(0.5, 0.15) }),
    ]);
    const distant = poolEvidence([
      study({ grade: 'high', applicability: 'distant', result: continuous(0.5, 0.15) }),
    ]);
    // 0.3 * 1.0 = 0.30 versus 1.0 * 0.25 = 0.25 — the sloppy-but-relevant study
    // edges out the flawless-but-distant one, which is the intended behaviour.
    expect(onPoint.summary.mean).toBeGreaterThan(distant.summary.mean);
  });
});

// ===========================================================================
// DISAGREEMENT MUST WIDEN
// ===========================================================================

describe('disagreement between sources becomes uncertainty', () => {
  it('conflicting studies produce a wider belief than agreeing ones', () => {
    // Same number of studies, same grades, same precision. The only difference
    // is whether they tell the same story.
    const agreeing = poolEvidence([
      graded('high', 0.5, 0.12),
      graded('high', 0.52, 0.12),
      graded('high', 0.48, 0.12),
      graded('high', 0.5, 0.12),
    ]);
    const conflicting = poolEvidence([
      graded('high', 0.9, 0.12),
      graded('high', 0.05, 0.12),
      graded('high', 0.85, 0.12),
      graded('high', 0.1, 0.12),
    ]);

    expect(conflicting.summary.sd).toBeGreaterThan(agreeing.summary.sd * 2);
    expect(conflicting.disagreement.iSquared).toBeGreaterThan(0.75);
    expect(agreeing.disagreement.iSquared).toBeLessThan(0.25);
  });

  it('reports high I-squared in words the user can act on', () => {
    const conflicting = poolEvidence([
      graded('high', 0.9, 0.1),
      graded('high', 0.0, 0.1),
      graded('high', 0.85, 0.1),
    ]);
    expect(conflicting.disagreement.explanation).toMatch(/disagree substantially/);
    expect(conflicting.disagreement.explanation).toMatch(/would not be honest/);
  });

  it('assumes some variation when there are too few studies to measure it', () => {
    const single = poolEvidence([graded('high')]);
    expect(single.disagreement.assumed).toBe(true);
    expect(single.disagreement.tau).toBe(DEFAULT_ASSUMED_TAU.continuous);
    expect(single.disagreement.extraSpread).toBeGreaterThan(0);
    expect(single.disagreement.explanation).toMatch(/only one source/);

    // Assuming zero variation from one study would be a confident claim made
    // from no data, so the widened belief must be wider than the un-widened one.
    expect(single.summary.sd).toBeGreaterThan(sd(single.beforeDisagreement));
  });

  it('stops assuming once there are enough studies to measure', () => {
    const three = poolEvidence([
      graded('high', 0.5, 0.12),
      graded('high', 0.51, 0.12),
      graded('high', 0.49, 0.12),
    ]);
    expect(three.disagreement.assumed).toBe(false);
    // These three agree closely, so measured variation is essentially nil.
    expect(three.disagreement.tau).toBeLessThan(0.05);
  });

  it('quality tempering must not mask genuine disagreement', () => {
    // A regression test for a real bug. Disagreement is measured against each
    // study's RAW reported precision, not its quality-discounted precision.
    //
    // Measured the wrong way, discounting weak studies also excuses their
    // contradictions — "of course they disagree, we already said they were
    // noisy" — and a pile of weak, flatly contradictory sources comes back
    // reporting no disagreement at all. These studies span -0.4 to +1.1. That
    // is a real conflict about the world and it must be detected as one.
    const contradictory = [0.9, -0.4, 1.1, -0.2, 0.8, 0.1].map((estimate, i) =>
      study({
        id: `weak-${i}`,
        grade: 'very-low',
        applicability: 'partial',
        result: continuous(estimate, 0.25),
      }),
    );

    const pooled = poolEvidence(contradictory);
    expect(pooled.disagreement.iSquared).toBeGreaterThan(0.6);
    expect(pooled.disagreement.tau).toBeGreaterThan(0.3);
    expect(pooled.disagreement.extraSpread).toBeGreaterThan(0.2);

    // And the consequence that actually matters: six contradictory weak sources
    // leave you barely more certain than you were before you read any of them,
    // and unable to claim you know even the direction of the effect.
    expect(pooled.summary.sd).toBeGreaterThan(sd(neutralPrior(CONTINUOUS_SCALE)) * 0.75);
    expect(probabilityAbove(pooled.belief, 0)).toBeLessThan(0.9);
  });

  it('can be switched off, and then agreement and conflict look identical in width', () => {
    const conflicting = poolEvidence(
      [graded('high', 0.9, 0.12), graded('high', 0.05, 0.12), graded('high', 0.85, 0.12)],
      { accountForDisagreement: false },
    );
    const agreeing = poolEvidence(
      [graded('high', 0.6, 0.12), graded('high', 0.6, 0.12), graded('high', 0.6, 0.12)],
      { accountForDisagreement: false },
    );
    // Without the adjustment, four contradictory studies look exactly as
    // confident as four concordant ones. That is the bug this feature prevents,
    // demonstrated deliberately.
    expect(Math.abs(conflicting.summary.sd - agreeing.summary.sd)).toBeLessThan(0.02);
  });
});

// ===========================================================================
// FALSE PRECISION — the headline failure mode
// ===========================================================================

describe('false precision is structurally prevented', () => {
  it('ten weak, scattered studies do not produce a confident answer', () => {
    const noisy = [0.9, -0.2, 0.6, 0.1, 0.8, -0.4, 0.5, 0.3, 1.1, -0.1].map((estimate, i) =>
      study({
        id: `noisy-${i}`,
        grade: i % 2 === 0 ? 'low' : 'very-low',
        applicability: 'partial',
        result: continuous(estimate, 0.25),
      }),
    );

    const pooled = poolEvidence(noisy);

    // Ten studies is a lot of studies. A naive engine would return a very tight
    // curve here purely from the count. The honest answer stays wide, because
    // the sources are weak and they do not agree.
    expect(pooled.summary.sd).toBeGreaterThan(0.25);
    const [lo, hi] = pooled.summary.ci95;
    expect(hi - lo).toBeGreaterThan(1.0);
    // And it must not claim to know the sign of the effect.
    expect(probabilityAbove(pooled.belief, 0)).toBeLessThan(0.95);
  });

  it('the same ten estimates from strong, consistent studies do earn confidence', () => {
    const consistent = [0.5, 0.52, 0.48, 0.51, 0.49, 0.5, 0.53, 0.47, 0.5, 0.52].map(
      (estimate, i) =>
        study({
          id: `clean-${i}`,
          grade: 'high',
          applicability: 'direct',
          result: continuous(estimate, 0.1),
        }),
    );
    const pooled = poolEvidence(consistent);
    expect(pooled.summary.sd).toBeLessThan(0.1);
    expect(pooled.summary.mean).toBeCloseTo(0.5, 1);
  });
});

// ===========================================================================
// PROVENANCE — what is allowed to touch the maths
// ===========================================================================

describe('only verified, included, valid sources reach the maths', () => {
  it('silently ignores nothing: every exclusion is reported with a reason', () => {
    const pooled = poolEvidence([
      study({ verified: false, result: continuous(0.9, 0.1) }),
      study({ included: false, result: continuous(0.9, 0.1) }),
      study({ result: continuous(0.9, -1) }),
      study({ result: { kind: 'proportion', successes: 5, trials: 10 } }),
      study({ result: continuous(0.5, 0.15) }),
    ]);

    expect(pooled.includedCount).toBe(1);
    expect(pooled.excluded).toHaveLength(4);
    expect(pooled.excluded.map((e) => e.reason).sort()).toEqual([
      'excluded-by-user',
      'invalid-numbers',
      'unverified',
      'wrong-outcome-kind',
    ]);
    for (const e of pooled.excluded) expect(e.explanation.length).toBeGreaterThan(10);
  });

  it('an unverified source cannot move the belief at all', () => {
    // The defence against invented evidence is structural, not cosmetic: even a
    // dramatic, confident, perfectly-formatted study does nothing until a human
    // confirms they actually read it.
    const withGhost = poolEvidence([
      graded('high', 0.5, 0.15),
      study({ verified: false, grade: 'high', result: continuous(2.5, 0.05) }),
    ]);
    const withoutGhost = poolEvidence([graded('high', 0.5, 0.15)]);

    expect(withGhost.summary.mean).toBeCloseTo(withoutGhost.summary.mean, 10);
    expect(withGhost.summary.sd).toBeCloseTo(withoutGhost.summary.sd, 10);
  });

  it('an empty evidence table returns the starting belief, flagged as empty', () => {
    const pooled = poolEvidence([]);
    expect(pooled.isEmpty).toBe(true);
    expect(pooled.steps).toHaveLength(0);
    expect(pooled.summary.mean).toBeCloseTo(0, 6);
    expect(pooled.disagreement.explanation).toMatch(/nothing to disagree about/);
  });

  it('rejects estimates outside the plausible range rather than crashing', () => {
    const pooled = poolEvidence([study({ result: continuous(42, 0.1) })]);
    expect(pooled.includedCount).toBe(0);
    expect(pooled.excluded[0]?.explanation).toMatch(/outside the plausible range/);
  });
});

// ===========================================================================
// THE PRIOR STUDIO WALKTHROUGH
// ===========================================================================

describe('step-by-step contributions drive the Prior Studio', () => {
  const studies = [graded('high', 0.6, 0.12), graded('very-low', 0.6, 0.12), graded('moderate', 0.4, 0.2)];
  const pooled = poolEvidence(studies);

  it('produces one step per included study, in order', () => {
    expect(pooled.steps).toHaveLength(3);
    expect(pooled.steps.map((s) => s.id)).toEqual(studies.map((s) => s.id));
  });

  it('each step records how far it moved the belief and how much it tightened it', () => {
    const [strong, weak] = pooled.steps;
    expect(strong).toBeDefined();
    expect(weak).toBeDefined();
    // The high-quality study moves the centre much further than the very-low one.
    expect(Math.abs(strong?.meanShift ?? 0)).toBeGreaterThan(Math.abs(weak?.meanShift ?? 0) * 3);
    // And tightens the belief much more (sdChange is negative when tightening).
    expect(strong?.sdChange ?? 0).toBeLessThan(weak?.sdChange ?? 0);
  });

  it('carries the weighting breakdown so the number is never unexplained', () => {
    const weak = pooled.steps[1];
    expect(weak?.weighting.weight).toBeCloseTo(evidenceWeight('very-low', 'direct').weight, 12);
    expect(weak?.weighting.explanation).toMatch(/10% of its face value/);
    expect(weak?.weighting.explanation).toMatch(/3\.2x wider/);
  });

  it('the last step matches the belief before the disagreement adjustment', () => {
    const last = pooled.steps[pooled.steps.length - 1];
    expect(last?.summary.mean).toBeCloseTo(mean(pooled.beforeDisagreement), 10);
  });
});

// ===========================================================================
// PROPORTIONS
// ===========================================================================

describe('proportion outcomes', () => {
  it('matches the closed-form Beta-Binomial result for a single full-weight study', () => {
    // Starting from a flat Beta(1,1) and observing 7 successes in 10 attempts,
    // the exact posterior is Beta(8, 4). Reproducing that confirms the binomial
    // likelihood and the proportion grid are both correct.
    const pooled = poolEvidence(
      [study({ result: { kind: 'proportion', successes: 7, trials: 10 } })],
      { scale: PROPORTION_SCALE, accountForDisagreement: false, gridSize: 2001 },
    );
    const exact = betaDistribution(PROPORTION_SCALE, 8, 4, 2001);
    expect(pooled.summary.mean).toBeCloseTo(mean(exact), 4);
    expect(pooled.summary.sd).toBeCloseTo(sd(exact), 4);
  });

  it('quality still controls influence for proportions', () => {
    const strong = poolEvidence(
      [study({ grade: 'high', result: { kind: 'proportion', successes: 40, trials: 50 } })],
      { scale: PROPORTION_SCALE },
    );
    const weak = poolEvidence(
      [study({ grade: 'very-low', result: { kind: 'proportion', successes: 40, trials: 50 } })],
      { scale: PROPORTION_SCALE },
    );
    expect(strong.summary.mean).toBeGreaterThan(weak.summary.mean);
    expect(strong.summary.sd).toBeLessThan(weak.summary.sd);
  });

  it('keeps the belief inside 0 and 1 even for extreme results', () => {
    const pooled = poolEvidence(
      [study({ result: { kind: 'proportion', successes: 30, trials: 30 } })],
      { scale: PROPORTION_SCALE },
    );
    expect(pooled.summary.mean).toBeGreaterThan(0.7);
    expect(pooled.summary.mean).toBeLessThan(1);
    expect(pooled.summary.ci95[1]).toBeLessThan(1);
    // Thirty out of thirty is impressive, but it is not certainty.
    expect(pooled.summary.ci95[0]).toBeLessThan(0.97);
  });

  it('rejects impossible counts', () => {
    const pooled = poolEvidence(
      [
        study({ result: { kind: 'proportion', successes: 11, trials: 10 } }),
        study({ result: { kind: 'proportion', successes: 1, trials: 0 } }),
      ],
      { scale: PROPORTION_SCALE },
    );
    expect(pooled.includedCount).toBe(0);
    expect(pooled.excluded).toHaveLength(2);
  });
});

// ===========================================================================
// ENTRY HELPERS
// ===========================================================================

describe('helpers for entering evidence', () => {
  it('converts a 95% confidence interval into a standard error', () => {
    // An interval of 0.2 to 0.8 is 0.6 wide, which is 2 x 1.96 standard errors.
    expect(seFromConfidenceInterval(0.2, 0.8)).toBeCloseTo(0.6 / (2 * 1.959964), 8);
  });

  it('supports the other common confidence levels', () => {
    expect(seFromConfidenceInterval(0, 1, 0.9)).toBeCloseTo(1 / (2 * 1.6448536), 6);
    expect(seFromConfidenceInterval(0, 1, 0.99)).toBeCloseTo(1 / (2 * 2.5758293), 6);
    expect(() => seFromConfidenceInterval(0, 1, 0.5)).toThrow(/Unsupported confidence level/);
    expect(() => seFromConfidenceInterval(1, 0)).toThrow(/upper end/);
  });

  it('standardises a raw difference', () => {
    expect(standardisedEffect(30, 60)).toBeCloseTo(0.5, 12);
    expect(() => standardisedEffect(30, 0)).toThrow();
  });
});
