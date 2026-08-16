'use client';

/**
 * The cycle screen: a five-stage wizard that does not force a straight line.
 *
 * Stages can be revisited in any order, because real practice is not linear —
 * you find a new source while writing the plan, you sharpen the question after
 * reading the third abstract. What the app insists on is not the order but the
 * record: whatever you do lands in the log, in the order you did it.
 *
 * The stage bar shows which stages are finished, and Assess stays visibly
 * unfinished until outcomes exist. That is the one piece of pressure this
 * screen applies, and it is aimed at the failure that actually happens.
 */

import { use, useState } from 'react';
import Link from 'next/link';

import { useCycle } from '@/hooks/useCycle';
import { summarise } from '@/engine/grid';
import type { Distribution } from '@/engine/types';
import { STAGE_LABELS, type CycleStage } from '@/domain/schema';
import type { CycleEvent } from '@/domain/events';
import { newId, now } from '@/lib/ids';
import { MEDICAL_DISCLAIMER } from '@/domain/privacy';

import { AskStage } from '@/components/stages/AskStage';
import { EvidenceStage } from '@/components/stages/EvidenceStage';
import { ApplyStage } from '@/components/stages/ApplyStage';
import { AssessStage } from '@/components/stages/AssessStage';
import { ReviewStage } from '@/components/stages/ReviewStage';
import { PriorStudio } from '@/components/PriorStudio';
import { Card, Explain } from '@/components/ui';

// The Prior Studio and Acquire/Appraise share a screen each, so the seven
// stored stages collapse to six tabs.
const TABS: CycleStage[] = ['ask', 'acquire', 'prior', 'apply', 'assess', 'review'];

/**
 * An event without its id and timestamp, which the page fills in.
 *
 * The distribution over `T extends unknown` matters: a plain
 * `Omit<CycleEvent, 'id' | 'at'>` collapses the union into a single object type
 * carrying only the fields every variant shares, which is just `type`. Every
 * event's actual payload would then be rejected as an unknown property.
 */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type EventDraft = DistributiveOmit<CycleEvent, 'id' | 'at'>;

