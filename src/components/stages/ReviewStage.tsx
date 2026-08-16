'use client';

/**
 * REVIEW — the before-and-after story, and the handoff to the next cycle.
 *
 * Four questions, in order: what the evidence said, what you believed, what
 * happened, what you believe now. Told in that order, a cycle becomes something
 * you can learn from and explain to somebody else. Told in any other order — or
 * not at all — it becomes an anecdote.
 *
 * The app pre-fills each answer from the record so the user is editing a true
 * account rather than reconstructing one from memory. What it fills in is
 * derived from the event log, so it cannot flatter: if the belief went down,
 * the draft says the belief went down.
 */

import { useState } from 'react';

import type { Distribution } from '@/engine/types';
import type { PooledEvidence } from '@/engine/pooling';
import type { UpdatedBelief } from '@/engine/update';
import type { DecisionAssessment } from '@/engine/types';
import { VERDICT_LABELS } from '@/engine/decision';
import type { CycleReview, CommittedPrior } from '@/domain/schema';
import { now } from '@/lib/ids';

import { DistributionChart, sharedDomain } from '../DistributionChart';
import { Button, Card, Empty, Field, Pill, SectionHeading, TextArea } from '../ui';

export function ReviewStage({
  pooled,
  prior,
  committedPrior,
  updated,
  decision,
  existing,
  onSave,
  onStartNext,
}: {
  pooled: PooledEvidence | null;
  prior: Distribution | null;
  committedPrior: CommittedPrior | null;
  updated: UpdatedBelief | null;
  decision: DecisionAssessment | null;
  existing: CycleReview | null;
  onSave: (review: CycleReview) => void;
  onStartNext: () => void;
}) {
  const isProportion = pooled?.belief.scale.kind === 'proportion';
  const fmt = (v: number) => (isProportion ? `${Math.round(v * 100)}%` : v.toFixed(2));

  const [review, setReview] = useState<Omit<CycleReview, 'reviewedAt'>>(
    existing ?? {
      whatTheEvidenceSaid: pooled
        ? `${pooled.includedCount} source${pooled.includedCount === 1 ? '' : 's'} counted, ` +
          `pointing to around ${fmt(pooled.summary.mean)} (range ${fmt(pooled.summary.ci95[0])} to ${fmt(pooled.summary.ci95[1])}). ` +
          pooled.disagreement.explanation
        : '',
      whatWeBelieved: committedPrior
        ? `${committedPrior.adjustment.rationale} That left me expecting around ${fmt(committedPrior.summary.mean)}, ` +
          `realistically between ${fmt(committedPrior.summary.ci95Low)} and ${fmt(committedPrior.summary.ci95High)}.`
        : '',
      whatHappened: updated
        ? `${updated.observationCount} check-in${updated.observationCount === 1 ? '' : 's'} logged. ` +
          `The belief moved from ${fmt(updated.priorSummary.mean)} to ${fmt(updated.summary.mean)}.`
        : '',
      whatWeBelieveNow: updated
        ? `Around ${fmt(updated.summary.mean)}, between ${fmt(updated.summary.ci95[0])} and ${fmt(updated.summary.ci95[1])}.` +
          (decision ? ` ${decision.rationale}` : '')
        : '',
      nextQuestion: '',
    },
  );

  const set = <K extends keyof typeof review>(key: K, value: (typeof review)[K]) =>
    setReview((r) => ({ ...r, [key]: value }));

  if (!updated) {
    return (
      <div>
        <SectionHeading>Review</SectionHeading>
        <Empty>
          Log some outcomes first. A cycle without an Assess entry is not finished — it is
          abandoned, and the app would rather say so than let you close it.
        </Empty>
      </div>
    );
  }

  const ready =
    review.whatTheEvidenceSaid.trim() &&
    review.whatWeBelieved.trim() &&
    review.whatHappened.trim() &&
    review.whatWeBelieveNow.trim();

  return (
    <div>
      <SectionHeading sub="What you thought, what happened, and what you think now.">
        Review
      </SectionHeading>

      <Card className="mb-4">
        <p className="mb-2 text-[13px] font-semibold uppercase tracking-wide text-ink-soft">
          The whole cycle, in one picture
        </p>
        <DistributionChart
          distribution={updated.posterior}
          previous={prior ?? pooled?.belief}
          previousLabel="Before you started"
          label="What you believe now"
          domain={sharedDomain([prior ?? pooled?.belief, updated.posterior])}
        />
        {decision && (
          <div className="mt-2">
            <Pill tone={decision.verdict === 'continue' ? 'sage' : 'caution'}>
              {VERDICT_LABELS[decision.verdict]}
            </Pill>
          </div>
        )}
      </Card>

      <Card>
        <Field label="What did the evidence say?" required>
          {(id) => (
            <TextArea
              id={id}
              value={review.whatTheEvidenceSaid}
              onChange={(e) => set('whatTheEvidenceSaid', e.target.value)}
            />
          )}
        </Field>

        <Field label="What did you believe going in, and why?" required>
          {(id) => (
            <TextArea
              id={id}
              value={review.whatWeBelieved}
              onChange={(e) => set('whatWeBelieved', e.target.value)}
            />
          )}
        </Field>

        <Field label="What actually happened?" required>
          {(id) => (
            <TextArea
              id={id}
              value={review.whatHappened}
              onChange={(e) => set('whatHappened', e.target.value)}
            />
          )}
        </Field>

        <Field label="What do you believe now?" required>
          {(id) => (
            <TextArea
              id={id}
              value={review.whatWeBelieveNow}
              onChange={(e) => set('whatWeBelieveNow', e.target.value)}
            />
          )}
        </Field>

        <Field
          label="What should the next cycle ask?"
          hint="This is what makes it a loop rather than a list."
        >
          {(id) => (
            <TextArea
              id={id}
              value={review.nextQuestion ?? ''}
              onChange={(e) => set('nextQuestion', e.target.value)}
              placeholder="Would it work better with a shorter routine, for people who found 20 minutes too long?"
            />
          )}
        </Field>
      </Card>

      <div className="mt-4 space-y-2">
        <Button full disabled={!ready} onClick={() => onSave({ ...review, reviewedAt: now() })}>
          {existing ? 'Update this review' : 'Complete this cycle'}
        </Button>

        {existing && (
          <Button full variant="secondary" onClick={onStartNext}>
            Start the next cycle from what you now believe
          </Button>
        )}
      </div>

      {existing && (
        <Card className="mt-4" tone="sage">
          <p className="text-[15px] leading-relaxed text-ink">
            Starting the next cycle carries this belief forward as its starting point, widened a
            little because time will have passed and things drift. That carry-forward is the whole
            reason the five A&rsquo;s are drawn as a circle: you do not begin the next question
            from nothing, you begin it from what this one taught you.
          </p>
        </Card>
      )}
    </div>
  );
}
