# AI Evaluator Benchmark

100 SYNTHETIC labelled answers (25 questions x 4 bands), with synthetic per-dimension targets authored from the band definitions (see data/benchmarkAnswers.js). Not human-labelled: use /benchmark-labelling to collect blind human labels before making research claims.

| Metric | Value |
|---|---|
| Answers | 100 |
| Band accuracy | 98% |
| MAE vs target | 2.7 |
| Pearson correlation | 0.988 |
| Label source | synthetic |
| Human labels | pending |

## Per-dimension accuracy (synthetic labels)

| Dimension | Count | MAE | Correlation | Band accuracy | Avg target | Avg predicted | Calibration error |
|---|---|---|---|---|---|---|---|
| technicalDepth | 100 | 5.5 | 0.981 | 90% | 48 | 44 | -3 |
| relevance | 100 | 5.3 | 0.974 | 79% | 50 | 53 | +2 |
| communication | 100 | 5.9 | 0.981 | 85% | 52 | 58 | +6 |
| clarityAssertiveness | 100 | 8.1 | 0.914 | 76% | 50 | 52 | +2 |

## Calibration (predicted vs target)

| Band | Count | Target | Avg predicted | Calibration error |
|---|---|---|---|---|
| excellent | 25 | 82 | 79 | -3 |
| good | 25 | 60 | 62 | +2 |
| weak | 25 | 35 | 35 | 0 |
| wrong | 25 | 15 | 15 | 0 |

## Confusion matrix (rows = labelled, columns = predicted)

|  | excellent | good | weak | wrong |
|---|---|---|---|---|
| **excellent** | 25 | 0 | 0 | 0 |
| **good** | 2 | 23 | 0 | 0 |
| **weak** | 0 | 0 | 25 | 0 |
| **wrong** | 0 | 0 | 0 | 25 |

## Precision / recall per band

| Band | Precision | Recall | Support |
|---|---|---|---|
| excellent | 0.926 | 1 | 25 |
| good | 1 | 0.92 | 25 |
| weak | 1 | 1 | 25 |
| wrong | 1 | 1 | 25 |


## Collecting independent human labels

Synthetic metrics above measure consistency, not real grading accuracy. Human-labelled accuracy is pending until independent labellers label the blind set:

1. Export: `node scripts/label-benchmark.js export labels-a.csv` (or /benchmark-labelling in the app). No bands/scores are shown.
2. Each labeller independently fills band (excellent|good|weak|wrong), optional target 0-100, and optional per-dimension targets (technicalDepth, relevance, communication, clarityAssertiveness) for all 100 answers, without seeing evaluator output or each other's labels.
3. Evaluate: `node scripts/benchmark.js --labels labels-a.csv --labels labels-b.csv` -> accuracy, MAE, correlation, per-dimension accuracy (when dimension targets supplied), calibration, confusion matrix, precision/recall, inter-rater agreement % and Cohen's kappa (2+ files). Writes BENCHMARK-human.md.
4. Local vs LLM: `node scripts/compare-evaluators.js [--labels labels-a.csv] [--limit 25]` -> local and raw-LLM metrics against the same labels plus agreement. Without OPENAI_API_KEY it reports the LLM as unavailable instead of inventing numbers.

Generated 2026-12-23T08:46:04.380Z.
