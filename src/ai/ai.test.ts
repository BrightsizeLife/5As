/**
 * Tests for the assistant layer.
 *
 * None of these call a model. That is the point: the two properties worth
 * proving here — that fabricated quotes are caught, and that every step works
 * with no assistant at all — are exactly the properties that must hold when
 * the network is the thing that failed.
 */

import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import {
  FABRICATION_WARNING,
  checkClaim,
  checkGrounding,
  normaliseForMatching,
} from './grounding';
import {
  extractTerms,
  manualAppraisal,
  templateElicitation,
  templatePico,
  templateSearch,
} from './fallbacks';
import { appraisalDraftSchema, picoDraftSchema, searchDraftSchema } from './types';
import { APPRAISAL_SCHEMA, PICO_SCHEMA, PROMPT_VERSION, SEARCH_SCHEMA } from './prompts';

// ===========================================================================
// GROUNDING — the anti-hallucination check
// ===========================================================================

const ABSTRACT = `
Background: Sleep disturbance is common after bereavement.
Methods: We randomised 84 adults aged 60-78 to a 20-minute wind-down routine or
to treatment as usual. Assessors were blind to allocation. Eleven participants
withdrew before follow-up.
Results: The intervention group slept a mean of 0.42 standard deviations longer
(95% CI 0.09 to 0.75) at six weeks.
`;

describe('checking a claim against the source', () => {
  it('accepts a quote that is in the text', () => {
    const check = checkClaim(
      { claim: 'It was randomised.', quote: 'We randomised 84 adults' },
      ABSTRACT,
    );
    expect(check.status).toBe('grounded');
    expect(check.index).toBeGreaterThanOrEqual(0);
  });

  it('catches a quote that is not', () => {
    // The kind of thing a model produces when it fills in a plausible detail:
    // the right shape, the right vocabulary, not in the paper.
    const check = checkClaim(
      {
        claim: 'The trial was pre-registered.',
        quote: 'The trial protocol was registered prospectively',
      },
      ABSTRACT,
    );
    expect(check.status).toBe('quote-not-found');
    expect(check.message).toMatch(/may have invented it/);
  });

  it('catches a fabricated number inside otherwise real wording', () => {
    // The hardest and most dangerous case, and the reason the match is exact:
    // almost all of this sentence is lifted from the abstract. Only the figure
    // was changed. A fuzzy matcher would wave it through.
    const check = checkClaim(
      { claim: 'The effect was large.', quote: 'slept a mean of 0.92 standard deviations longer' },
      ABSTRACT,
    );
    expect(check.status).toBe('quote-not-found');
  });

  it('ignores differences that carry no meaning', () => {
    const messy = 'we  randomised   84 ADULTS';
    expect(checkClaim({ claim: 'x', quote: messy }, ABSTRACT).status).toBe('grounded');
  });

  it('handles the quote characters that word processors substitute silently', () => {
    const source = 'The authors wrote “this was underpowered” in the discussion.';
    const check = checkClaim(
      { claim: 'Underpowered.', quote: '"this was underpowered"' },
      source,
    );
    expect(check.status).toBe('grounded');
  });

  it('rejects an empty or trivially short quote rather than counting it as support', () => {
    expect(checkClaim({ claim: 'x', quote: '' }, ABSTRACT).status).toBe('no-quote');
    expect(checkClaim({ claim: 'x', quote: '   ' }, ABSTRACT).status).toBe('no-quote');
    expect(checkClaim({ claim: 'x', quote: 'adults' }, ABSTRACT).status).toBe('no-quote');
  });

  it('normalisation is stable and lossless in the ways that matter', () => {
    expect(normaliseForMatching('  A  B  ')).toBe('a b');
    expect(normaliseForMatching('don’t')).toBe("don't");
    // Numbers and words are never touched.
    expect(normaliseForMatching('0.42 standard deviations')).toBe('0.42 standard deviations');
  });
});

describe('grounding a whole appraisal', () => {
  it('passes a fully-quoted draft', () => {
    const report = checkGrounding(
      [
        { claim: 'Randomised trial.', quote: 'We randomised 84 adults' },
        { claim: 'Assessors were blinded.', quote: 'Assessors were blind to allocation' },
        { claim: 'There was attrition.', quote: 'Eleven participants withdrew' },
      ],
      ABSTRACT,
    );
    expect(report.allGrounded).toBe(true);
    expect(report.fabricated).toHaveLength(0);
  });

  it('isolates exactly the fabricated claims', () => {
    const report = checkGrounding(
      [
        { claim: 'Randomised trial.', quote: 'We randomised 84 adults' },
        { claim: 'Funded independently.', quote: 'The study received no commercial funding' },
      ],
      ABSTRACT,
    );
    expect(report.allGrounded).toBe(false);
    expect(report.fabricated).toHaveLength(1);
    expect(report.fabricated[0]?.claim).toBe('Funded independently.');
  });

  it('an empty claim list is grounded, not suspicious', () => {
    // The manual appraisal path makes no assertions about the text, so it has
    // nothing to quote and must not be flagged for it.
    const report = checkGrounding([], ABSTRACT);
    expect(report.allGrounded).toBe(true);
    expect(report.fabricated).toEqual([]);
  });

  it('has blunt wording for the user, not a soft disclaimer', () => {
    expect(FABRICATION_WARNING.body).toMatch(/filled in a plausible-sounding detail/);
    expect(FABRICATION_WARNING.body).toMatch(/has affected any calculation|nothing here has affected/i);
  });
});

