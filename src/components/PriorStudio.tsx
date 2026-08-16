'use client';

/**
 * ============================================================================
 * THE PRIOR STUDIO
 * ============================================================================
 *
 * The centrepiece. Everywhere else in this app, evidence goes in and a number
 * comes out. Here the user watches it happen.
 *
 * They step through their evidence one source at a time and see the belief
 * move: a good study pulls it a long way and tightens it; a weak one barely
 * disturbs it. Nobody is told that evidence quality controls confidence — they
 * watch it, on their own sources, and can step back and forth to check.
 *
 * WHY THIS IS A STEPPER AND NOT AN ANIMATION
 * ------------------------------------------
 * A smooth auto-playing animation would look better and teach less. Stepping
 * is what makes the claim falsifiable: the user can go back one, read the
 * grade, come forward, and watch that particular study do that particular
 * thing. An animation asks them to take the same claim on trust, prettily.
 *
 * The last two steps are the ones people skip in their heads and must not skip
 * here: widening for disagreement between sources, and widening again for the
 * gap between the studied situations and their own.
 */

import { useMemo, useState } from 'react';

import type { PooledEvidence } from '@/engine/pooling';
import type { Distribution } from '@/engine/types';
import {
  EXPECTATION_OPTIONS,
  EXPECTATION_QUESTION,
  SIMILARITY_OPTIONS,
  SIMILARITY_QUESTION,
  applyContext,
  type ContextAdjustment,
  type Expectation,
  type Similarity,
} from '@/engine/context';
import { MINIMUM_RATIONALE_LENGTH } from '@/engine/context';
import { GRADE_LABELS, APPLICABILITY_LABELS } from '@/engine/quality';

import { DistributionChart, sharedDomain } from './DistributionChart';
import { Button, Card, Explain, Field, Pill, SectionHeading, TextArea } from './ui';

interface Step {
  key: string;
  title: string;
  belief: Distribution;
  previous: Distribution | undefined;
  body: React.ReactNode;
}

