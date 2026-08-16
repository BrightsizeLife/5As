'use client';

/**
 * ============================================================================
 * useCycle — one cycle's state, derived from its event log
 * ============================================================================
 *
 * The hook holds the event list and nothing else. Everything the interface
 * shows — the sources, the committed prior, the current belief, whether a
 * stage is finished — is computed from those events on every render.
 *
 * There is no second copy of the state to keep in sync, which removes the most
 * common class of bug in an app like this: the screen saying one thing while
 * the stored record says another. If the belief on screen is wrong, the events
 * that produced it are wrong, and they are right there to inspect.
 *
 * The engine calls are memoised because they are the expensive part (a few
 * hundred grid points times a few dozen studies), not because they are
 * dangerous to repeat — they are pure, so calling them twice is only slow.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';

import {
  applyContext,
  assessDecision,
  carryForward,
  neutralPrior,
  normalDistribution,
  poolEvidence,
  updateBelief,
  type ContextAdjustment,
  type Distribution,
  type Observation,
  type PooledEvidence,
  type UpdatedBelief,
  type DecisionAssessment,
} from '@/engine';
import { defaultScale } from '@/engine/types';
import {
  deriveMeta,
  replay,
  sortEvents,
  sourcesForMaths,
  stageCompletion,
  type CycleEvent,
} from '@/domain/events';
import type { CycleMeta, CycleState } from '@/domain/schema';
import { getLocalUserId, getRepository } from '@/lib/storage';

export interface CycleView {
  loading: boolean;
  error: string | null;
  meta: CycleMeta | null;
  state: CycleState | null;
  events: CycleEvent[];
  completion: Record<string, boolean>;

  /** The literature belief, before any context adjustment. */
  pooled: PooledEvidence | null;
  /** The committed prior, if one has been committed. */
  prior: Distribution | null;
  /** The belief after the user's own outcomes. */
  updated: UpdatedBelief | null;
  /** What the user's own predefined rule says about the current belief. */
  decision: DecisionAssessment | null;

  append: (events: CycleEvent[]) => Promise<void>;
  refresh: () => Promise<void>;
}

export function useCycle(cycleId: string | null): CycleView {
  const [events, setEvents] = useState<CycleEvent[]>([]);
  const [meta, setMeta] = useState<CycleMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!cycleId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const repo = getRepository();
      const loaded = await repo.getCycle(getLocalUserId(), cycleId);
      setMeta(loaded.meta);
      setEvents(sortEvents(loaded.events));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load this cycle.');
    } finally {
      setLoading(false);
    }
  }, [cycleId]);

  useEffect(() => {
    void load();
  }, [load]);

  const append = useCallback(
    async (incoming: CycleEvent[]) => {
      if (!cycleId || incoming.length === 0) return;
      const repo = getRepository();
      const userId = getLocalUserId();
      await repo.appendEvents(userId, cycleId, incoming);

      const nextEvents = sortEvents([...events, ...incoming]);
      setEvents(nextEvents);

      if (meta) {
        const nextMeta = deriveMeta(meta, nextEvents);
        setMeta(nextMeta);
        await repo.updateMeta(userId, nextMeta);
      }
    },
    [cycleId, events, meta],
  );

  const state = useMemo(() => (meta ? replay(meta, events) : null), [meta, events]);

  // -- The belief, in three stages -----------------------------------------
  //
  // Each stage is derived from the one before, exactly as the user experiences
  // it: what the literature says, then what that means for their situation,
  // then what their own outcomes did to it.

  const pooled = useMemo(() => {
    if (!state) return null;
    const usable = sourcesForMaths(state);
    const kind = state.question?.outcomeKind ?? 'continuous';
    const scale = defaultScale(kind);

    // A cycle continuing from a previous one starts from what it learned then,
    // widened a little for the time that has passed. This is the loop closing.
    const startingBelief = state.carriedPrior
      ? carryForward(
          normalFromSummary(state.carriedPrior.mean, state.carriedPrior.sd, scale),
        )
      : neutralPrior(scale);

    return poolEvidence(
      usable.map((s) => ({
        id: s.id,
        label: s.label,
        grade: s.appraisal?.grade ?? 'very-low',
        applicability: s.appraisal?.applicability ?? 'distant',
        verified: s.verified,
        included: s.included,
        // Non-null: sourcesForMaths already required a result to be present.
        result: s.result!,
      })),
      { scale, startingBelief },
    );
  }, [state]);

  const prior = useMemo(() => {
    if (!state?.prior || !pooled) return null;
    try {
      return applyContext(pooled.belief, state.prior.adjustment as ContextAdjustment).belief;
    } catch {
      // A stored adjustment that no longer validates should not blank the
      // screen; the literature belief is still the honest thing to show.
      return pooled.belief;
    }
  }, [state?.prior, pooled]);

  const updated = useMemo(() => {
    if (!state) return null;
    const base = prior ?? pooled?.belief;
    if (!base) return null;
    if (state.observations.length === 0) return null;

    const observations: Observation[] = state.observations.map((o) =>
      o.result.kind === 'continuous'
        ? { kind: 'continuous', at: o.at, estimate: o.result.estimate, se: o.result.se }
        : {
            kind: 'proportion',
            at: o.at,
            successes: o.result.successes,
            trials: o.result.trials,
          },
    );

    try {
      return updateBelief(base, observations);
    } catch {
      return null;
    }
  }, [state, prior, pooled]);

  const decision = useMemo(() => {
    if (!state?.plan) return null;
    const belief = updated?.posterior ?? prior ?? pooled?.belief;
    if (!belief) return null;
    try {
      return assessDecision(
        belief,
        {
          threshold: state.plan.threshold,
          continueIfProbabilityAbove: state.plan.continueIfProbabilityAbove,
          stopIfProbabilityBelow: state.plan.stopIfProbabilityBelow,
        },
        state.observations.length,
      );
    } catch {
      return null;
    }
  }, [state, updated, prior, pooled]);

  return {
    loading,
    error,
    meta,
    state,
    events,
    completion: state ? stageCompletion(state) : {},
    pooled,
    prior,
    updated,
    decision,
    append,
    refresh: load,
  };
}

/**
 * Rebuilds a belief from a stored summary.
 *
 * Only the summary of a carried-forward posterior is stored, not the whole
 * curve, so reconstructing it means assuming a bell shape. That is an
 * approximation and worth naming: a two-humped posterior carried into the next
 * cycle comes back as a single wide hump with the same centre and spread. It
 * loses the shape but keeps the honesty about how uncertain things were, which
 * is the part that matters for the next cycle's arithmetic.
 */
function normalFromSummary(
  mean: number,
  sd: number,
  scale: ReturnType<typeof defaultScale>,
): Distribution {
  // Guard against a degenerate stored value producing an unusable belief.
  const safeSd = Number.isFinite(sd) && sd > 1e-4 ? sd : 0.3;
  const safeMean = Number.isFinite(mean) ? mean : 0;
  return normalDistribution(scale, safeMean, safeSd);
}