// ===========================================================================
// FALLBACKS — the app with no assistant
// ===========================================================================

describe('the template question', () => {
  it('keeps the user\'s own words instead of discarding them', () => {
    const draft = templatePico('I want my client to sleep better');
    expect(draft.outcome).toBe('I want my client to sleep better');
  });

  it('does not invent a population or intervention', () => {
    // The failure mode for a template is quietly pretending to know something.
    const draft = templatePico('I want my client to sleep better');
    expect(draft.population).toBe('');
    expect(draft.intervention).toBe('');
    expect(draft.reasoning).toMatch(/blank structure, not a suggestion/);
  });

  it('names every gap the user has to fill', () => {
    const draft = templatePico('something');
    expect(draft.gaps.length).toBeGreaterThanOrEqual(5);
    expect(draft.gaps.join(' ')).toMatch(/Compared with what/);
  });

  it('is a valid draft', () => {
    expect(picoDraftSchema.safeParse(templatePico('x')).success).toBe(true);
  });
});

describe('the template search strategy', () => {
  const question = {
    population: 'Adults over 60 with disrupted sleep after a bereavement',
    intervention: 'A 20-minute wind-down routine before bed',
    comparison: 'What we do now',
    outcome: 'Hours slept per night',
  };

  it('builds terms from the question\'s own distinctive words', () => {
    const draft = templateSearch(question);
    expect(draft.terms).toContain('sleep');
    expect(draft.terms).toContain('bereavement');
    expect(draft.terms).toContain('routine');
  });

  it('drops words too common to search on', () => {
    const terms = extractTerms('the care of people with the usual thing');
    expect(terms).not.toContain('the');
    expect(terms).not.toContain('care');
    expect(terms).not.toContain('people');
  });

  it('never suggests a specific paper', () => {
    // A fixed list of citations would be inventing evidence just as surely as a
    // model doing it, and would be harder to spot for looking authoritative.
    const draft = templateSearch(question);
    for (const source of draft.sources) {
      expect(source).not.toMatch(/\bet al\b|\(19\d\d\)|\(20\d\d\)/);
    }
  });

  it('gives criteria a person can actually apply from an abstract', () => {
    const draft = templateSearch(question);
    expect(draft.inclusionCriteria.length).toBeGreaterThan(0);
    expect(draft.exclusionCriteria.length).toBeGreaterThan(0);
    expect(searchDraftSchema.safeParse(draft).success).toBe(true);
  });

  it('degrades to a visible placeholder rather than an empty list', () => {
    const draft = templateSearch({ population: '', intervention: '', comparison: '', outcome: '' });
    expect(draft.terms).toHaveLength(1);
    expect(draft.terms[0]).toMatch(/add search terms/);
  });
});

describe('the manual appraisal', () => {
  const base = {
    design: 'randomised-trial' as const,
    sampleSizeNote: '84 adults',
    smallSample: false,
    seriousBiasRisk: false,
    indirect: false,
    applicability: 'close' as const,
  };

  it('applies the published downgrade ladder to the user\'s answers', () => {
    expect(manualAppraisal(base).grade).toBe('high');
    expect(manualAppraisal({ ...base, smallSample: true }).grade).toBe('moderate');
    expect(manualAppraisal({ ...base, smallSample: true, indirect: true }).grade).toBe('low');
  });

  it('shows its working', () => {
    const draft = manualAppraisal({ ...base, seriousBiasRisk: true });
    expect(draft.reasoning).toMatch(/study design/);
    expect(draft.reasoning).toMatch(/skewed the result/);
  });

  it('makes no claims about the source text, so has nothing to quote', () => {
    // The user filled in a checklist; the app did not read anything. Producing
    // quotes here would be the template pretending to have read the paper.
    const draft = manualAppraisal(base);
    expect(draft.claims).toEqual([]);
    expect(checkGrounding(draft.claims, ABSTRACT).allGrounded).toBe(true);
  });

  it('is a valid draft for every design', () => {
    const designs = [
      'systematic-review',
      'randomised-trial',
      'controlled-study',
      'observational',
      'before-after',
      'single-case',
      'expert-opinion',
    ] as const;
    for (const design of designs) {
      const draft = manualAppraisal({ ...base, design });
      expect(appraisalDraftSchema.safeParse(draft).success).toBe(true);
    }
  });
});

