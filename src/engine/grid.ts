/**
 * ============================================================================
 * GRID DISTRIBUTIONS — storing and manipulating a belief
 * ============================================================================
 *
 * Everything Updraft believes is a `Distribution`: a range of possible values
 * chopped into slices, with a number on each slice saying how much belief sits
 * there. This file is the complete set of things we can do to one.
 *
 * The operations divide into three groups:
 *
 *   BUILD    — make a belief from a formula (normal, beta, uniform)
 *   ASK      — what is the average? how sure am I? what's the 95% range?
 *   CHANGE   — multiply in new evidence, widen for uncertainty, shift for context
 *
 * The third group is where beliefs actually move, and it is the group the test
 * suite watches most closely.
 */

import type { Distribution, DistributionSummary, EffectScale } from './types';
import {
  betaLogPdf,
  logit,
  normalLogPdf,
  requireFinite,
  requirePositive,
  sigmoid,
} from './special';

/**
 * How many slices we chop the range into. 401 is a deliberate compromise:
 * fine enough that the approximation error is far smaller than the real
 * uncertainty in any evidence a user will enter (well under 0.1% on every
 * summary statistic — see grid.test.ts), and coarse enough that a phone can
 * redraw the chart smoothly while a slider moves.
 */
export const DEFAULT_GRID_SIZE = 401;

export class DistributionError extends Error {
  override name = 'DistributionError';
}

// ---------------------------------------------------------------------------
// Building a grid
// ---------------------------------------------------------------------------

/**
 * Produces the slice midpoints for a scale.
 *
 * We use midpoints rather than edges so that no grid point ever lands exactly
 * on a boundary. That matters for probabilities: the log-odds of 0 or 1 is
 * infinite, and an infinity anywhere in the array poisons every calculation
 * that touches it.
 */
export function gridPoints(scale: EffectScale, size: number = DEFAULT_GRID_SIZE): number[] {
  if (!Number.isInteger(size) || size < 2) {
    throw new DistributionError(`Grid size must be a whole number >= 2, got ${size}`);
  }
  if (!(scale.max > scale.min)) {
    throw new DistributionError(`Scale max must exceed min (got ${scale.min}..${scale.max})`);
  }
  const step = (scale.max - scale.min) / size;
  const points = new Array<number>(size);
  for (let i = 0; i < size; i++) points[i] = scale.min + (i + 0.5) * step;
  return points;
}

/** The width of one slice. Multiply a density by this to get a probability. */
export function gridStep(dist: Distribution): number {
  const first = dist.points[0];
  const second = dist.points[1];
  if (first === undefined || second === undefined) {
    throw new DistributionError('Distribution must have at least two points');
  }
  return second - first;
}

/**
 * Turns a set of log-densities into a valid, normalised `Distribution`.
 *
 * This is the workhorse: almost every operation in this file ends by handing
 * an array of log-densities to this function. Normalising means scaling the
 * numbers so the total probability is exactly 1 — beliefs have to add up.
 *
 * The `max` subtraction below is the numerical-stability trick described in
 * special.ts. Without it, a belief built from thirty studies would collapse to
 * all-zeros and the app would silently start displaying nonsense.
 */
export function fromLogDensity(
  scale: EffectScale,
  points: readonly number[],
  logDensity: readonly number[],
): Distribution {
  if (points.length !== logDensity.length) {
    throw new DistributionError('points and logDensity must be the same length');
  }
  if (points.length < 2) {
    throw new DistributionError('A distribution needs at least two points');
  }

  let max = -Infinity;
  for (const l of logDensity) {
    if (Number.isNaN(l)) throw new DistributionError('logDensity contained NaN');
    if (l > max) max = l;
  }
  if (max === -Infinity) {
    throw new DistributionError(
      'This evidence assigns zero probability to every value in range. ' +
        'That usually means an estimate lies far outside the plausible range for this outcome.',
    );
  }

  const first = points[0] as number;
  const second = points[1] as number;
  const step = second - first;

  const unnormalised = new Array<number>(points.length);
  let total = 0;
  for (let i = 0; i < points.length; i++) {
    const v = Math.exp((logDensity[i] as number) - max);
    unnormalised[i] = v;
    total += v;
  }
  const mass = total * step;
  if (!Number.isFinite(mass) || mass <= 0) {
    throw new DistributionError('Distribution could not be normalised (total mass was not positive)');
  }

  const density = new Array<number>(points.length);
  for (let i = 0; i < points.length; i++) density[i] = (unnormalised[i] as number) / mass;

  return { scale, points, density };
}

