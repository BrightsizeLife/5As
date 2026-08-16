/**
 * Shapes for the assistant layer.
 *
 * The type that matters most here is `AssistResult`. Every assisted step in the
 * app returns one, and it always says where the answer came from — the model,
 * or the offline fallback. The interface renders those differently, and the
 * user is never left guessing which one they are looking at.
 */

import { z } from 'zod';
import type { GroundingReport } from './grounding';

export type AssistSource = 'assistant' | 'fallback';

export type FallbackReason =
  | 'not-configured'
  | 'request-failed'
  | 'refused'
  | 'invalid-output'
  | 'user-choice';

export interface AssistResult<T> {
  value: T;
  source: AssistSource;
  /** Present when the fallback was used. Always shown to the user, never hidden. */
  fallbackReason?: FallbackReason;
  /** Which prompt produced this, for the audit trail. */
  promptVersion?: string;
  model?: string;
  /** Quote checking, for steps that make claims about a source. */
  grounding?: GroundingReport;
  /**
   * The one-line explanation the interface shows above the draft. It always
   * says the output needs confirming, because it always does.
   */
  notice: string;
}

// ---------------------------------------------------------------------------
// Validated response shapes
// ---------------------------------------------------------------------------
//
// The API constrains the model's output to the JSON schemas in prompts.ts, and
// then these Zod schemas check it again on arrival. That is not paranoia about
// the API: it is the same parse-at-the-boundary discipline used for stored
// data. A response that fails validation triggers the fallback rather than
// flowing malformed data into the app.

export const picoDraftSchema = z.object({
  population: z.string(),
  intervention: z.string(),
  comparison: z.string(),
  outcome: z.string(),
  measure: z.string(),
  outcomeKind: z.enum(['continuous', 'proportion']),
  reasoning: z.string(),
  gaps: z.array(z.string()),
});

export type PicoDraft = z.infer<typeof picoDraftSchema>;

export const searchDraftSchema = z.object({
  terms: z.array(z.string()),
  sources: z.array(z.string()),
  inclusionCriteria: z.array(z.string()),
  exclusionCriteria: z.array(z.string()),
  reasoning: z.string(),
});

export type SearchDraft = z.infer<typeof searchDraftSchema>;

export const appraisalDraftSchema = z.object({
  design: z.string(),
  sampleSize: z.string(),
  riskOfBias: z.string(),
  directness: z.string(),
  precision: z.string(),
  grade: z.enum(['high', 'moderate', 'low', 'very-low']),
  applicability: z.enum(['direct', 'close', 'partial', 'distant']),
  reasoning: z.string(),
  claims: z.array(z.object({ claim: z.string(), quote: z.string() })),
});

export type AppraisalDraft = z.infer<typeof appraisalDraftSchema>;

export const elicitationDraftSchema = z.object({
  questions: z.array(z.object({ question: z.string(), why: z.string() })),
  reasoning: z.string(),
});

export type ElicitationDraft = z.infer<typeof elicitationDraftSchema>;

// ---------------------------------------------------------------------------
// The notices shown above every draft
// ---------------------------------------------------------------------------

/**
 * Wording for the label that sits above assistant output.
 *
 * Every assisted step gets one. It is not dismissible, it is not in small grey
 * text, and it says the same thing every time: a machine wrote this, here is
 * why it wrote it, you decide.
 */
export const NOTICES: Readonly<Record<AssistSource, string>> = {
  assistant:
    'Drafted by the assistant from what you provided. Read its reasoning, change anything ' +
    'that is wrong, and confirm each part before it counts.',
  fallback:
    'Built from a template, without the assistant. It is a starting structure rather than a ' +
    'suggestion — you will need to fill in the judgement yourself.',
};

export const FALLBACK_EXPLANATIONS: Readonly<Record<FallbackReason, string>> = {
  'not-configured': 'The assistant is not set up on this installation.',
  'request-failed': 'The assistant could not be reached just now.',
  refused: 'The assistant declined this request.',
  'invalid-output': 'The assistant returned something the app could not read.',
  'user-choice': 'You chose to do this step yourself.',
};
