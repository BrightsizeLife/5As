/**
 * Tests for the special functions.
 *
 * These are checked against values that are known exactly — Γ(1/2) is the
 * square root of pi, erf(1) has a published value to fifteen digits, and so on.
 * Everything else in the engine is built on these, so an error here would be an
 * error everywhere, expressed as a plausible-looking curve.
 */

import { describe, expect, it } from 'vitest';
import {
  betaLogPdf,
  binomialLogPmf,
  clamp,
  erf,
  logBeta,
  logBinomialCoefficient,
  logGamma,
  logSumExp,
  logit,
  normalCdf,
  normalLogPdf,
  normalPdf,
  regularizedGammaP,
  requireFinite,
  requirePositive,
  sigmoid,
  standardNormalCdf,
} from './special';

describe('logGamma', () => {
  it('matches known values', () => {
    expect(Math.exp(logGamma(1))).toBeCloseTo(1, 12);
    expect(Math.exp(logGamma(2))).toBeCloseTo(1, 12);
    expect(Math.exp(logGamma(5))).toBeCloseTo(24, 9);
    // Γ(1/2) = sqrt(pi)
    expect(Math.exp(logGamma(0.5))).toBeCloseTo(Math.sqrt(Math.PI), 12);
  });

  it('uses the reflection formula below 1/2', () => {
    // Γ(0.25)Γ(0.75) = pi / sin(pi/4)
    expect(logGamma(0.25) + logGamma(0.75)).toBeCloseTo(
      Math.log(Math.PI / Math.sin(Math.PI / 4)),
      10,
    );
    expect(Math.exp(logGamma(0.1))).toBeCloseTo(9.513507698668732, 6);
  });

  it('handles large arguments without overflowing', () => {
    // 170! is near the edge of a double; the log stays comfortable.
    expect(logGamma(171)).toBeCloseTo(706.5730622482408, 6);
    expect(Number.isFinite(logGamma(100000))).toBe(true);
  });

  it('rejects non-positive input', () => {
    expect(() => logGamma(0)).toThrow(RangeError);
    expect(() => logGamma(NaN)).toThrow(RangeError);
  });
});

describe('logBeta and binomial coefficients', () => {
  it('matches the factorial definition', () => {
    // B(2,3) = 1!2!/4! = 2/24 = 1/12
    expect(Math.exp(logBeta(2, 3))).toBeCloseTo(1 / 12, 12);
  });

  it('computes n choose k', () => {
    expect(Math.exp(logBinomialCoefficient(5, 2))).toBeCloseTo(10, 9);
    expect(Math.exp(logBinomialCoefficient(52, 5))).toBeCloseTo(2598960, 3);
    expect(logBinomialCoefficient(5, 0)).toBe(0);
    expect(logBinomialCoefficient(5, 5)).toBe(0);
    expect(logBinomialCoefficient(5, 6)).toBe(-Infinity);
    expect(logBinomialCoefficient(5, -1)).toBe(-Infinity);
  });
});

describe('erf and the normal distribution', () => {
  it('matches published values of erf', () => {
    expect(erf(0)).toBe(0);
    expect(erf(0.5)).toBeCloseTo(0.5204998778130465, 12);
    expect(erf(1)).toBeCloseTo(0.842700792949715, 12);
    expect(erf(2)).toBeCloseTo(0.995322265018953, 12);
    expect(erf(3)).toBeCloseTo(0.9999779095030014, 12);
  });

  it('is an odd function', () => {
    for (const x of [0.3, 1.1, 2.7]) expect(erf(-x)).toBeCloseTo(-erf(x), 14);
  });

  it('gives the familiar normal tail probabilities', () => {
    expect(standardNormalCdf(0)).toBeCloseTo(0.5, 14);
    expect(standardNormalCdf(1)).toBeCloseTo(0.8413447460685429, 12);
    expect(standardNormalCdf(1.959963984540054)).toBeCloseTo(0.975, 10);
    expect(standardNormalCdf(-1.959963984540054)).toBeCloseTo(0.025, 10);
    expect(normalCdf(0.5, 0.5, 0.2)).toBeCloseTo(0.5, 12);
  });

  it('exercises both branches of the incomplete gamma function', () => {
    // x < a+1 takes the series; x > a+1 takes the continued fraction.
    expect(regularizedGammaP(3, 1)).toBeCloseTo(0.08030139707139419, 10);
    expect(regularizedGammaP(1, 10)).toBeCloseTo(0.9999546000702375, 10);
    expect(regularizedGammaP(2, 0)).toBe(0);
    expect(() => regularizedGammaP(0, 1)).toThrow(RangeError);
    expect(() => regularizedGammaP(1, -1)).toThrow(RangeError);
  });

  it('computes normal densities', () => {
    expect(normalPdf(0, 0, 1)).toBeCloseTo(1 / Math.sqrt(2 * Math.PI), 14);
    expect(normalLogPdf(0, 0, 1)).toBeCloseTo(-0.5 * Math.log(2 * Math.PI), 14);
    // A density integrates to 1, so a narrow one exceeds 1 at its peak.
    expect(normalPdf(0, 0, 0.1)).toBeGreaterThan(1);
    expect(() => normalLogPdf(0, 0, 0)).toThrow(RangeError);
  });
});

