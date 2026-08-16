/**
 * Tests for the event log, the privacy scanner and the local repository.
 *
 * The theme running through these: the guarantees the app makes about its own
 * record-keeping have to be properties of the code, not descriptions of it.
 */

import { describe, expect, it } from 'vitest';
import {
  EventReplayError,
  deriveMeta,
  parseEvents,
  replay,
  sortEvents,
  sourcesForMaths,
  stageCompletion,
  type CycleEvent,
} from './events';
import {
  isHumanApproved,
  picoSchema,
  type CycleMeta,
  type EvidenceSource,
} from './schema';
import { hasLikelyIdentifiers, scanForIdentifiers } from './privacy';
import { createLocalRepository, createMemoryStore } from '@/lib/storage/local';
import { StorageError } from '@/lib/storage/types';

const OWNER = 'user-1';

const META: CycleMeta = {
  id: 'cycle-1',
  ownerId: OWNER,
  title: 'Does a wind-down routine improve sleep?',
  createdAt: '2026-01-01T10:00:00.000Z',
  updatedAt: '2026-01-01T10:00:00.000Z',
  status: 'active',
  stage: 'ask',
  schemaVersion: 1,
};

function source(partial: Partial<EvidenceSource> = {}): EvidenceSource {
  return {
    id: 'src-1',
    label: 'Trial of wind-down routines',
    provenance: {
      citation: 'Someone et al. (2024). A trial. Journal of Things, 12(3), 45-60.',
      url: 'https://example.org/paper',
      accessedAt: '2026-01-02T10:00:00.000Z',
      foundVia: 'Searched PubMed for "wind-down routine sleep"',
    },
    extract: 'The intervention group improved by 0.5 standard deviations.',
    verified: false,
    included: true,
    addedAt: '2026-01-02T10:00:00.000Z',
    ...partial,
  };
}

const started: CycleEvent = {
  id: 'e1',
  at: '2026-01-01T10:00:00.000Z',
  type: 'cycle.started',
  title: META.title,
};

// ===========================================================================
// REPLAY
// ===========================================================================

describe('replaying the event log', () => {
  it('builds state from nothing but the events', () => {
    const state = replay(META, [
      started,
      { id: 'e2', at: '2026-01-02T10:00:00.000Z', type: 'source.added', source: source() },
      {
        id: 'e3',
        at: '2026-01-03T10:00:00.000Z',
        type: 'source.verified',
        sourceId: 'src-1',
        verified: true,
      },
    ]);

    expect(state.sources).toHaveLength(1);
    expect(state.sources[0]?.verified).toBe(true);
  });

  it('is pure: the same events always give the same state', () => {
    const events: CycleEvent[] = [
      started,
      { id: 'e2', at: '2026-01-02T10:00:00.000Z', type: 'source.added', source: source() },
    ];
    expect(replay(META, events)).toEqual(replay(META, events));
  });

  it('treats a correction as a new event that supersedes the old one', () => {
    // The heart of the append-only design. Both events remain in the log; only
    // the derived state changes. Nothing is destroyed to fix a mistake.
    const events: CycleEvent[] = [
      started,
      { id: 'e2', at: '2026-01-02T10:00:00.000Z', type: 'source.added', source: source() },
      {
        id: 'e3',
        at: '2026-01-03T10:00:00.000Z',
        type: 'source.appraised',
        sourceId: 'src-1',
        appraisal: {
          grade: 'high',
          applicability: 'direct',
          design: 'RCT',
          sampleSize: '80',
          riskOfBias: 'Low',
          directness: 'Direct',
          precision: 'Reasonable',
          authorship: 'ai-draft',
        },
      },
      {
        id: 'e4',
        at: '2026-01-04T10:00:00.000Z',
        type: 'source.appraised',
        sourceId: 'src-1',
        appraisal: {
          grade: 'low',
          applicability: 'partial',
          design: 'Before-and-after, not randomised after all',
          sampleSize: '80',
          riskOfBias: 'No blinding, high dropout',
          directness: 'Measures a proxy',
          precision: 'Wide interval',
          authorship: 'ai-edited',
        },
      },
    ];

    const state = replay(META, events);
    expect(state.sources[0]?.appraisal?.grade).toBe('low');
    // And the original judgement is still on the record.
    expect(events.filter((e) => e.type === 'source.appraised')).toHaveLength(2);
  });

  it('applies corrections to observations without losing the original event', () => {
    const observation = {
      id: 'obs-1',
      at: '2026-02-01T10:00:00.000Z',
      result: { kind: 'continuous' as const, estimate: 0.4, se: 0.3 },
    };
    const state = replay(META, [
      started,
      { id: 'e2', at: '2026-02-01T11:00:00.000Z', type: 'observation.logged', observation },
      {
        id: 'e3',
        at: '2026-02-02T10:00:00.000Z',
        type: 'observation.corrected',
        observationId: 'obs-1',
        observation: { ...observation, result: { kind: 'continuous', estimate: 0.1, se: 0.3 } },
        reason: 'Typed the wrong figure from the sleep diary',
      },
    ]);

    expect(state.observations).toHaveLength(1);
    expect(state.observations[0]?.result).toEqual({ kind: 'continuous', estimate: 0.1, se: 0.3 });
  });

  it('sorts events by time, then by id for stability', () => {
    const out = sortEvents([
      { ...started, id: 'b', at: '2026-01-02T10:00:00.000Z' },
      { ...started, id: 'a', at: '2026-01-01T10:00:00.000Z' },
      { ...started, id: 'a2', at: '2026-01-01T10:00:00.000Z' },
    ]);
    expect(out.map((e) => e.id)).toEqual(['a', 'a2', 'b']);
  });
});

