/**
 * ============================================================================
 * THE FOUR ASSISTANTS
 * ============================================================================
 *
 * Each one has the same shape: try the model, check what comes back, fall back
 * to the template if anything at all went wrong. None of them can throw, and
 * none of them can return an unlabelled result.
 *
 * The important detail is what the appraisal assistant does NOT do: it never
 * returns the effect estimate. The numbers that drive every calculation are
 * typed by the person who read the paper, always. That is a structural
 * guarantee rather than a policy — there is no field in the response schema for
 * a number, so there is nothing for a model to fill in wrongly, and no future
 * change to a prompt can quietly introduce one.
 */

import { checkGrounding } from './grounding';
import {
  APPRAISAL_PROMPT,
  APPRAISAL_SCHEMA,
  ELICITATION_PROMPT,
  ELICITATION_SCHEMA,
  PICO_PROMPT,
  PICO_SCHEMA,
  SEARCH_PROMPT,
  SEARCH_SCHEMA,
} from './prompts';
import {
  appraisalDraftSchema,
  elicitationDraftSchema,
  picoDraftSchema,
  searchDraftSchema,
  NOTICES,
  FALLBACK_EXPLANATIONS,
  type AppraisalDraft,
  type AssistResult,
  type ElicitationDraft,
  type FallbackReason,
  type PicoDraft,
  type SearchDraft,
} from './types';
import { callAssistant, type AssistantOutcome } from './client';
import {
  manualAppraisal,
  templateElicitation,
  templatePico,
  templateSearch,
  type ManualAppraisalInput,
} from './fallbacks';

function assisted<T>(value: T, model: string, promptVersion: string): AssistResult<T> {
  return { value, source: 'assistant', model, promptVersion, notice: NOTICES.assistant };
}

function fellBack<T>(value: T, reason: FallbackReason): AssistResult<T> {
  return {
    value,
    source: 'fallback',
    fallbackReason: reason,
    notice: `${FALLBACK_EXPLANATIONS[reason]} ${NOTICES.fallback}`,
  };
}

// ---------------------------------------------------------------------------
// 1. Ask
// ---------------------------------------------------------------------------

export async function draftQuestion(goal: string): Promise<AssistResult<PicoDraft>> {
  const trimmed = goal.trim();
  if (trimmed.length < 10) {
    return fellBack(templatePico(trimmed), 'user-choice');
  }

  const outcome: AssistantOutcome<PicoDraft> = await callAssistant({
    system: PICO_PROMPT.system,
    user: `Here is what I am trying to do:\n\n${trimmed}`,
    schema: PICO_SCHEMA,
    validate: picoDraftSchema,
  });

  if (!outcome.ok) return fellBack(templatePico(trimmed), outcome.reason);
  return assisted(outcome.value, outcome.model, PICO_PROMPT.version);
}

// ---------------------------------------------------------------------------
// 2. Acquire
// ---------------------------------------------------------------------------

export interface QuestionSummary {
  population: string;
  intervention: string;
  comparison: string;
  outcome: string;
  measure?: string;
}

export async function draftSearchStrategy(
  question: QuestionSummary,
): Promise<AssistResult<SearchDraft>> {
  const outcome = await callAssistant({
    system: SEARCH_PROMPT.system,
    user: [
      'My structured question:',
      `Population: ${question.population}`,
      `Intervention: ${question.intervention}`,
      `Comparison: ${question.comparison}`,
      `Outcome: ${question.outcome}`,
      question.measure ? `How I will measure it: ${question.measure}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    schema: SEARCH_SCHEMA,
    validate: searchDraftSchema,
  });

  if (!outcome.ok) return fellBack(templateSearch(question), outcome.reason);
  return assisted(outcome.value, outcome.model, SEARCH_PROMPT.version);
}

// ---------------------------------------------------------------------------
// 3. Appraise
// ---------------------------------------------------------------------------

export interface AppraisalRequest {
  /** Exactly what the user pasted. The only material the assistant may use. */
  sourceText: string;
  question?: QuestionSummary;
  /** Used to build the template appraisal if the assistant is unavailable. */
  manualDefaults: ManualAppraisalInput;
}

/**
 * Drafts a quality appraisal, then checks every claim it made against the
 * user's pasted text.
 *
 * The grounding report rides along on the result. The interface shows a
 * fabricated quote next to the claim it was supposed to support, which is the
 * only place a user can actually judge it. Note that a failed grounding check
 * does not discard the draft: the honest thing is to show the user what the
 * assistant said and what could not be verified, not to silently swallow the
 * output and leave them wondering why the button did nothing.
 */
export async function draftAppraisal(
  request: AppraisalRequest,
): Promise<AssistResult<AppraisalDraft>> {
  const sourceText = request.sourceText.trim();
  if (sourceText.length < 40) {
    return fellBack(manualAppraisal(request.manualDefaults), 'user-choice');
  }

  const questionBlock = request.question
    ? [
        'My question, for judging how applicable this is:',
        `Population: ${request.question.population}`,
        `Intervention: ${request.question.intervention}`,
        `Comparison: ${request.question.comparison}`,
        `Outcome: ${request.question.outcome}`,
        '',
      ].join('\n')
    : 'I have not written a structured question yet.\n\n';

  const outcome = await callAssistant({
    system: APPRAISAL_PROMPT.system,
    user: `${questionBlock}Here is the text of the source, exactly as I pasted it:\n\n<source>\n${sourceText}\n</source>`,
    schema: APPRAISAL_SCHEMA,
    validate: appraisalDraftSchema,
  });

  if (!outcome.ok) return fellBack(manualAppraisal(request.manualDefaults), outcome.reason);

  const grounding = checkGrounding(outcome.value.claims, sourceText);

  return {
    ...assisted(outcome.value, outcome.model, APPRAISAL_PROMPT.version),
    grounding,
    notice: grounding.fabricated.length
      ? `${grounding.fabricated.length} of this draft's claims quote wording that is not in your source. ` +
        'Those are flagged below — read them against the original before accepting anything here.'
      : NOTICES.assistant,
  };
}

// ---------------------------------------------------------------------------
// 4. Prior Studio
// ---------------------------------------------------------------------------

export interface ElicitationRequest {
  question?: QuestionSummary;
  /** Short descriptions of the appraised sources — what was studied, in whom. */
  sourceSummaries: readonly string[];
}

export async function draftElicitation(
  request: ElicitationRequest,
): Promise<AssistResult<ElicitationDraft>> {
  if (request.sourceSummaries.length === 0) {
    return fellBack(templateElicitation(), 'user-choice');
  }

  const outcome = await callAssistant({
    system: ELICITATION_PROMPT.system,
    user: [
      request.question
        ? `My question: for ${request.question.population}, does ${request.question.intervention} (compared with ${request.question.comparison}) change ${request.question.outcome}?`
        : 'I have not written a structured question yet.',
      '',
      'The sources I appraised:',
      ...request.sourceSummaries.map((s, i) => `${i + 1}. ${s}`),
    ].join('\n'),
    schema: ELICITATION_SCHEMA,
    validate: elicitationDraftSchema,
  });

  if (!outcome.ok) return fellBack(templateElicitation(), outcome.reason);
  return assisted(outcome.value, outcome.model, ELICITATION_PROMPT.version);
}