describe('binomial and beta densities', () => {
  it('matches hand-computable binomial probabilities', () => {
    // Three heads in three fair tosses: 1/8.
    expect(Math.exp(binomialLogPmf(3, 3, 0.5))).toBeCloseTo(0.125, 12);
    // Exactly one head in three: 3 * (1/2)^3 = 3/8.
    expect(Math.exp(binomialLogPmf(1, 3, 0.5))).toBeCloseTo(0.375, 12);
  });

  it('sums to one across all outcomes', () => {
    let total = 0;
    for (let k = 0; k <= 12; k++) total += Math.exp(binomialLogPmf(k, 12, 0.37));
    expect(total).toBeCloseTo(1, 12);
  });

  it('handles certainty at the edges', () => {
    expect(binomialLogPmf(0, 5, 0)).toBe(0);
    expect(binomialLogPmf(1, 5, 0)).toBe(-Infinity);
    expect(binomialLogPmf(5, 5, 1)).toBe(0);
    expect(binomialLogPmf(4, 5, 1)).toBe(-Infinity);
    expect(binomialLogPmf(6, 5, 0.5)).toBe(-Infinity);
    expect(binomialLogPmf(-1, 5, 0.5)).toBe(-Infinity);
    expect(() => binomialLogPmf(1.5, 5, 0.5)).toThrow(RangeError);
  });

  it('computes beta densities and rules out impossible probabilities', () => {
    // Beta(1,1) is flat with density 1 everywhere inside (0,1).
    expect(Math.exp(betaLogPdf(0.3, 1, 1))).toBeCloseTo(1, 12);
    expect(Math.exp(betaLogPdf(0.5, 2, 2))).toBeCloseTo(1.5, 12);
    expect(betaLogPdf(0, 2, 2)).toBe(-Infinity);
    expect(betaLogPdf(1, 2, 2)).toBe(-Infinity);
    expect(() => betaLogPdf(0.5, 0, 2)).toThrow(RangeError);
  });
});

describe('logit and sigmoid', () => {
  it('are inverses of each other', () => {
    for (const p of [0.001, 0.1, 0.5, 0.9, 0.999]) {
      expect(sigmoid(logit(p))).toBeCloseTo(p, 12);
    }
  });

  it('sends a half to zero', () => {
    expect(logit(0.5)).toBeCloseTo(0, 14);
    expect(sigmoid(0)).toBeCloseTo(0.5, 14);
  });

  it('never overflows, however extreme the input', () => {
    // The two-branch implementation is what makes this true.
    expect(sigmoid(1000)).toBeCloseTo(1, 12);
    expect(sigmoid(-1000)).toBeCloseTo(0, 12);
    expect(Number.isFinite(sigmoid(1e308))).toBe(true);
    expect(Number.isFinite(sigmoid(-1e308))).toBe(true);
  });

  it('refuses probabilities of exactly zero or one', () => {
    expect(() => logit(0)).toThrow(RangeError);
    expect(() => logit(1)).toThrow(RangeError);
  });
});

describe('logSumExp', () => {
  it('adds in log space without underflowing', () => {
    // Adding two equal values doubles the total, i.e. adds log 2.
    expect(logSumExp([Math.log(2), Math.log(3)])).toBeCloseTo(Math.log(5), 12);

    // The point of the function: these would all be exactly zero if
    // exponentiated first, and the answer would be -Infinity instead of -1000.
    const tiny = [-1000, -1001, -1002];
    const result = logSumExp(tiny);
    expect(result).toBeGreaterThan(-1000);
    expect(result).toBeLessThan(-999);
  });

  it('handles impossible and empty cases', () => {
    expect(logSumExp([])).toBe(-Infinity);
    expect(logSumExp([-Infinity, -Infinity])).toBe(-Infinity);
    expect(logSumExp([Infinity, 1])).toBe(Infinity);
    expect(logSumExp([-Infinity, 0])).toBeCloseTo(0, 12);
  });
});

describe('guards', () => {
  it('clamp keeps a value in range', () => {
    expect(clamp(5, 0, 1)).toBe(1);
    expect(clamp(-5, 0, 1)).toBe(0);
    expect(clamp(0.4, 0, 1)).toBe(0.4);
  });

  it('requirePositive and requireFinite reject bad input with a readable message', () => {
    expect(() => requirePositive(0, 'sd')).toThrow(/sd must be a positive finite number/);
    expect(() => requirePositive(-1, 'sd')).toThrow(RangeError);
    expect(() => requirePositive(Infinity, 'sd')).toThrow(RangeError);
    expect(() => requireFinite(NaN, 'mean')).toThrow(/mean must be a finite number/);
    expect(() => requireFinite(1, 'mean')).not.toThrow();
  });
});
