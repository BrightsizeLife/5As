/**
 * ============================================================================
 * PRIVACY — designing for what people will actually do
 * ============================================================================
 *
 * Updraft never asks for a client's name. It has no field for one. And people
 * will type one in anyway, into "what will be done" or a check-in note, because
 * that is how notes work when you are busy and thinking about a person rather
 * than about a data model.
 *
 * Treating that as user error would be both unkind and useless. The realistic
 * options are to design for it or to be surprised by it, so:
 *
 *   1. Every free-text field is treated as sensitive, everywhere, regardless of
 *      what it was meant to hold.
 *   2. This file spots the most obvious identifiers before anything is saved
 *      and says so, while the user is still looking at the text.
 *   3. Export and permanent delete ship in the first version, not a later one.
 *
 * ---------------------------------------------------------------------------
 * TWO THINGS THIS SCANNER DELIBERATELY IS NOT
 * ---------------------------------------------------------------------------
 *
 * It is not a blocker. It warns and lets the user proceed. A tool that refuses
 * to save until it is satisfied gets worked around within a week — people
 * misspell the name and carry on — and then it has taught them to ignore
 * warnings while achieving nothing.
 *
 * It is not networked. Every check in this file is a regular expression running
 * locally against text that has not left the device. It would be a strange kind
 * of privacy feature that sent your sensitive text somewhere to ask whether it
 * was sensitive.
 */

// ---------------------------------------------------------------------------
// What we look for
// ---------------------------------------------------------------------------

export type IdentifierKind =
  | 'email'
  | 'phone'
  | 'date-of-birth'
  | 'national-id'
  | 'postcode'
  | 'possible-name';

export interface IdentifierWarning {
  kind: IdentifierKind;
  /** What matched, truncated. Shown so the user can see what we mean. */
  sample: string;
  message: string;
  /**
   * `likely` findings are worth a prominent warning. `possible` ones are
   * guesses with real false-positive rates and are phrased as questions.
   */
  confidence: 'likely' | 'possible';
}

interface Detector {
  kind: IdentifierKind;
  pattern: RegExp;
  confidence: IdentifierWarning['confidence'];
  message: string;
}

/**
 * Titles are the most reliable signal that a real person is being named, which
 * is why "possible-name" looks for them rather than trying to detect names in
 * general. Capitalised words are far too common in ordinary writing — every
 * intervention, scale and organisation is capitalised — and flagging them all
 * would train users to dismiss the warning.
 */
const NAME_TITLES = 'Mr|Mrs|Ms|Miss|Dr|Prof|Professor|Rev|Sir|Dame|Lord|Lady';

const DETECTORS: readonly Detector[] = [
  {
    kind: 'email',
    pattern: /[\w.+-]+@[\w-]+\.[\w.-]{2,}/g,
    confidence: 'likely',
    message: 'This looks like an email address.',
  },
  {
    kind: 'phone',
    // Long digit runs with the usual separators. Requires enough digits that
    // ordinary numbers in prose ("scored 12 out of 20") do not match.
    pattern: /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,5}\)[\s.-]?)?\d{3,5}[\s.-]\d{3,4}[\s.-]?\d{0,4}/g,
    confidence: 'possible',
    message: 'This looks like it could be a phone number.',
  },
  {
    kind: 'date-of-birth',
    pattern:
      /\b(?:d\.?o\.?b\.?|date of birth|born)\b[\s:]*\d{1,4}[/\-.]\d{1,2}[/\-.]\d{1,4}\b/gi,
    confidence: 'likely',
    message: 'This looks like a date of birth.',
  },
  {
    kind: 'national-id',
    // NHS numbers, US SSNs and similar fixed-format identifiers.
    pattern: /\b(?:\d{3}[\s-]\d{3}[\s-]\d{4}|\d{3}-\d{2}-\d{4}|[A-Z]{2}\d{6}[A-D])\b/g,
    confidence: 'likely',
    message: 'This looks like a national identity or health service number.',
  },
  {
    kind: 'postcode',
    pattern: /\b(?:[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}|\d{5}(?:-\d{4})?)\b/g,
    confidence: 'possible',
    message: 'This looks like it could be a postcode or ZIP code.',
  },
  {
    kind: 'possible-name',
    pattern: new RegExp(`\\b(?:${NAME_TITLES})\\.?\\s+[A-Z][a-z]{1,}\\b`, 'g'),
    confidence: 'possible',
    message: 'This looks like it could be a named person.',
  },
];

