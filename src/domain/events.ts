/**
 * ============================================================================
 * THE EVENT LOG — an append-only history of one cycle
 * ============================================================================
 *
 * Updraft does not store "the current state of your cycle" and edit it in
 * place. It stores the list of things that happened, in order, and works out
 * the current state by replaying them.
 *
 * WHY GO TO THE TROUBLE
 * ---------------------
 * Because the entire point of the app is to be able to say, later, what you
 * believed and why. If records could be edited, that guarantee evaporates: a
 * prior "committed" before the results came in is only meaningful if it
 * provably was. An append-only log turns "I set my threshold in advance" from a
 * claim into a fact with a timestamp.
 *
 * It also changes what a correction is. In an editable system, fixing a
 * mis-typed grade destroys the evidence that you ever thought otherwise. Here a
 * correction is a new event that supersedes the old one, and both remain
 * visible. That is the honest version, and it is the one that lets the cycle
 * review tell a true story.
 *
 * The storage rules enforce this rather than trusting the code: the Firestore
 * rules allow event documents to be created and never updated or deleted. See
 * firestore.rules — defence in depth means the guarantee holds even if a bug in
 * this file tries to violate it.
 */

import { z } from 'zod';
import {
  appraisalSchema,
  beliefSummarySchema,
  committedPriorSchema,
  cycleReviewSchema,
  cycleStageSchema,
  evidenceSourceSchema,
  idSchema,
  interventionPlanSchema,
  isoTimestamp,
  observationRecordSchema,
  picoSchema,
  searchStrategySchema,
  studyResultSchema,
  userText,
  type CycleMeta,
  type CycleState,
  type EvidenceSource,
} from './schema';

// ---------------------------------------------------------------------------
// The events
// ---------------------------------------------------------------------------

const base = {
  id: idSchema,
  at: isoTimestamp,
};

export const cycleEventSchema = z.discriminatedUnion('type', [
  z.object({
    ...base,
    type: z.literal('cycle.started'),
    title: userText(200),
    previousCycleId: idSchema.optional(),
    carriedPrior: beliefSummarySchema.optional(),
  }),
  z.object({
    ...base,
    type: z.literal('question.set'),
    question: picoSchema,
  }),
  z.object({
    ...base,
    type: z.literal('search.strategySet'),
    strategy: searchStrategySchema,
  }),
  z.object({
    ...base,
    type: z.literal('source.added'),
    source: evidenceSourceSchema,
  }),
  z.object({
    ...base,
    type: z.literal('source.appraised'),
    sourceId: idSchema,
    appraisal: appraisalSchema,
    result: studyResultSchema.optional(),
  }),
  z.object({
    ...base,
    type: z.literal('source.verified'),
    sourceId: idSchema,
    verified: z.boolean(),
  }),
  z.object({
    ...base,
    type: z.literal('source.included'),
    sourceId: idSchema,
    included: z.boolean(),
    reason: userText(500).optional(),
  }),
  z.object({
    ...base,
    type: z.literal('source.removed'),
    sourceId: idSchema,
    reason: userText(500).optional(),
  }),
  z.object({
    ...base,
    type: z.literal('prior.committed'),
    prior: committedPriorSchema,
  }),
  z.object({
    ...base,
    type: z.literal('plan.committed'),
    plan: interventionPlanSchema,
    /** Required when replacing an existing plan, so revisions are explained. */
    revisionReason: userText(1000).optional(),
  }),
  z.object({
    ...base,
    type: z.literal('observation.logged'),
    observation: observationRecordSchema,
  }),
  z.object({
    ...base,
    type: z.literal('observation.corrected'),
    observationId: idSchema,
    observation: observationRecordSchema,
    reason: userText(500),
  }),
  z.object({
    ...base,
    type: z.literal('cycle.reviewed'),
    review: cycleReviewSchema,
  }),
  z.object({
    ...base,
    type: z.literal('stage.advanced'),
    stage: cycleStageSchema,
  }),
  z.object({
    ...base,
    type: z.literal('cycle.abandoned'),
    reason: userText(1000),
  }),
]);

export type CycleEvent = z.infer<typeof cycleEventSchema>;
export type CycleEventType = CycleEvent['type'];

// ---------------------------------------------------------------------------
// Replaying the log
// ---------------------------------------------------------------------------

export class EventReplayError extends Error {
  override name = 'EventReplayError';
}

/**
 * Rebuilds the current state of a cycle from its events.
 *
 * This function is pure: same events in, same state out, no clock and no
 * randomness. That is what makes the whole design safe — the stored history is
 * the single source of truth, and any bug here is reproducible from the log
 * rather than being a mystery about corrupted state.
 *
 * Events are replayed in the order given. Callers are responsible for sorting
 * by time; `sortEvents` below does it.
 */