/** Builds a distribution by evaluating a plain (non-log) density function. */
export function fromDensityFunction(
  scale: EffectScale,
  fn: (x: number) => number,
  size: number = DEFAULT_GRID_SIZE,
): Distribution {
  const points = gridPoints(scale, size);
  const logDensity = points.map((x) => {
    const v = fn(x);
    return v > 0 ? Math.log(v) : -Infinity;
  });
  return fromLogDensity(scale, points, logDensity);
}

// ---------------------------------------------------------------------------
// Standard starting beliefs
// ---------------------------------------------------------------------------

/** A bell curve, clipped to the scale's range and renormalised. */
export function normalDistribution(
  scale: EffectScale,
  mean: number,
  sd: number,
  size: number = DEFAULT_GRID_SIZE,
): Distribution {
  requireFinite(mean, 'mean');
  requirePositive(sd, 'sd');
  const points = gridPoints(scale, size);
  return fromLogDensity(scale, points, points.map((x) => normalLogPdf(x, mean, sd)));
}

/** The natural family for probabilities. Beta(1,1) is flat: "could be anything". */
export function betaDistribution(
  scale: EffectScale,
  a: number,
  b: number,
  size: number = DEFAULT_GRID_SIZE,
): Distribution {
  requirePositive(a, 'a');
  requirePositive(b, 'b');
  const points = gridPoints(scale, size);
  return fromLogDensity(scale, points, points.map((x) => betaLogPdf(x, a, b)));
}

/** Equal belief in every value. Maximum honesty, minimum information. */
export function uniformDistribution(
  scale: EffectScale,
  size: number = DEFAULT_GRID_SIZE,
): Distribution {
  const points = gridPoints(scale, size);
  return fromLogDensity(scale, points, points.map(() => 0));
}

/**
 * The starting belief when no evidence has been entered yet.
 *
 * WHY NOT A COMPLETELY FLAT PRIOR
 * -------------------------------
 * A flat prior sounds maximally humble, but it is not. On the effect-size
 * scale, flat says "an effect of 2.9 standard deviations is exactly as likely
 * as an effect of 0.1". That is not humility, it is a strong and false claim:
 * enormous effects are rare in every field that has looked.
 *
 * So the default is a wide bell curve centred on zero — "probably not much,
 * could be anything within reason, direction unknown". Statisticians call this
 * weakly informative. It is honest about ignorance without being credulous
 * about miracles, and it stops a single small study from throwing the belief
 * to an implausible extreme.
 */
export function neutralPrior(scale: EffectScale, size: number = DEFAULT_GRID_SIZE): Distribution {
  if (scale.kind === 'proportion') {
    // Beta(1,1) is genuinely flat on (0,1) and that IS reasonable here: a
    // probability really could be anywhere between 0 and 1.
    return betaDistribution(scale, 1, 1, size);
  }
  return normalDistribution(scale, 0, 0.5, size);
}

// ---------------------------------------------------------------------------
// Asking questions of a belief
// ---------------------------------------------------------------------------

export function mean(dist: Distribution): number {
  const step = gridStep(dist);
  let acc = 0;
  for (let i = 0; i < dist.points.length; i++) {
    acc += (dist.points[i] as number) * (dist.density[i] as number);
  }
  return acc * step;
}

export function variance(dist: Distribution): number {
  const mu = mean(dist);
  const step = gridStep(dist);
  let acc = 0;
  for (let i = 0; i < dist.points.length; i++) {
    const d = (dist.points[i] as number) - mu;
    acc += d * d * (dist.density[i] as number);
  }
  return acc * step;
}

