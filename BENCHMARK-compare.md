# Local vs LLM Evaluator Comparison

Label source: synthetic. Human labels: pending — No independent human labels yet. Synthetic metrics measure scorer consistency, not real grading accuracy; collect blind labels via /benchmark-labelling or scripts/label-benchmark.js.

## Local evaluator

| Metric | Value |
|---|---|
| Answers graded | 100 |
| Band accuracy | 98% |
| MAE vs target | 2.7 |
| Pearson correlation | 0.988 |

| Dimension | MAE | Correlation | Band accuracy |
|---|---|---|---|
| technicalDepth | 5.5 | 0.981 | 90% |
| relevance | 5.3 | 0.974 | 79% |
| communication | 5.9 | 0.981 | 85% |
| clarityAssertiveness | 8.1 | 0.914 | 76% |

## LLM evaluator

Unavailable: OPENAI_API_KEY is not set, so no LLM grading was run. Set OPENAI_API_KEY (and optionally OPENAI_MODEL/OPENAI_BASE_URL) and re-run to compare; local metrics above are real, LLM metrics are not fabricated.

Generated 2026-12-22T13:13:32.679Z.
