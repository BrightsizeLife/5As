'use client';

/**
 * ACQUIRE + APPRAISE — one workflow, because that is how it is actually done.
 *
 * You find something, you read it, you decide what it is worth, you write down
 * the numbers. Splitting that across two screens would mean paging back and
 * forth with the paper open.
 *
 * Three rules are enforced here, and they are the ones that keep the evidence
 * table honest:
 *
 * 1. Every source needs provenance — a citation, and how it was found. A source
 *    with no trail is a rumour.
 * 2. The numbers are typed by the user. The assistant grades quality; it never
 *    supplies an effect estimate. There is no field in its response for one.
 * 3. Nothing counts until it is verified, one source at a time. There is no
 *    "confirm all". See the note on ConfirmRow in ui.tsx for why that absence
 *    is deliberate.
 */

import { useState } from 'react';

import type { AppraisalDraft, AssistResult, SearchDraft } from '@/ai/types';
import type {
  Appraisal,
  EvidenceSource,
  Pico,
  SearchStrategy,
  StudyResult,
} from '@/domain/schema';
import { seFromConfidenceInterval } from '@/engine/pooling';
import { APPLICABILITY_DESCRIPTIONS, DESIGN_LABELS, GRADE_DESCRIPTIONS, GRADE_LABELS } from '@/engine/quality';
import type { StudyDesign } from '@/engine/quality';
import { QUALITY_GRADES, APPLICABILITY_LEVELS } from '@/engine/types';
import { newId, now } from '@/lib/ids';

import {
  AssistBanner,
  Button,
  Card,
  ConfirmRow,
  Empty,
  Explain,
  Field,
  NumberInput,
  Pill,
  SectionHeading,
  Select,
  TextArea,
  TextInput,
} from '../ui';

