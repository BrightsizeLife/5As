# The belief engine

Everything Updraft calculates happens in `src/engine/`. This document explains
what it does, why, and — most importantly — **where it departs from standard
practice**, because those departures are the places a reviewer should look
hardest.

Nothing here is needed to use the app. The README's
[plain-language version](../README.md#how-the-maths-works-in-plain-language) is
enough for that.

---

## 1. How a belief is represented

A belief is a **discrete grid**: the range of possible values chopped into 401
slices, with a probability density on each.

```ts
interface Distribution {
  scale: EffectScale;          // what the parameter is, and its range
  points: readonly number[];   // slice midpoints, evenly spaced
  density: readonly number[];  // normalised: sum(density) * step === 1
}
```

**Why a grid rather than parameters.** A `{mean, sd}` pair is smaller and
faster, and it cannot represent a bimodal belief. Two credible studies that
disagree should produce two humps; forcing them into a bell curve creates a
confident middle value that no source supports. Since honest representation of
conflicting evidence is a core product claim, the representation has to be able
to express it.

Three secondary benefits: any likelihood can be used, not just conjugate ones;
summary statistics are computed numerically rather than derived per-family; and
the grid *is* the chart data, so what appears on screen is the belief itself.

**The cost** is approximation error, controlled two ways: 401 slices (fine
enough that error on every summary statistic is far below the uncertainty in any
real evidence), and tests that check the grid against closed-form answers.

**Midpoints, not edges.** `points[i] = min + (i + 0.5) * step`. No point ever
lands on a boundary, which matters because the working scale for probabilities
is the log-odds, and `logit(0)` is infinite.

### Two supported outcome kinds

| Kind | Parameter | Range | Working scale |
|---|---|---|---|
| `continuous` | standardised mean difference (Cohen's *d*) | −3 to 3 | identity |
| `proportion` | probability of the good outcome | 0.001 to 0.999 | log-odds |

The "working scale" is the unbounded scale on which shifting and widening are
meaningful. You cannot add 0.2 to a probability of 0.9 and get something
sensible; you can add it to the log-odds.

---

## 2. Bayesian updating

`updateWithLogLikelihood(dist, logLik, weight)` implements Bayes' rule:

```
posterior(θ) ∝ prior(θ) · L(data | θ)^weight
```

Computed in log space (`log prior + weight · log L`) and renormalised.
Multiplying hundreds of small likelihoods in linear space underflows to exactly
zero; adding logs does not.

`-Infinity` log-likelihoods (values the data rule out) are passed through rather
than multiplied by the weight, because `0 × -Infinity` is `NaN`.

**Verified against closed form.** `grid.test.ts` checks the Normal–Normal
conjugate result (precisions add; the posterior mean is the precision-weighted
average) to four decimal places, and `pooling.test.ts` checks Beta–Binomial:
starting from Beta(1,1) and observing 7 of 10 must give Beta(8,4).

---

## 3. Quality weighting

### The weights

```
GRADE_WEIGHTS         = { high: 1.0, moderate: 0.6, low: 0.3, very-low: 0.1 }
APPLICABILITY_WEIGHTS = { direct: 1.0, close: 0.8, partial: 0.5, distant: 0.25 }
weight = max(0.01, grade × applicability)
```

### Why tempering

Raising a likelihood to a power *w* ∈ (0,1] is the **power prior** (Ibrahim &
Chen), the standard way to discount evidence. For a Normal likelihood it is
exactly equivalent to inflating the standard error by 1/√w — proved as a test,
not asserted:

```
weight 0.3 → error bars 1.83× wider
weight 0.1 → error bars 3.16× wider
```

That equivalence is the honest way to sanity-check the numbers. "Low certainty"
meaning "the error bars were about twice what the authors claimed" is a fair
description of what a serious methodological flaw does.

### Why multiply rather than average

Averaging would let a high grade rescue a distant population: "excellent study
of nobody like you" would score 0.6. Multiplying says the problems compound,
because they do — you need a source to be both sound *and* relevant.

A consequence, and an intended one: `low × direct` (0.30) slightly exceeds
`high × distant` (0.25). A sloppy but on-point study edges out a flawless but
distant one.

> **These are conventions, not discoveries.** They are exported constants so a
> reviewer can disagree with them explicitly rather than having to find them
> inside a calculation. What *is* tested is that the mapping is ordered,
> compounding, floored, and unable to promote weak evidence.

---

## 4. Disagreement (heterogeneity)

### Measuring it

Cochran's *Q* on the working scale, with τ² from DerSimonian–Laird:

```
Q  = Σ wᵢ(yᵢ − ȳ)²          where wᵢ = 1/vᵢ
τ² = max(0, (Q − df) / (Σwᵢ − Σwᵢ²/Σwᵢ))
I² = max(0, (Q − df)/Q)
```

### ⚠️ Departure 1: Q uses **raw**, not quality-tempered, variances

This is subtle, load-bearing, and was a real bug caught by a test.

Tempering says "this report is less reliable than it claims". If scatter were
then measured against those inflated error bars, genuine contradiction would
look unremarkable — *of course they disagree, we already said they were noisy*.
Ten weak studies reporting effects from −0.4 to +1.1 came back as "no excess
disagreement" and received no extra uncertainty at all.

That is backwards. **How much true effects vary between settings is a fact about
the world. How much you trust each write-up is a fact about the write-ups.**
Discounting the second must not erase the first.

So τ is estimated from raw reported precision, while uncertainty about the
average keeps the quality discount. Pinned by the test *"quality tempering must
not mask genuine disagreement"*.

### Departure 2: an assumed floor below three studies

With one or two studies, *Q* carries essentially no information about
between-setting variation. Assuming τ = 0 would be a confident claim made from
no data — and it is exactly the claim that produces overconfident priors.

So below three studies the engine assumes a modest τ (0.15 on the effect scale,
0.25 on log-odds) and **says so in the interface**: *"With only one source there
is no way to tell whether the effect varies between settings."*

Once there are three or more, the measured value is used, including zero when
sources genuinely agree.

---

## 5. ⚠️ Departure 3: the answer is predictive, and widening applies only to the evidence

The most important design decision in the engine, and the easiest to get wrong.

### Prediction, not summary

A meta-analysis estimates μ, the average effect across studied settings. The
user is not in a studied setting. They are in a new one, where the effect is a
fresh draw from the same spread. The honest answer carries **two** uncertainties:
how well μ is known, plus a whole τ of setting-to-setting variation.

```
Var(θ_new) = Var(μ̂) + τ²
```

This is the prediction interval of Higgins, Thompson & Spiegelhalter (2009). It
is always wider than the pooled estimate, and it is the quantity the user
actually needs.

**Consequence: literature about other settings saturates.** No number of
external studies can pin down what happens in your setting more tightly than τ
allows, because you never observe your own setting by reading about someone
else's. Only your own outcomes close that gap.

### Widening the evidence, not the prior

The second half, and the subtler one. Widening must apply to what the
*literature* contributes — not to everything the user already knew.

When a belief is carried forward from a previous cycle it is knowledge about
*this* setting, obtained by measuring it. Blurring it because studies of other
settings disagree is nonsense: folding a good new study into a hard-won
posterior would leave the user **less** certain than before they read it.
Evidence cannot subtract knowledge.

The fix works in precisions, which add for independent sources:

```
final precision = what the prior knew + what the literature can offer
                = 1/priorVar + 1/(V_R + τ²)

extraSpread = √(finalVariance − unwidenedVariance)
```

With a broad neutral prior this reduces to the plain predictive spread. With an
informative carried-forward prior it automatically widens less. Non-negative by
construction, since `V_R + τ² ≥ V_F` always.

Caught by the end-to-end cycle test, which asserts that a new high-quality study
folded into a carried-forward belief leaves it *narrower*, not wider.

---

## 6. Context adjustment

`applyContext` bridges "what the literature found" to "what I should expect",
using the user's judgement.

**It can widen and shift. It has no mechanism to narrow.** Not a rule enforced
by validation — the function has no parameter that would narrow anything.

That is the difference between a reasoning tool and a confidence-laundering
machine. If "my clients are different" could narrow a belief, every user would
discover that their own experience justified exactly the confidence they wanted.

Even "very similar" widens slightly. Two settings are never identical, and a
user who has just thought hard about transferability should not be rewarded with
a claim of perfect transfer.

**Where practitioner experience belongs.** In the evidence table, as a source —
usually graded `low` or `very-low` with `direct` applicability, which is an
honest description of what it is: highly relevant, weakly controlled. It then
flows through the same maths as everything else and *can* narrow the belief,
because observations legitimately do. What it does not get is a private slider
that bypasses appraisal.

Shifts are bounded (±0.3 on the effect scale) so judgement can register without
overruling a body of evidence.

**A written rationale is required** — enforced in the engine, not just the UI. A
committed prior without a reason is a number with no argument behind it.

---

## 7. Updating from your own outcomes

Your own observations enter at **full weight**, unlike literature.

Not favouritism — it is what the weights mean. Tempering answers "how much
should this study, about those people, tell me about my situation?" Your own
measurements are of your situation, so there is no transfer to discount. Their
remaining uncertainty is ordinary measurement noise, already carried in the
standard error.

Where the honesty lives here is `observationSe(sampleSd, n) = sampleSd / √n`.
Four sessions with a spread of 1.2 gives a standard error of 0.6 — an enormous
margin of error. Users are often surprised their data moved the belief so
little; the app explains why rather than hiding it.

Order-independence (a property of Bayes' rule) is tested, and doubles as a check
that the implementation holds no hidden state.

### Carry-forward

`carryForward(posterior, drift = 0.1)` widens slightly. Time passes between
cycles and the world moves; a belief carried forward unchanged after six months
claims that nothing did.

**A known approximation:** only the *summary* of a carried posterior is stored,
so reconstructing it assumes a bell shape. A two-humped posterior comes back as
one wide hump with the same centre and spread. It loses the shape but keeps the
honesty about how uncertain things were, which is what the next cycle's
arithmetic needs. Storing full curves would fix it at the cost of large,
unreadable documents.

---

## 8. Decisions

`assessDecision` compares the belief against the rule committed in Apply. It has
no access to the outcome data, nothing to tune, and no way to reconsider.

Below three observations it returns `insufficient-evidence` regardless of how
good things look. Three is a floor, not a magic number: two points make a line,
and a line always looks like a trend.

Every rationale attributes the call to the user's own rule — *"by your own
rule"*, *"the 30% you set in advance"* — and a test asserts no rationale
contains "you should", "we recommend", or "prescrib".

---

## 9. What is not modelled

Being explicit about the gaps:

- **Publication bias.** GRADE's fifth domain. Detecting it needs many studies
  and funnel plots; with the handful a practitioner gathers, any correction
  would be noise dressed as rigour. Users can downgrade for it manually.
- **Correlated sources.** Two papers from the same team on overlapping samples
  are treated as independent, so they over-count. Users can set one aside.
- **Dose-response and moderators.** One effect per cycle. Sub-questions are
  separate cycles.
- **Non-inferiority and harms.** Only "is the effect above a threshold". Harms
  would need a second outcome per cycle.
- **Uncertainty in the grades themselves.** A grade is taken as given, not as a
  judgement with its own error bars. A fuller treatment would put a distribution
  over the weight. That would be more honest and much harder to explain, and the
  point of the widening machinery is to be conservative enough that this is not
  the dominant error.

---

## 10. Sources

- Sackett et al., *Evidence-Based Medicine: How to Practice and Teach EBM* — the
  five-step cycle.
- GRADE Working Group (Guyatt et al., 2008 onward) — certainty ratings and the
  domains behind them. Updraft's per-source adaptation is a simplification of a
  system designed to rate a whole body of evidence; `docs/DECISIONS.md` records
  where that is safe and where it distorts.
- Ibrahim & Chen (2000), *Power Prior Distributions for Regression Models* — the
  likelihood-tempering approach to discounting evidence.
- DerSimonian & Laird (1986), *Meta-analysis in Clinical Trials* — τ² estimation.
- Higgins, Thompson & Spiegelhalter (2009), *A re-evaluation of random-effects
  meta-analysis* — prediction intervals, the basis of §5.
- McElreath, *Statistical Rethinking* — grid approximation as a teaching and
  working tool.

> These are the works the implementation follows. The research workstream in the
> project plan — verifying each against primary sources and producing an
> annotated bibliography — has **not** been carried out. Treat this list as the
> author's working references, not as a checked bibliography.