/**
 * The standard deviation: the single number that answers "how sure am I?".
 * Small means a tight, confident belief. Large means a wide, honest one.
 * Nearly every claim in the Failure Modes list is ultimately a claim about
 * this number moving the right way.
 */
export function sd(dist: Distribution): number {
  return Math.sqrt(variance(dist));
}

/** Cumulative probability at each grid point (the running total of belief). */
function cumulative(dist: Distribution): number[] {
  const step = gridStep(dist);
  const out = new Array<number>(dist.points.length);
  let acc = 0;
  for (let i = 0; i < dist.points.length; i++) {
    acc += (dist.density[i] as number) * step;
    out[i] = acc;
  }
  return out;
}

/**
 * The value below which probability `p` of the belief sits.
 * `quantile(dist, 0.5)` is the median.
 */
export function quantile(dist: Distribution, p: number): number {
  if (!(p >= 0 && p <= 1)) throw new DistributionError(`quantile needs 0 <= p <= 1, got ${p}`);
  const cdf = cumulative(dist);
  const step = gridStep(dist);
  const last = dist.points[dist.points.length - 1] as number;
  if (p <= 0) return (dist.points[0] as number) - step / 2;
  if (p >= 1) return last + step / 2;

  for (let i = 0; i < cdf.length; i++) {
    const c = cdf[i] as number;
    if (c >= p) {
      // Linear interpolation inside the slice, so the answer moves smoothly
      // rather than jumping from one grid point to the next.
      const cPrev = i === 0 ? 0 : (cdf[i - 1] as number);
      const width = c - cPrev;
      const frac = width > 0 ? (p - cPrev) / width : 0.5;
      const centre = dist.points[i] as number;
      return centre - step / 2 + frac * step;
    }
  }
  return last + step / 2;
}

/**
 * Total probability sitting below `x`.
 *
 * Counting whole slices would round the answer to the nearest slice edge, so
 * we count the whole slices below `x` and then the fraction of the slice that
 * `x` falls inside. This makes the answer move smoothly as `x` moves, and
 * makes it the exact inverse of `quantile` — a threshold and the probability
 * of beating it always agree, which matters because the Apply step lets the
 * user set a threshold and immediately see that probability.
 */
export function cdfAt(dist: Distribution, x: number): number {
  const step = gridStep(dist);
  const n = dist.points.length;
  const lowEdge = (dist.points[0] as number) - step / 2;
  const highEdge = (dist.points[n - 1] as number) + step / 2;
  if (x <= lowEdge) return 0;
  if (x >= highEdge) return 1;

  let acc = 0;
  for (let i = 0; i < n; i++) {
    const left = (dist.points[i] as number) - step / 2;
    const right = left + step;
    if (x >= right) {
      acc += (dist.density[i] as number) * step;
      continue;
    }
    acc += (dist.density[i] as number) * (x - left);
    break;
  }
  return Math.min(1, Math.max(0, acc));
}

/** The probability that the true value is greater than `x`. */
export function probabilityAbove(dist: Distribution, x: number): number {
  return Math.min(1, Math.max(0, 1 - cdfAt(dist, x)));
}

/** The probability that the true value lies between `lo` and `hi`. */
export function probabilityBetween(dist: Distribution, lo: number, hi: number): number {
  if (hi <= lo) return 0;
  return Math.min(1, Math.max(0, cdfAt(dist, hi) - cdfAt(dist, lo)));
}

/** The single most-believed value (the peak of the curve). */
export function mode(dist: Distribution): number {
  let best = 0;
  for (let i = 1; i < dist.density.length; i++) {
    if ((dist.density[i] as number) > (dist.density[best] as number)) best = i;
  }
  return dist.points[best] as number;
}

/**
 * A central credible interval. `credibleInterval(dist, 0.95)` gives the range
 * that holds 95% of the belief.
 *
 * This is what the UI shows instead of a single number. The rule the product
 * lives by — never a point estimate without its uncertainty — is enforced here
 * by making the interval as easy to obtain as the mean.
 */
export function credibleInterval(dist: Distribution, mass = 0.95): readonly [number, number] {
  if (!(mass > 0 && mass < 1)) {
    throw new DistributionError(`Credible interval mass must be between 0 and 1, got ${mass}`);
  }
  const tail = (1 - mass) / 2;
  return [quantile(dist, tail), quantile(dist, 1 - tail)] as const;
}