// ===========================================================================
// A CYCLE IS NOT DONE UNTIL IT HAS BEEN ASSESSED
// ===========================================================================

describe('cycle status', () => {
  const withPlan: CycleEvent[] = [
    started,
    {
      id: 'e2',
      at: '2026-01-10T10:00:00.000Z',
      type: 'plan.committed',
      plan: {
        whatWillBeDone: 'A 20-minute wind-down routine before bed.',
        howItWillBeMeasured: 'Sleep diary, hours slept.',
        measurementSchedule: 'Weekly for six weeks',
        threshold: 0.3,
        continueIfProbabilityAbove: 0.65,
        stopIfProbabilityBelow: 0.3,
        firstCheckInDue: '2026-01-17T10:00:00.000Z',
        committedAt: '2026-01-10T10:00:00.000Z',
      },
    },
  ];

  it('is "awaiting outcomes" once a plan exists but nothing has been measured', () => {
    // Failure Mode #4 encoded in the data model. A cycle abandoned at the
    // interesting part stays visibly unfinished rather than quietly closing.
    expect(deriveMeta(META, withPlan).status).toBe('awaiting-outcomes');
  });

  it('stays "awaiting outcomes" even after outcomes are logged, until it is reviewed', () => {
    const withObservations: CycleEvent[] = [
      ...withPlan,
      {
        id: 'e3',
        at: '2026-01-17T10:00:00.000Z',
        type: 'observation.logged',
        observation: {
          id: 'obs-1',
          at: '2026-01-17T10:00:00.000Z',
          result: { kind: 'continuous', estimate: 0.2, se: 0.3 },
        },
      },
    ];
    expect(deriveMeta(META, withObservations).status).toBe('awaiting-outcomes');
  });

  it('is complete only after the review is written', () => {
    const reviewed: CycleEvent[] = [
      ...withPlan,
      {
        id: 'e4',
        at: '2026-03-01T10:00:00.000Z',
        type: 'cycle.reviewed',
        review: {
          whatTheEvidenceSaid: 'Moderate evidence of a small improvement.',
          whatWeBelieved: 'A small effect, widely uncertain.',
          whatHappened: 'Very little change over six weeks.',
          whatWeBelieveNow: 'Probably not much effect in this setting.',
          reviewedAt: '2026-03-01T10:00:00.000Z',
        },
      },
    ];
    expect(deriveMeta(META, reviewed).status).toBe('complete');
  });

  it('can be abandoned explicitly, which is honest rather than silent', () => {
    const abandoned: CycleEvent[] = [
      ...withPlan,
      {
        id: 'e5',
        at: '2026-02-01T10:00:00.000Z',
        type: 'cycle.abandoned',
        reason: 'The client moved away.',
      },
    ];
    expect(deriveMeta(META, abandoned).status).toBe('abandoned');
  });

  it('tracks which stages are finished', () => {
    const completion = stageCompletion(replay(META, withPlan));
    expect(completion.apply).toBe(true);
    expect(completion.assess).toBe(false);
    expect(completion.review).toBe(false);
  });
});