/**
 * Scans text for things that look like they identify a real person.
 *
 * Runs entirely locally. Returns at most one warning per kind, because five
 * warnings about the same paragraph is noise, and noise gets dismissed.
 */
export function scanForIdentifiers(text: string): IdentifierWarning[] {
  if (!text) return [];
  const found = new Map<IdentifierKind, IdentifierWarning>();

  for (const detector of DETECTORS) {
    // A fresh regex each time: /g regexes carry mutable state in lastIndex, and
    // reusing one across calls silently skips matches. A classic quiet bug.
    const pattern = new RegExp(detector.pattern.source, detector.pattern.flags);
    const match = pattern.exec(text);
    if (match && match[0].trim().length > 0 && !found.has(detector.kind)) {
      found.set(detector.kind, {
        kind: detector.kind,
        sample: truncate(match[0].trim(), 40),
        message: detector.message,
        confidence: detector.confidence,
      });
    }
  }

  return [...found.values()];
}

function truncate(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

/** True when anything was found that is worth stopping the user to look at. */
export function hasLikelyIdentifiers(warnings: readonly IdentifierWarning[]): boolean {
  return warnings.some((w) => w.confidence === 'likely');
}

// ---------------------------------------------------------------------------
// The words the interface uses
// ---------------------------------------------------------------------------

/**
 * Kept here rather than scattered through components so that the promise the
 * app makes about privacy is written in exactly one place and cannot drift into
 * three slightly different versions.
 */
export const PRIVACY_GUIDANCE = {
  headline: 'Write about the situation, not the person.',
  body:
    'Updraft is a reasoning tool, not a clinical record. It works perfectly well with ' +
    '"a client in their sixties with disrupted sleep" and gives you nothing extra for a name. ' +
    'Leave out names, contact details, dates of birth and anything else that would identify ' +
    'someone if this text were read by a stranger.',
  whyItMatters:
    'Anything you save here is stored on a server. It is encrypted and only you can read it, ' +
    'but the safest data is the data that was never collected. If it is not in the app, no ' +
    'future bug, breach or subpoena can expose it.',
  warningPrefix: 'Before you save — this text may identify someone.',
  proceedLabel: 'Save anyway',
  reviseLabel: 'Let me change it',
} as const;

export const AI_DISCLOSURE = {
  headline: 'What happens when you use the assistant',
  body:
    'When you ask for help drafting a question, a search strategy or an appraisal, the text ' +
    'you have written for that step is sent to Anthropic to be processed, and the reply comes ' +
    'back. Your key is held on our server, never in your browser. The assistant never sees ' +
    'your other cycles, and you can complete every step of Updraft without it — every ' +
    'assisted step has a manual path.',
} as const;

export const MEDICAL_DISCLAIMER = {
  headline: 'This is a thinking tool, not advice.',
  body:
    'Updraft helps you organise evidence and keep track of what you believe and why. It does ' +
    'not know your situation, it cannot examine anyone, and nothing it produces is a clinical ' +
    'recommendation. Every output is a summary of your own evidence and your own judgements. ' +
    'The decisions, and the responsibility for them, remain yours.',
} as const;

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

/**
 * The shape of a full data export.
 *
 * Two properties matter and are tested: it is complete (everything the app
 * holds about the user, so the export is a real answer to "what do you have on
 * me?"), and it is plain readable JSON rather than an opaque backup blob, so
 * the answer is meaningful to a person and not just re-importable.
 */
export interface DataExport {
  exportedAt: string;
  schemaVersion: 1;
  application: 'updraft';
  userId: string;
  cycles: Array<{
    meta: unknown;
    events: unknown[];
  }>;
  note: string;
}

export const EXPORT_NOTE =
  'This is everything Updraft holds about your account. Each cycle is stored as the list of ' +
  'things that happened, in order — that is how the app works out what you believed at each ' +
  'point. The belief curves themselves are not stored: they are recalculated from these ' +
  'events, so this file is the complete record.';