export function summarise(dist: Distribution): DistributionSummary {
  return {
    mean: mean(dist),
    sd: sd(dist),
    median: quantile(dist, 0.5),
    ci95: credibleInterval(dist, 0.95),
    ci50: credibleInterval(dist, 0.5),
  };
}

// ---------------------------------------------------------------------------
// Changing a belief
// ---------------------------------------------------------------------------

/**
 * BAYES' RULE, in one function.
 *
 * You hold a belief. New evidence arrives. For every possible value of the
 * unknown, ask: "if the truth were exactly this, how likely was I to see what
 * I just saw?" Multiply your existing belief by that answer, then rescale so
 * things still add to 1. That is the whole of Bayesian updating.
 *
 * Values that predicted the data well gain belief. Values that predicted it
 * badly lose belief. Nothing is ever ruled out entirely unless the evidence
 * says it is impossible.
 *
 * We add log-likelihoods rather than multiplying likelihoods, for the
 * underflow reason explained in special.ts.
 *
 * @param weight Optional tempering power in (0, 1]. A weight of 1 means "take
 *   this evidence at face value"; 0.3 means "treat it as worth about a third
 *   of its face value". This is the mechanism by which evidence quality
 *   controls how much a study is allowed to move the belief. See quality.ts.
 */
export function updateWithLogLikelihood(
  dist: Distribution,
  logLikelihood: (x: number) => number,
  weight = 1,
): Distribution {
  if (!(weight > 0 && weight <= 1)) {
    throw new DistributionError(`Evidence weight must be in (0, 1], got ${weight}`);
  }
  const logDensity = new Array<number>(dist.points.length);
  for (let i = 0; i < dist.points.length; i++) {
    const x = dist.points[i] as number;
    const prior = dist.density[i] as number;
    const logPrior = prior > 0 ? Math.log(prior) : -Infinity;
    const ll = logLikelihood(x);
    // A -Infinity log-likelihood means "this value is impossible given the
    // data". Multiplying by the weight would give NaN (0 * -Infinity), so we
    // pass the impossibility straight through instead.
    logDensity[i] = ll === -Infinity ? -Infinity : logPrior + weight * ll;
  }
  return fromLogDensity(dist.scale, dist.points, logDensity);
}

/**
 * The scale on which stretching and shifting a belief is meaningful.
 *
 * For an effect size, that is just the effect size itself. For a probability,
 * it is the log-odds: you cannot "add 0.2" to a probability of 0.9 and get
 * something sensible, but you can add 0.2 to its log-odds and get a coherent
 * answer that stays inside 0 and 1.
 */
interface WorkingScale {
  toWorking(x: number): number;
  fromWorking(z: number): number;
  /** Derivative of `toWorking`, needed to convert densities between scales. */
  derivative(x: number): number;
}

export function workingScaleFor(scale: EffectScale): WorkingScale {
  if (scale.kind === 'proportion') {
    return {
      toWorking: logit,
      fromWorking: sigmoid,
      derivative: (x) => 1 / (x * (1 - x)),
    };
  }
  return { toWorking: (x) => x, fromWorking: (z) => z, derivative: () => 1 };
}

/**
 * The spread of a belief measured on its working scale.
 *
 * For an effect size this is just the standard deviation. For a probability it
 * is the standard deviation of the log-odds, which is the number that behaves
 * additively — and additive behaviour is what the pooling arithmetic needs when
 * it weighs how much the prior already knows against how much the literature
 * can add.
 */
export function workingSpread(dist: Distribution): number {
  const ws = workingScaleFor(dist.scale);
  const step = gridStep(dist);
  let m = 0;
  for (let i = 0; i < dist.points.length; i++) {
    m += ws.toWorking(dist.points[i] as number) * (dist.density[i] as number);
  }
  m *= step;
  let v = 0;
  for (let i = 0; i < dist.points.length; i++) {
    const d = ws.toWorking(dist.points[i] as number) - m;
    v += d * d * (dist.density[i] as number);
  }
  return Math.sqrt(v * step);
}