export function EvidenceStage({
  question,
  sources,
  strategy,
  onSaveStrategy,
  onAddSource,
  onAppraise,
  onVerify,
  onInclude,
  onRemove,
}: {
  question: Pico | null;
  sources: readonly EvidenceSource[];
  strategy: SearchStrategy | null;
  onSaveStrategy: (s: SearchStrategy) => void;
  onAddSource: (s: EvidenceSource) => void;
  onAppraise: (sourceId: string, appraisal: Appraisal, result?: StudyResult) => void;
  onVerify: (sourceId: string, verified: boolean) => void;
  onInclude: (sourceId: string, included: boolean) => void;
  onRemove: (sourceId: string) => void;
}) {
  const [adding, setAdding] = useState(false);

  /**
   * One source open at a time.
   *
   * Each card carries a full appraisal form — a design select, three
   * checkboxes, two grades, and the number fields. Left all expanded, a table
   * of ten sources is several thousand pixels of near-identical controls on a
   * phone, and it stops being obvious which set of fields belongs to which
   * paper. Appraising is a one-source-at-a-time activity anyway: you have the
   * paper open, you answer for that paper, you move on.
   */
  const [openId, setOpenId] = useState<string | null>(
    sources.find((s) => !s.appraisal)?.id ?? null,
  );

  return (
    <div>
      <SectionHeading sub="Gather what is out there, then decide honestly how much each piece is worth.">
        Acquire &amp; Appraise
      </SectionHeading>

      <SearchStrategyPanel question={question} strategy={strategy} onSave={onSaveStrategy} />

      <div className="mt-5 mb-3 flex items-center justify-between">
        <h3 className="font-serif text-[19px] text-ink">
          Your sources {sources.length > 0 && <span className="text-ink-faint">({sources.length})</span>}
        </h3>
        <Button variant="secondary" onClick={() => setAdding((a) => !a)} className="!py-1.5 !text-sm">
          {adding ? 'Cancel' : '+ Add a source'}
        </Button>
      </div>

      {adding && (
        <AddSourceForm
          onAdd={(s) => {
            onAddSource(s);
            setAdding(false);
            setOpenId(s.id);
          }}
        />
      )}

      {sources.length === 0 && !adding && (
        <Empty>
          Nothing here yet. Add what you have found — an abstract pasted in is enough to start.
        </Empty>
      )}

      <div className="space-y-3">
        {sources.map((source) => (
          <SourceCard
            key={source.id}
            source={source}
            question={question}
            open={openId === source.id}
            onToggle={() => setOpenId((id) => (id === source.id ? null : source.id))}
            onAppraise={(id, appraisal, result) => {
              onAppraise(id, appraisal, result);
              // Collapse once saved: the appraisal is done, and leaving it open
              // just buries the next source further down the page.
              setOpenId(null);
            }}
            onVerify={onVerify}
            onInclude={onInclude}
            onRemove={onRemove}
          />
        ))}
      </div>

      {sources.length > 0 && (
        <Explain title="Why does nothing count until I tick the box?">
          Because the alternative is a system where a plausible-looking record can affect what you
          believe without a human ever having checked it. The tick is you saying: I read this, and
          it says what this record claims. Until then the source sits in the table, visible, and
          contributes exactly nothing to the maths. It is the same reason the assistant is not
          allowed to type the numbers.
        </Explain>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Search strategy
// ---------------------------------------------------------------------------

function SearchStrategyPanel({
  question,
  strategy,
  onSave,
}: {
  question: Pico | null;
  strategy: SearchStrategy | null;
  onSave: (s: SearchStrategy) => void;
}) {
  const [draft, setDraft] = useState<AssistResult<SearchDraft> | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(!strategy);

  async function generate() {
    if (!question) return;
    setBusy(true);
    try {
      const response = await fetch('/api/assist', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          task: 'search',
          question: {
            population: question.population,
            intervention: question.intervention,
            comparison: question.comparison,
            outcome: question.outcome,
            measure: question.measure,
          },
        }),
      });
      setDraft((await response.json()) as AssistResult<SearchDraft>);
    } catch {
      setDraft(null);
    } finally {
      setBusy(false);
    }
  }

  const shown = draft?.value ?? strategy;

  return (
    <Card>
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between text-left"
      >
        <span className="font-medium text-ink">Search strategy</span>
        <span className="text-ink-faint">{open ? '−' : '+'}</span>
      </button>

      {open && (
        <div className="mt-3">
          {!question && (
            <p className="text-[15px] text-ink-soft">
              Write your question first — a search strategy is built out of it.
            </p>
          )}

          {question && (
            <>
              <Button onClick={generate} disabled={busy} variant="secondary" full>
                {busy ? 'Working…' : shown ? 'Suggest again' : 'Suggest a search strategy'}
              </Button>

              {draft && (
                <div className="mt-3">
                  <AssistBanner
                    source={draft.source}
                    notice={draft.notice}
                    reasoning={draft.value.reasoning}
                  />
                </div>
              )}

              {shown && (
                <div className="mt-3 space-y-3">
                  <TermList title="Search terms" items={shown.terms} />
                  <TermList title="Where to look" items={shown.sources} />
                  <TermList title="Include if" items={shown.inclusionCriteria} />
                  <TermList title="Exclude if" items={shown.exclusionCriteria} />

                  {draft && (
                    <Button
                      full
                      onClick={() => {
                        onSave({
                          ...draft.value,
                          authorship: draft.source === 'assistant' ? 'ai-confirmed' : 'template',
                        });
                        setDraft(null);
                      }}
                    >
                      Save this strategy
                    </Button>
                  )}
                </div>
              )}

              <p className="mt-3 text-[14px] leading-snug text-ink-soft">
                Keeping a record of how you searched is what makes it repeatable — by you in six
                months, or by anyone who asks how you reached this.
              </p>
            </>
          )}
        </div>
      )}
    </Card>
  );
}

function TermList({ title, items }: { title: string; items: readonly string[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <p className="text-[13px] font-semibold uppercase tracking-wide text-ink-faint">{title}</p>
      <ul className="mt-1 space-y-0.5">
        {items.map((item) => (
          <li key={item} className="text-[15px] leading-snug text-ink-soft">
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Adding a source
// ---------------------------------------------------------------------------

function AddSourceForm({ onAdd }: { onAdd: (s: EvidenceSource) => void }) {
  const [label, setLabel] = useState('');
  const [citation, setCitation] = useState('');
  const [url, setUrl] = useState('');
  const [foundVia, setFoundVia] = useState('');
  const [extract, setExtract] = useState('');

  const ready = label.trim() && citation.trim() && foundVia.trim() && extract.trim().length > 20;

  return (
    <Card className="mb-3">
      <Field label="A short name for this source" required>
        {(id) => (
          <TextInput
            id={id}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Wind-down routine trial, 2024"
          />
        )}
      </Field>

      <Field label="Citation" hint="Enough that you or anyone else could find it again." required>
        {(id) => (
          <TextArea
            id={id}
            value={citation}
            onChange={(e) => setCitation(e.target.value)}
            placeholder="Author et al. (2024). Title. Journal, 12(3), 45–60."
          />
        )}
      </Field>

      <Field label="Link (optional)">
        {(id) => (
          <TextInput
            id={id}
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://…"
          />
        )}
      </Field>

      <Field
        label="How did you find it?"
        hint="Which search, which database, or who sent it to you. This is what turns a search into a repeatable one."
        required
      >
        {(id) => (
          <TextInput
            id={id}
            value={foundVia}
            onChange={(e) => setFoundVia(e.target.value)}
            placeholder='PubMed, searched "wind-down routine sleep older adults"'
          />
        )}
      </Field>

      <Field
        label="Paste the abstract or the relevant section"
        hint="This is the only text the assistant is allowed to work from, and every claim it makes has to be quotable from it."
        required
      >
        {(id) => (
          <TextArea
            id={id}
            value={extract}
            onChange={(e) => setExtract(e.target.value)}
            className="min-h-[160px]"
            placeholder="Paste the abstract, methods and results here…"
          />
        )}
      </Field>

      <Button
        full
        disabled={!ready}
        onClick={() =>
          onAdd({
            id: newId('src'),
            label: label.trim(),
            provenance: {
              citation: citation.trim(),
              url: url.trim(),
              accessedAt: now(),
              foundVia: foundVia.trim(),
            },
            extract: extract.trim(),
            verified: false,
            included: true,
            addedAt: now(),
          })
        }
      >
        Add to the evidence table
      </Button>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// One source
// ---------------------------------------------------------------------------

function SourceCard({
  source,
  question,
  open,
  onToggle,
  onAppraise,
  onVerify,
  onInclude,
  onRemove,
}: {
  source: EvidenceSource;
  question: Pico | null;
  open: boolean;
  onToggle: () => void;
  onAppraise: (id: string, a: Appraisal, r?: StudyResult) => void;
  onVerify: (id: string, verified: boolean) => void;
  onInclude: (id: string, included: boolean) => void;
  onRemove: (id: string) => void;
}) {
  const counts = source.verified && source.included && source.result && source.appraisal;

  return (
    <Card className={counts ? 'border-sage/40' : undefined}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-medium text-ink">{source.label}</p>
          <p className="mt-0.5 truncate text-[13px] text-ink-faint">{source.provenance.citation}</p>
        </div>
        <button
          onClick={onToggle}
          aria-expanded={open}
          aria-label={`${open ? 'Collapse' : 'Expand'} ${source.label}`}
          className="shrink-0 text-ink-faint"
        >
          {open ? '−' : '+'}
        </button>
      </div>

      <div className="mt-2 flex flex-wrap gap-1.5">
        {source.appraisal ? (
          <Pill tone={source.appraisal.grade === 'high' ? 'sage' : 'caution'}>
            {GRADE_LABELS[source.appraisal.grade]} certainty
          </Pill>
        ) : (
          <Pill tone="caution">Not appraised</Pill>
        )}
        {source.result ? <Pill>Numbers entered</Pill> : <Pill tone="caution">No numbers</Pill>}
        {counts ? (
          <Pill tone="sage">Counting</Pill>
        ) : (
          <Pill tone="danger">Not counting</Pill>
        )}
      </div>

      {open && (
        <div className="mt-4 border-t border-line pt-4">
          <AppraisalPanel source={source} question={question} onAppraise={onAppraise} />

          <div className="mt-4 border-t border-line pt-3">
            <ConfirmRow
              confirmed={source.verified}
              label="I read this source and this record is accurate"
              onConfirm={() => onVerify(source.id, true)}
              onEdit={() => onVerify(source.id, false)}
            />
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                variant="quiet"
                onClick={() => onInclude(source.id, !source.included)}
                className="!text-sm"
              >
                {source.included ? 'Set aside (keep, stop counting)' : 'Put back in'}
              </Button>
              <Button variant="quiet" onClick={() => onRemove(source.id)} className="!text-sm">
                Remove
              </Button>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Appraisal
// ---------------------------------------------------------------------------

const DESIGNS = Object.keys(DESIGN_LABELS) as StudyDesign[];

function AppraisalPanel({
  source,
  question,
  onAppraise,
}: {
  source: EvidenceSource;
  question: Pico | null;
  onAppraise: (id: string, a: Appraisal, r?: StudyResult) => void;
}) {
  const [draft, setDraft] = useState<AssistResult<AppraisalDraft> | null>(null);
  const [busy, setBusy] = useState(false);

  const [design, setDesign] = useState<StudyDesign>('randomised-trial');
  const [smallSample, setSmallSample] = useState(false);
  const [bias, setBias] = useState(false);
  const [indirect, setIndirect] = useState(false);

  const [appraisal, setAppraisal] = useState<Appraisal>(
    source.appraisal ?? {
      grade: 'low',
      applicability: 'partial',
      design: '',
      sampleSize: '',
      riskOfBias: '',
      directness: '',
      precision: '',
      authorship: 'user',
    },
  );

  const isProportion = question?.outcomeKind === 'proportion';
  const [result, setResult] = useState<StudyResult>(
    source.result ??
      (isProportion
        ? { kind: 'proportion', successes: 0, trials: 0 }
        : { kind: 'continuous', estimate: 0, se: 0.25 }),
  );
  const [ciLow, setCiLow] = useState('');
  const [ciHigh, setCiHigh] = useState('');

  async function askAssistant() {
    setBusy(true);
    try {
      const response = await fetch('/api/assist', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          task: 'appraisal',
          sourceText: source.extract,
          question: question
            ? {
                population: question.population,
                intervention: question.intervention,
                comparison: question.comparison,
                outcome: question.outcome,
                measure: question.measure,
              }
            : undefined,
          manualDefaults: {
            design,
            sampleSizeNote: appraisal.sampleSize || 'not stated',
            smallSample,
            seriousBiasRisk: bias,
            indirect,
            applicability: appraisal.applicability,
          },
        }),
      });
      const value = (await response.json()) as AssistResult<AppraisalDraft>;
      setDraft(value);
      setAppraisal({
        grade: value.value.grade,
        applicability: value.value.applicability,
        design: value.value.design,
        sampleSize: value.value.sampleSize,
        riskOfBias: value.value.riskOfBias,
        directness: value.value.directness,
        precision: value.value.precision,
        authorship: 'ai-draft',
        reasoning: value.value.reasoning,
      });
    } catch {
      setDraft(null);
    } finally {
      setBusy(false);
    }
  }

  function applyCi() {
    const lo = Number(ciLow);
    const hi = Number(ciHigh);
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return;
    try {
      setResult({ kind: 'continuous', estimate: (lo + hi) / 2, se: seFromConfidenceInterval(lo, hi) });
    } catch {
      /* an invalid interval simply does not apply */
    }
  }

  const resultValid =
    result.kind === 'continuous'
      ? Number.isFinite(result.estimate) && result.se > 0
      : result.trials > 0 && result.successes >= 0 && result.successes <= result.trials;

  return (
    <div>
      <Button onClick={askAssistant} disabled={busy} variant="secondary" full>
        {busy ? 'Reading…' : draft ? 'Draft again' : 'Draft an appraisal from the pasted text'}
      </Button>

      {draft && (
        <div className="mt-3">
          <AssistBanner
            source={draft.source}
            notice={draft.notice}
            reasoning={draft.value.reasoning}
            warning={
              draft.grounding && draft.grounding.fabricated.length > 0 ? (
                <div className="mt-2 border-t border-danger/30 pt-2">
                  <p className="text-[14px] font-medium text-danger">
                    Could not find this wording in your pasted text:
                  </p>
                  <ul className="mt-1 space-y-1">
                    {draft.grounding.fabricated.map((f) => (
                      <li key={f.quote} className="text-[14px] leading-snug text-ink-soft">
                        &ldquo;{f.quote}&rdquo; — <span className="text-ink">{f.claim}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : undefined
            }
          />

          {draft.grounding && draft.grounding.checks.length > 0 && (
            <Explain title={`Where each claim came from (${draft.grounding.checks.length})`}>
              <ul className="space-y-2">
                {draft.grounding.checks.map((c) => (
                  <li key={c.claim}>
                    <span
                      className={c.status === 'grounded' ? 'text-ink' : 'text-danger'}
                    >
                      {c.status === 'grounded' ? '✓' : '⚠'} {c.claim}
                    </span>
                    <span className="block text-[13px] italic text-ink-faint">
                      &ldquo;{c.quote}&rdquo;
                    </span>
                  </li>
                ))}
              </ul>
            </Explain>
          )}
        </div>
      )}

      <div className="mt-4">
        <p className="mb-2 text-[13px] font-semibold uppercase tracking-wide text-ink-soft">
          Quality
        </p>

        <Field label="Study design">
          {(id) => (
            <Select
              id={id}
              value={design}
              onChange={(e) => setDesign(e.target.value as StudyDesign)}
            >
              {DESIGNS.map((d) => (
                <option key={d} value={d}>
                  {DESIGN_LABELS[d]}
                </option>
              ))}
            </Select>
          )}
        </Field>

        <div className="mb-4 space-y-1.5">
          <Check checked={smallSample} onChange={setSmallSample} label="Small number of people or observations" />
          <Check checked={bias} onChange={setBias} label="Something could plausibly have skewed the result" />
          <Check checked={indirect} onChange={setIndirect} label="Does not directly measure the outcome I care about" />
        </div>

        <Field label="Certainty in what this shows" hint={GRADE_DESCRIPTIONS[appraisal.grade]}>
          {(id) => (
            <Select
              id={id}
              value={appraisal.grade}
              onChange={(e) =>
                setAppraisal((a) => ({ ...a, grade: e.target.value as Appraisal['grade'] }))
              }
            >
              {QUALITY_GRADES.map((g) => (
                <option key={g} value={g}>
                  {GRADE_LABELS[g]}
                </option>
              ))}
            </Select>
          )}
        </Field>

        <Field
          label="How close is this to your situation?"
          hint={APPLICABILITY_DESCRIPTIONS[appraisal.applicability]}
        >
          {(id) => (
            <Select
              id={id}
              value={appraisal.applicability}
              onChange={(e) =>
                setAppraisal((a) => ({
                  ...a,
                  applicability: e.target.value as Appraisal['applicability'],
                }))
              }
            >
              {APPLICABILITY_LEVELS.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

      <div className="mt-4 rounded-xl border border-sage/30 bg-sage-pale p-3">
        <p className="text-[13px] font-semibold uppercase tracking-wide text-sage-deep">
          The numbers — you type these
        </p>
        <p className="mt-1 mb-3 text-[14px] leading-snug text-ink-soft">
          The assistant never fills these in. They drive every calculation from here on, so they
          are typed by the person who read the paper.
        </p>

        {result.kind === 'continuous' ? (
          <>
            <Field
              label="Effect size"
              hint="In standard deviations. If the paper reports a raw difference, divide it by the standard deviation."
            >
              {(id) => (
                <NumberInput
                  id={id}
                  step="0.05"
                  value={result.estimate}
                  onChange={(e) =>
                    setResult({ kind: 'continuous', estimate: Number(e.target.value), se: result.se })
                  }
                />
              )}
            </Field>
            <Field label="Margin of error (standard error)" hint="Bigger studies have smaller ones. Typical is 0.1 to 0.4.">
              {(id) => (
                <NumberInput
                  id={id}
                  step="0.01"
                  min="0.001"
                  value={result.se}
                  onChange={(e) =>
                    setResult({
                      kind: 'continuous',
                      estimate: result.estimate,
                      se: Number(e.target.value),
                    })
                  }
                />
              )}
            </Field>

            <details className="rounded-lg bg-surface px-3 py-2">
              <summary className="cursor-pointer text-[14px] text-ink-soft">
                It reports a 95% confidence interval instead
              </summary>
              <div className="mt-2 flex items-end gap-2">
                <TextInput
                  aria-label="Interval lower bound"
                  placeholder="lower"
                  value={ciLow}
                  onChange={(e) => setCiLow(e.target.value)}
                />
                <TextInput
                  aria-label="Interval upper bound"
                  placeholder="upper"
                  value={ciHigh}
                  onChange={(e) => setCiHigh(e.target.value)}
                />
                <Button variant="secondary" onClick={applyCi} className="!py-2 !text-sm">
                  Convert
                </Button>
              </div>
            </details>
          </>
        ) : (
          <>
            <Field label="Good outcomes">
              {(id) => (
                <NumberInput
                  id={id}
                  min="0"
                  step="1"
                  value={result.successes}
                  onChange={(e) =>
                    setResult({
                      kind: 'proportion',
                      successes: Math.round(Number(e.target.value)),
                      trials: result.trials,
                    })
                  }
                />
              )}
            </Field>
            <Field label="Out of how many">
              {(id) => (
                <NumberInput
                  id={id}
                  min="1"
                  step="1"
                  value={result.trials}
                  onChange={(e) =>
                    setResult({
                      kind: 'proportion',
                      successes: result.successes,
                      trials: Math.round(Number(e.target.value)),
                    })
                  }
                />
              )}
            </Field>
          </>
        )}
      </div>

      <Button
        full
        className="mt-4"
        disabled={!resultValid}
        onClick={() =>
          onAppraise(
            source.id,
            {
              ...appraisal,
              design: appraisal.design || DESIGN_LABELS[design],
              authorship:
                appraisal.authorship === 'ai-draft'
                  ? 'ai-edited'
                  : appraisal.authorship,
            },
            result,
          )
        }
      >
        Save this appraisal
      </Button>
      {!resultValid && (
        <p className="mt-2 text-center text-[14px] text-ink-soft">
          Enter the numbers to save. A source with no numbers cannot contribute to a belief.
        </p>
      )}
    </div>
  );
}

function Check({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-[15px] leading-snug text-ink-soft">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1 accent-[var(--color-sage)]"
      />
      <span>{label}</span>
    </label>
  );
}
