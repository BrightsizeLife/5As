/**
 * ============================================================================
 * THE ONLY DOOR TO THE ASSISTANT
 * ============================================================================
 *
 * The browser posts here; this route calls the model. The key stays on this
 * side of the boundary, and this file is the one place to look to answer
 * "what does this app send to a third party?".
 *
 * Note what is NOT accepted from the client: no model name, no system prompt,
 * no temperature, no max_tokens. Those are all fixed server-side. A route that
 * accepted a caller-supplied system prompt would be an open proxy to a paid
 * model — someone would find it, and the bill would be ours.
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';

import {
  draftAppraisal,
  draftElicitation,
  draftQuestion,
  draftSearchStrategy,
} from '@/ai/services';

// Node runtime: the Anthropic SDK expects it, and the key must never end up in
// an edge bundle that is more widely distributed.
export const runtime = 'nodejs';

const questionSummary = z.object({
  population: z.string().max(500),
  intervention: z.string().max(500),
  comparison: z.string().max(500),
  outcome: z.string().max(500),
  measure: z.string().max(500).optional(),
});

/**
 * Every field is length-capped.
 *
 * Not for tidiness: an uncapped string is an uncapped bill. The paste field is
 * the largest at 20,000 characters, which is a generous full-text article and
 * a poor denial-of-service payload.
 */
const requestSchema = z.discriminatedUnion('task', [
  z.object({ task: z.literal('question'), goal: z.string().min(1).max(4000) }),
  z.object({ task: z.literal('search'), question: questionSummary }),
  z.object({
    task: z.literal('appraisal'),
    sourceText: z.string().min(1).max(20000),
    question: questionSummary.optional(),
    manualDefaults: z.object({
      design: z.enum([
        'systematic-review',
        'randomised-trial',
        'controlled-study',
        'observational',
        'before-after',
        'single-case',
        'expert-opinion',
      ]),
      sampleSizeNote: z.string().max(200),
      smallSample: z.boolean(),
      seriousBiasRisk: z.boolean(),
      indirect: z.boolean(),
      applicability: z.enum(['direct', 'close', 'partial', 'distant']),
    }),
  }),
  z.object({
    task: z.literal('elicitation'),
    question: questionSummary.optional(),
    sourceSummaries: z.array(z.string().max(600)).max(50),
  }),
]);

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Expected JSON.' }, { status: 400 });
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'That request was not in a shape this endpoint accepts.',
        // The issue list is the caller's own malformed input echoed back in
        // structured form — useful for debugging, and it discloses nothing
        // about the server that the caller did not already send.
        issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
      },
      { status: 400 },
    );
  }

  const input = parsed.data;

  // The services never throw — they return a labelled fallback instead — so
  // this route cannot 500 on a provider problem. The try/catch is for genuine
  // programming errors, and deliberately does not leak the message.
  try {
    switch (input.task) {
      case 'question':
        return NextResponse.json(await draftQuestion(input.goal));
      case 'search':
        return NextResponse.json(await draftSearchStrategy(input.question));
      case 'appraisal':
        return NextResponse.json(
          await draftAppraisal({
            sourceText: input.sourceText,
            question: input.question,
            manualDefaults: input.manualDefaults,
          }),
        );
      case 'elicitation':
        return NextResponse.json(
          await draftElicitation({
            question: input.question,
            sourceSummaries: input.sourceSummaries,
          }),
        );
    }
  } catch {
    return NextResponse.json(
      { error: 'Something went wrong on our side. The manual path for this step still works.' },
      { status: 500 },
    );
  }
}