/**
 * Linear interpolation of a density array at an arbitrary point.
 *
 * `points` must be ascending but need NOT be evenly spaced, and that caveat is
 * the whole reason this uses a binary search instead of arithmetic. An evenly
 * spaced grid of probabilities becomes a badly uneven grid once mapped to the
 * log-odds scale — points bunch together in the middle and fan out at the
 * edges. Assuming even spacing there silently reads the wrong slice, which
 * looks like a plausible-but-wrong belief rather than an error.
 */
function interpolate(points: readonly number[], values: readonly number[], x: number): number {
  const n = points.length;
  const first = points[0] as number;
  const last = points[n - 1] as number;
  if (x <= first || x >= last) return 0;

  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((points[mid] as number) <= x) lo = mid;
    else hi = mid;
  }

  const xa = points[lo] as number;
  const xb = points[hi] as number;
  const span = xb - xa;
  const frac = span > 0 ? (x - xa) / span : 0;
  const a = values[lo] as number;
  const b = values[hi] as number;
  return a + (b - a) * frac;
}

/**
 * WIDENING — the operation that keeps the product honest.
 *
 * Adding evidence always makes a belief narrower. That is correct when the
 * evidence deserves it, but there are two situations where narrowing would be
 * a lie:
 *
 *   1. The studies disagree with each other. Their disagreement is itself
 *      information — it says the effect varies by setting, or that somebody's
 *      methods are off. Pooling them into a confident middle value hides that.
 *   2. The studies are about people unlike the ones you are working with.
 *      Their precision is real but it is precision about somebody else.
 *
 * In both cases the right response is to blur the belief: keep its centre,
 * spread its edges. Mathematically we do that by convolving with a bell curve
 * of width `spread` — every value is smeared into its neighbours. The result
 * has the same average and a larger standard deviation.
 *
 * This is the mechanism behind Failure Mode #1 (false precision). Without it,
 * ten mediocre disagreeing studies would produce a beautifully tight, entirely
 * unjustified curve.
 */
export function widen(dist: Distribution, spread: number): Distribution {
  requireFinite(spread, 'spread');
  if (spread <= 0) return dist;

  const ws = workingScaleFor(dist.scale);

  // Step 1: move the belief onto the working scale, adjusting the density for
  // the stretch of the transform (the Jacobian). Skipping this step is a
  // classic and silent error — the shape would come out subtly wrong.
  const workingOf = dist.points.map(ws.toWorking);
  const workingDensity = dist.points.map(
    (x, i) => (dist.density[i] as number) / Math.abs(ws.derivative(x)),
  );

  // Step 2: build an evenly spaced working grid, padded so that the smearing
  // has somewhere to go instead of piling up at the edges.
  const lo = (workingOf[0] as number) - 4 * spread;
  const hi = (workingOf[workingOf.length - 1] as number) + 4 * spread;
  const n = Math.max(dist.points.length, 257);
  const step = (hi - lo) / (n - 1);
  const zs = new Array<number>(n);
  const qs = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    zs[i] = lo + i * step;
    qs[i] = interpolate(workingOf, workingDensity, zs[i] as number);
  }

  // Step 3: the smear itself. Each output point collects a bell-curve-weighted
  // average of its neighbours. We precompute the kernel once — it is the same
  // shape at every point — and cut it off past 4 standard deviations, where it
  // contributes less than one part in fifteen thousand.
  const reach = Math.max(1, Math.ceil((4 * spread) / step));
  const kernel = new Array<number>(2 * reach + 1);
  let kernelTotal = 0;
  for (let k = -reach; k <= reach; k++) {
    const w = Math.exp(-0.5 * ((k * step) / spread) ** 2);
    kernel[k + reach] = w;
    kernelTotal += w;
  }
  for (let k = 0; k < kernel.length; k++) kernel[k] = (kernel[k] as number) / kernelTotal;

  const smeared = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    const q = qs[i] as number;
    if (q === 0) continue;
    const from = Math.max(0, i - reach);
    const to = Math.min(n - 1, i + reach);
    for (let j = from; j <= to; j++) {
      smeared[j] = (smeared[j] as number) + q * (kernel[j - i + reach] as number);
    }
  }

  // Step 4: read the smeared belief back onto the original grid, undoing the
  // Jacobian so we are in the user's units again.
  const logDensity = dist.points.map((x) => {
    const v = interpolate(zs, smeared, ws.toWorking(x)) * Math.abs(ws.derivative(x));
    return v > 0 ? Math.log(v) : -Infinity;
  });

  return fromLogDensity(dist.scale, dist.points, logDensity);
}