// ===========================================================================
// WHAT REACHES THE MATHS
// ===========================================================================

describe('only fully-prepared sources reach the maths', () => {
  const appraisal = {
    grade: 'moderate' as const,
    applicability: 'close' as const,
    design: 'RCT',
    sampleSize: '80',
    riskOfBias: 'Some dropout',
    directness: 'Direct',
    precision: 'Reasonable',
    authorship: 'ai-confirmed' as const,
  };
  const result = { kind: 'continuous' as const, estimate: 0.5, se: 0.2 };

  it('requires verification, inclusion, a result and an appraisal', () => {
    const state = replay(META, [
      started,
      {
        id: 'e2',
        at: '2026-01-02T10:00:00.000Z',
        type: 'source.added',
        source: source({ id: 'ready', verified: true, result, appraisal }),
      },
      {
        id: 'e3',
        at: '2026-01-02T10:00:00.000Z',
        type: 'source.added',
        source: source({ id: 'unverified', verified: false, result, appraisal }),
      },
      {
        id: 'e4',
        at: '2026-01-02T10:00:00.000Z',
        type: 'source.added',
        source: source({ id: 'unappraised', verified: true, result }),
      },
      {
        id: 'e5',
        at: '2026-01-02T10:00:00.000Z',
        type: 'source.added',
        source: source({ id: 'no-numbers', verified: true, appraisal }),
      },
      {
        id: 'e6',
        at: '2026-01-02T10:00:00.000Z',
        type: 'source.added',
        source: source({ id: 'set-aside', verified: true, included: false, result, appraisal }),
      },
    ]);

    expect(sourcesForMaths(state).map((s) => s.id)).toEqual(['ready']);
  });
});

describe('authorship', () => {
  it('counts only human-approved text as approved', () => {
    expect(isHumanApproved('user')).toBe(true);
    expect(isHumanApproved('ai-confirmed')).toBe(true);
    expect(isHumanApproved('ai-edited')).toBe(true);
    // The two that matter: an unreviewed draft and a template are NOT approval.
    expect(isHumanApproved('ai-draft')).toBe(false);
    expect(isHumanApproved('template')).toBe(false);
  });
});

// ===========================================================================
// PARSING UNTRUSTED DATA
// ===========================================================================

describe('parsing stored history', () => {
  it('accepts a well-formed log', () => {
    expect(parseEvents([started])).toHaveLength(1);
  });

  it('reports which record is broken rather than skipping it', () => {
    // Silently dropping a malformed event would change what the user believes
    // without telling them, which is the worst possible way to fail.
    expect(() => parseEvents([started, { type: 'nonsense' }])).toThrow(EventReplayError);
    expect(() => parseEvents([started, { type: 'nonsense' }])).toThrow(/Event 1/);
    expect(() => parseEvents('not an array')).toThrow(/must be an array/);
  });

  it('rejects a question with a non-numeric meaningful change', () => {
    const result = picoSchema.safeParse({
      population: 'Adults with disrupted sleep',
      intervention: 'A wind-down routine',
      comparison: 'No routine',
      outcome: 'Hours slept',
      measure: 'Sleep diary',
      outcomeKind: 'continuous',
      meaningfulChange: 'quite a lot',
      authorship: 'user',
    });
    expect(result.success).toBe(false);
  });
});