export default function CyclePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const cycle = useCycle(id);
  const [tab, setTab] = useState<CycleStage>('ask');

  const emit = (event: EventDraft) =>
    cycle.append([{ ...event, id: newId(), at: now() } as CycleEvent]);

  if (cycle.loading) {
    return <Shell><p className="text-ink-soft">Loading…</p></Shell>;
  }

  if (cycle.error || !cycle.state || !cycle.meta) {
    return (
      <Shell>
        <Card tone="caution">
          <p className="text-ink">{cycle.error ?? 'That cycle could not be found.'}</p>
          <Link href="/" className="mt-2 inline-block text-sage underline underline-offset-4">
            Back to your cycles
          </Link>
        </Card>
      </Shell>
    );
  }

  const { state, completion } = cycle;

  return (
    <Shell>
      <header className="mb-4">
        <Link href="/" className="text-[14px] text-ink-soft underline underline-offset-4">
          ← All cycles
        </Link>
        <h1 className="mt-2 font-serif text-[24px] leading-tight text-ink">{cycle.meta.title}</h1>
        {state.question && (
          <p className="mt-1 text-[15px] leading-snug text-ink-soft">
            For {state.question.population || '…'}, does {state.question.intervention || '…'}{' '}
            (rather than {state.question.comparison || '…'}) change{' '}
            {state.question.outcome || '…'}?
          </p>
        )}
      </header>

      {/* Stage bar. Scrolls horizontally on a phone rather than wrapping into
          two rows, which would push the content down on every screen. */}
      <nav className="-mx-4 mb-5 overflow-x-auto px-4 pb-1">
        <div className="flex gap-1.5">
          {TABS.map((s) => {
            const done = s === 'acquire' ? completion.acquire && completion.appraise : completion[s];
            const active = tab === s;
            return (
              <button
                key={s}
                onClick={() => setTab(s)}
                aria-current={active ? 'page' : undefined}
                className={`shrink-0 rounded-full border px-3 py-1.5 text-[14px] transition-colors ${
                  active
                    ? 'border-sage bg-sage text-white'
                    : done
                      ? 'border-sage/40 bg-sage-pale text-sage-deep'
                      : 'border-line bg-surface text-ink-soft'
                }`}
              >
                {done && !active && <span aria-hidden>✓ </span>}
                {s === 'acquire' ? 'Acquire & Appraise' : STAGE_LABELS[s]}
              </button>
            );
          })}
        </div>
      </nav>

      {cycle.meta.status === 'awaiting-outcomes' && !completion.assess && tab !== 'assess' && (
        <Card tone="caution" className="mb-4">
          <p className="text-[15px] leading-snug text-ink">
            This cycle is not finished — no outcomes have been logged yet.{' '}
            <button onClick={() => setTab('assess')} className="text-caution underline underline-offset-4">
              Go to Assess
            </button>
          </p>
        </Card>
      )}

      <main id="main">
        {tab === 'ask' && (
          <AskStage
            existing={state.question}
            onSave={(question) => emit({ type: 'question.set', question })}
          />
        )}

        {tab === 'acquire' && (
          <EvidenceStage
            question={state.question}
            sources={state.sources}
            strategy={state.searchStrategy}
            onSaveStrategy={(strategy) => emit({ type: 'search.strategySet', strategy })}
            onAddSource={(source) => emit({ type: 'source.added', source })}
            onAppraise={(sourceId, appraisal, result) =>
              emit({ type: 'source.appraised', sourceId, appraisal, result })
            }
            onVerify={(sourceId, verified) => emit({ type: 'source.verified', sourceId, verified })}
            onInclude={(sourceId, included) => emit({ type: 'source.included', sourceId, included })}
            onRemove={(sourceId) => emit({ type: 'source.removed', sourceId })}
          />
        )}

        {tab === 'prior' && cycle.pooled && (
          <PriorStudio
            pooled={cycle.pooled}
            committed={state.prior?.adjustment ?? null}
            onCommit={(adjustment, belief) => {
              emit({
                type: 'prior.committed',
                prior: {
                  adjustment,
                  summary: summariseForStorage(belief),
                  committedAt: now(),
                },
              });
              setTab('apply');
            }}
          />
        )}

        {tab === 'apply' && (
          <ApplyStage
            question={state.question}
            prior={cycle.prior ?? cycle.pooled?.belief ?? null}
            existing={state.plan}
            onCommit={(plan, isRevision) =>
              emit({
                type: 'plan.committed',
                plan,
                revisionReason: isRevision ? 'Revised by the user' : undefined,
              })
            }
          />
        )}

        {tab === 'assess' && (
          <AssessStage
            plan={state.plan}
            prior={cycle.prior ?? cycle.pooled?.belief ?? null}
            updated={cycle.updated}
            decision={cycle.decision}
            observations={state.observations}
            outcomeKind={state.question?.outcomeKind ?? 'continuous'}
            onLog={(observation) => emit({ type: 'observation.logged', observation })}
          />
        )}

        {tab === 'review' && (
          <ReviewStage
            pooled={cycle.pooled}
            prior={cycle.prior}
            committedPrior={state.prior}
            updated={cycle.updated}
            decision={cycle.decision}
            existing={state.review}
            onSave={(review) => emit({ type: 'cycle.reviewed', review })}
            onStartNext={() => {
              window.location.href = `/?continueFrom=${id}`;
            }}
          />
        )}
      </main>

      <Explain title="A note on what this app is">
        <p>{MEDICAL_DISCLAIMER.body}</p>
      </Explain>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto min-h-dvh w-full max-w-2xl px-4 py-6 pb-24">{children}</div>
  );
}

/**
 * Reduces a belief to the five numbers stored on the committed prior.
 *
 * The curve itself is deliberately not stored — it is recomputed from the
 * events that produced it, so the saved summary and the live maths cannot
 * drift apart. See the note on `beliefSummarySchema` in domain/schema.ts.
 */
function summariseForStorage(belief: Distribution) {
  const s = summarise(belief);
  return {
    mean: s.mean,
    sd: s.sd,
    median: s.median,
    ci95Low: s.ci95[0],
    ci95High: s.ci95[1],
  };
}