/**
 * Moves a belief along without changing its shape.
 *
 * Used when the user's judgement is that their situation should systematically
 * do better or worse than the literature — not that they are more or less
 * certain, but that the whole picture sits somewhere else.
 *
 * The shift happens on the working scale, so a proportion shifted upward
 * approaches 1 without ever passing it.
 */
export function shift(dist: Distribution, delta: number): Distribution {
  requireFinite(delta, 'delta');
  if (delta === 0) return dist;

  const ws = workingScaleFor(dist.scale);
  const workingOf = dist.points.map(ws.toWorking);
  const workingDensity = dist.points.map(
    (x, i) => (dist.density[i] as number) / Math.abs(ws.derivative(x)),
  );

  const logDensity = dist.points.map((x) => {
    const v =
      interpolate(workingOf, workingDensity, ws.toWorking(x) - delta) * Math.abs(ws.derivative(x));
    return v > 0 ? Math.log(v) : -Infinity;
  });
  return fromLogDensity(dist.scale, dist.points, logDensity);
}

/**
 * Blends several beliefs together: "there's a 60% chance the world looks like
 * this, and a 40% chance it looks like that."
 *
 * Unlike multiplying evidence in, mixing preserves disagreement. Two mixed
 * beliefs that disagree produce a genuinely two-humped result, which is the
 * honest picture.
 */
export function mixture(parts: readonly Distribution[], weights?: readonly number[]): Distribution {
  if (parts.length === 0) throw new DistributionError('mixture needs at least one distribution');
  const first = parts[0] as Distribution;
  const w = weights ?? parts.map(() => 1);
  if (w.length !== parts.length) {
    throw new DistributionError('mixture weights must match the number of distributions');
  }
  let total = 0;
  for (const x of w) {
    if (!(x >= 0)) throw new DistributionError('mixture weights must be non-negative');
    total += x;
  }
  if (total <= 0) throw new DistributionError('mixture weights must not all be zero');

  const blended = new Array<number>(first.points.length).fill(0);
  for (let p = 0; p < parts.length; p++) {
    const part = parts[p] as Distribution;
    if (part.points.length !== first.points.length) {
      throw new DistributionError('mixture requires distributions on the same grid');
    }
    const share = (w[p] as number) / total;
    for (let i = 0; i < blended.length; i++) {
      blended[i] = (blended[i] as number) + share * (part.density[i] as number);
    }
  }
  return fromLogDensity(
    first.scale,
    first.points,
    blended.map((v) => (v > 0 ? Math.log(v) : -Infinity)),
  );
}

/**
 * Checks that a distribution is well formed. Used at trust boundaries — when a
 * belief comes back from storage, for instance — because a corrupted belief
 * would produce confident-looking nonsense rather than an obvious crash.
 */
export function assertValidDistribution(dist: Distribution): void {
  if (!dist || !Array.isArray(dist.points) || !Array.isArray(dist.density)) {
    throw new DistributionError('Not a distribution');
  }
  if (dist.points.length !== dist.density.length || dist.points.length < 2) {
    throw new DistributionError('Distribution arrays are mismatched or too short');
  }
  let total = 0;
  for (let i = 0; i < dist.density.length; i++) {
    const d = dist.density[i] as number;
    if (!Number.isFinite(d) || d < 0) throw new DistributionError(`Bad density at index ${i}: ${d}`);
    total += d;
  }
  const mass = total * gridStep(dist);
  if (Math.abs(mass - 1) > 1e-6) {
    throw new DistributionError(`Distribution does not sum to 1 (got ${mass})`);
  }
}