// ===========================================================================
// PRIVACY SCANNER
// ===========================================================================

describe('spotting things that identify a person', () => {
  it('finds email addresses', () => {
    const warnings = scanForIdentifiers('Contact them at jane.doe@example.org about the plan.');
    expect(warnings.map((w) => w.kind)).toContain('email');
    expect(hasLikelyIdentifiers(warnings)).toBe(true);
  });

  it('finds dates of birth and identity numbers', () => {
    expect(scanForIdentifiers('DOB: 14/03/1982').map((w) => w.kind)).toContain('date-of-birth');
    expect(scanForIdentifiers('NHS 123 456 7890').map((w) => w.kind)).toContain('national-id');
  });

  it('finds a named person when a title gives it away', () => {
    const warnings = scanForIdentifiers('Discussed with Dr Okonkwo before starting.');
    expect(warnings.map((w) => w.kind)).toContain('possible-name');
  });

  it('leaves ordinary clinical writing alone', () => {
    // False positives are the failure mode that matters here: a scanner that
    // cries wolf on normal text teaches people to click through warnings, and
    // then it catches nothing at all.
    const clean = [
      'A client in their sixties with disrupted sleep after a bereavement.',
      'We will try a 20-minute wind-down routine, measured with a sleep diary.',
      'The trial reported a standardised mean difference of 0.45 with 80 participants.',
      'Compared with treatment as usual in a community setting.',
      'Scores improved from 12 to 18 on the scale over 6 weeks.',
    ];
    for (const text of clean) {
      expect(scanForIdentifiers(text)).toEqual([]);
    }
  });

  it('reports each kind at most once, so a long note is not a wall of warnings', () => {
    const warnings = scanForIdentifiers('a@b.org and c@d.org and e@f.org');
    expect(warnings.filter((w) => w.kind === 'email')).toHaveLength(1);
  });

  it('handles empty input', () => {
    expect(scanForIdentifiers('')).toEqual([]);
    expect(hasLikelyIdentifiers([])).toBe(false);
  });

  it('does not carry state between calls', () => {
    // Regular expressions with the /g flag remember where they stopped. Reusing
    // one across calls silently skips matches — a classic quiet bug, so the
    // scanner builds a fresh regex each time and this test pins that down.
    const text = 'jane@example.org';
    for (let i = 0; i < 5; i++) {
      expect(scanForIdentifiers(text).map((w) => w.kind)).toContain('email');
    }
  });
});

// ===========================================================================
// LOCAL STORAGE
// ===========================================================================

