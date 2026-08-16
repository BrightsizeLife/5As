'use client';

/**
 * ASSESS — the stage everybody skips.
 *
 * This is where evidence-based practice usually dies. People ask a good
 * question, find evidence, appraise it, act on it — and then never look. The
 * cycle stays open, nothing is learned, and the next one starts from scratch.
 *
 * Three things here are aimed squarely at that:
 *
 * 1. The check-in is overdue, visibly, in the interface, until it is done.
 * 2. Each check-in shows the belief moving. Watching a curve respond to your
 *    own data is the payoff for collecting it, and it arrives immediately
 *    rather than at the end.
 * 3. A run of three points is required before the app will read a verdict off
 *    anything. Two points make a line, and a line always looks like a trend.
 */

import { useState } from 'react';

import type { Distribution } from '@/engine/types';
import type { UpdatedBelief } from '@/engine/update';
import { observationSe } from '@/engine/update';
import { MINIMUM_OBSERVATIONS_FOR_VERDICT, VERDICT_LABELS } from '@/engine/decision';
import type { DecisionAssessment } from '@/engine/types';
import type { InterventionPlan, ObservationRecord, StudyResult } from '@/domain/schema';
import { daysUntil, formatDate, newId, now } from '@/lib/ids';

import { DistributionChart, sharedDomain } from '../DistributionChart';
import {
  Button,
  Card,
  Empty,
  Explain,
  Field,
  NumberInput,
  Pill,
  SectionHeading,
  Select,
  TextArea,
} from '../ui';

