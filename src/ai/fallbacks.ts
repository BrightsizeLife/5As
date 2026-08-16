/**
 * ============================================================================
 * FALLBACKS — the app without the assistant
 * ============================================================================
 *
 * Everything here is deterministic: no network, no model, no randomness. Same
 * input, same output, every time.
 *
 * These exist so that the assistant is a convenience rather than a dependency.
 * If the provider is down, the key is missing, the user is offline, or somebody
 * simply prefers not to send their text to a third party, every stage of the
 * cycle still works. That is a design commitment, not a graceful-degradation
 * afterthought, and it has a consequence worth stating: nothing in the five
 * stages is allowed to depend on the assistant, because if it did, this file
 * could not cover it.
 *
 * WHAT A GOOD FALLBACK LOOKS LIKE
 * -------------------------------
 * Not a worse guess — a structure. The template PICO does not pretend to know
 * the user's population; it gives them the four boxes, in the right order, with
 * the question that belongs in each. That is genuinely most of the value of the
 * Ask stage, and it is honest about being scaffolding rather than an opinion.
 *
 * The one place a fallback does form a judgement is the appraisal grade, and
 * there it uses the transparent design-based ladder from quality.ts, which can
 * only ever downgrade.
 */

import { heuristicGrade, type StudyDesign } from '@/engine/quality';
import type { AppraisalDraft, ElicitationDraft, PicoDraft, SearchDraft } from './types';

// ---------------------------------------------------------------------------
// Ask
// ---------------------------------------------------------------------------

/**
 * A blank but well-shaped PICO.
 *
 * The user's goal goes in the outcome field, because a rough goal is almost
 * always a statement about an outcome ("I want them to sleep better"), and
 * leaving it there means nothing they typed is thrown away.
 */
export function templatePico(goal: string): PicoDraft {
  const trimmed = goal.trim();
  return {
    population: '',
    intervention: '',
    comparison: 'What we do now',
    outcome: trimmed,
    measure: '',
    outcomeKind: 'continuous',
    reasoning:
      'This is a blank structure, not a suggestion — the assistant was not available, so ' +
      'nothing here has been inferred from your goal except keeping your own words as the ' +
      'starting outcome.',
    gaps: [
      'Who exactly is this about? Be specific: age, situation, what they are already receiving.',
      'What change are you considering making?',
      'Compared with what? Usually "what we do now" — if you cannot name a comparison, the question is not yet answerable.',
      'What would change if it worked, and how would you measure it?',
      'Is the outcome a quantity that moves up and down, or a yes/no event?',
    ],
  };
}

// ---------------------------------------------------------------------------
// Acquire
// ---------------------------------------------------------------------------

/** Words too common to be useful as search terms. */
const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'for', 'with', 'without', 'of', 'in', 'on', 'at', 'to',
  'from', 'by', 'as', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'do', 'does', 'did',
  'have', 'has', 'had', 'that', 'this', 'these', 'those', 'it', 'its', 'their', 'they', 'them',
  'who', 'what', 'when', 'where', 'why', 'how', 'more', 'most', 'some', 'any', 'all', 'my', 'our',
  'we', 'us', 'you', 'your', 'than', 'then', 'so', 'if', 'not', 'no', 'usual', 'care', 'people',
]);

/**
 * Pulls candidate search terms out of the question's own words.
 *
 * Mechanical and unclever on purpose: it takes the distinctive words the user
 * already wrote, which is exactly what a person does on their first pass at a
 * database. The user then edits the list, which they would have to do anyway.
 */
export function extractTerms(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w));

  const seen = new Set<string>();
  const terms: string[] = [];
  for (const word of words) {
    if (!seen.has(word)) {
      seen.add(word);
      terms.push(word);
    }
  }
  return terms.slice(0, 12);
}

/**
 * General-purpose places to look. Named because they are stable, free or
 * widely institutionally available, and not specific to one field.
 *
 * Note what this list does not contain: any actual paper. A template that
 * suggested citations would be inventing evidence just as surely as a model
 * doing it, and would be harder to spot because it looks like a fixed list.
 */
const DEFAULT_SOURCES = [
  'PubMed (pubmed.ncbi.nlm.nih.gov) — health and clinical research',
  'Google Scholar (scholar.google.com) — broad, good for finding what cites what',
  'Cochrane Library (cochranelibrary.com) — systematic reviews',
  'PsycINFO — psychology and behavioural research (usually needs institutional access)',
  'Your professional body’s practice guidance',
  'The reference lists of anything useful you find — often the fastest route to the rest',
];