export function replay(meta: CycleMeta, events: readonly CycleEvent[]): CycleState {
  const state: CycleState = {
    meta,
    question: null,
    searchStrategy: null,
    sources: [],
    prior: null,
    plan: null,
    observations: [],
    review: null,
    carriedPrior: null,
  };

  for (const event of events) {
    switch (event.type) {
      case 'cycle.started':
        state.carriedPrior = event.carriedPrior ?? null;
        break;

      case 'question.set':
        // A later question supersedes an earlier one. The earlier one is still
        // in the log; it is simply no longer current.
        state.question = event.question;
        break;

      case 'search.strategySet':
        state.searchStrategy = event.strategy;
        break;

      case 'source.added':
        state.sources = upsertSource(state.sources, event.source);
        break;

      case 'source.appraised':
        state.sources = patchSource(state.sources, event.sourceId, (s) => ({
          ...s,
          appraisal: event.appraisal,
          result: event.result ?? s.result,
        }));
        break;

      case 'source.verified':
        state.sources = patchSource(state.sources, event.sourceId, (s) => ({
          ...s,
          verified: event.verified,
        }));
        break;

      case 'source.included':
        state.sources = patchSource(state.sources, event.sourceId, (s) => ({
          ...s,
          included: event.included,
        }));
        break;

      case 'source.removed':
        // Removed from the working table, not from history. The event that
        // added it, and this one, both remain.
        state.sources = state.sources.filter((s) => s.id !== event.sourceId);
        break;

      case 'prior.committed':
        state.prior = event.prior;
        break;

      case 'plan.committed':
        state.plan = event.plan;
        break;

      case 'observation.logged':
        state.observations = [...state.observations, event.observation];
        break;

      case 'observation.corrected':
        state.observations = state.observations.map((o) =>
          o.id === event.observationId ? event.observation : o,
        );
        break;

      case 'cycle.reviewed':
        state.review = event.review;
        break;

      case 'stage.advanced':
      case 'cycle.abandoned':
        // These affect the cycle's metadata, which is derived separately by
        // `deriveMeta` so that a listing can be rendered without a full replay.
        break;
    }
  }

  return state;
}

function upsertSource(sources: EvidenceSource[], source: EvidenceSource): EvidenceSource[] {
  const index = sources.findIndex((s) => s.id === source.id);
  if (index === -1) return [...sources, source];
  const next = [...sources];
  next[index] = source;
  return next;
}

function patchSource(
  sources: EvidenceSource[],
  id: string,
  patch: (s: EvidenceSource) => EvidenceSource,
): EvidenceSource[] {
  return sources.map((s) => (s.id === id ? patch(s) : s));
}

/**
 * Works out the cycle's stage and status from its events.
 *
 * `status` is deliberately unforgiving about Assess. A cycle that has committed
 * a plan but logged no outcomes is `awaiting-outcomes`, not `complete`, however
 * long ago it was started and however much the user would like to move on. That
 * is the whole point of Failure Mode #4: the graveyard of evidence-based
 * practice is full of cycles that were quietly abandoned at the interesting
 * part and never marked as such.
 */
export function deriveMeta(meta: CycleMeta, events: readonly CycleEvent[]): CycleMeta {
  const state = replay(meta, events);
  const abandoned = events.some((e) => e.type === 'cycle.abandoned');

  const lastStage = [...events].reverse().find((e) => e.type === 'stage.advanced');
  const stage = lastStage?.type === 'stage.advanced' ? lastStage.stage : meta.stage;

  const status: CycleMeta['status'] = abandoned
    ? 'abandoned'
    : state.review
      ? 'complete'
      : state.plan
        ? 'awaiting-outcomes'
        : 'active';

  const lastEvent = events[events.length - 1];

  return {
    ...meta,
    stage,
    status,
    updatedAt: lastEvent?.at ?? meta.updatedAt,
  };
}

/** Sorts events into replay order: by time, then by id for stability. */
export function sortEvents(events: readonly CycleEvent[]): CycleEvent[] {
  return [...events].sort((a, b) => {
    if (a.at === b.at) return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    return a.at < b.at ? -1 : 1;
  });
}

/**
 * Parses raw stored data into events, refusing anything malformed.
 *
 * A single bad record is not allowed to poison the whole cycle silently: it is
 * reported by index so the problem can be found, rather than being skipped in a
 * way that would quietly change what the user believes.
 */
export function parseEvents(raw: unknown): CycleEvent[] {
  if (!Array.isArray(raw)) throw new EventReplayError('Event log must be an array');
  return raw.map((item, index) => {
    const parsed = cycleEventSchema.safeParse(item);
    if (!parsed.success) {
      throw new EventReplayError(
        `Event ${index} in the stored history is not valid: ${parsed.error.issues
          .map((i) => `${i.path.join('.')} ${i.message}`)
          .join('; ')}`,
      );
    }
    return parsed.data;
  });
}

/**
 * Which sources are currently allowed to affect the maths.
 *
 * The engine performs this filtering again, independently. Doing it twice is
 * not redundancy for its own sake — it means that a mistake in either layer
 * fails safe, and that calling the engine directly (from a test, a script, or
 * a future feature) cannot bypass the rule by accident.
 */
export function sourcesForMaths(state: CycleState): EvidenceSource[] {
  return state.sources.filter((s) => s.verified && s.included && s.result && s.appraisal);
}

/** Everything needed to say whether a stage is finished. Drives the progress UI. */
export function stageCompletion(state: CycleState): Record<string, boolean> {
  return {
    ask: state.question !== null,
    acquire: state.sources.length > 0,
    appraise: state.sources.length > 0 && state.sources.every((s) => s.appraisal !== undefined),
    prior: state.prior !== null,
    apply: state.plan !== null,
    assess: state.observations.length > 0,
    review: state.review !== null,
  };
}
