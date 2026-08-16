'use client';

/**
 * APPLY — writing down what you will do, and what would change your mind.
 *
 * The decision rule is committed here, before any outcome exists, and it lands
 * in an append-only log with a timestamp. That is the whole point of the stage:
 * a threshold set in advance is a commitment, and one set afterwards is a
 * rationalisation, and only the log can tell the two apart later.
 *
 * The screen shows the belief with the threshold marked on it, so the user can
 * see what they are committing to before they commit. If the "worth it" line
 * sits out in the tail of their prior, they are planning a cycle they already
 * expect to fail — better to notice that now.
 */

import { useState } from 'react';

import type { Distribution } from '@/engine/types';
import { probabilityAbove } from '@/engine/grid';
import { SUGGESTED_RULE } from '@/engine/decision';
import type { InterventionPlan, Pico } from '@/domain/schema';
import { daysFromNow, now } from '@/lib/ids';

import { DistributionChart, sharedDomain } from '../DistributionChart';
import { Button, Card, Explain, Field, NumberInput, SectionHeading, TextArea, TextInput } from '../ui';
import { PrivacyWarning } from '../PrivacyWarning';
import { scanForIdentifiers, hasLikelyIdentifiers } from '@/domain/privacy';

export function ApplyStage({
  question,
  prior,
  existing,
  onCommit,
}: {
  question: Pico | null;
  prior: Distribution | null;
  existing: InterventionPlan | null;
  onCommit: (plan: InterventionPlan, isRevision: boolean) => void;
}) {
  const [plan, setPlan] = useState<Omit<InterventionPlan, 'committedAt'>>(
    existing ?? {
      whatWillBeDone: '',
      howItWillBeMeasured: question?.measure ?? '',
      measurementSchedule: 'Weekly for six weeks',
      baselineNote: '',
      threshold: question?.meaningfulChange ?? 0.3,
      continueIfProbabilityAbove: SUGGESTED_RULE.continueIfProbabilityAbove,
      stopIfProbabilityBelow: SUGGESTED_RULE.stopIfProbabilityBelow,
      firstCheckInDue: daysFromNow(7),
    },
  );
  const [revisionReason, setRevisionReason] = useState('');

  const set = <K extends keyof typeof plan>(key: K, value: (typeof plan)[K]) =>
    setPlan((p) => ({ ...p, [key]: value }));

  const isProportion = prior?.scale.kind === 'proportion';
  const fmt = (v: number) => (isProportion ? `${Math.round(v * 100)}%` : v.toFixed(2));

  const chanceNow = prior ? probabilityAbove(prior, plan.threshold) : null;

  const ruleCoherent = plan.stopIfProbabilityBelow < plan.continueIfProbabilityAbove;
  const ready =
    plan.whatWillBeDone.trim() &&
    plan.howItWillBeMeasured.trim() &&
    plan.measurementSchedule.trim() &&
    ruleCoherent &&
    (!existing || revisionReason.trim().length > 5);

  const warnings = scanForIdentifiers(
    [plan.whatWillBeDone, plan.baselineNote ?? ''].join(' '),
  );

  return (
    <div>
      <SectionHeading sub="Decide what you will do, how you will know, and what would change your mind — in that order, before anything happens.">
        Apply
      </SectionHeading>

      {prior && (
        <Card className="mb-4">
          <DistributionChart
            distribution={prior}
            label="What you believe going in"
            threshold={plan.threshold}
            thresholdLabel="worth it"
            domain={sharedDomain([prior])}
          />
          {chanceNow !== null && (
            <p className="mt-2 text-[15px] leading-snug text-ink-soft">
              Right now, before doing anything, you think there is a{' '}
              <span className="tabular font-medium text-ink">
                {Math.round(chanceNow * 100)}% chance
              </span>{' '}
              this clears the {fmt(plan.threshold)} you called worthwhile.
              {chanceNow < 0.2 && (
                <span className="text-caution">
                  {' '}
                  That is low. Worth asking whether this is the right intervention, or whether the
                  bar is set too high, before you spend six weeks finding out.
                </span>
              )}
            </p>
          )}
        </Card>
      )}

      <Card>
        <Field label="What exactly will be done?" hint="Specific enough that somebody else could do it." required>
          {(id) => (
            <TextArea
              id={id}
              value={plan.whatWillBeDone}
              onChange={(e) => set('whatWillBeDone', e.target.value)}
              placeholder="A 20-minute wind-down routine before bed: no screens, dim light, same sequence each night."
            />
          )}
        </Field>

        <Field label="How will you measure the outcome?" required>
          {(id) => (
            <TextInput
              id={id}
              value={plan.howItWillBeMeasured}
              onChange={(e) => set('howItWillBeMeasured', e.target.value)}
              placeholder="Sleep diary, hours per night"
            />
          )}
        </Field>

        <Field
          label="How often?"
          hint="Vagueness here is the single most common reason the Assess stage never happens."
          required
        >
          {(id) => (
            <TextInput
              id={id}
              value={plan.measurementSchedule}
              onChange={(e) => set('measurementSchedule', e.target.value)}
              placeholder="Weekly for six weeks"
            />
          )}
        </Field>

        <Field
          label="Baseline — what is it like now?"
          hint="Measure before you start. Without a before, an after means nothing."
        >
          {(id) => (
            <TextArea
              id={id}
              value={plan.baselineNote ?? ''}
              onChange={(e) => set('baselineNote', e.target.value)}
              placeholder="Two weeks of diary before starting: averaging 4.5 hours, very variable."
            />
          )}
        </Field>

        <Field label="First check-in due">
          {(id) => (
            <TextInput
              id={id}
              type="date"
              value={plan.firstCheckInDue.slice(0, 10)}
              onChange={(e) =>
                set('firstCheckInDue', new Date(e.target.value).toISOString())
              }
            />
          )}
        </Field>
      </Card>

      <Card className="mt-4" tone="sage">
        <p className="font-medium text-ink">Your decision rule</p>
        <p className="mt-1 mb-3 text-[15px] leading-snug text-ink-soft">
          Three numbers, committed now. When the results come in, the app will compare them
          against these and tell you what your own rule says.
        </p>

        <Field label="What counts as worthwhile?">
          {(id) => (
            <NumberInput
              id={id}
              step="0.05"
              value={plan.threshold}
              onChange={(e) => set('threshold', Number(e.target.value))}
            />
          )}
        </Field>

        <Field label="Keep going if you are at least this sure (%)">
          {(id) => (
            <NumberInput
              id={id}
              min="1"
              max="99"
              value={Math.round(plan.continueIfProbabilityAbove * 100)}
              onChange={(e) =>
                set('continueIfProbabilityAbove', Number(e.target.value) / 100)
              }
            />
          )}
        </Field>

        <Field label="Stop if you are less sure than this (%)">
          {(id) => (
            <NumberInput
              id={id}
              min="1"
              max="99"
              value={Math.round(plan.stopIfProbabilityBelow * 100)}
              onChange={(e) => set('stopIfProbabilityBelow', Number(e.target.value) / 100)}
            />
          )}
        </Field>

        {!ruleCoherent && (
          <p className="text-[14px] text-danger">
            The stop threshold has to be below the continue threshold, or there is no middle
            ground where you would adapt rather than commit or quit.
          </p>
        )}

        <p className="mt-2 text-[15px] leading-snug text-ink">
          In between the two, your rule says: change something. Most real cycles end there, and a
          rule with no middle option pretends a decision like this is binary.
        </p>
      </Card>

      <Explain title="Why the app makes me do this first">
        In six weeks you will have results, and results are persuasive. A bar set afterwards lands
        just below whatever happened — not through dishonesty, but because it is genuinely hard to
        look at a number you worked for and judge it against a standard you have not yet written
        down. These three numbers go into a log that cannot be edited. If you change them later,
        that shows as a change, with your reason next to it. That is the difference between
        learning something and telling yourself a story.
      </Explain>

      {hasLikelyIdentifiers(warnings) && <PrivacyWarning warnings={warnings} />}

      {existing && (
        <Card className="mt-4" tone="caution">
          <Field
            label="You are changing a plan you already committed to"
            hint="The original stays in the record. Say why this changed."
            required
          >
            {(id) => (
              <TextArea
                id={id}
                value={revisionReason}
                onChange={(e) => setRevisionReason(e.target.value)}
                placeholder="The client could not manage 20 minutes, so we shortened it to 10."
              />
            )}
          </Field>
        </Card>
      )}

      <Button
        full
        className="mt-4"
        disabled={!ready}
        onClick={() => onCommit({ ...plan, committedAt: now() }, Boolean(existing))}
      >
        {existing ? 'Commit the revised plan' : 'Commit this plan'}
      </Button>
    </div>
  );
}