export function AssessStage({
  plan,
  prior,
  updated,
  decision,
  observations,
  outcomeKind,
  onLog,
}: {
  plan: InterventionPlan | null;
  prior: Distribution | null;
  updated: UpdatedBelief | null;
  decision: DecisionAssessment | null;
  observations: readonly ObservationRecord[];
  outcomeKind: 'continuous' | 'proportion';
  onLog: (record: ObservationRecord) => void;
}) {
  if (!plan) {
    return (
      <div>
        <SectionHeading>Assess</SectionHeading>
        <Empty>Commit a plan first — there is nothing to check against yet.</Empty>
      </div>
    );
  }

  const daysLeft = daysUntil(plan.firstCheckInDue);
  const overdue = observations.length === 0 && daysLeft < 0;

  return (
    <div>
      <SectionHeading sub="What actually happened, and what it does to what you believe.">
        Assess
      </SectionHeading>

      {observations.length === 0 && (
        <Card tone={overdue ? 'caution' : 'plain'} className="mb-4">
          <p className="text-[15px] leading-snug text-ink">
            {overdue ? (
              <>
                <span className="font-medium text-caution">
                  Your first check-in was due {Math.abs(daysLeft)} day
                  {Math.abs(daysLeft) === 1 ? '' : 's'} ago.
                </span>{' '}
                This cycle stays unfinished until you log something — which is deliberate. A cycle
                quietly abandoned at this point is the most common way good intentions produce
                nothing.
              </>
            ) : (
              <>
                First check-in due {formatDate(plan.firstCheckInDue)}
                {daysLeft > 0 && ` — ${daysLeft} day${daysLeft === 1 ? '' : 's'} away`}. Measuring{' '}
                {plan.measurementSchedule.toLowerCase()}.
              </>
            )}
          </p>
        </Card>
      )}

      {updated && prior && (
        <Card className="mb-4">
          <DistributionChart
            distribution={updated.posterior}
            previous={prior}
            previousLabel="What you believed before starting"
            label="What you believe now"
            threshold={plan.threshold}
            domain={sharedDomain([prior, updated.posterior])}
          />
          <p className="mt-2 text-[15px] leading-snug text-ink-soft">
            {describeMovement(updated)}
          </p>
        </Card>
      )}

      {decision && (
        <Card
          tone={
            decision.verdict === 'continue'
              ? 'sage'
              : decision.verdict === 'insufficient-evidence'
                ? 'plain'
                : 'caution'
          }
          className="mb-4"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={decision.verdict === 'continue' ? 'sage' : 'caution'}>
              {VERDICT_LABELS[decision.verdict]}
            </Pill>
            <span className="tabular text-[14px] text-ink-soft">
              {observations.length}/{MINIMUM_OBSERVATIONS_FOR_VERDICT} check-ins minimum
            </span>
          </div>
          <p className="mt-2 text-[15px] leading-relaxed text-ink">{decision.rationale}</p>
        </Card>
      )}

      <LogForm outcomeKind={outcomeKind} onLog={onLog} />

      {observations.length > 0 && (
        <div className="mt-5">
          <h3 className="mb-2 font-serif text-[19px] text-ink">Check-ins</h3>
          <div className="space-y-2">
            {observations.map((o, i) => (
              <Card key={o.id}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[14px] text-ink-faint">{formatDate(o.at)}</p>
                    <p className="tabular mt-0.5 text-[17px] text-ink">
                      {o.result.kind === 'continuous'
                        ? `${o.result.estimate >= 0 ? '+' : ''}${o.result.estimate.toFixed(2)} (± ${o.result.se.toFixed(2)})`
                        : `${o.result.successes} of ${o.result.trials}`}
                    </p>
                  </div>
                  {o.adherence && (
                    <Pill tone={o.adherence === 'as-planned' ? 'sage' : 'caution'}>
                      {o.adherence === 'as-planned'
                        ? 'as planned'
                        : o.adherence === 'partly'
                          ? 'partly followed'
                          : 'not really followed'}
                    </Pill>
                  )}
                </div>
                {o.note && <p className="mt-1.5 text-[15px] leading-snug text-ink-soft">{o.note}</p>}
                {updated?.steps[i] && (
                  <p className="mt-1.5 text-[14px] text-ink-faint">
                    {updated.steps[i]!.surprise > 2
                      ? 'More surprising than expected — this one moved things.'
                      : 'Roughly in line with what you already believed.'}
                  </p>
                )}
              </Card>
            ))}
          </div>
        </div>
      )}

      <Explain title="Why does the app refuse to call it before three check-ins?">
        Because two points make a line, and a line always looks like a trend. Reading a verdict off
        one or two measurements would be the app inviting exactly the over-interpretation it exists
        to prevent. It will show you the belief moving from the first entry — that part is real and
        useful — but it will not tell you what your rule says until there is enough to say it
        against.
      </Explain>

      <Explain title="Why does it barely move when my numbers look good?">
        Usually because the sample is small and the spread is wide. Four sessions with a lot of
        variation carries much less information than it feels like — the margin of error on an
        average of four noisy readings is about half the spread of the readings themselves. The
        engine is not being stubborn; it is telling you how much you have actually learned, which
        is often less than the effort suggests.
      </Explain>
    </div>
  );
}

