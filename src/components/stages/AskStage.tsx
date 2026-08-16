'use client';

/**
 * ASK — turning a fuzzy goal into a question that can be answered.
 *
 * The whole cycle rests on this stage, and the field that does most of the work
 * is the one people want to skip: Comparison. "Does mindfulness help?" cannot be
 * searched for or answered. "For these people, does mindfulness rather than the
 * waiting list change this measurable thing?" can.
 *
 * The assistant drafts; every field is editable; nothing is saved until the
 * user confirms the whole question.
 */

import { useState } from 'react';

import type { Pico } from '@/domain/schema';
import { scanForIdentifiers, hasLikelyIdentifiers, PRIVACY_GUIDANCE } from '@/domain/privacy';
import type { AssistResult, PicoDraft } from '@/ai/types';

import {
  AssistBanner,
  Button,
  Card,
  Explain,
  Field,
  SectionHeading,
  Select,
  TextArea,
  TextInput,
} from '../ui';
import { PrivacyWarning } from '../PrivacyWarning';

export function AskStage({
  existing,
  onSave,
}: {
  existing: Pico | null;
  onSave: (question: Pico) => void;
}) {
  const [goal, setGoal] = useState('');
  const [draft, setDraft] = useState<AssistResult<PicoDraft> | null>(null);
  const [busy, setBusy] = useState(false);

  const [fields, setFields] = useState<Pico>(
    existing ?? {
      population: '',
      intervention: '',
      comparison: 'What we do now',
      outcome: '',
      measure: '',
      outcomeKind: 'continuous',
      meaningfulChange: 0.3,
      authorship: 'user',
    },
  );

  const set = <K extends keyof Pico>(key: K, value: Pico[K]) =>
    setFields((f) => ({ ...f, [key]: value }));

  async function askAssistant() {
    setBusy(true);
    try {
      const response = await fetch('/api/assist', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ task: 'question', goal }),
      });
      const result = (await response.json()) as AssistResult<PicoDraft>;
      setDraft(result);
      setFields((f) => ({
        ...f,
        population: result.value.population || f.population,
        intervention: result.value.intervention || f.intervention,
        comparison: result.value.comparison || f.comparison,
        outcome: result.value.outcome || f.outcome,
        measure: result.value.measure || f.measure,
        outcomeKind: result.value.outcomeKind,
        // Marked as a draft, not as the user's own words. It becomes
        // 'ai-edited' the moment they change anything, and only becomes
        // confirmed when they save.
        authorship: 'ai-draft',
        reasoning: result.value.reasoning,
      }));
    } catch {
      setDraft(null);
    } finally {
      setBusy(false);
    }
  }

  const freeText = [fields.population, fields.intervention, fields.outcome, fields.measure].join(' ');
  const warnings = scanForIdentifiers(freeText);

  const ready =
    fields.population.trim() &&
    fields.intervention.trim() &&
    fields.comparison.trim() &&
    fields.outcome.trim() &&
    fields.measure.trim();

  const isProportion = fields.outcomeKind === 'proportion';

  return (
    <div>
      <SectionHeading sub="A question you can actually answer names who, what, compared with what, and how you would know.">
        Ask
      </SectionHeading>

      <Card className="mb-4">
        <Field
          label="What are you trying to do?"
          hint="Write it however it sits in your head. The point of this stage is to sharpen it."
        >
          {(id) => (
            <TextArea
              id={id}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="e.g. I want to help a client who's been sleeping badly since their partner died"
            />
          )}
        </Field>
        <Button onClick={askAssistant} disabled={busy || goal.trim().length < 10} full>
          {busy ? 'Thinking…' : 'Help me structure this'}
        </Button>
        <p className="mt-2 text-center text-[14px] text-ink-soft">
          Or just fill the fields in yourself below — the assistant is optional at every step.
        </p>
      </Card>

      {draft && (
        <AssistBanner
          source={draft.source}
          notice={draft.notice}
          reasoning={draft.value.reasoning}
        />
      )}

      {draft && draft.value.gaps.length > 0 && (
        <Card tone="caution" className="mb-4">
          <p className="text-[14px] font-medium text-ink">Still to decide</p>
          <ul className="mt-1.5 list-disc space-y-1 pl-4">
            {draft.value.gaps.map((gap) => (
              <li key={gap} className="text-[15px] leading-snug text-ink-soft">
                {gap}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <Field
          label="Population — who exactly?"
          hint="Be specific. Age, situation, what they already get. Vagueness here makes every later step harder."
          required
        >
          {(id) => (
            <TextArea
              id={id}
              value={fields.population}
              onChange={(e) => set('population', e.target.value)}
              placeholder="Adults over 60 with disrupted sleep following a bereavement"
            />
          )}
        </Field>

        <Field label="Intervention — what change are you considering?" required>
          {(id) => (
            <TextArea
              id={id}
              value={fields.intervention}
              onChange={(e) => set('intervention', e.target.value)}
              placeholder="A structured 20-minute wind-down routine before bed"
            />
          )}
        </Field>

        <Field
          label="Comparison — compared with what?"
          hint="The field everyone skips, and the one that most often reveals a question is not yet answerable. Better than what?"
          required
        >
          {(id) => (
            <TextInput
              id={id}
              value={fields.comparison}
              onChange={(e) => set('comparison', e.target.value)}
              placeholder="What we do now"
            />
          )}
        </Field>

        <Field label="Outcome — what would change if it worked?" required>
          {(id) => (
            <TextInput
              id={id}
              value={fields.outcome}
              onChange={(e) => set('outcome', e.target.value)}
              placeholder="Hours slept per night"
            />
          )}
        </Field>

        <Field
          label="Measure — how would you actually measure it?"
          hint="If you cannot answer this now, you will not be able to answer it in six weeks either."
          required
        >
          {(id) => (
            <TextInput
              id={id}
              value={fields.measure}
              onChange={(e) => set('measure', e.target.value)}
              placeholder="Sleep diary, hours per night, averaged weekly"
            />
          )}
        </Field>

        <Field label="What kind of outcome is it?">
          {(id) => (
            <Select
              id={id}
              value={fields.outcomeKind}
              onChange={(e) =>
                set('outcomeKind', e.target.value as Pico['outcomeKind'])
              }
            >
              <option value="continuous">
                A quantity that moves up or down (hours, a score, minutes)
              </option>
              <option value="proportion">
                A yes/no event that either happens or does not (attended, completed)
              </option>
            </Select>
          )}
        </Field>

        <Field
          label={
            isProportion
              ? 'What chance of the good outcome would make this worth doing?'
              : 'How big a change would be worth having?'
          }
          hint={
            isProportion
              ? 'Set this now, before any data exists. Deciding afterwards is how "it did fine" happens.'
              : 'In standard deviations. 0.2 is small but real, 0.5 moderate, 0.8 large. Set it now — deciding what counts as success after seeing the results is how everything counts as success.'
          }
          required
        >
          {(id) => (
            <TextInput
              id={id}
              type="number"
              step="0.05"
              inputMode="decimal"
              className="tabular"
              value={fields.meaningfulChange}
              onChange={(e) => set('meaningfulChange', Number(e.target.value))}
            />
          )}
        </Field>

        <Explain title="Why commit to this number now?">
          Because in six weeks you will have results, and results are persuasive. If the bar for
          &ldquo;worth it&rdquo; is set afterwards, it will land just below whatever happened —
          not through dishonesty, but through the ordinary human ability to find the reading that
          agrees with the effort already spent. Writing it down first is the entire defence, and
          it is why clinical trials have to register their outcomes before they start.
        </Explain>
      </Card>

      {hasLikelyIdentifiers(warnings) && <PrivacyWarning warnings={warnings} />}

      <div className="mt-4">
        <Button
          full
          disabled={!ready}
          onClick={() =>
            onSave({
              ...fields,
              authorship:
                draft && fields.authorship === 'ai-draft' ? 'ai-confirmed' : draft ? 'ai-edited' : 'user',
            })
          }
        >
          Save this question
        </Button>
        {!ready && (
          <p className="mt-2 text-center text-[14px] text-ink-soft">
            {PRIVACY_GUIDANCE.headline} Fill in every field to continue.
          </p>
        )}
      </div>
    </div>
  );
}