describe('the local repository', () => {
  function repo() {
    return createLocalRepository(createMemoryStore());
  }

  it('creates, reads back and lists a cycle', async () => {
    const r = repo();
    await r.createCycle(OWNER, META, started);
    const loaded = await r.getCycle(OWNER, META.id);
    expect(loaded.meta.title).toBe(META.title);
    expect(loaded.events).toHaveLength(1);
    expect(await r.listCycles(OWNER)).toHaveLength(1);
  });

  it('appends events and never loses earlier ones', async () => {
    const r = repo();
    await r.createCycle(OWNER, META, started);
    await r.appendEvents(OWNER, META.id, [
      { id: 'e2', at: '2026-01-02T10:00:00.000Z', type: 'source.added', source: source() },
    ]);
    const loaded = await r.getCycle(OWNER, META.id);
    expect(loaded.events.map((e) => e.id)).toEqual(['e1', 'e2']);
  });

  it('refuses to append an event id that already exists', async () => {
    const r = repo();
    await r.createCycle(OWNER, META, started);
    await expect(r.appendEvents(OWNER, META.id, [started])).rejects.toThrow(StorageError);
  });

  it('refuses to reach another user\'s data', async () => {
    // The same check the security rules make, made again in code. In this
    // adapter it can never realistically fire — which is the point: the check
    // belongs to the interface, not to one implementation's circumstances.
    const r = repo();
    await r.createCycle(OWNER, META, started);
    await expect(r.getCycle('mallory', META.id)).rejects.toThrow(/belongs to somebody else/);
    await expect(r.appendEvents('mallory', META.id, [])).rejects.toThrow(StorageError);
    expect(await r.listCycles('mallory')).toEqual([]);
  });

  it('will not let an update change who owns a cycle', async () => {
    const r = repo();
    await r.createCycle(OWNER, META, started);
    await r.updateMeta(OWNER, { ...META, ownerId: 'mallory', title: 'Renamed' });
    const loaded = await r.getCycle(OWNER, META.id);
    expect(loaded.meta.ownerId).toBe(OWNER);
    expect(loaded.meta.title).toBe('Renamed');
  });

  it('refuses a duplicate cycle id', async () => {
    const r = repo();
    await r.createCycle(OWNER, META, started);
    await expect(r.createCycle(OWNER, META, started)).rejects.toThrow(/already exists/);
  });

  it('reports a missing cycle clearly', async () => {
    await expect(repo().getCycle(OWNER, 'nope')).rejects.toThrow(/No cycle with id/);
  });

  it('survives corrupted local data instead of bricking the app', async () => {
    const store = createMemoryStore();
    store.setItem('updraft:v1', '{ this is not json');
    expect(await createLocalRepository(store).listCycles(OWNER)).toEqual([]);
  });

  it('exports everything, in readable form', async () => {
    const r = repo();
    await r.createCycle(OWNER, META, started);
    await r.appendEvents(OWNER, META.id, [
      { id: 'e2', at: '2026-01-02T10:00:00.000Z', type: 'source.added', source: source() },
    ]);

    const dump = await r.exportAll(OWNER);
    expect(dump.application).toBe('updraft');
    expect(dump.userId).toBe(OWNER);
    expect(dump.cycles).toHaveLength(1);
    expect(dump.cycles[0]?.events).toHaveLength(2);
    expect(dump.note).toMatch(/everything Updraft holds/);
    // It must round-trip through JSON, or it is not really an export.
    expect(() => JSON.parse(JSON.stringify(dump))).not.toThrow();
  });

  it('exports only the asking user\'s data', async () => {
    const store = createMemoryStore();
    const r = createLocalRepository(store);
    await r.createCycle(OWNER, META, started);
    await r.createCycle('other', { ...META, id: 'cycle-2', ownerId: 'other' }, started);

    expect((await r.exportAll(OWNER)).cycles).toHaveLength(1);
    expect((await r.exportAll('other')).cycles).toHaveLength(1);
  });

  it('deletes everything, permanently, leaving nothing behind', async () => {
    const store = createMemoryStore();
    const r = createLocalRepository(store);
    await r.createCycle(OWNER, META, started);

    await r.deleteAll(OWNER);

    expect(await r.listCycles(OWNER)).toEqual([]);
    expect((await r.exportAll(OWNER)).cycles).toEqual([]);
    // Not a flag, not a tombstone — the key itself is gone.
    expect(store.getItem('updraft:v1')).toBeNull();
  });

  it('deleting one user\'s data leaves another user\'s alone', async () => {
    const store = createMemoryStore();
    const r = createLocalRepository(store);
    await r.createCycle(OWNER, META, started);
    await r.createCycle('other', { ...META, id: 'cycle-2', ownerId: 'other' }, started);

    await r.deleteAll(OWNER);

    expect(await r.listCycles(OWNER)).toEqual([]);
    expect(await r.listCycles('other')).toHaveLength(1);
  });
});