export function templateSearch(question: {
  population: string;
  intervention: string;
  comparison: string;
  outcome: string;
}): SearchDraft {
  const terms = [
    ...extractTerms(question.intervention),
    ...extractTerms(question.population),
    ...extractTerms(question.outcome),
  ];
  const unique = [...new Set(terms)];

  return {
    terms: unique.length > 0 ? unique : ['(add search terms from your question)'],
    sources: DEFAULT_SOURCES,
    inclusionCriteria: [
      'Reports an outcome you could compare with yours',
      'Describes who was studied in enough detail to judge whether they resemble your situation',
      'Has some kind of comparison — another group, or a before-and-after measurement',
    ],
    exclusionCriteria: [
      'No numbers you could use, only description',
      'A population so different that the result would not transfer',
      'You cannot get the full text and the abstract does not report methods',
    ],
    reasoning:
      'These terms were taken directly from the words in your question, and the sources are ' +
      'general starting points rather than suggestions tailored to your topic. Edit both — ' +
      'you know the vocabulary of your field better than a word-splitter does.',
  };
}

// ---------------------------------------------------------------------------
// Appraise
// ---------------------------------------------------------------------------

export interface ManualAppraisalInput {
  design: StudyDesign;
  sampleSizeNote: string;
  smallSample: boolean;
  seriousBiasRisk: boolean;
  indirect: boolean;
  applicability: AppraisalDraft['applicability'];
  notes?: string;
}

/**
 * Turns the user's own checklist answers into an appraisal.
 *
 * This is the only fallback that produces a judgement rather than a structure,
 * and it can do so honestly because the judgement is the user's — they picked
 * the design and ticked the problems. All this does is apply the published
 * downgrade ladder to their answers, consistently, and show its working.
 */
export function manualAppraisal(input: ManualAppraisalInput): AppraisalDraft {
  const { grade, reasons } = heuristicGrade({
    design: input.design,
    smallSample: input.smallSample,
    seriousBiasRisk: input.seriousBiasRisk,
    indirect: input.indirect,
  });

  return {
    design: input.design.replace(/-/g, ' '),
    sampleSize: input.sampleSizeNote,
    riskOfBias: input.seriousBiasRisk
      ? 'You flagged something that could plausibly have skewed this result.'
      : 'You did not flag anything that could obviously have skewed this result.',
    directness: input.indirect
      ? 'You flagged that this does not directly measure the outcome you care about.'
      : 'You judged this measures the outcome you care about.',
    precision: input.smallSample
      ? 'You flagged this as resting on a small number of people or observations.'
      : 'You did not flag this as imprecise.',
    grade,
    applicability: input.applicability,
    reasoning: [...reasons, input.notes].filter(Boolean).join(' '),
    // No claims: nothing here is an assertion about the text, so there is
    // nothing to quote. The grounding check on this record is trivially clean,
    // and correctly so.
    claims: [],
  };
}

// ---------------------------------------------------------------------------
// Prior Studio
// ---------------------------------------------------------------------------

/**
 * The standing transfer questions.
 *
 * These are the generic form of what the elicitation coach personalises. They
 * are not as good — they cannot point at what a particular study actually did —
 * but they ask about the right things, which is most of the work.
 */
export function templateElicitation(): ElicitationDraft {
  return {
    questions: [
      {
        question:
          'Were the people in these studies already looking for help, or were they recruited?',
        why: 'People who sought help out tend to do better than people who were approached, so a study of volunteers usually flatters what you should expect.',
      },
      {
        question: 'How does your setting differ from where the studies were run?',
        why: 'A university clinic with a dedicated therapist and a 40-minute session is not a busy community service, and effects usually shrink on the way between them.',
      },
      {
        question:
          'Will the thing you are doing be delivered as fully as it was in the studies?',
        why: 'Most interventions are delivered in a lighter form in practice than in a trial. If yours will be, expect less than the studies found.',
      },
      {
        question: 'Is there anything about your situation that makes it unusually hard or easy?',
        why: 'This is the judgement only you can make, and it is the reason the app asks rather than assuming the literature transfers unchanged.',
      },
    ],
    reasoning:
      'These are the standing questions, not ones tailored to your particular sources — the ' +
      'assistant was not available. They still point at the right things: who was studied, ' +
      'where, and how faithfully the intervention will actually be delivered.',
  };
}
