'use client';

/**
 * Shared interface pieces.
 *
 * Two of these carry product guarantees rather than just styling, and are worth
 * reading before changing:
 *
 * - `AssistBanner` is the label that must appear above anything a model wrote.
 * - `ConfirmRow` is the per-item confirmation. There is deliberately no
 *   "accept all" component in this file, and there should never be one — see
 *   the note on that component.
 */

import { useId, type ReactNode } from 'react';

// ---------------------------------------------------------------------------
// Basics
// ---------------------------------------------------------------------------

export function Button({
  children,
  onClick,
  variant = 'primary',
  type = 'button',
  disabled,
  className = '',
  full,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
  type?: 'button' | 'submit';
  disabled?: boolean;
  className?: string;
  full?: boolean;
}) {
  const styles = {
    primary: 'bg-sage text-white hover:bg-sage-deep disabled:bg-ink-faint',
    secondary: 'bg-surface text-ink border border-line hover:border-sage',
    quiet: 'text-ink-soft hover:text-ink underline underline-offset-4',
    danger: 'bg-surface text-danger border border-danger/40 hover:bg-danger/5',
  }[variant];

  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`rounded-xl px-4 py-2.5 text-[15px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
        variant === 'quiet' ? '' : 'shadow-sm'
      } ${full ? 'w-full' : ''} ${styles} ${className}`}
    >
      {children}
    </button>
  );
}

export function Card({
  children,
  className = '',
  tone = 'plain',
}: {
  children: ReactNode;
  className?: string;
  tone?: 'plain' | 'caution' | 'sage';
}) {
  const tones = {
    plain: 'bg-surface border-line',
    caution: 'bg-caution-pale border-caution/30',
    sage: 'bg-sage-pale border-sage/25',
  }[tone];
  return (
    <div className={`rounded-2xl border p-4 ${tones} ${className}`}>{children}</div>
  );
}

export function Field({
  label,
  hint,
  children,
  required,
}: {
  label: string;
  hint?: string;
  children: (id: string) => ReactNode;
  required?: boolean;
}) {
  const id = useId();
  return (
    <div className="mb-4">
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-ink">
        {label}
        {required && <span className="ml-1 text-caution">*</span>}
      </label>
      {hint && <p className="mb-1.5 text-[13px] leading-snug text-ink-soft">{hint}</p>}
      {children(id)}
    </div>
  );
}

const inputBase =
  'w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-[15px] text-ink placeholder:text-ink-faint focus:border-sage focus:outline-none';

export function TextInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${inputBase} ${props.className ?? ''}`} />;
}

export function TextArea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`${inputBase} min-h-[88px] ${props.className ?? ''}`} />;
}

export function Select({
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement> & { children: ReactNode }) {
  return (
    <select {...props} className={`${inputBase} ${props.className ?? ''}`}>
      {children}
    </select>
  );
}

export function NumberInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      type="number"
      inputMode="decimal"
      className={`${inputBase} tabular ${props.className ?? ''}`}
    />
  );
}

// ---------------------------------------------------------------------------
// The label that must sit above anything a model wrote
// ---------------------------------------------------------------------------

/**
 * Shown above every assistant-drafted artefact, always, without a dismiss
 * button.
 *
 * The reasoning is expanded by default rather than tucked behind a disclosure.
 * A collapsed "show reasoning" link is technically transparent and practically
 * invisible: nobody clicks it, so nobody judges the reasoning, so the
 * confirmation step becomes a formality — which is Failure Mode #3 arriving
 * through the back door of good intentions.
 */
export function AssistBanner({
  source,
  notice,
  reasoning,
  warning,
}: {
  source: 'assistant' | 'fallback';
  notice: string;
  reasoning?: string;
  warning?: ReactNode;
}) {
  return (
    <div
      className={`mb-3 rounded-2xl border p-3 ${
        warning ? 'border-danger/40 bg-caution-pale' : 'border-line bg-cream-deep'
      }`}
    >
      <p className="text-[13px] font-semibold uppercase tracking-wide text-ink-soft">
        {source === 'assistant' ? 'Drafted by the assistant' : 'Built from a template'}
      </p>
      <p className="mt-1 text-[14px] leading-snug text-ink-soft">{notice}</p>
      {reasoning && (
        <p className="mt-2 border-t border-line pt-2 text-[14px] leading-snug text-ink">
          <span className="font-medium">Its reasoning: </span>
          {reasoning}
        </p>
      )}
      {warning}
    </div>
  );
}

/**
 * Per-item confirmation.
 *
 * NOTE FOR ANYONE TEMPTED TO ADD "ACCEPT ALL": don't.
 *
 * It is the single most requested convenience in a tool like this and it
 * destroys the thing the tool is for. The confirmation is not paperwork
 * standing between the user and their answer — it *is* the appraisal. A user
 * who accepts twelve grades with one tap has not appraised twelve sources; they
 * have laundered a model's opinion into a number that then drives a decision
 * about a real person. The friction here is the product.
 */
export function ConfirmRow({
  confirmed,
  onConfirm,
  onEdit,
  label,
}: {
  confirmed: boolean;
  onConfirm: () => void;
  onEdit?: () => void;
  label: string;
}) {
  if (confirmed) {
    return (
      <div className="flex items-center gap-2 text-sm text-sage">
        <span aria-hidden>✓</span>
        <span>{label} — confirmed by you</span>
        {onEdit && (
          <button onClick={onEdit} className="ml-auto text-ink-soft underline underline-offset-2">
            change
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button onClick={onConfirm} variant="secondary" className="!py-1.5 !text-sm">
        Confirm {label}
      </Button>
      <span className="text-[13px] text-ink-soft">Not counted until you do</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Small pieces
// ---------------------------------------------------------------------------

export function Pill({
  children,
  tone = 'plain',
}: {
  children: ReactNode;
  tone?: 'plain' | 'sage' | 'caution' | 'danger';
}) {
  const tones = {
    plain: 'bg-cream-deep text-ink-soft',
    sage: 'bg-sage-pale text-sage-deep',
    caution: 'bg-caution-pale text-caution',
    danger: 'bg-danger/10 text-danger',
  }[tone];
  return (
    <span className={`inline-block rounded-full px-2 py-0.5 text-[12px] font-medium ${tones}`}>
      {children}
    </span>
  );
}

export function Explain({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="mt-3 rounded-xl border border-line bg-cream-deep px-3 py-2">
      <summary className="cursor-pointer text-[14px] font-medium text-ink-soft">{title}</summary>
      <div className="mt-2 text-[14px] leading-relaxed text-ink-soft">{children}</div>
    </details>
  );
}

export function SectionHeading({ children, sub }: { children: ReactNode; sub?: string }) {
  return (
    <div className="mb-3">
      <h2 className="font-serif text-[22px] leading-tight text-ink">{children}</h2>
      {sub && <p className="mt-1 text-[15px] leading-snug text-ink-soft">{sub}</p>}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-2xl border border-dashed border-line px-4 py-6 text-center text-[15px] text-ink-soft">
      {children}
    </p>
  );
}
