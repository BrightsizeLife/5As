'use client';

/**
 * ============================================================================
 * THE BELIEF CHART
 * ============================================================================
 *
 * This is the component the whole product is arguing through. It draws a
 * belief: where the effect probably is, and — the part that matters — how
 * sure that is.
 *
 * FOUR RULES, EACH LOAD-BEARING
 * -----------------------------
 * 1. Never a point without a range. There is no way to render this chart
 *    without its interval, because there is no prop that turns it off. Failure
 *    Mode #1 is prevented by the API, not by remembering.
 *
 * 2. The vertical axis has no numbers, on purpose. Probability density is not
 *    a quantity anyone should be reading off an axis — its units are
 *    meaningless to a practitioner and inviting people to compare heights
 *    encourages exactly the wrong intuition. What carries meaning is the
 *    horizontal spread. So the height is unlabelled and the width is labelled
 *    heavily.
 *
 * 3. The scale is fixed across redraws, not fitted to each curve. If the axis
 *    rescaled every time, a belief getting twice as uncertain would look
 *    identical to one getting twice as sure — the animation would show nothing.
 *    A wide curve has to *look* wide.
 *
 * 4. It reads on a phone. Roughly 340 points wide is the working assumption,
 *    which rules out gridlines, legends, and axis ticks below about six.
 */

import { useId } from 'react';
import type { Distribution, DistributionSummary } from '@/engine/types';
import { credibleInterval, mean as distributionMean, summarise } from '@/engine/grid';

export interface DistributionChartProps {
  distribution: Distribution;
  /**
   * An earlier belief, drawn faintly behind. This is how change is shown —
   * a curve alone says nothing about whether it moved or tightened.
   */
  previous?: Distribution;
  previousLabel?: string;
  label?: string;
  /** A meaningful threshold, drawn as a vertical marker (e.g. "worth doing"). */
  threshold?: number;
  thresholdLabel?: string;
  height?: number;
  /** Suppresses the numeric caption when a caller renders its own. */
  hideSummary?: boolean;
  /**
   * The horizontal range to draw.
   *
   * Rule 3 above says the scale must not be refitted to each curve, or a belief
   * doubling in width would look identical to one halving. But drawing the full
   * theoretical range (-3 to 3 for an effect size) wastes most of a phone's
   * width on territory no belief occupies, and squeezes the actual curve into
   * a sliver.
   *
   * The resolution is one scale shared across a whole sequence, computed once
   * by `sharedDomain` from every belief that will be shown. Comparability is
   * preserved — every frame uses the same axis — and the curves fill the space.
   */
  domain?: readonly [number, number];
}

/**
 * A single axis range that fits every belief in a sequence.
 *
 * Uses the widest 99% interval across all of them, padded, so nothing is
 * clipped and the widest curve still has room to look wide.
 */
export function sharedDomain(
  distributions: readonly (Distribution | undefined | null)[],
): readonly [number, number] {
  const present = distributions.filter((d): d is Distribution => Boolean(d));
  const first = present[0];
  if (!first) return [0, 1] as const;

  let lo = Infinity;
  let hi = -Infinity;
  for (const dist of present) {
    const [a, b] = credibleInterval(dist, 0.99);
    if (a < lo) lo = a;
    if (b > hi) hi = b;
  }

  const pad = Math.max((hi - lo) * 0.18, 0.05);
  const { scale } = first;
  return [
    Math.max(scale.min, lo - pad),
    Math.min(scale.max, hi + pad),
  ] as const;
}

const PAD = { top: 10, right: 10, bottom: 26, left: 10 };