export function PriorStudio({
  pooled,
  onCommit,
  committed,
  elicitationQuestions,
}: {
  pooled: PooledEvidence;
  onCommit: (adjustment: ContextAdjustment, belief: Distribution) => void;
  committed?: ContextAdjustment | null;
  elicitationQuestions?: readonly { question: string; why: string }[];
}) {
  const [index, setIndex] = useState(0);
  const [similarity, setSimilarity] = useState<Similarity>(committed?.similarity ?? 'similar');
  const [expectation, setExpectation] = useState<Expectation>(
    committed?.expectation ?? 'as-studied',
  );
  const [rationale, setRationale] = useState(committed?.rationale ?? '');

  const isProportion = pooled.belief.scale.kind === 'proportion';
  const fmt = (v: number) => (isProportion ? `${Math.round(v * 100)}%` : v.toFixed(2));

  // ---- The evidence steps -------------------------------------------------

  const steps = useMemo<Step[]>(() => {
    const list: Step[] = [
      {
        key: 'start',
        title: 'Before any evidence',
        belief: pooled.startingBelief,
        previous: undefined,
        body: (
          <p className="text-[15px] leading-relaxed text-ink-soft">
            This is where you start: centred on no effect, and wide enough to admit that almost
            anything reasonable is possible. It is deliberately not flat — a completely flat
            belief would say a huge effect is exactly as likely as a small one, and that is not
            humility, it is a claim nobody believes.
          </p>
        ),
      },
    ];

    pooled.steps.forEach((step, i) => {
      const tightened = step.sdChange < 0;
      const moved = Math.abs(step.meanShift);
      list.push({
        key: step.id,
        title: `Source ${i + 1} of ${pooled.steps.length}`,
        belief: step.belief,
        previous: i === 0 ? pooled.startingBelief : pooled.steps[i - 1]?.belief,
        body: (
          <div>
            <p className="font-medium text-ink">{step.label}</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <Pill tone={step.weighting.gradeWeight >= 0.6 ? 'sage' : 'caution'}>
                {gradeNameFromWeight(step.weighting.gradeWeight)} certainty
              </Pill>
              <Pill tone={step.weighting.applicabilityWeight >= 0.8 ? 'sage' : 'caution'}>
                {applicabilityNameFromWeight(step.weighting.applicabilityWeight)}
              </Pill>
              <Pill>counts for {Math.round(step.weighting.weight * 100)}%</Pill>
            </div>

            <p className="mt-2 text-[15px] leading-relaxed text-ink-soft">
              {step.weighting.explanation}
            </p>

            <div className="mt-3 grid grid-cols-2 gap-2">
              <Stat
                label="Moved the centre"
                value={`${step.meanShift >= 0 ? '+' : ''}${fmt(step.meanShift)}`}
                emphasis={moved > 0.05}
              />
              <Stat
                label={tightened ? 'Made you surer by' : 'Made you less sure by'}
                value={fmt(Math.abs(step.sdChange))}
                emphasis={Math.abs(step.sdChange) > 0.03}
              />
            </div>

            <p className="mt-2 text-[14px] leading-snug text-ink-faint">
              {describeContribution(step.weighting.weight, moved, Math.abs(step.sdChange))}
            </p>
          </div>
        ),
      });
    });

    // ---- Disagreement -----------------------------------------------------
    if (pooled.disagreement.extraSpread > 0 && pooled.steps.length > 0) {
      list.push({
        key: 'disagreement',
        title: 'Because your sources disagree',
        belief: pooled.belief,
        previous: pooled.beforeDisagreement,
        body: (
          <div>
            <p className="text-[15px] leading-relaxed text-ink">
              {pooled.disagreement.explanation}
            </p>
            {!pooled.disagreement.assumed && (
              <div className="mt-3 grid grid-cols-2 gap-2">
                <Stat
                  label="Disagreement (I²)"
                  value={`${Math.round(pooled.disagreement.iSquared * 100)}%`}
                  emphasis={pooled.disagreement.iSquared > 0.5}
                />
                <Stat
                  label="Extra uncertainty added"
                  value={fmt(pooled.disagreement.extraSpread)}
                  emphasis
                />
              </div>
            )}
            <Explain title="Why disagreement makes you less sure, not more">
              If four studies all found roughly the same thing, their agreement is evidence that
              the effect is stable, and pooling them fairly gives you a tight answer. If they
              found wildly different things, something real is going on — the effect depends on
              the setting, or somebody&rsquo;s methods are off — and the honest response is to
              widen. An engine that just averaged them would hand you a confident number sitting
              in a gap that none of your sources actually support.
            </Explain>
          </div>
        ),
      });
    }

    return list;
  }, [pooled, isProportion]);

  // ---- The context step ---------------------------------------------------

  const contextIndex = steps.length;
  const isContextStep = index >= contextIndex;

  const contextResult = useMemo(() => {
    if (rationale.trim().length < MINIMUM_RATIONALE_LENGTH) return null;
    try {
      return applyContext(pooled.belief, { similarity, expectation, rationale });
    } catch {
      return null;
    }
  }, [pooled.belief, similarity, expectation, rationale]);

  // A live preview even before the rationale is written, so the sliders do
  // something visible while the user is still deciding what to type.
  const previewBelief = useMemo(() => {
    try {
      return applyContext(pooled.belief, {
        similarity,
        expectation,
        rationale: 'preview only — not committed, placeholder rationale',
      }).belief;
    } catch {
      return pooled.belief;
    }
  }, [pooled.belief, similarity, expectation]);

  const current = steps[Math.min(index, steps.length - 1)];

  /**
   * One axis for the whole walkthrough, fitted to the widest belief that will
   * appear. Every frame is drawn on it, so a curve narrowing between steps is
   * a curve that genuinely narrowed — not an artefact of a rescaled axis.
   */
  const domain = useMemo(
    () =>
      sharedDomain([
        pooled.startingBelief,
        ...steps.map((s) => s.belief),
        pooled.belief,
        previewBelief,
        contextResult?.belief,
      ]),
    [pooled, steps, previewBelief, contextResult],
  );

  if (pooled.isEmpty) {
    return (
      <Card tone="caution">
        <p className="text-[15px] leading-relaxed text-ink">
          Nothing is contributing to a belief yet. Sources only count once you have appraised them
          and confirmed you actually read them — until then the Prior Studio has nothing to build
          from.
        </p>
      </Card>
    );
  }

  return (
    <div>
      <SectionHeading sub="Step through your evidence and watch what each source does to what you believe.">
        Prior Studio
      </SectionHeading>

      {/* Progress dots — tappable, so stepping back is one gesture. */}
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        {[...steps, { key: 'context' }].map((s, i) => (
          <button
            key={s.key}
            onClick={() => setIndex(i)}
            aria-label={`Go to step ${i + 1}`}
            aria-current={i === index ? 'step' : undefined}
            className={`h-2.5 rounded-full transition-all ${
              i === index ? 'w-6 bg-sage' : i < index ? 'w-2.5 bg-sage/50' : 'w-2.5 bg-line'
            }`}
          />
        ))}
      </div>

      <Card>
        {isContextStep ? (
          <div>
            <p className="text-[13px] font-semibold uppercase tracking-wide text-ink-soft">
              Last step — your situation
            </p>
            <h3 className="mt-1 font-serif text-[20px] text-ink">
              How much of this transfers to you?
            </h3>

            <div className="mt-3">
              <DistributionChart
                distribution={contextResult?.belief ?? previewBelief}
                previous={pooled.belief}
                previousLabel="From the literature alone"
                label="Your prior"
                domain={domain}
              />
            </div>

            {elicitationQuestions && elicitationQuestions.length > 0 && (
              <div className="mt-3 rounded-xl border border-line bg-cream-deep p-3">
                <p className="text-[13px] font-semibold uppercase tracking-wide text-ink-soft">
                  Worth asking yourself
                </p>
                <ul className="mt-2 space-y-2">
                  {elicitationQuestions.map((q) => (
                    <li key={q.question} className="text-[15px] leading-snug">
                      <span className="text-ink">{q.question}</span>
                      <span className="block text-[14px] text-ink-soft">{q.why}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="mt-4">
              <Field label={SIMILARITY_QUESTION}>
                {(id) => (
                  <div id={id} className="space-y-1.5">
                    {(Object.keys(SIMILARITY_OPTIONS) as Similarity[]).map((key) => (
                      <ChoiceRow
                        key={key}
                        name="similarity"
                        checked={similarity === key}
                        onChange={() => setSimilarity(key)}
                        text={SIMILARITY_OPTIONS[key]}
                      />
                    ))}
                  </div>
                )}
              </Field>

              <Field label={EXPECTATION_QUESTION}>
                {(id) => (
                  <div id={id} className="space-y-1.5">
                    {(Object.keys(EXPECTATION_OPTIONS) as Expectation[]).map((key) => (
                      <ChoiceRow
                        key={key}
                        name="expectation"
                        checked={expectation === key}
                        onChange={() => setExpectation(key)}
                        text={EXPECTATION_OPTIONS[key]}
                      />
                    ))}
                  </div>
                )}
              </Field>

              <Field
                label="Why — in your own words"
                hint="This is what makes the prior yours rather than a number the app produced. You will read it again at the end of the cycle."
                required
              >
                {(id) => (
                  <TextArea
                    id={id}
                    value={rationale}
                    onChange={(e) => setRationale(e.target.value)}
                    placeholder="e.g. My clients are older than the trial samples and I work in a community setting, not a clinic, so I expect less of this to carry over."
                  />
                )}
              </Field>

              {contextResult && (
                <Card tone="sage" className="mb-3">
                  <p className="text-[15px] leading-relaxed text-ink">
                    {contextResult.explanation}
                  </p>
                </Card>
              )}

              <Button
                full
                disabled={!contextResult}
                onClick={() =>
                  contextResult &&
                  onCommit({ similarity, expectation, rationale: rationale.trim() }, contextResult.belief)
                }
              >
                {committed ? 'Update my prior' : 'Commit this as my prior'}
              </Button>
              {!contextResult && (
                <p className="mt-2 text-center text-[14px] text-ink-soft">
                  Write a sentence about why, and you can commit.
                </p>
              )}
            </div>
          </div>
        ) : (
          <div>
            <p className="text-[13px] font-semibold uppercase tracking-wide text-ink-soft">
              {current?.title}
            </p>
            <div className="mt-2">
              <DistributionChart
                distribution={current?.belief ?? pooled.belief}
                previous={current?.previous}
                previousLabel="Previous step"
                label="What you believe now"
                domain={domain}
              />
            </div>
            <div className="mt-3">{current?.body}</div>
          </div>
        )}
      </Card>

      <div className="mt-3 flex gap-2">
        <Button
          variant="secondary"
          onClick={() => setIndex((i) => Math.max(0, i - 1))}
          disabled={index === 0}
        >
          Back
        </Button>
        <Button
          variant="secondary"
          className="flex-1"
          onClick={() => setIndex((i) => Math.min(contextIndex, i + 1))}
          disabled={index >= contextIndex}
        >
          {index === contextIndex - 1 ? 'Now your situation →' : 'Next source →'}
        </Button>
      </div>

      {pooled.excluded.length > 0 && (
        <Card className="mt-3" tone="caution">
          <p className="text-[14px] font-medium text-ink">
            {pooled.excluded.length} source{pooled.excluded.length === 1 ? '' : 's'} not counted
          </p>
          <ul className="mt-1.5 space-y-1">
            {pooled.excluded.map((e) => (
              <li key={e.id} className="text-[14px] leading-snug text-ink-soft">
                <span className="text-ink">{e.label}</span> — {e.explanation}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

function Stat({
  label,
  value,
  emphasis,
}: {
  label: string;
  value: string;
  emphasis?: boolean;
}) {
  return (
    <div className="rounded-xl bg-cream-deep px-3 py-2">
      <p className="text-[12px] uppercase tracking-wide text-ink-faint">{label}</p>
      <p className={`tabular text-[19px] ${emphasis ? 'text-sage-deep' : 'text-ink-soft'}`}>
        {value}
      </p>
    </div>
  );
}

function ChoiceRow({
  name,
  checked,
  onChange,
  text,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  text: string;
}) {
  return (
    <label
      className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 text-[15px] leading-snug transition-colors ${
        checked ? 'border-sage bg-sage-pale text-ink' : 'border-line bg-surface text-ink-soft'
      }`}
    >
      <input
        type="radio"
        name={name}
        checked={checked}
        onChange={onChange}
        className="mt-1 accent-[var(--color-sage)]"
      />
      <span>{text}</span>
    </label>
  );
}

/**
 * The sentence under each source's numbers.
 *
 * This is where the signature idea is said out loud, in the user's own case,
 * at the moment they can check it against the chart above.
 */
function describeContribution(weight: number, moved: number, tightened: number): string {
  if (weight <= 0.15) {
    return 'Barely moved anything — which is the point. Weak or distant evidence should nudge a belief, not decide it.';
  }
  if (weight >= 0.8 && (moved > 0.1 || tightened > 0.05)) {
    return 'A real shift. Strong, directly applicable evidence is allowed to move you, and it did.';
  }
  if (moved < 0.03 && tightened < 0.02) {
    return 'Almost no effect — this one largely agreed with what you already believed, so there was little for it to change.';
  }
  return 'A moderate contribution, in proportion to how much this source can be trusted.';
}

function gradeNameFromWeight(weight: number): string {
  if (weight >= 1) return GRADE_LABELS.high;
  if (weight >= 0.6) return GRADE_LABELS.moderate;
  if (weight >= 0.3) return GRADE_LABELS.low;
  return GRADE_LABELS['very-low'];
}

function applicabilityNameFromWeight(weight: number): string {
  if (weight >= 1) return APPLICABILITY_LABELS.direct;
  if (weight >= 0.8) return APPLICABILITY_LABELS.close;
  if (weight >= 0.5) return APPLICABILITY_LABELS.partial;
  return APPLICABILITY_LABELS.distant;
}
