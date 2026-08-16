/**
 * Tests for the grid representation.
 *
 * THE ORACLE STRATEGY
 * -------------------
 * A grid is an approximation. To trust it we compare it against distributions
 * whose exact answers are known from textbook formulas. If the grid says a
 * Normal(0.4, 0.2) has mean 0.4 and standard deviation 0.2, and its 95%
 * interval matches 1.96 standard deviations, then the approximation is sound
 * and the operations built on top of it can be trusted.
 *
 * This is the difference between "the maths looks right" and "the maths is
 * checked against something that cannot be wrong".
 */

import { describe, expect, it } from 'vitest';
import {
  CONTINUOUS_SCALE,
  PROPORTION_SCALE,
  type Distribution,
} from './types';
import {
  DistributionError,
  assertValidDistribution,
  betaDistribution,
  credibleInterval,
  fromLogDensity,
  gridPoints,
  gridStep,
  mean,
  mixture,
  mode,
  neutralPrior,
  normalDistribution,
  probabilityAbove,
  probabilityBetween,
  quantile,
  sd,
  shift,
  summarise,
  uniformDistribution,
  updateWithLogLikelihood,
  widen,
} from './grid';
import { normalCdf, normalLogPdf } from './special';

describe('grid construction', () => {
  it('produces evenly spaced midpoints inside the range', () => {
    const points = gridPoints({ kind: 'continuous', min: 0, max: 10 }, 5);
    expect(points).toEqual([1, 3, 5, 7, 9]);
  });

  it('never places a point on a boundary', () => {
    // This is what keeps logit() from seeing 0 or 1.
    const points = gridPoints(PROPORTION_SCALE, 401);
    expect(Math.min(...points)).toBeGreaterThan(PROPORTION_SCALE.min);
    expect(Math.max(...points)).toBeLessThan(PROPORTION_SCALE.max);
  });

  it('rejects nonsense grids', () => {
    expect(() => gridPoints(CONTINUOUS_SCALE, 1)).toThrow(DistributionError);
    expect(() => gridPoints({ kind: 'continuous', min: 5, max: 5 }, 10)).toThrow(DistributionError);
  });

  it('always normalises to total probability 1', () => {
    const d = normalDistribution(CONTINUOUS_SCALE, 0.3, 0.4);
    const total = d.density.reduce((a, b) => a + b, 0) * gridStep(d);
    expect(total).toBeCloseTo(1, 12);
    expect(() => assertValidDistribution(d)).not.toThrow();
  });

  it('refuses to build a belief from an impossible likelihood', () => {
    const points = gridPoints(CONTINUOUS_SCALE, 10);
    expect(() => fromLogDensity(CONTINUOUS_SCALE, points, points.map(() => -Infinity))).toThrow(
      /zero probability to every value/,
    );
  });

  it('refuses NaN', () => {
    const points = gridPoints(CONTINUOUS_SCALE, 10);
    expect(() => fromLogDensity(CONTINUOUS_SCALE, points, points.map(() => NaN))).toThrow(/NaN/);
  });
});

describe('summary statistics match the analytic truth', () => {
  // The grid spans -3..3; a Normal(0.4, 0.25) is entirely inside it, so
  // clipping is negligible and the analytic values apply directly.
  const analyticMean = 0.4;
  const analyticSd = 0.25;
  const d = normalDistribution(CONTINUOUS_SCALE, analyticMean, analyticSd);

  it('recovers the mean', () => {
    expect(mean(d)).toBeCloseTo(analyticMean, 6);
  });

  it('recovers the standard deviation', () => {
    expect(sd(d)).toBeCloseTo(analyticSd, 5);
  });

  it('recovers the median and mode', () => {
    expect(quantile(d, 0.5)).toBeCloseTo(analyticMean, 4);
    expect(mode(d)).toBeCloseTo(analyticMean, 2);
  });

  it('recovers the 95% interval at 1.96 standard deviations', () => {
    const [lo, hi] = credibleInterval(d, 0.95);
    expect(lo).toBeCloseTo(analyticMean - 1.959964 * analyticSd, 3);
    expect(hi).toBeCloseTo(analyticMean + 1.959964 * analyticSd, 3);
  });

  it('recovers tail probabilities', () => {
    for (const x of [-0.2, 0, 0.4, 0.9]) {
      const expected = 1 - normalCdf(x, analyticMean, analyticSd);
      expect(probabilityAbove(d, x)).toBeCloseTo(expected, 3);
    }
  });

  it('recovers interval probabilities', () => {
    const expected =
      normalCdf(0.8, analyticMean, analyticSd) - normalCdf(0.1, analyticMean, analyticSd);
    expect(probabilityBetween(d, 0.1, 0.8)).toBeCloseTo(expected, 3);
  });

  it('summarise agrees with the individual functions', () => {
    const s = summarise(d);
    expect(s.mean).toBeCloseTo(mean(d), 12);
    expect(s.sd).toBeCloseTo(sd(d), 12);
    expect(s.ci95[0]).toBeLessThan(s.ci95[1]);
    // The 50% interval is the narrower one, so it sits strictly inside the 95%.
    expect(s.ci50[0]).toBeGreaterThan(s.ci95[0]);
    expect(s.ci50[1]).toBeLessThan(s.ci95[1]);
  });
});

