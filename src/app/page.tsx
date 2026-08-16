'use client';

/**
 * Home: your cycles, and the two controls that matter for trusting the app
 * with anything — export everything, and delete everything.
 *
 * Those two are on the first screen rather than buried in a settings page,
 * because a data-rights control nobody can find is a data-rights control
 * nobody has. They also work in local-only mode, where there is no account to
 * close: "delete everything" has to mean the same thing in both.
 */

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';

import { BRAND } from '@/lib/config';
import { getLocalUserId, getRepository, storageDescription } from '@/lib/storage';
import type { CycleMeta } from '@/domain/schema';
import { MEDICAL_DISCLAIMER, PRIVACY_GUIDANCE } from '@/domain/privacy';
import { newId, now, formatDate } from '@/lib/ids';

import { Button, Card, Empty, Explain, Pill, TextInput } from '@/components/ui';

const STATUS_LABELS: Record<CycleMeta['status'], { text: string; tone: 'plain' | 'sage' | 'caution' }> = {
  active: { text: 'In progress', tone: 'plain' },
  'awaiting-outcomes': { text: 'Waiting on outcomes', tone: 'caution' },
  complete: { text: 'Complete', tone: 'sage' },
  abandoned: { text: 'Abandoned', tone: 'plain' },
};

export default function HomePage() {
  const [cycles, setCycles] = useState<CycleMeta[]>([]);
  const [title, setTitle] = useState('');
  const [loading, setLoading] = useState(true);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const load = useCallback(async () => {
    try {
      setCycles(await getRepository().listCycles(getLocalUserId()));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function createCycle() {
    const trimmed = title.trim();
    if (!trimmed) return;
    const id = newId('cycle');
    const timestamp = now();
    const userId = getLocalUserId();

    await getRepository().createCycle(
      userId,
      {
        id,
        ownerId: userId,
        title: trimmed,
        createdAt: timestamp,
        updatedAt: timestamp,
        status: 'active',
        stage: 'ask',
        schemaVersion: 1,
      },
      { id: newId(), at: timestamp, type: 'cycle.started', title: trimmed },
    );
    window.location.href = `/cycle/${id}`;
  }

  async function exportEverything() {
    const dump = await getRepository().exportAll(getLocalUserId());
    const blob = new Blob([JSON.stringify(dump, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `updraft-export-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function deleteEverything() {
    await getRepository().deleteAll(getLocalUserId());
    setConfirmingDelete(false);
    await load();
  }

  return (
    <div className="mx-auto min-h-dvh w-full max-w-2xl px-4 py-8">
      <header className="mb-6">
        <h1 className="font-serif text-[30px] leading-tight text-ink">{BRAND.name}</h1>
        <p className="mt-1 text-[16px] leading-snug text-ink-soft">{BRAND.tagline}</p>
      </header>

      <main id="main">
        <Card className="mb-6">
          <label htmlFor="new-cycle" className="mb-1 block text-sm font-medium text-ink">
            Start a cycle
          </label>
          <p className="mb-2 text-[14px] leading-snug text-ink-soft">
            One question, followed all the way round. Name it after the thing you are trying to
            work out.
          </p>
          <div className="flex gap-2">
            <TextInput
              id="new-cycle"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && createCycle()}
              placeholder="Does a wind-down routine improve sleep?"
            />
            <Button onClick={createCycle} disabled={!title.trim()}>
              Start
            </Button>
          </div>
        </Card>

        <h2 className="mb-3 font-serif text-[20px] text-ink">Your cycles</h2>

        {loading ? (
          <p className="text-ink-soft">Loading…</p>
        ) : cycles.length === 0 ? (
          <Empty>Nothing yet. Start one above — it takes a question and about ten minutes.</Empty>
        ) : (
          <div className="space-y-2">
            {cycles.map((cycle) => {
              const status = STATUS_LABELS[cycle.status];
              return (
                <Link key={cycle.id} href={`/cycle/${cycle.id}`} className="block">
                  <Card className="transition-colors hover:border-sage">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-ink">{cycle.title}</p>
                        <p className="mt-0.5 text-[13px] text-ink-faint">
                          Updated {formatDate(cycle.updatedAt)}
                        </p>
                      </div>
                      <Pill tone={status.tone}>{status.text}</Pill>
                    </div>
                  </Card>
                </Link>
              );
            })}
          </div>
        )}

        {/* --- The five A's, explained once, for anyone who has not met them --- */}
        <Explain title="What are the five A’s?">
          <ol className="space-y-1.5">
            <li>
              <strong className="text-ink">Ask</strong> — turn a fuzzy goal into a question you
              could actually answer: for whom, doing what, compared with what, changing what.
            </li>
            <li>
              <strong className="text-ink">Acquire</strong> — go and find what is already known,
              keeping a record of how you looked.
            </li>
            <li>
              <strong className="text-ink">Appraise</strong> — decide honestly how much each thing
              you found is worth. Not everything published is reliable, and not everything
              reliable is about people like yours.
            </li>
            <li>
              <strong className="text-ink">Apply</strong> — form a belief, commit to a plan, and
              write down in advance what would change your mind.
            </li>
            <li>
              <strong className="text-ink">Assess</strong> — measure what actually happened, and
              update. This is the step almost everyone skips, and it is the one that turns a plan
              into knowledge.
            </li>
          </ol>
          <p className="mt-3">
            There is a different, unrelated &ldquo;5 A&rsquo;s&rdquo; used in smoking-cessation
            counselling (Ask, Advise, Assess, Assist, Arrange). This is not that one.
          </p>
        </Explain>

        <Explain title="What this app does with your writing">
          <p>{storageDescription()}</p>
          <p className="mt-2">
            <strong className="text-ink">{PRIVACY_GUIDANCE.headline}</strong>{' '}
            {PRIVACY_GUIDANCE.body}
          </p>
          <p className="mt-2">{PRIVACY_GUIDANCE.whyItMatters}</p>
        </Explain>

        <Explain title="What this app is not">
          <p>{MEDICAL_DISCLAIMER.body}</p>
        </Explain>

        {/* --- Your data --- */}
        <div className="mt-8 border-t border-line pt-6">
          <h2 className="mb-2 font-serif text-[20px] text-ink">Your data</h2>
          <p className="mb-3 text-[15px] leading-snug text-ink-soft">
            Everything, in readable JSON, whenever you want it — and a delete that actually
            deletes.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={exportEverything}>
              Export everything
            </Button>
            {confirmingDelete ? (
              <>
                <Button variant="danger" onClick={deleteEverything}>
                  Yes, delete all {cycles.length} cycle{cycles.length === 1 ? '' : 's'}
                </Button>
                <Button variant="quiet" onClick={() => setConfirmingDelete(false)}>
                  Cancel
                </Button>
              </>
            ) : (
              <Button variant="danger" onClick={() => setConfirmingDelete(true)}>
                Delete everything
              </Button>
            )}
          </div>
          {confirmingDelete && (
            <p className="mt-2 text-[14px] leading-snug text-danger">
              This removes every cycle and its whole history permanently. It is not a flag, not a
              thirty-day holding area — the records are gone and cannot be recovered. Export first
              if you want a copy.
            </p>
          )}
        </div>
      </main>
    </div>
  );
}
