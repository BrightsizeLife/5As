/**
 * ============================================================================
 * SPECIAL FUNCTIONS — the mathematical bedrock
 * ============================================================================
 *
 * These are the standard building blocks every statistics library needs. We
 * implement them ourselves rather than pulling in a library for three reasons:
 *
 * 1. The engine stays dependency-free, so nothing in the belief calculation
 *    can change underneath us when an unrelated package updates.
 * 2. Each function is small enough to read and check against a textbook.
 * 3. A supply-chain attack on a maths package would be an extraordinarily
 *    quiet way to corrupt this product. Fewer dependencies, fewer doors.
 *
 * A note on the recurring trick in this file: WORKING IN LOGARITHMS.
 * Probabilities get very small very fast. Multiplying 200 likelihoods together
 * can underflow to exactly zero in floating point, and then everything
 * downstream is nonsense. Adding logarithms instead of multiplying numbers
 * keeps the values in a comfortable range. You will see `log` all over the
 * engine for this reason.
 */

/** Natural log of the Gamma function, via the Lanczos approximation (g=7). */
export function logGamma(x: number): number {
  if (x <= 0 || !Number.isFinite(x)) {
    throw new RangeError(`logGamma requires a positive finite argument, got ${x}`);
  }
  // Lanczos coefficients for g = 7, n = 9. Accurate to ~15 significant digits.
  const g = 7;
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];

  // The reflection formula extends the approximation to x < 0.5.
  if (x < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  }

  const z = x - 1;
  let a = c[0] as number;
  const t = z + g + 0.5;
  for (let i = 1; i < g + 2; i++) {
    a += (c[i] as number) / (z + i);
  }
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Natural log of the Beta function, B(a, b). */
export function logBeta(a: number, b: number): number {
  return logGamma(a) + logGamma(b) - logGamma(a + b);
}

/** Natural log of the binomial coefficient "n choose k". */
export function logBinomialCoefficient(n: number, k: number): number {
  if (k < 0 || k > n) return -Infinity;
  if (k === 0 || k === n) return 0;
  return logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1);
}

const MAX_ITERATIONS = 300;
const EPSILON = 1e-15;
const TINY = 1e-300;

/**
 * Regularised lower incomplete gamma function P(a, x).
 *
 * Series expansion when x is small relative to a, continued fraction
 * otherwise. This is the classic Numerical Recipes split; each branch
 * converges quickly in the region where it is used.
 */
export function regularizedGammaP(a: number, x: number): number {
  if (x < 0 || a <= 0) throw new RangeError(`regularizedGammaP domain error (a=${a}, x=${x})`);
  if (x === 0) return 0;

  if (x < a + 1) {
    // Series representation.
    let ap = a;
    let sum = 1 / a;
    let del = sum;
    for (let n = 0; n < MAX_ITERATIONS; n++) {
      ap += 1;
      del *= x / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * EPSILON) break;
    }
    return sum * Math.exp(-x + a * Math.log(x) - logGamma(a));
  }

  // Continued fraction for Q(a, x) = 1 - P(a, x), evaluated with Lentz's method.
  let b = x + 1 - a;
  let c = 1 / TINY;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i <= MAX_ITERATIONS; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < TINY) d = TINY;
    c = b + an / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPSILON) break;
  }
  const q = Math.exp(-x + a * Math.log(x) - logGamma(a)) * h;
  return 1 - q;
}

/**
 * Error function, computed from the incomplete gamma function.
 * Accurate to near machine precision, which matters because the test suite
 * uses the analytic normal distribution as the oracle that the grid
 * approximation must agree with.
 */
export function erf(x: number): number {
  if (x === 0) return 0;
  const p = regularizedGammaP(0.5, x * x);
  return x > 0 ? p : -p;
}

/** Cumulative distribution function of the standard normal. */
export function standardNormalCdf(z: number): number {
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

/** Cumulative distribution function of Normal(mean, sd). */
export function normalCdf(x: number, mean: number, sd: number): number {
  requirePositive(sd, 'sd');
  return standardNormalCdf((x - mean) / sd);
}

const LOG_SQRT_2PI = 0.5 * Math.log(2 * Math.PI);

/** Log probability density of Normal(mean, sd) at x. */
export function normalLogPdf(x: number, mean: number, sd: number): number {
  requirePositive(sd, 'sd');
  const z = (x - mean) / sd;
  return -0.5 * z * z - Math.log(sd) - LOG_SQRT_2PI;
}

/** Probability density of Normal(mean, sd) at x. */
export function normalPdf(x: number, mean: number, sd: number): number {
  return Math.exp(normalLogPdf(x, mean, sd));
}

/** Log probability of seeing `k` successes in `n` trials when each has probability `p`. */
export function binomialLogPmf(k: number, n: number, p: number): number {
  if (!Number.isInteger(k) || !Number.isInteger(n)) {
    throw new RangeError(`binomialLogPmf needs whole numbers, got k=${k}, n=${n}`);
  }
  if (k < 0 || k > n) return -Infinity;
  if (p <= 0) return k === 0 ? 0 : -Infinity;
  if (p >= 1) return k === n ? 0 : -Infinity;
  return logBinomialCoefficient(n, k) + k * Math.log(p) + (n - k) * Math.log1p(-p);
}

/** Log probability density of Beta(a, b) at x. */
export function betaLogPdf(x: number, a: number, b: number): number {
  requirePositive(a, 'a');
  requirePositive(b, 'b');
  if (x <= 0 || x >= 1) return -Infinity;
  return (a - 1) * Math.log(x) + (b - 1) * Math.log1p(-x) - logBeta(a, b);
}

/**
 * The log-odds transform. Turns a probability in (0, 1) into an unbounded
 * number. Used as the "working scale" for proportions: stretching or shifting
 * a belief is only well behaved on an unbounded scale, because a probability
 * cannot move past 0 or 1.
 */
export function logit(p: number): number {
  if (p <= 0 || p >= 1) throw new RangeError(`logit requires 0 < p < 1, got ${p}`);
  return Math.log(p / (1 - p));
}

/** Inverse of `logit`. Turns an unbounded number back into a probability. */
export function sigmoid(z: number): number {
  // Written in two branches so that large |z| does not overflow Math.exp.
  if (z >= 0) {
    const e = Math.exp(-z);
    return 1 / (1 + e);
  }
  const e = Math.exp(z);
  return e / (1 + e);
}

/**
 * Adds numbers given in log space without leaving log space:
 * returns log(sum(exp(values))). Subtracting the maximum first is what keeps
 * `Math.exp` from underflowing to zero or overflowing to infinity.
 */
export function logSumExp(values: readonly number[]): number {
  let max = -Infinity;
  for (const v of values) if (v > max) max = v;
  if (!Number.isFinite(max)) return max === Infinity ? Infinity : -Infinity;
  let sum = 0;
  for (const v of values) sum += Math.exp(v - max);
  return max + Math.log(sum);
}

export function requirePositive(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive finite number, got ${value}`);
  }
}

export function requireFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number, got ${value}`);
  }
}

/** Restricts a value to a range. Used at input boundaries, never to hide bugs. */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
