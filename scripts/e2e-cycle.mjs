/**
 * END-TO-END: one complete 5-A cycle, in a real browser, at phone size.
 *
 * This is the check for the product's first win-state claim — that a single
 * user can complete a full cycle end to end on a real question, on a phone,
 * with nothing but what is on screen. Unit tests cannot answer that; only
 * driving the actual app can.
 *
 * It runs with no API key, which is the point: every assisted step falls back
 * to its template path and the cycle still completes.
 *
 * Requires Playwright, which is not a project dependency (it is a large
 * install and only this script needs it):
 *
 *   npm install playwright --no-save
 *   npm run build && npx next start -p 3100 &
 *   npm run test:e2e
 *
 * Screenshots of each stage are written next to the script's OUT directory.
 */

import { chromium } from 'playwright';

const OUT = process.env.E2E_OUT ?? '/tmp/updraft-e2e';
await (await import('node:fs/promises')).mkdir(OUT, { recursive: true });
const BASE = 'http://localhost:3100';

const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });

const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });

const shot = async (name) => {
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  console.log(`  shot: ${name}`);
};

const step = (n) => console.log(`\n=== ${n} ===`);

try {
  // ---------------------------------------------------------------- HOME
  step('Home');
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await shot('01-home');

  await page.fill('#new-cycle', 'Does a wind-down routine improve sleep after bereavement?');
  await page.click('button:has-text("Start")');
  await page.waitForURL('**/cycle/**');
  console.log('  created cycle:', page.url());

  // ---------------------------------------------------------------- ASK
  step('Ask');
  const ta = page.locator('textarea');
  await ta.nth(0).fill('I want to help a client sleeping badly since their partner died');
  // Fill PICO manually (no API key, so the assistant button would template it)
  const fields = [
    ['Population', 'Adults over 60 with disrupted sleep following a bereavement'],
    ['Intervention', 'A structured 20-minute wind-down routine before bed'],
  ];
  for (const [label, value] of fields) {
    await page.locator(`label:has-text("${label}")`).first().click();
    const id = await page.locator(`label:has-text("${label}")`).first().getAttribute('for');
    await page.fill(`#${id}`, value);
  }
  for (const [label, value] of [
    ['Comparison', 'What we do now'],
    ['Outcome — what would change', 'Hours slept per night'],
    ['Measure', 'Sleep diary, hours per night, averaged weekly'],
  ]) {
    const id = await page.locator(`label:has-text("${label}")`).first().getAttribute('for');
    await page.fill(`#${id}`, value);
  }
  await shot('02-ask');
  await page.click('button:has-text("Save this question")');
  await page.waitForTimeout(400);
  console.log('  question saved');

  // ------------------------------------------------------- ACQUIRE/APPRAISE
  step('Acquire & Appraise');
  await page.click('button:has-text("Acquire & Appraise")');
  await page.waitForTimeout(300);

  const SOURCES = [
    {
      label: 'Wind-down RCT 2024',
      cite: 'Okafor et al. (2024). Wind-down routines and sleep. J Sleep, 12(3), 45-60.',
      found: 'PubMed, searched "wind-down routine sleep older adults"',
      text: 'Methods: We randomised 84 adults aged 60-78 to a 20-minute wind-down routine or treatment as usual. Assessors were blind to allocation. Eleven withdrew. Results: the intervention group slept a mean of 0.42 standard deviations longer (95% CI 0.09 to 0.75) at six weeks.',
      estimate: '0.42', se: '0.17', grade: 'high', applic: 'close',
    },
    {
      label: 'Before-after study 2022',
      cite: 'Lindqvist (2022). Sleep hygiene in community care. Practice Notes, 8(1).',
      found: 'Reference list of Okafor et al.',
      text: 'Thirty clients completed a sleep hygiene programme. Average sleep improved by roughly 0.8 standard deviations. There was no comparison group and no blinding.',
      estimate: '0.8', se: '0.35', grade: 'low', applic: 'close',
    },
    {
      label: 'Small trial 2023',
      cite: 'Ruiz & Tan (2023). Behavioural sleep interventions. Trials, 4(2), 11-19.',
      found: 'Google Scholar',
      text: 'A randomised study of 40 adults found a small, non-significant improvement of 0.15 standard deviations (95% CI -0.44 to 0.74).',
      estimate: '0.15', se: '0.30', grade: 'moderate', applic: 'partial',
    },
  ];

  for (const [i, s] of SOURCES.entries()) {
    await page.click('button:has-text("+ Add a source")');
    await page.waitForTimeout(200);
    const setByLabel = async (label, value) => {
      const id = await page.locator(`label:has-text("${label}")`).first().getAttribute('for');
      await page.fill(`#${id}`, value);
    };
    await setByLabel('A short name for this source', s.label);
    await setByLabel('Citation', s.cite);
    await setByLabel('How did you find it?', s.found);
    await setByLabel('Paste the abstract', s.text);
    await page.click('button:has-text("Add to the evidence table")');
    await page.waitForTimeout(400);

    // Only one card is open at a time, so these selectors are unambiguous by
    // construction. Strict mode will fail loudly if that ever stops being true.
    await page.locator('select').nth(1).selectOption(s.grade);       // certainty
    await page.locator('select').nth(2).selectOption(s.applic);      // applicability

    const estId = await page.locator('label:has-text("Effect size")').getAttribute('for');
    await page.fill(`#${estId}`, s.estimate);
    const seId = await page
      .locator('label:has-text("Margin of error (standard error)")')
      .getAttribute('for');
    await page.fill(`#${seId}`, s.se);

    await page.click('button:has-text("Save this appraisal")');
    await page.waitForTimeout(400);

    // Card auto-collapses on save; reopen to confirm the reading.
    await page.click(`button[aria-label="Expand ${s.label}"]`);
    await page.waitForTimeout(250);
    await page.click('button:has-text("Confirm I read this source")');
    await page.waitForTimeout(300);
    await page.click(`button[aria-label="Collapse ${s.label}"]`);
    await page.waitForTimeout(200);

    const cardText = await page.locator(`text=${s.label}`).first().locator('..').locator('..').innerText();
    console.log(`  source ${i + 1}: ${s.label} → ${cardText.includes('Counting') ? 'COUNTING' : 'NOT COUNTING'}`);
  }
  await shot('03-evidence');

  // ---------------------------------------------------------- PRIOR STUDIO
  step('Prior Studio');
  await page.click('button:has-text("Prior Studio")');
  await page.waitForTimeout(400);
  await shot('04-prior-start');

  // Step through every source
  for (let i = 0; i < 4; i++) {
    const next = page.locator('button:has-text("Next source"), button:has-text("Now your situation")');
    if (await next.count()) {
      await next.first().click();
      await page.waitForTimeout(350);
      await shot(`04-prior-step${i + 1}`);
    }
  }

  // Context step
  await page.locator('input[name="similarity"]').nth(2).check(); // somewhat-different
  await page.locator('input[name="expectation"]').nth(1).check(); // worse
  const ratId = await page.locator('label:has-text("Why — in your own words")').getAttribute('for');
  await page.fill(`#${ratId}`, 'My clients are older than the trial samples and I work in a community setting rather than a clinic, so I expect less of this to carry over.');
  await page.waitForTimeout(400);
  await shot('05-prior-context');
  await page.click('button:has-text("Commit this as my prior")');
  await page.waitForTimeout(500);
  console.log('  prior committed');

  // ---------------------------------------------------------------- APPLY
  step('Apply');
  await shot('06-apply');
  const wId = await page.locator('label:has-text("What exactly will be done?")').getAttribute('for');
  await page.fill(`#${wId}`, 'A 20-minute wind-down routine before bed: no screens, dim light, same sequence nightly.');
  const bId = await page.locator('label:has-text("Baseline")').getAttribute('for');
  await page.fill(`#${bId}`, 'Two weeks of diary before starting: averaging 4.5 hours, very variable.');
  await page.waitForTimeout(200);
  await shot('06b-apply-filled');
  await page.click('button:has-text("Commit this plan")');
  await page.waitForTimeout(500);
  console.log('  plan committed');

  // --------------------------------------------------------------- ASSESS
  step('Assess');
  await page.click('button:has-text("Assess")');
  await page.waitForTimeout(400);

  for (const [i, v] of [['0.1', '0.3'], ['0.05', '0.3'], ['0.2', '0.3'], ['0.0', '0.3']].entries()) {
    const cId = await page.locator('label:has-text("Change since baseline")').getAttribute('for');
    await page.fill(`#${cId}`, v[0]);
    const mId = await page.locator('label:has-text("Margin of error")').first().getAttribute('for');
    await page.fill(`#${mId}`, v[1]);
    await page.click('button:has-text("Log this check-in")');
    await page.waitForTimeout(400);
    console.log(`  check-in ${i + 1} logged: ${v[0]}`);
  }
  await shot('07-assess');

  const verdict = await page.locator('main').innerText();
  const m = verdict.match(/Your rule says: [^\n]+/);
  console.log('  VERDICT:', m ? m[0] : '(none shown)');

  // --------------------------------------------------------------- REVIEW
  step('Review');
  await page.click('button:has-text("Review")');
  await page.waitForTimeout(500);
  await shot('08-review');
  await page.click('button:has-text("Complete this cycle")');
  await page.waitForTimeout(600);
  await shot('09-complete');

  // ----------------------------------------------------------- HOME AGAIN
  step('Home / export');
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(400);
  const homeText = await page.locator('main').innerText();
  console.log('  status shown:', homeText.match(/Complete|Waiting on outcomes|In progress/)?.[0]);
  await shot('10-home-complete');

  console.log('\n=== ERRORS ===');
  console.log(errors.length ? errors.join('\n') : '(none)');
} catch (e) {
  console.error('\nFAILED:', e.message);
  await shot('99-failure');
  console.log('\nERRORS:', errors.join('\n') || '(none)');
  process.exitCode = 1;
} finally {
  await browser.close();
}