function LogForm({
  outcomeKind,
  onLog,
}: {
  outcomeKind: 'continuous' | 'proportion';
  onLog: (r: ObservationRecord) => void;
}) {
  const [mode, setMode] = useState<'summary' | 'sample'>('summary');
  const [estimate, setEstimate] = useState(0);
  const [se, setSe] = useState(0.3);
  const [sampleSd, setSampleSd] = useState(1);
  const [sampleN, setSampleN] = useState(4);
  const [successes, setSuccesses] = useState(0);
  const [trials, setTrials] = useState(0);
  const [note, setNote] = useState('');
  const [adherence, setAdherence] = useState<ObservationRecord['adherence']>('as-planned');

  const derivedSe = (() => {
    if (mode !== 'sample') return se;
    try {
      return observationSe(sampleSd, Math.round(sampleN));
    } catch {
      return se;
    }
  })();

  const result: StudyResult =
    outcomeKind === 'continuous'
      ? { kind: 'continuous', estimate, se: derivedSe }
      : { kind: 'proportion', successes: Math.round(successes), trials: Math.round(trials) };

  const valid =
    result.kind === 'continuous'
      ? Number.isFinite(result.estimate) && result.se > 0
      : result.trials > 0 && result.successes >= 0 && result.successes <= result.trials;

  return (
    <Card>
      <p className="mb-3 font-medium text-ink">Log a check-in</p>

      {outcomeKind === 'continuous' ? (
        <>
          <Field label="How did you measure this?">
            {(id) => (
              <Select
                id={id}
                value={mode}
                onChange={(e) => setMode(e.target.value as 'summary' | 'sample')}
              >
                <option value="summary">I have a change and a margin of error</option>
                <option value="sample">I have several readings — work it out for me</option>
              </Select>
            )}
          </Field>

          <Field
            label="Change since baseline, in standard deviations"
            hint="Positive is better. If you measured in raw units, divide by the typical spread."
          >
            {(id) => (
              <NumberInput
                id={id}
                step="0.05"
                value={estimate}
                onChange={(e) => setEstimate(Number(e.target.value))}
              />
            )}
          </Field>

          {mode === 'summary' ? (
            <Field label="Margin of error">
              {(id) => (
                <NumberInput
                  id={id}
                  step="0.05"
                  min="0.01"
                  value={se}
                  onChange={(e) => setSe(Number(e.target.value))}
                />
              )}
            </Field>
          ) : (
            <>
              <Field label="How much did the readings vary? (their standard deviation)">
                {(id) => (
                  <NumberInput
                    id={id}
                    step="0.1"
                    min="0.01"
                    value={sampleSd}
                    onChange={(e) => setSampleSd(Number(e.target.value))}
                  />
                )}
              </Field>
              <Field label="How many readings?">
                {(id) => (
                  <NumberInput
                    id={id}
                    step="1"
                    min="2"
                    value={sampleN}
                    onChange={(e) => setSampleN(Number(e.target.value))}
                  />
                )}
              </Field>
              <p className="mb-4 -mt-2 text-[14px] text-ink-soft">
                Margin of error: <span className="tabular">{derivedSe.toFixed(3)}</span>. Notice how
                much a few extra readings would shrink this — it is the spread divided by the
                square root of how many you took.
              </p>
            </>
          )}
        </>
      ) : (
        <>
          <Field label="Good outcomes this period">
            {(id) => (
              <NumberInput
                id={id}
                min="0"
                step="1"
                value={successes}
                onChange={(e) => setSuccesses(Number(e.target.value))}
              />
            )}
          </Field>
          <Field label="Out of how many">
            {(id) => (
              <NumberInput
                id={id}
                min="1"
                step="1"
                value={trials}
                onChange={(e) => setTrials(Number(e.target.value))}
              />
            )}
          </Field>
        </>
      )}

      <Field
        label="Was the plan actually followed?"
        hint="An outcome from something that was never really delivered says nothing about the thing itself. This is what separates 'it did not work' from 'we did not do it'."
      >
        {(id) => (
          <Select
            id={id}
            value={adherence}
            onChange={(e) => setAdherence(e.target.value as ObservationRecord['adherence'])}
          >
            <option value="as-planned">Yes, as planned</option>
            <option value="partly">Partly</option>
            <option value="not-really">Not really</option>
          </Select>
        )}
      </Field>

      <Field label="Anything worth remembering?">
        {(id) => (
          <TextArea
            id={id}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Two bad nights after a hospital appointment; otherwise steady."
          />
        )}
      </Field>

      <Button
        full
        disabled={!valid}
        onClick={() => {
          onLog({
            id: newId('obs'),
            at: now(),
            result,
            note: note.trim() || undefined,
            adherence,
          });
          setNote('');
        }}
      >
        Log this check-in
      </Button>
    </Card>
  );
}

function describeMovement(updated: UpdatedBelief): string {
  const moved = updated.summary.mean - updated.priorSummary.mean;
  const tighter = updated.uncertaintyMultiplier < 1;
  const direction = moved > 0.05 ? 'up' : moved < -0.05 ? 'down' : 'barely at all';

  const width = tighter
    ? `Your range narrowed to ${Math.round(updated.uncertaintyMultiplier * 100)}% of its previous width`
    : 'Your range has not narrowed much yet';

  return (
    `Across ${updated.observationCount} check-in${updated.observationCount === 1 ? '' : 's'}, ` +
    `your belief moved ${direction}. ${width} — more measurements, or less variable ones, ` +
    `would narrow it further.`
  );
}
