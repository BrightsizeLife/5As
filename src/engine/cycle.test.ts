/**
 * Tests for context adjustment, outcome updating and decisions — plus one full
 * pass through all five stages, because the pieces being individually correct
 * is not the same as the loop closing.
 */

import { describe, expect, it } from 'vitest';
import {
  CONTINUOUS_SCALE,
  PROPORTION_SCALE,
  type AppraisedStudy,
  type DecisionRule,
  type Observation,
} from './types';
import { credibleInterval, mean, neutralPrior, normalDistribution, probabilityAbove, sd } from './grid';
import { poolEvidence } from './pooling';
import { ContextError, applyContext, type ContextAdjustment } from './context';
import {
  DEFAULT_DRIFT,
  ObservationError,
  carryForward,
  observationSe,
  standardisedChange,
  updateBelief,
} from './update';
import {
  DecisionRuleError,
  MINIMUM_OBSERVATIONS_FOR_VERDICT,
  SUGGESTED_RULE,
  assessDecision,
  validateDecisionRule,
} from './decision';

const GOOD_RATIONALE =
  'My clients are older than the trial samples and I work in a community setting rather than a clinic.';

function ctx(partial: Partial<ContextAdjustment> = {}): ContextAdjustment {
  return {
    similarity: 'similar',
    expectation: 'as-studied',
    rationale: GOOD_RATIONALE,
    ...partial,
  };
}

// ===========================================================================
// CONTEXT
// ===========================================================================

describe('adjusting a prior for your own context', () => {
  const literature = normalDistribution(CONTINUOUS_SCALE, 0.5, 0.2, 1001);

  it('can never make you more certain, whatever you answer', () => {
    // The load-bearing guarantee of the whole file. Every combination of
    // answers is checked, because a single narrowing path would turn the app
    // into a way of laundering a hunch into a confident number.
    const similarities = ['very-similar', 'similar', 'somewhat-different', 'very-different'] as const;
    const expectations = ['much-worse', 'worse', 'as-studied', 'better', 'much-better'] as const;

    for (const similarity of similarities) {
      for (const expectation of expectations) {
        const result = applyContext(literature, ctx({ similarity, expectation }));
        expect(result.summary.sd).toBeGreaterThanOrEqual(sd(literature) - 1e-9);
        expect(result.uncertaintyMultiplier).toBeGreaterThanOrEqual(1 - 1e-9);
      }
    }
  });

  it('adds more uncertainty the less like you the studies were', () => {
    const close = applyContext(literature, ctx({ similarity: 'very-similar' }));
    const far = applyContext(literature, ctx({ similarity: 'very-different' }));
    expect(far.summary.sd).toBeGreaterThan(close.summary.sd);
    expect(far.uncertaintyMultiplier).toBeGreaterThan(2);
  });

  it('even "very similar" adds a little, because two settings are never identical', () => {
    const close = applyContext(literature, ctx({ similarity: 'very-similar' }));
    expect(close.summary.sd).toBeGreaterThan(sd(literature));
  });

  it('moves the centre when you expect a different size of result', () => {
    const better = applyContext(literature, ctx({ expectation: 'much-better' }));
    const worse = applyContext(literature, ctx({ expectation: 'much-worse' }));
    expect(better.summary.mean).toBeGreaterThan(mean(literature));
    expect(worse.summary.mean).toBeLessThan(mean(literature));
  });

  it('keeps the nudge modest enough that judgement cannot overrule evidence', () => {
    const strongLiterature = normalDistribution(CONTINUOUS_SCALE, 0.6, 0.08, 1001);
    const optimistic = applyContext(strongLiterature, ctx({ expectation: 'much-better' }));
    // The largest available nudge is smaller than the gap between a small and a
    // moderate effect, so a body of evidence still dominates a feeling.
    expect(optimistic.summary.mean - 0.6).toBeLessThan(0.35);
  });

  it('demands a written reason', () => {
    expect(() => applyContext(literature, ctx({ rationale: '' }))).toThrow(ContextError);
    expect(() => applyContext(literature, ctx({ rationale: 'because' }))).toThrow(/needs a reason/);
    expect(() => applyContext(literature, ctx({ rationale: '   ' }))).toThrow(ContextError);
  });

  it('trims and keeps the rationale for the audit trail', () => {
    const result = applyContext(literature, ctx({ rationale: `  ${GOOD_RATIONALE}  ` }));
    expect(result.adjustment.rationale).toBe(GOOD_RATIONALE);
  });

  it('keeps a proportion belief inside 0 and 1 however it is adjusted', () => {
    const p = poolEvidence(
      [
        {
          id: 'p1',
          label: 'Attendance study',
          grade: 'moderate',
          applicability: 'close',
          verified: true,
          included: true,
          result: { kind: 'proportion', successes: 42, trials: 50 },
        },
      ],
      { scale: PROPORTION_SCALE },
    );
    const adjusted = applyContext(p.belief, ctx({ similarity: 'very-different', expectation: 'much-better' }));
    expect(adjusted.summary.mean).toBeGreaterThan(0);
    expect(adjusted.summary.mean).toBeLessThan(1);
    expect(adjusted.summary.ci95[1]).toBeLessThan(1);
    expect(adjusted.summary.ci95[0]).toBeGreaterThan(0);
  });

  it('explains itself in words the user can check', () => {
    const result = applyContext(literature, ctx({ similarity: 'very-different' }));
    expect(result.explanation).toMatch(/wider/);
    expect(result.explanation).toMatch(/can only ever make this belief less certain/);
  });
});