describe('the template elicitation', () => {
  it('asks about transfer, and says what an answer would mean', () => {
    const draft = templateElicitation();
    expect(draft.questions.length).toBeGreaterThanOrEqual(4);
    for (const q of draft.questions) {
      expect(q.question).toMatch(/\?/);
      expect(q.why.length).toBeGreaterThan(30);
    }
  });

  it('never invites the user to become more confident', () => {
    // The engine cannot narrow a belief at this step, and the copy must not
    // imply otherwise, or the user learns to distrust one of the two.
    const text = JSON.stringify(templateElicitation()).toLowerCase();
    expect(text).not.toMatch(/more confident|more certain|narrow/);
  });
});

// ===========================================================================
// SCHEMAS AND PROMPTS
// ===========================================================================

describe('response schemas', () => {
  it('the appraisal schema has no field for a number', () => {
    // The structural guarantee behind the whole provenance story: the
    // assistant cannot supply the figures that drive the maths, because the
    // response has nowhere to put one. A prompt change cannot undo this.
    const fields = Object.keys(APPRAISAL_SCHEMA.properties);
    expect(fields).not.toContain('estimate');
    expect(fields).not.toContain('effect');
    expect(fields).not.toContain('se');
    expect(fields).not.toContain('result');
    expect(fields).not.toContain('successes');
    expect(fields).not.toContain('trials');
  });

  it('every schema is closed and fully required, as structured outputs need', () => {
    for (const schema of [PICO_SCHEMA, SEARCH_SCHEMA, APPRAISAL_SCHEMA]) {
      expect(schema.additionalProperties).toBe(false);
      expect([...schema.required].sort()).toEqual(Object.keys(schema.properties).sort());
    }
  });

  it('the appraisal schema demands a quote alongside every claim', () => {
    const claims = APPRAISAL_SCHEMA.properties.claims.items;
    expect(claims.required).toContain('quote');
    expect(claims.additionalProperties).toBe(false);
  });
});

describe('prompts', () => {
  it('are versioned so a draft can be traced to the wording that produced it', () => {
    expect(PROMPT_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}\.\d+$/);
  });
});

// ===========================================================================
// THE CLIENT NEVER THROWS
// ===========================================================================

describe('the assistant client', () => {
  const original = process.env.ANTHROPIC_API_KEY;

  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    if (original === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = original;
  });

  it('reports "not configured" rather than throwing when there is no key', async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const { callAssistant } = await import('./client');
    const result = await callAssistant({
      system: 'x',
      user: 'y',
      schema: PICO_SCHEMA,
      validate: picoDraftSchema,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('not-configured');
  });

  it('every service still returns a usable draft with no key configured', async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const { draftQuestion, draftSearchStrategy, draftAppraisal, draftElicitation } =
      await import('./services');

    const question = {
      population: 'Adults over 60',
      intervention: 'A wind-down routine',
      comparison: 'What we do now',
      outcome: 'Hours slept',
    };

    const pico = await draftQuestion('I want my client to sleep better after a bereavement');
    const search = await draftSearchStrategy(question);
    const appraisal = await draftAppraisal({
      sourceText: ABSTRACT,
      question,
      manualDefaults: {
        design: 'randomised-trial',
        sampleSizeNote: '84 adults',
        smallSample: false,
        seriousBiasRisk: false,
        indirect: false,
        applicability: 'close',
      },
    });
    const elicitation = await draftElicitation({
      question,
      sourceSummaries: ['A randomised trial of 84 older adults'],
    });

    for (const result of [pico, search, appraisal, elicitation]) {
      expect(result.source).toBe('fallback');
      expect(result.fallbackReason).toBe('not-configured');
      // The user is told, in plain words, that they are looking at a template.
      expect(result.notice).toMatch(/not set up/);
      expect(result.notice).toMatch(/template/);
      expect(result.value).toBeDefined();
    }
  });

  it('refuses to read the key from browser code', async () => {
    // Belt and braces on the one mistake that gives the key away for good.
    vi.stubGlobal('window', {});
    const { readAnthropicKey, ServerConfigError } = await import('@/lib/config');
    expect(() => readAnthropicKey()).toThrow(ServerConfigError);
    expect(() => readAnthropicKey()).toThrow(/server-side secret/);
    vi.unstubAllGlobals();
  });
});