describe('beta distributions match the analytic truth', () => {
  it('recovers the mean and variance of Beta(a, b)', () => {
    const a = 7;
    const b = 3;
    const d = betaDistribution(PROPORTION_SCALE, a, b, 1001);
    const analyticMean = a / (a + b);
    const analyticVar = (a * b) / ((a + b) ** 2 * (a + b + 1));
    expect(mean(d)).toBeCloseTo(analyticMean, 4);
    expect(sd(d)).toBeCloseTo(Math.sqrt(analyticVar), 4);
  });

  it('Beta(1,1) is flat', () => {
    const d = betaDistribution(PROPORTION_SCALE, 1, 1);
    const first = d.density[0] as number;
    for (const v of d.density) expect(v).toBeCloseTo(first, 10);
  });
});

describe('uniform and neutral priors', () => {
  it('a uniform belief has the variance of a uniform distribution', () => {
    const scale = { kind: 'continuous' as const, min: -1, max: 1 };
    const d = uniformDistribution(scale, 2001);
    expect(mean(d)).toBeCloseTo(0, 8);
    // Var of Uniform(-1, 1) = (b-a)^2 / 12 = 4/12
    expect(sd(d)).toBeCloseTo(Math.sqrt(4 / 12), 3);
  });

  it('the neutral prior for effects is centred on no effect and genuinely wide', () => {
    const d = neutralPrior(CONTINUOUS_SCALE);
    expect(mean(d)).toBeCloseTo(0, 6);
    // Wide enough that a large effect is not ruled out...
    expect(probabilityAbove(d, 0.8)).toBeGreaterThan(0.02);
    // ...but not so wide that it treats an absurd effect as ordinary.
    expect(probabilityAbove(d, 2.0)).toBeLessThan(0.001);
  });

  it('the neutral prior for proportions is flat', () => {
    const d = neutralPrior(PROPORTION_SCALE);
    expect(mean(d)).toBeCloseTo(0.5, 3);
  });
});

