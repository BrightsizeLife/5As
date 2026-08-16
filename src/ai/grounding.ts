/**
 * ============================================================================
 * GROUNDING — making "don't make things up" checkable
 * ============================================================================
 *
 * Telling a model not to invent evidence is necessary and insufficient. It is
 * an instruction, and instructions are followed most of the time, which is a
 * terrible standard for the one part of the product where being wrong is
 * indistinguishable from being right.
 *
 * So Updraft asks for something a machine can check. Every factual claim the
 * assistant makes about a source must come with the exact words from the user's
 * own pasted text that support it. Then this file checks that those words are
 * actually in there.
 *
 * A quote that does not appear in the source is a fabrication, full stop, and
 * it is caught here without anybody having to notice it. A claim the model
 * couldn't quote for is a claim it couldn't find, which is also worth knowing.
 *
 * WHY THE MATCH IS STRICT
 * -----------------------
 * The obvious temptation is fuzzy matching: the model paraphrased slightly,
 * the sense is right, why fail it? Because "close enough to the source" is
 * precisely the region where hallucinations live. A fabricated statistic in a
 * sentence otherwise lifted from the abstract would sail through a fuzzy check.
 * The match normalises whitespace, quote characters and case — differences that
 * carry no meaning — and nothing else.
 */

export interface GroundedClaim {
  /** What the assistant asserts. */
  claim: string;
  /** The words from the user's source that it says support the claim. */
  quote: string;
}

export type GroundingStatus = 'grounded' | 'quote-not-found' | 'no-quote';

export interface GroundingCheck {
  claim: string;
  quote: string;
  status: GroundingStatus;
  /** Where the quote was found, so the interface can highlight it. */
  index: number;
  /** Shown to the user next to the claim. Never silently swallowed. */
  message: string;
}

export interface GroundingReport {
  checks: GroundingCheck[];
  allGrounded: boolean;
  /** Claims whose quotes are not in the source. These must be surfaced loudly. */
  fabricated: GroundingCheck[];
}

/**
 * Reduces text to the form used for comparison.
 *
 * Only differences that carry no meaning are erased: runs of whitespace, the
 * various curly quote and dash characters that PDFs and word processors
 * substitute silently, and letter case. Nothing that could change what a
 * sentence claims is normalised away.
 */
export function normaliseForMatching(text: string): string {
  return text
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”‟″]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/ /g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** The shortest quote we will accept as evidence of anything. */
export const MINIMUM_QUOTE_LENGTH = 12;

/**
 * Checks one claim's quote against the source text the user supplied.
 */
export function checkClaim(claim: GroundedClaim, sourceText: string): GroundingCheck {
  const quote = claim.quote?.trim() ?? '';

  if (quote.length === 0) {
    return {
      claim: claim.claim,
      quote: '',
      status: 'no-quote',
      index: -1,
      message:
        'The assistant did not point to any wording in your source for this, so treat it as its opinion rather than something it read.',
    };
  }

  if (quote.length < MINIMUM_QUOTE_LENGTH) {
    return {
      claim: claim.claim,
      quote,
      status: 'no-quote',
      index: -1,
      message:
        'The supporting quote is too short to confirm anything. Check this one against the source yourself.',
    };
  }

  const haystack = normaliseForMatching(sourceText);
  const needle = normaliseForMatching(quote);
  const index = haystack.indexOf(needle);

  if (index === -1) {
    return {
      claim: claim.claim,
      quote,
      status: 'quote-not-found',
      index: -1,
      message:
        'This quote does not appear in the text you pasted. The assistant may have invented it. ' +
        'Do not accept this claim without checking the source yourself.',
    };
  }

  return {
    claim: claim.claim,
    quote,
    status: 'grounded',
    index,
    message: 'Found in the text you pasted.',
  };
}

/** Checks every claim in an assistant response against the user's source. */
export function checkGrounding(
  claims: readonly GroundedClaim[],
  sourceText: string,
): GroundingReport {
  const checks = claims.map((c) => checkClaim(c, sourceText));
  return {
    checks,
    allGrounded: checks.every((c) => c.status === 'grounded'),
    fabricated: checks.filter((c) => c.status === 'quote-not-found'),
  };
}

/**
 * The words the interface uses when a fabricated quote is found.
 *
 * Deliberately blunt. A soft warning next to an invented citation is worse than
 * no warning, because it lends the fabrication the app's credibility while
 * technically having disclosed something.
 */
export const FABRICATION_WARNING = {
  headline: 'Some of this could not be found in your source',
  body:
    'The assistant quoted wording that is not in the text you pasted. That usually means it ' +
    'filled in a plausible-sounding detail rather than reading one. Nothing here has affected ' +
    'any calculation — sources only count once you confirm them — but read the flagged claims ' +
    'against the original before you accept them.',
} as const;
