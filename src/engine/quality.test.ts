/**
 * Tests for the quality-to-weight translation.
 *
 * The numbers in quality.ts are conventions rather than discoveries, so what
 * gets tested here is not "is 0.3 the right weight for low-quality evidence" —
 * that is a judgement call, argued in the file itself and in docs/MATH.md. What
 * gets tested is that the translation has the properties it claims: ordered,
 * compounding, floored, and never able to promote weak evidence.
 */

import { describe, expect, it } from 'vitest';
import {
  APPLICABILITY_WEIGHTS,
  APPRAISAL_QUESTIONS,
  GRADE_WEIGHTS,
  MINIMUM_WEIGHT,
  evidenceWeight,
  heuristicGrade,
  type StudyDesign,
} from './quality';
import { APPLICABILITY_LEVELS, QUALITY_GRADES } from './types';

describe('the weight ladder', () => {
  it('is strictly ordered and bounded by 1', () => {
    let previous = Infinity;
    for (const grade of QUALITY_GRADES) {
      const w = GRADE_WEIGHTS[grade];
      expect(w).toBeGreaterThan(0);
      expect(w).toBeLessThanOrEqual(1);
      expect(w).toBeLessThan(previous);
      previous = w;
    }
  });

  it('applies the same discipline to applicability', () => {
    let previous = Infinity;
    for (const level of APPLICABILITY_LEVELS) {
      const w = APPLICABILITY_WEIGHTS[level];
      expect(w).toBeGreaterThan(0);
      expect(w).toBeLessThanOrEqual(1);
      expect(w).toBeLessThan(previous);
      previous = w;
    }
  });

  it('gives full weight only to high-quality, directly-applicable evidence', () => {
    expect(evidenceWeight('high', 'direct').weight).toBe(1);
    for (const grade of QUALITY_GRADES) {
      for (const level of APPLICABILITY_LEVELS) {
        if (grade === 'high' && level === 'direct') continue;
        expect(evidenceWeight(grade, level).weight).toBeLessThan(1);
      }
    }
  });
});

describe('combining the two judgements', () => {
  it('multiplies rather than averages, so the two problems compound', () => {
    const w = evidenceWeight('low', 'partial');
    expect(w.weight).toBeCloseTo(0.3 * 0.5, 12);
    // Averaging would have given 0.4, which would let a decent grade rescue a
    // badly mismatched population. It should not.
    expect(w.weight).toBeLessThan(0.4);
  });

  it('never erases a source entirely', () => {
    const weakest = evidenceWeight('very-low', 'distant');
    expect(weakest.weight).toBeGreaterThanOrEqual(MINIMUM_WEIGHT);
    expect(weakest.weight).toBeGreaterThan(0);
  });

  it('reports the equivalent widening of the error bars', () => {
    const w = evidenceWeight('very-low', 'direct');
    // Weight 0.1 means error bars 1/sqrt(0.1) ≈ 3.16 times wider.
    expect(w.errorBarMultiplier).toBeCloseTo(3.1623, 3);
    expect(evidenceWeight('high', 'direct').errorBarMultiplier).toBe(1);
  });

  it('explains every weight in words, so no number appears unexplained', () => {
    for (const grade of QUALITY_GRADES) {
      for (const level of APPLICABILITY_LEVELS) {
        const { explanation } = evidenceWeight(grade, level);
        expect(explanation).toMatch(/% of its face value/);
        expect(explanation).toMatch(/wider/);
        expect(explanation.length).toBeGreaterThan(40);
      }
    }
  });
});

describe('the fallback grading heuristic', () => {
  it('starts each design at a defensible level', () => {
    expect(heuristicGrade({ design: 'randomised-trial' }).grade).toBe('high');
    expect(heuristicGrade({ design: 'systematic-review' }).grade).toBe('high');
    expect(heuristicGrade({ design: 'controlled-study' }).grade).toBe('moderate');
    expect(heuristicGrade({ design: 'observational' }).grade).toBe('low');
    expect(heuristicGrade({ design: 'before-after' }).grade).toBe('low');
    expect(heuristicGrade({ design: 'single-case' }).grade).toBe('very-low');
    expect(heuristicGrade({ design: 'expert-opinion' }).grade).toBe('very-low');
  });

  it('can only ever downgrade', () => {
    // A heuristic that could promote evidence would be a heuristic that could
    // manufacture confidence, so every path is checked for the absence of one.
    const designs: StudyDesign[] = [
      'systematic-review',
      'randomised-trial',
      'controlled-study',
      'observational',
      'before-after',
      'single-case',
      'expert-opinion',
    ];
    const ladder = [...QUALITY_GRADES];

    for (const design of designs) {
      const base = ladder.indexOf(heuristicGrade({ design }).grade);
      for (const smallSample of [false, true]) {
        for (const seriousBiasRisk of [false, true]) {
          for (const indirect of [false, true]) {
            const result = heuristicGrade({ design, smallSample, seriousBiasRisk, indirect });
            expect(ladder.indexOf(result.grade)).toBeGreaterThanOrEqual(base);
          }
        }
      }
    }
  });

  it('downgrades for each problem, and never falls off the bottom', () => {
    expect(heuristicGrade({ design: 'randomised-trial', smallSample: true }).grade).toBe('moderate');
    expect(
      heuristicGrade({ design: 'randomised-trial', smallSample: true, seriousBiasRisk: true }).grade,
    ).toBe('low');
    expect(
      heuristicGrade({
        design: 'single-case',
        smallSample: true,
        seriousBiasRisk: true,
        indirect: true,
      }).grade,
    ).toBe('very-low');
  });

  it('gives a reason for every step it took', () => {
    const result = heuristicGrade({
      design: 'randomised-trial',
      smallSample: true,
      indirect: true,
    });
    expect(result.reasons).toHaveLength(3);
    expect(result.reasons[0]).toMatch(/study design/);
    expect(result.reasons.join(' ')).toMatch(/small number/);
    expect(result.reasons.join(' ')).toMatch(/does not directly measure/);
  });
});

describe('the appraisal checklist', () => {
  it('asks about all five GRADE domains in plain language', () => {
    const keys = Object.keys(APPRAISAL_QUESTIONS);
    expect(keys).toEqual(['design', 'sampleSize', 'riskOfBias', 'directness', 'precision']);
    for (const question of Object.values(APPRAISAL_QUESTIONS)) {
      expect(question).toMatch(/\?/);
      // No jargon the user would have to look up.
      expect(question).not.toMatch(/heterogeneity|indirectness|imprecision/i);
    }
  });
});