describe('Bayesian updating', () => {
  /**
   * THE HEADLINE TEST OF THE WHOLE ENGINE.
   *
   * When a Normal prior meets a Normal likelihood, the exact answer is known
   * in closed form: precisions (1/variance) add, and the new mean is the
   * precision-weighted average of the two. If the grid reproduces that to four
   * decimal places, then Bayes' rule is implemented correctly.
   */
  it('matches the closed-form Normal-Normal conjugate result', () => {
    const priorMean = 0.2;
    const priorSd = 0.5;
    const dataMean = 0.7;
    const dataSe = 0.3;

    const prior = normalDistribution(CONTINUOUS_SCALE, priorMean, priorSd, 2001);
    const posterior = updateWithLogLikelihood(prior, (x) => normalLogPdf(dataMean, x, dataSe));

    const priorPrecision = 1 / priorSd ** 2;
    const dataPrecision = 1 / dataSe ** 2;
    const expectedPrecision = priorPrecision + dataPrecision;
    const expectedMean =
      (priorMean * priorPrecision + dataMean * dataPrecision) / expectedPrecision;
    const expectedSd = Math.sqrt(1 / expectedPrecision);

    expect(mean(posterior)).toBeCloseTo(expectedMean, 4);
    expect(sd(posterior)).toBeCloseTo(expectedSd, 4);
  });

  it('tempering by weight w is equivalent to inflating the standard error by 1/sqrt(w)', () => {
    // This equivalence is WHY quality grades can be implemented as tempering
    // powers. Treating a study as "worth 25%" is exactly the same as saying
    // its error bars were twice as wide as reported.
    const prior = normalDistribution(CONTINUOUS_SCALE, 0, 1, 2001);
    const weight = 0.25;
    const se = 0.4;

    const tempered = updateWithLogLikelihood(prior, (x) => normalLogPdf(0.6, x, se), weight);
    const inflated = updateWithLogLikelihood(prior, (x) =>
      normalLogPdf(0.6, x, se / Math.sqrt(weight)),
    );

    expect(mean(tempered)).toBeCloseTo(mean(inflated), 6);
    expect(sd(tempered)).toBeCloseTo(sd(inflated), 6);
  });

  it('a weight of 1 leaves evidence at full strength', () => {
    const prior = neutralPrior(CONTINUOUS_SCALE);
    const a = updateWithLogLikelihood(prior, (x) => normalLogPdf(0.5, x, 0.2), 1);
    const b = updateWithLogLikelihood(prior, (x) => normalLogPdf(0.5, x, 0.2));
    expect(mean(a)).toBeCloseTo(mean(b), 12);
  });

  it('rejects weights outside (0, 1]', () => {
    const prior = neutralPrior(CONTINUOUS_SCALE);
    const ll = (x: number) => normalLogPdf(0.5, x, 0.2);
    expect(() => updateWithLogLikelihood(prior, ll, 0)).toThrow(DistributionError);
    expect(() => updateWithLogLikelihood(prior, ll, 1.5)).toThrow(DistributionError);
  });

  it('updating always narrows the belief when evidence is informative', () => {
    const prior = neutralPrior(CONTINUOUS_SCALE);
    const posterior = updateWithLogLikelihood(prior, (x) => normalLogPdf(0.5, x, 0.2));
    expect(sd(posterior)).toBeLessThan(sd(prior));
  });

  it('survives an impossible value without producing NaN', () => {
    const prior = neutralPrior(PROPORTION_SCALE);
    // A likelihood that rules out the bottom half of the range entirely.
    const posterior = updateWithLogLikelihood(prior, (p) => (p < 0.5 ? -Infinity : 0));
    expect(Number.isFinite(mean(posterior))).toBe(true);
    expect(mean(posterior)).toBeGreaterThan(0.5);
    expect(() => assertValidDistribution(posterior)).not.toThrow();
  });
});

describe('widening', () => {
  it('increases uncertainty without moving the centre', () => {
    const d = normalDistribution(CONTINUOUS_SCALE, 0.4, 0.2, 1001);
    const w = widen(d, 0.3);
    expect(mean(w)).toBeCloseTo(0.4, 3);
    expect(sd(w)).toBeGreaterThan(sd(d));
  });

  it('adds variance in the way the theory says it should', () => {
    // Blurring a Normal(m, s) with a bell curve of width t gives exactly
    // Normal(m, sqrt(s^2 + t^2)). Reproducing that is a strong check that the
    // convolution, the padding and the renormalisation are all correct.
    const s = 0.2;
    const t = 0.3;
    const d = normalDistribution(CONTINUOUS_SCALE, 0.1, s, 1001);
    const w = widen(d, t);
    expect(sd(w)).toBeCloseTo(Math.sqrt(s * s + t * t), 3);
  });

  it('is the identity when the spread is zero or negative', () => {
    const d = normalDistribution(CONTINUOUS_SCALE, 0.4, 0.2);
    expect(widen(d, 0)).toBe(d);
    expect(widen(d, -1)).toBe(d);
  });

  it('keeps probabilities inside 0 and 1 when widening a proportion', () => {
    // Widening happens on the log-odds scale precisely so that a belief near
    // the boundary spreads without spilling past it.
    const d = betaDistribution(PROPORTION_SCALE, 18, 2, 1001);
    const w = widen(d, 0.8);
    expect(sd(w)).toBeGreaterThan(sd(d));
    expect(mean(w)).toBeGreaterThan(0);
    expect(mean(w)).toBeLessThan(1);
    for (const p of w.points) {
      expect(p).toBeGreaterThan(0);
      expect(p).toBeLessThan(1);
    }
    expect(() => assertValidDistribution(w)).not.toThrow();
  });

  it('widens monotonically', () => {
    const d = normalDistribution(CONTINUOUS_SCALE, 0, 0.2, 1001);
    const spreads = [0.1, 0.2, 0.4, 0.8];
    let previous = sd(d);
    for (const s of spreads) {
      const next = sd(widen(d, s));
      expect(next).toBeGreaterThan(previous);
      previous = next;
    }
  });
});

