/**
 * ============================================================================
 * ASSISTANT CLIENT — server-side only
 * ============================================================================
 *
 * The browser never talks to the AI provider. Every assisted step goes through
 * this module, which runs on the server, holds the key, and returns only the
 * validated result.
 *
 * WHY THAT ARRANGEMENT
 * --------------------
 * A key sent to the browser is a key given away. Not "at risk" — given away:
 * anyone who opens developer tools can read it, and then they can spend money
 * as us until it is revoked. There is no client-side mitigation for this. The
 * only fix is that the key is never there, which is what the guard in
 * `readAnthropicKey` and the API route in src/app/api enforce between them.
 *
 * The secondary benefit is that the server sees every request, so what is sent
 * to a third party is decided in one auditable place rather than by whichever
 * component happened to call out.
 *
 * ---------------------------------------------------------------------------
 * THIS MODULE NEVER THROWS
 * ---------------------------------------------------------------------------
 * Every path returns a result object saying whether it worked. That is
 * deliberate: the product promise is that every assisted step has a manual
 * path, and a promise like that is only real if the failure path is as
 * ordinary and well-trodden as the success path. An exception would let a
 * caller forget the fallback exists; a discriminated union will not compile
 * if they do.
 */

import Anthropic from '@anthropic-ai/sdk';
import type { ZodType } from 'zod';

import { readAnthropicKey, readAssistantModel } from '@/lib/config';
import type { FallbackReason } from './types';

export type AssistantOutcome<T> =
  | { ok: true; value: T; model: string }
  | { ok: false; reason: FallbackReason; detail?: string };

let cached: Anthropic | null = null;

function getClient(): Anthropic | null {
  const key = readAnthropicKey();
  if (!key) return null;
  if (!cached) cached = new Anthropic({ apiKey: key });
  return cached;
}

/**
 * Server-side refusal fallback.
 *
 * The model's safety classifiers can decline a request; when they do, the API
 * can re-run it on another model in the same call rather than handing back a
 * refusal. Updraft's requests are ordinary practice-research work, so this
 * should essentially never fire — but a user pasting an abstract about, say,
 * an infectious disease intervention is doing something entirely legitimate
 * that could brush a classifier, and losing their appraisal to that would be a
 * baffling failure with no obvious cause.
 *
 * Set UPDRAFT_DISABLE_MODEL_FALLBACK=1 to turn it off.
 */
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

function modelFallbackEnabled(): boolean {
  return process.env.UPDRAFT_DISABLE_MODEL_FALLBACK !== '1';
}

export interface AssistantRequest<T> {
  system: string;
  user: string;
  /** JSON Schema constraining the reply, so parsing cannot fail on formatting. */
  schema: object;
  /** Checked again on arrival — the API is a trust boundary like any other. */
  validate: ZodType<T>;
  maxTokens?: number;
}

export async function callAssistant<T>(request: AssistantRequest<T>): Promise<AssistantOutcome<T>> {
  const client = getClient();
  if (!client) return { ok: false, reason: 'not-configured' };

  const model = readAssistantModel();

  try {
    // Structured outputs plus the server-side refusal fallback both live on the
    // beta surface. The cast is needed because the SDK's published types lag
    // these two parameters; the shapes themselves are the documented ones.
    const params = {
      model,
      // Generous but bounded. These replies are a few hundred words of JSON;
      // the ceiling exists so a runaway generation fails fast rather than
      // running up a bill.
      max_tokens: request.maxTokens ?? 8000,
      system: request.system,
      messages: [{ role: 'user' as const, content: request.user }],
      output_config: {
        format: { type: 'json_schema' as const, schema: request.schema },
      },
      ...(modelFallbackEnabled()
        ? { betas: [FALLBACK_BETA], fallbacks: 'default' as const }
        : {}),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any;

    const response = await client.beta.messages.create(params);

    // Checked before reading content, because a refusal returns a successful
    // HTTP status with an empty or partial body. Indexing into content[0]
    // without this is how a refusal becomes a confusing crash.
    if (response.stop_reason === 'refusal') {
      return { ok: false, reason: 'refused' };
    }

    const text = extractText(response.content);
    if (!text) return { ok: false, reason: 'invalid-output', detail: 'empty response' };

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, reason: 'invalid-output', detail: 'reply was not valid JSON' };
    }

    const checked = request.validate.safeParse(parsed);
    if (!checked.success) {
      return {
        ok: false,
        reason: 'invalid-output',
        detail: checked.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; '),
      };
    }

    return { ok: true, value: checked.data, model: response.model ?? model };
  } catch (error) {
    // Typed, most-specific-first, so that a configuration problem is not
    // reported to the user as a network blip.
    if (error instanceof Anthropic.AuthenticationError) {
      return { ok: false, reason: 'not-configured', detail: 'the API key was rejected' };
    }
    if (error instanceof Anthropic.RateLimitError) {
      return { ok: false, reason: 'request-failed', detail: 'rate limited' };
    }
    if (error instanceof Anthropic.APIConnectionError) {
      return { ok: false, reason: 'request-failed', detail: 'could not reach the provider' };
    }
    if (error instanceof Anthropic.APIError) {
      return { ok: false, reason: 'request-failed', detail: `provider error ${error.status}` };
    }
    return { ok: false, reason: 'request-failed', detail: 'unexpected error' };
  }
}

/** Pulls the text out of a response's content blocks. */
function extractText(content: unknown): string {
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const block of content) {
    if (block && typeof block === 'object' && 'type' in block && block.type === 'text') {
      const text = (block as { text?: unknown }).text;
      if (typeof text === 'string') parts.push(text);
    }
  }
  return parts.join('').trim();
}