// ===========================================================================
// UPDATING FROM YOUR OWN OUTCOMES
// ===========================================================================

describe('updating a belief with your own outcomes', () => {
  const prior = normalDistribution(CONTINUOUS_SCALE, 0.4, 0.3, 1001);

  const obs = (estimate: number, se = 0.3): Observation => ({
    kind: 'continuous',
    at: '2026-01-01',
    estimate,
    se,
  });

  it('moves the belief toward what actually happened', () => {
    const result = updateBelief(prior, [obs(0.9), obs(0.8), obs(1.0)]);
    expect(result.summary.mean).toBeGreaterThan(mean(prior));
    expect(result.summary.sd).toBeLessThan(sd(prior));
    expect(result.uncertaintyMultiplier).toBeLessThan(1);
  });

  it('moves it down just as readily when results disappoint', () => {
    const result = updateBelief(prior, [obs(-0.1), obs(0.0), obs(-0.2)]);
    expect(result.summary.mean).toBeLessThan(mean(prior));
  });

  it('gives the same answer whatever order the check-ins arrive in', () => {
    // A property of Bayes' rule, and a genuine correctness check: if the
    // implementation had any hidden state, this would fail.
    const forwards = updateBelief(prior, [obs(0.9), obs(0.2), obs(0.6)]);
    const backwards = updateBelief(prior, [obs(0.6), obs(0.2), obs(0.9)]);
    expect(forwards.summary.mean).toBeCloseTo(backwards.summary.mean, 10);
    expect(forwards.summary.sd).toBeCloseTo(backwards.summary.sd, 10);
  });

  it('records a step per check-in with its own before-and-after', () => {
    const result = updateBelief(prior, [obs(0.9), obs(0.8)]);
    expect(result.steps).toHaveLength(2);
    expect(result.steps[0]?.index).toBe(0);
    expect(result.steps[0]?.meanShift).toBeGreaterThan(0);
    expect(result.steps[1]?.sdChange).toBeLessThan(0);
  });

  it('flags a surprising result as surprising', () => {
    const unsurprising = updateBelief(prior, [obs(0.4, 0.2)]);
    const shocking = updateBelief(prior, [obs(2.0, 0.2)]);
    expect(shocking.steps[0]?.surprise).toBeGreaterThan(
      (unsurprising.steps[0]?.surprise ?? 0) + 3,
    );
  });

  it('barely moves for a small, noisy sample', () => {
    // Three sessions with a wide spread is very little information, and the
    // engine must say so rather than reward the effort of collecting it.
    const noisy = updateBelief(prior, [obs(1.2, 0.9)]);
    expect(Math.abs(noisy.summary.mean - mean(prior))).toBeLessThan(0.1);
  });

  it('handles proportion outcomes', () => {
    const p = neutralPrior(PROPORTION_SCALE, 1001);
    const result = updateBelief(p, [
      { kind: 'proportion', at: '2026-01-01', successes: 8, trials: 10 },
      { kind: 'proportion', at: '2026-01-08', successes: 7, trials: 10 },
    ]);
    expect(result.summary.mean).toBeGreaterThan(0.6);
    expect(result.summary.mean).toBeLessThan(0.85);
    expect(result.totalObservations).toBe(20);
  });

  it('rejects impossible observations', () => {
    expect(() => updateBelief(prior, [obs(0.5, 0)])).toThrow();
    expect(() =>
      updateBelief(neutralPrior(PROPORTION_SCALE), [
        { kind: 'proportion', at: 'x', successes: 5, trials: 3 },
      ]),
    ).toThrow(ObservationError);
    expect(() =>
      updateBelief(neutralPrior(PROPORTION_SCALE), [
        { kind: 'proportion', at: 'x', successes: 1, trials: 0 },
      ]),
    ).toThrow(ObservationError);
  });

  it('with no observations, changes nothing', () => {
    const result = updateBelief(prior, []);
    expect(result.summary.mean).toBeCloseTo(mean(prior), 12);
    expect(result.observationCount).toBe(0);
  });
});