describe('shifting', () => {
  it('moves an effect belief by exactly the requested amount', () => {
    const d = normalDistribution(CONTINUOUS_SCALE, 0.1, 0.2, 2001);
    const s = shift(d, 0.3);
    expect(mean(s)).toBeCloseTo(0.4, 2);
    expect(sd(s)).toBeCloseTo(sd(d), 2);
  });

  it('is the identity for a zero shift', () => {
    const d = normalDistribution(CONTINUOUS_SCALE, 0.1, 0.2);
    expect(shift(d, 0)).toBe(d);
  });

  it('moves a proportion belief upward without ever reaching 1', () => {
    const d = betaDistribution(PROPORTION_SCALE, 6, 6, 1001);
    const s = shift(d, 1.5);
    expect(mean(s)).toBeGreaterThan(mean(d));
    expect(mean(s)).toBeLessThan(1);
  });
});

describe('mixtures', () => {
  it('preserves disagreement as two humps rather than averaging it away', () => {
    // This is the single clearest reason the engine uses a grid instead of a
    // formula. Two confident, opposed beliefs must not blend into one
    // confident middle belief that nobody holds.
    const low = normalDistribution(CONTINUOUS_SCALE, -0.6, 0.1, 1001);
    const high = normalDistribution(CONTINUOUS_SCALE, 0.6, 0.1, 1001);
    const blended = mixture([low, high], [0.5, 0.5]);

    expect(mean(blended)).toBeCloseTo(0, 3);
    // The average is near zero, but almost no belief actually sits near zero.
    expect(probabilityBetween(blended, -0.2, 0.2)).toBeLessThan(0.01);
    // And the spread is far larger than either component.
    expect(sd(blended)).toBeGreaterThan(0.5);
  });

  it('weights components as asked', () => {
    const a = normalDistribution(CONTINUOUS_SCALE, -1, 0.2, 1001);
    const b = normalDistribution(CONTINUOUS_SCALE, 1, 0.2, 1001);
    const blended = mixture([a, b], [0.75, 0.25]);
    expect(mean(blended)).toBeCloseTo(-0.5, 2);
  });

  it('rejects malformed input', () => {
    const a = normalDistribution(CONTINUOUS_SCALE, 0, 0.2);
    expect(() => mixture([])).toThrow(DistributionError);
    expect(() => mixture([a], [1, 2])).toThrow(DistributionError);
    expect(() => mixture([a], [0])).toThrow(DistributionError);
    expect(() => mixture([a], [-1])).toThrow(DistributionError);
    const coarse = normalDistribution(CONTINUOUS_SCALE, 0, 0.2, 51);
    expect(() => mixture([a, coarse])).toThrow(/same grid/);
  });
});

describe('validation of stored beliefs', () => {
  it('rejects a tampered distribution', () => {
    const d = normalDistribution(CONTINUOUS_SCALE, 0, 0.3);
    const tampered: Distribution = { ...d, density: d.density.map((v) => v * 2) };
    expect(() => assertValidDistribution(tampered)).toThrow(/sum to 1/);
  });

  it('rejects negative density', () => {
    const d = normalDistribution(CONTINUOUS_SCALE, 0, 0.3);
    const bad: Distribution = { ...d, density: [...d.density.slice(1), -1] };
    expect(() => assertValidDistribution(bad)).toThrow(/Bad density/);
  });

  it('rejects a mismatched shape', () => {
    const d = normalDistribution(CONTINUOUS_SCALE, 0, 0.3);
    expect(() => assertValidDistribution({ ...d, density: d.density.slice(1) })).toThrow(
      /mismatched/,
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(() => assertValidDistribution(null as any)).toThrow(/Not a distribution/);
  });
});
