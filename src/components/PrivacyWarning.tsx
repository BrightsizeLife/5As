'use client';

/**
 * The warning shown when the local scanner spots something that looks like it
 * identifies a person.
 *
 * It does not block saving. A tool that refuses to proceed until satisfied gets
 * worked around within a week — people misspell the name and carry on — and
 * then it has taught them to click past warnings while achieving nothing.
 *
 * It also says where the check ran, because a privacy warning that looks like
 * it phoned somewhere to ask about your text would be self-defeating.
 */

import { PRIVACY_GUIDANCE, type IdentifierWarning } from '@/domain/privacy';
import { Card, Pill } from './ui';

export function PrivacyWarning({ warnings }: { warnings: readonly IdentifierWarning[] }) {
  if (warnings.length === 0) return null;

  return (
    <Card tone="caution" className="mt-4">
      <p className="text-[15px] font-medium text-ink">{PRIVACY_GUIDANCE.warningPrefix}</p>
      <ul className="mt-2 space-y-1.5">
        {warnings.map((w) => (
          <li key={w.kind} className="flex flex-wrap items-center gap-2 text-[14px]">
            <Pill tone={w.confidence === 'likely' ? 'danger' : 'caution'}>
              {w.confidence === 'likely' ? 'Looks like' : 'Might be'}
            </Pill>
            <span className="text-ink-soft">{w.message}</span>
            <code className="rounded bg-surface px-1.5 py-0.5 text-[13px] text-ink">
              {w.sample}
            </code>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[14px] leading-snug text-ink-soft">{PRIVACY_GUIDANCE.body}</p>
      <p className="mt-2 text-[13px] leading-snug text-ink-faint">
        This check ran in your browser. Nothing was sent anywhere to make it.
      </p>
    </Card>
  );
}