describe('turning real measurements into engine inputs', () => {
  it('computes the standard error of an average', () => {
    expect(observationSe(1.2, 4)).toBeCloseTo(0.6, 10);
    expect(observationSe(1.2, 36)).toBeCloseTo(0.2, 10);
  });

  it('refuses to pretend a single measurement has a margin of error', () => {
    expect(() => observationSe(1.2, 1)).toThrow(/at least two measurements/);
    expect(() => observationSe(0, 10)).toThrow();
  });

  it('standardises a before-and-after change', () => {
    expect(standardisedChange(5, 6.5, 3)).toBeCloseTo(0.5, 10);
    expect(() => standardisedChange(5, 6, 0)).toThrow();
  });
});

describe('carrying belief into the next cycle', () => {
  it('widens a little, because time passes and the world moves', () => {
    const posterior = normalDistribution(CONTINUOUS_SCALE, 0.5, 0.15, 1001);
    const next = carryForward(posterior);
    expect(mean(next)).toBeCloseTo(0.5, 2);
    expect(sd(next)).toBeGreaterThan(sd(posterior));
    expect(sd(next)).toBeCloseTo(Math.sqrt(0.15 ** 2 + DEFAULT_DRIFT ** 2), 2);
  });

  it('can be told not to, for a cycle that continues immediately', () => {
    const posterior = normalDistribution(CONTINUOUS_SCALE, 0.5, 0.15, 1001);
    expect(carryForward(posterior, 0)).toBe(posterior);
  });
});

// ===========================================================================
// DECISIONS
// ===========================================================================