export function DistributionChart({
  distribution,
  previous,
  previousLabel = 'Before',
  label = 'Belief',
  threshold,
  thresholdLabel,
  height = 170,
  hideSummary = false,
  domain,
}: DistributionChartProps) {
  const gradientId = useId();
  const width = 340;
  const plotW = width - PAD.left - PAD.right;
  const plotH = height - PAD.top - PAD.bottom;

  const { scale } = distribution;
  const summary = summarise(distribution);
  const [viewMin, viewMax] = domain ?? ([scale.min, scale.max] as const);

  // The vertical scale is shared between the two curves so their heights are
  // comparable. Without this, a wide flat belief would be stretched to the same
  // height as a narrow tall one and the difference would vanish.
  const peak = Math.max(
    ...distribution.density,
    ...(previous ? previous.density : [0]),
  );

  const clampX = (v: number) => Math.min(Math.max(v, PAD.left), PAD.left + plotW);
  const x = (value: number) =>
    clampX(PAD.left + ((value - viewMin) / (viewMax - viewMin)) * plotW);
  const y = (density: number) => PAD.top + plotH - (density / peak) * plotH;

  const areaPath = (dist: Distribution) => {
    // Only the points inside the view are drawn; the tails beyond it are
    // clipped rather than compressed into the edge.
    const visible = dist.points
      .map((p, i) => ({ p, d: dist.density[i] as number }))
      .filter(({ p }) => p >= viewMin && p <= viewMax);
    if (visible.length < 2) return '';

    const points = visible
      .map(({ p, d }) => `${x(p).toFixed(2)},${y(d).toFixed(2)}`)
      .join(' L');
    const first = x(visible[0]!.p).toFixed(2);
    const last = x(visible[visible.length - 1]!.p).toFixed(2);
    const base = (PAD.top + plotH).toFixed(2);
    return `M${first},${base} L${points} L${last},${base} Z`;
  };

  const [lo, hi] = summary.ci95;
  const isProportion = scale.kind === 'proportion';
  const fmt = (v: number) => (isProportion ? `${Math.round(v * 100)}%` : v.toFixed(2));

  // Three marks: the ends of the view, plus the value that carries meaning in
  // the middle — zero for an effect (no difference), a half for a probability.
  const centre = isProportion ? 0.5 : 0;
  const ticks = uniqueSorted([viewMin, centre, viewMax]).filter(
    (t) => t >= viewMin && t <= viewMax,
  );

  return (
    <figure className="w-full">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full"
        role="img"
        aria-label={describeForScreenReader(label, summary, isProportion)}
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-belief)" stopOpacity="0.42" />
            <stop offset="100%" stopColor="var(--color-belief)" stopOpacity="0.06" />
          </linearGradient>
        </defs>

        {/* The 95% band, drawn first so the curve sits on top of it. This is the
            single most important mark on the chart: it is the uncertainty. */}
        <rect
          x={x(lo)}
          y={PAD.top}
          width={Math.max(1, x(hi) - x(lo))}
          height={plotH}
          fill="var(--color-sage-pale)"
        />

        {previous && (
          <path
            d={areaPath(previous)}
            fill="none"
            stroke="var(--color-prior)"
            strokeWidth={1.5}
            strokeDasharray="3 3"
          />
        )}

        <path d={areaPath(distribution)} fill={`url(#${gradientId})`} />
        <path
          d={areaPath(distribution)}
          fill="none"
          stroke="var(--color-belief)"
          strokeWidth={2}
          strokeLinejoin="round"
        />

        {/* Baseline */}
        <line
          x1={PAD.left}
          y1={PAD.top + plotH}
          x2={PAD.left + plotW}
          y2={PAD.top + plotH}
          stroke="var(--color-line)"
          strokeWidth={1}
        />

        {/* Centre of the belief */}
        <line
          x1={x(summary.mean)}
          y1={PAD.top + 2}
          x2={x(summary.mean)}
          y2={PAD.top + plotH}
          stroke="var(--color-belief)"
          strokeWidth={1.5}
        />

        {threshold !== undefined && threshold > viewMin && threshold < viewMax && (
          <>
            <line
              x1={x(threshold)}
              y1={PAD.top}
              x2={x(threshold)}
              y2={PAD.top + plotH}
              stroke="var(--color-caution)"
              strokeWidth={1.5}
              strokeDasharray="4 3"
            />
            <text
              x={x(threshold)}
              y={PAD.top - 1}
              textAnchor="middle"
              className="fill-caution"
              style={{ fontSize: 9 }}
            >
              {thresholdLabel ?? 'worth it'}
            </text>
          </>
        )}

        {ticks.map((t) => (
          <text
            key={t}
            x={x(t)}
            y={height - 14}
            textAnchor={t === viewMin ? 'start' : t === viewMax ? 'end' : 'middle'}
            className="fill-ink-faint tabular"
            style={{ fontSize: 10 }}
          >
            {fmt(t)}
          </text>
        ))}

        <text
          x={width / 2}
          y={height - 2}
          textAnchor="middle"
          className="fill-ink-faint"
          style={{ fontSize: 9 }}
        >
          {isProportion ? 'chance of the good outcome' : 'effect size (standard deviations)'}
        </text>
      </svg>

      {!hideSummary && (
        <figcaption className="mt-1 text-sm text-ink-soft">
          <span className="font-medium text-ink">{label}:</span>{' '}
          <span className="tabular">
            most likely around {fmt(summary.mean)}, but realistically anywhere from{' '}
            {fmt(lo)} to {fmt(hi)}
          </span>
          {previous && (
            <span className="ml-1 text-ink-faint">
              (dashed line: {previousLabel.toLowerCase()})
            </span>
          )}
        </figcaption>
      )}
    </figure>
  );
}

/**
 * What a screen reader announces.
 *
 * A chart that is only a picture excludes people, and this chart carries the
 * conclusion of the entire app. The description leads with the range rather
 * than the centre, for the same reason the caption does: the range is the
 * finding.
 */
function describeForScreenReader(
  label: string,
  summary: DistributionSummary,
  isProportion: boolean,
): string {
  const fmt = (v: number) => (isProportion ? `${Math.round(v * 100)} percent` : v.toFixed(2));
  return (
    `${label}. The most likely value is ${fmt(summary.mean)}, ` +
    `with a 95 percent range from ${fmt(summary.ci95[0])} to ${fmt(summary.ci95[1])}. ` +
    `The wider that range, the less certain this belief is.`
  );
}

function uniqueSorted(values: number[]): number[] {
  return [...new Set(values)].sort((a, b) => a - b);
}

/**
 * A single-line summary used in lists and headers, where a chart would be too
 * much. Still never shows a centre without its range.
 */
export function BeliefSummaryLine({
  distribution,
  className = '',
}: {
  distribution: Distribution;
  className?: string;
}) {
  const [lo, hi] = credibleInterval(distribution, 0.95);
  const m = distributionMean(distribution);
  const isProportion = distribution.scale.kind === 'proportion';
  const fmt = (v: number) => (isProportion ? `${Math.round(v * 100)}%` : v.toFixed(2));
  return (
    <span className={`tabular text-sm ${className}`}>
      {fmt(m)} <span className="text-ink-faint">({fmt(lo)} to {fmt(hi)})</span>
    </span>
  );
}