describe('reading a verdict off the belief', () => {
  const rule: DecisionRule = { threshold: 0.3, ...SUGGESTED_RULE };

  it('refuses to call it before there are enough check-ins', () => {
    const confident = normalDistribution(CONTINUOUS_SCALE, 0.9, 0.1, 1001);
    for (let n = 0; n < MINIMUM_OBSERVATIONS_FOR_VERDICT; n++) {
      const assessment = assessDecision(confident, rule, n);
      expect(assessment.verdict).toBe('insufficient-evidence');
      expect(assessment.rationale).toMatch(/not enough/i);
    }
  });

  it('says continue when the belief clears the bar you set', () => {
    const good = normalDistribution(CONTINUOUS_SCALE, 0.7, 0.15, 1001);
    const assessment = assessDecision(good, rule, 5);
    expect(assessment.verdict).toBe('continue');
    expect(assessment.probabilityMeaningful).toBeGreaterThan(0.65);
    expect(assessment.rationale).toMatch(/by your own rule/i);
  });

  it('says stop when it clearly does not', () => {
    const bad = normalDistribution(CONTINUOUS_SCALE, -0.1, 0.15, 1001);
    const assessment = assessDecision(bad, rule, 5);
    expect(assessment.verdict).toBe('stop');
    // Stopping is framed as a result, not a failure — this wording is the
    // difference between a tool people keep using and one they quietly abandon.
    expect(assessment.rationale).toMatch(/not a failure/);
  });

  it('says adapt in the middle ground', () => {
    const middling = normalDistribution(CONTINUOUS_SCALE, 0.3, 0.3, 1001);
    const assessment = assessDecision(middling, rule, 5);
    expect(assessment.verdict).toBe('adapt');
    expect(assessment.rationale).toMatch(/middle ground/);
  });

  it('never states its verdict as an instruction', () => {
    // Failure Mode #8, medical-advice drift, checked mechanically. Every
    // rationale must attribute the call to the user's own rule.
    const beliefs = [-0.2, 0.3, 0.9].map((m) =>
      normalDistribution(CONTINUOUS_SCALE, m, 0.2, 1001),
    );
    for (const belief of beliefs) {
      const { rationale } = assessDecision(belief, rule, 6);
      expect(rationale).toMatch(/your own rule|you set|you decided/i);
      expect(rationale).not.toMatch(/you should|we recommend|prescrib/i);
    }
  });

  it('rejects incoherent rules', () => {
    expect(() =>
      validateDecisionRule({ threshold: 0.3, continueIfProbabilityAbove: 0.3, stopIfProbabilityBelow: 0.6 }),
    ).toThrow(/must be below/);
    expect(() =>
      validateDecisionRule({ threshold: 0.3, continueIfProbabilityAbove: 1.5, stopIfProbabilityBelow: 0.2 }),
    ).toThrow(DecisionRuleError);
    expect(() =>
      validateDecisionRule({ threshold: NaN, continueIfProbabilityAbove: 0.6, stopIfProbabilityBelow: 0.2 }),
    ).toThrow(DecisionRuleError);
    expect(() =>
      validateDecisionRule({ threshold: 0.3, continueIfProbabilityAbove: 0.6, stopIfProbabilityBelow: 0 }),
    ).toThrow(DecisionRuleError);
  });
});

// ===========================================================================
// THE WHOLE LOOP
// ===========================================================================

describe('one complete cycle, end to end', () => {
  /**
   * A realistic run: a practitioner with three mediocre, mildly disagreeing
   * studies, a population unlike the studied one, and outcomes that come in
   * worse than the literature promised.
   *
   * The point of this test is the shape of the story, not any single number:
   * confidence should be modest throughout, the context step should widen, real
   * data should pull the belief down, and the posterior should hand off cleanly
   * to the next cycle.
   */
  const studies: AppraisedStudy[] = [
    {
      id: 'a',
      label: 'Randomised trial, n=80',
      grade: 'moderate',
      applicability: 'partial',
      verified: true,
      included: true,
      result: { kind: 'continuous', estimate: 0.55, se: 0.22 },
    },
    {
      id: 'b',
      label: 'Before-and-after study, n=30',
      grade: 'low',
      applicability: 'close',
      verified: true,
      included: true,
      result: { kind: 'continuous', estimate: 0.8, se: 0.35 },
    },
    {
      id: 'c',
      label: 'Small trial, n=40',
      grade: 'low',
      applicability: 'partial',
      verified: true,
      included: true,
      result: { kind: 'continuous', estimate: 0.15, se: 0.3 },
    },
    {
      id: 'ghost',
      label: 'A study nobody has checked',
      grade: 'high',
      applicability: 'direct',
      verified: false,
      included: true,
      result: { kind: 'continuous', estimate: 1.8, se: 0.05 },
    },
  ];

  it('runs Acquire through Assess and closes the loop', () => {
    // --- Appraise + Prior Studio: pool the literature -----------------------
    const pooled = poolEvidence(studies);
    expect(pooled.includedCount).toBe(3);
    expect(pooled.excluded.map((e) => e.reason)).toEqual(['unverified']);

    // Mediocre, mildly disagreeing evidence must not produce a confident prior.
    expect(pooled.summary.sd).toBeGreaterThan(0.2);
    expect(pooled.summary.mean).toBeGreaterThan(0);
    expect(pooled.summary.mean).toBeLessThan(0.6);

    // --- Prior Studio: adjust for context -----------------------------------
    const contextualised = applyContext(
      pooled.belief,
      ctx({ similarity: 'somewhat-different', expectation: 'worse' }),
    );
    expect(contextualised.summary.sd).toBeGreaterThan(pooled.summary.sd);
    expect(contextualised.summary.mean).toBeLessThan(pooled.summary.mean);

    // --- Apply: commit a rule before any data exists ------------------------
    const rule: DecisionRule = { threshold: 0.3, ...SUGGESTED_RULE };
    validateDecisionRule(rule);

    // Before any check-ins, the app must decline to render a verdict.
    expect(assessDecision(contextualised.belief, rule, 0).verdict).toBe('insufficient-evidence');

    // --- Assess: reality comes in worse than hoped --------------------------
    const observations: Observation[] = [
      { kind: 'continuous', at: '2026-02-01', estimate: 0.1, se: 0.3 },
      { kind: 'continuous', at: '2026-02-08', estimate: 0.05, se: 0.3 },
      { kind: 'continuous', at: '2026-02-15', estimate: 0.2, se: 0.3 },
      { kind: 'continuous', at: '2026-02-22', estimate: 0.0, se: 0.3 },
    ];
    const updated = updateBelief(contextualised.belief, observations);

    // The belief must follow the data down, and get tighter for having it.
    expect(updated.summary.mean).toBeLessThan(contextualised.summary.mean);
    expect(updated.summary.sd).toBeLessThan(contextualised.summary.sd);

    const assessment = assessDecision(updated.posterior, rule, observations.length);
    expect(['adapt', 'stop']).toContain(assessment.verdict);

    // --- The loop closes ----------------------------------------------------
    const nextPrior = carryForward(updated.posterior);
    expect(sd(nextPrior)).toBeGreaterThan(updated.summary.sd);
    expect(mean(nextPrior)).toBeCloseTo(updated.summary.mean, 1);

    // And the next cycle starts from a real belief, not a blank slate.
    const nextCycle = poolEvidence(
      [
        {
          id: 'd',
          label: 'New trial found this cycle',
          grade: 'high',
          applicability: 'close',
          verified: true,
          included: true,
          result: { kind: 'continuous', estimate: 0.3, se: 0.15 },
        },
      ],
      { startingBelief: nextPrior },
    );
    expect(nextCycle.summary.sd).toBeLessThan(sd(nextPrior));
  });

  it('never reports a point estimate without an interval around it', () => {
    // Failure Mode #1 stated as a property of the returned data: every summary
    // the engine produces carries its uncertainty, so no caller can display a
    // bare number without having deliberately thrown the interval away.
    const pooled = poolEvidence(studies);
    const contextualised = applyContext(pooled.belief, ctx());
    const updated = updateBelief(contextualised.belief, [
      { kind: 'continuous', at: '2026-03-01', estimate: 0.3, se: 0.25 },
    ]);

    for (const summary of [pooled.summary, contextualised.summary, updated.summary]) {
      expect(summary.ci95).toHaveLength(2);
      expect(summary.ci95[1]).toBeGreaterThan(summary.ci95[0]);
      expect(summary.sd).toBeGreaterThan(0);
    }
  });

  it('a cycle run on nothing but unverified sources learns nothing', () => {
    // The end-to-end version of the hallucination defence.
    const ghostsOnly = studies.map((s) => ({ ...s, verified: false }));
    const pooled = poolEvidence(ghostsOnly);
    const startingPrior = neutralPrior(CONTINUOUS_SCALE);

    expect(pooled.isEmpty).toBe(true);
    expect(pooled.summary.mean).toBeCloseTo(mean(startingPrior), 6);
    expect(pooled.summary.sd).toBeCloseTo(sd(startingPrior), 6);
    expect(probabilityAbove(pooled.belief, 0)).toBeCloseTo(0.5, 2);

    const [lo, hi] = credibleInterval(pooled.belief, 0.95);
    expect(hi - lo).toBeGreaterThan(1.5);
  });
});
