const crypto = require('node:crypto');
const { questions } = require('../data/questions');
const { buildBenchmark, DIMENSION_TARGETS } = require('../data/benchmarkAnswers');
const { scoreAnswer } = require('./scoring');

const BANDS = ['excellent', 'good', 'weak', 'wrong'];
const BAND_TARGET = { excellent: 82, good: 60, weak: 35, wrong: 15 };
const DIMENSIONS = ['technicalDepth', 'relevance', 'communication', 'clarityAssertiveness'];
// Predicted-score band thresholds (aligned to label targets).
const bandOf = (score) => (score >= 70 ? 'excellent' : score >= 48 ? 'good' : score >= 25 ? 'weak' : 'wrong');
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const round1 = (n) => Math.round(n * 10) / 10;
const round3 = (n) => Math.round(n * 1000) / 1000;

function correlation(pairs) {
  if (pairs.length < 2) return 0;
  const mx = mean(pairs.map((p) => p[0])); const my = mean(pairs.map((p) => p[1]));
  const cov = pairs.reduce((s, [x, y]) => s + (x - mx) * (y - my), 0);
  const denom = Math.sqrt(
    pairs.reduce((s, [x]) => s + (x - mx) ** 2, 0) * pairs.reduce((s, [, y]) => s + (y - my) ** 2, 0),
  );
  return denom ? round3(cov / denom) : 0;
}

// Opaque, stable item id: does not leak the synthetic band.
const itemId = (item) => crypto.createHash('sha256')
  .update(`${item.qid}|${item.band}|${item.answer}`).digest('hex').slice(0, 12);

function datasetItems() {
  const byId = new Map(questions.map((q) => [q.id, q]));
  return buildBenchmark().map((item) => ({ ...item, id: itemId(item), question: byId.get(item.qid) }));
}

// Blind labelling view: no band, target, or predicted score.
function blindDataset() {
  // Deterministic shuffle so bands are not grouped.
  const items = datasetItems().map(({ id, topic, question, answer }) => ({
    id, topic, question: question.question, answer,
  }));
  return items.sort((a, b) => a.id.localeCompare(b.id));
}

function computeMetrics(rows) {
  // rows: [{band, target, predicted}]
  const n = rows.length;
  const confusion = {};
  for (const b of BANDS) { confusion[b] = {}; for (const p of BANDS) confusion[b][p] = 0; }
  for (const r of rows) confusion[r.band][bandOf(r.predicted)] += 1;
  const perClass = {};
  for (const b of BANDS) {
    const tp = confusion[b][b];
    const fp = BANDS.reduce((s, actual) => s + (actual === b ? 0 : confusion[actual][b]), 0);
    const fn = BANDS.reduce((s, pred) => s + (pred === b ? 0 : confusion[b][pred]), 0);
    perClass[b] = {
      precision: tp + fp ? round3(tp / (tp + fp)) : 0,
      recall: tp + fn ? round3(tp / (tp + fn)) : 0,
      support: tp + fn,
    };
  }
  const perBand = {};
  for (const band of BANDS) {
    const subset = rows.filter((r) => r.band === band);
    perBand[band] = {
      count: subset.length,
      avgPredicted: Math.round(mean(subset.map((r) => r.predicted))),
      target: subset.length ? Math.round(mean(subset.map((r) => r.target))) : BAND_TARGET[band],
      calibrationError: subset.length
        ? Math.round(mean(subset.map((r) => r.predicted)) - mean(subset.map((r) => r.target))) : 0,
    };
  }
  return {
    count: n,
    bandAccuracy: n ? round1((rows.filter((r) => bandOf(r.predicted) === r.band).length / n) * 100) : 0,
    mae: n ? round1(mean(rows.map((r) => Math.abs(r.predicted - r.target)))) : 0,
    correlation: correlation(rows.map((r) => [r.target, r.predicted])),
    perBand, confusion, perClass,
  };
}

// Per-dimension accuracy. rows: [{dimensionTargets, dimensionPredicted}]
// where either side may omit a dimension (human labellers may label only some
// dimensions); each dimension is computed over the rows that supply it.
// bandAccuracy here = predicted dimension score falls in the same band as the
// labelled dimension target.
function computeDimensionMetrics(rows) {
  const perDimension = {};
  let any = false;
  for (const dim of DIMENSIONS) {
    const subset = rows.filter((r) => Number.isFinite(r.dimensionTargets?.[dim])
      && Number.isFinite(r.dimensionPredicted?.[dim]));
    if (!subset.length) { perDimension[dim] = null; continue; }
    any = true;
    perDimension[dim] = {
      count: subset.length,
      mae: round1(mean(subset.map((r) => Math.abs(r.dimensionPredicted[dim] - r.dimensionTargets[dim])))),
      correlation: correlation(subset.map((r) => [r.dimensionTargets[dim], r.dimensionPredicted[dim]])),
      bandAccuracy: round1((subset.filter((r) => bandOf(r.dimensionPredicted[dim]) === bandOf(r.dimensionTargets[dim])).length / subset.length) * 100),
      avgTarget: Math.round(mean(subset.map((r) => r.dimensionTargets[dim]))),
      avgPredicted: Math.round(mean(subset.map((r) => r.dimensionPredicted[dim]))),
      calibrationError: Math.round(mean(subset.map((r) => r.dimensionPredicted[dim]))
        - mean(subset.map((r) => r.dimensionTargets[dim]))),
    };
  }
  return any ? perDimension : null;
}

// Normalise optional per-dimension targets from a human label. Accepts the
// legacy `confidence` key as clarityAssertiveness.
function labelDimensionTargets(label) {
  if (!label || typeof label !== 'object') return null;
  const src = label.dimensionTargets || label.dimensions || label;
  const out = {};
  for (const dim of DIMENSIONS) {
    const v = dim === 'clarityAssertiveness' ? (src[dim] ?? src.confidence) : src[dim];
    if (v !== '' && v != null && Number.isFinite(Number(v))) {
      out[dim] = Math.max(0, Math.min(100, Number(v)));
    }
  }
  return Object.keys(out).length ? out : null;
}

const HUMAN_PENDING = {
  status: 'pending',
  note: 'No independent human labels yet. Synthetic metrics measure scorer consistency, not real grading accuracy; collect blind labels via /benchmark-labelling or scripts/label-benchmark.js.',
};

function localRows(items) {
  return items.map((item) => {
    const scored = scoreAnswer(item.question, item.answer);
    return {
      item, band: item.band, target: item.target, predicted: scored.overall,
      dimensionTargets: item.dimensionTargets || null,
      dimensionPredicted: scored.scores,
    };
  });
}

function runBenchmark() {
  const rows = localRows(datasetItems());
  return {
    dataset: '100 SYNTHETIC labelled answers (25 questions x 4 bands), with synthetic per-dimension targets authored from the band definitions (see data/benchmarkAnswers.js). Not human-labelled: use /benchmark-labelling to collect blind human labels before making research claims.',
    labelSource: 'synthetic',
    humanLabels: HUMAN_PENDING,
    ...computeMetrics(rows),
    perDimension: computeDimensionMetrics(rows),
    generatedAt: new Date().toISOString(),
  };
}

// Evaluate blind human labels: [{id, band, target?, technicalDepth?,
// relevance?, communication?, clarityAssertiveness?}] against the dataset.
function evaluateLabels(labels) {
  if (!Array.isArray(labels) || !labels.length) throw new Error('labels must be a non-empty array.');
  const byItemId = new Map(datasetItems().map((i) => [i.id, i]));
  const rows = [];
  const unknown = [];
  for (const label of labels) {
    const item = byItemId.get(label.id);
    if (!item) { unknown.push(label.id); continue; }
    if (!BANDS.includes(label.band)) throw new Error(`Invalid band "${label.band}" (expected ${BANDS.join('|')}).`);
    const target = Number.isFinite(Number(label.target)) && label.target !== '' && label.target != null
      ? Math.max(0, Math.min(100, Number(label.target))) : BAND_TARGET[label.band];
    const scored = scoreAnswer(item.question, item.answer);
    rows.push({
      band: label.band, target, predicted: scored.overall,
      dimensionTargets: labelDimensionTargets(label),
      dimensionPredicted: scored.scores,
    });
  }
  if (!rows.length) throw new Error('No labels matched dataset item ids.');
  const perDimension = computeDimensionMetrics(rows);
  return {
    dataset: `Blind human labels supplied by labeller (${rows.length} matched${unknown.length ? `, ${unknown.length} unknown ids ignored` : ''}).`,
    labelSource: 'human',
    humanLabels: { status: 'supplied', count: rows.length },
    ...computeMetrics(rows),
    perDimension,
    perDimensionNote: perDimension
      ? 'Per-dimension accuracy computed against the labeller-supplied dimension targets.'
      : 'Per-dimension human targets were not supplied, so per-dimension human accuracy is pending (overall band/target metrics above are human-labelled).',
    generatedAt: new Date().toISOString(),
  };
}

// Local-vs-LLM comparison harness. Grades the same items with the local
// engine and (when available) the raw LLM grader, and reports each against
// the labels plus their agreement with each other.
//   labels: optional blind human labels (same shape as evaluateLabels);
//           omitted = synthetic set, honestly reported as synthetic with
//           human labels pending.
//   llmGrader: injectable async (question, answer) -> {scores, overall}
//           for tests/offline fakes. Default: aiProvider.gradeWithOpenAIRaw,
//           which returns null without OPENAI_API_KEY -> llm.available=false
//           (the harness never fabricates LLM numbers).
//   limit: cap items graded by the LLM (cost control); local always runs all.
async function compareEvaluators({ labels = null, limit = Infinity, llmGrader = null } = {}) {
  let items;
  let labelSource = 'synthetic';
  if (labels) {
    if (!Array.isArray(labels) || !labels.length) throw new Error('labels must be a non-empty array.');
    const byItemId = new Map(datasetItems().map((i) => [i.id, i]));
    items = [];
    for (const label of labels) {
      const item = byItemId.get(label.id);
      if (!item) continue;
      if (!BANDS.includes(label.band)) throw new Error(`Invalid band "${label.band}" (expected ${BANDS.join('|')}).`);
      items.push({
        ...item, band: label.band,
        target: Number.isFinite(Number(label.target)) && label.target !== '' && label.target != null
          ? Math.max(0, Math.min(100, Number(label.target))) : BAND_TARGET[label.band],
        dimensionTargets: labelDimensionTargets(label),
      });
    }
    if (!items.length) throw new Error('No labels matched dataset item ids.');
    labelSource = 'human';
  } else {
    items = datasetItems();
  }

  const rows = localRows(items);
  const local = {
    ...computeMetrics(rows),
    perDimension: computeDimensionMetrics(rows),
  };

  const grader = llmGrader || (process.env.OPENAI_API_KEY
    ? require('./aiProvider').gradeWithOpenAIRaw : null);
  const base = {
    labelSource,
    humanLabels: labelSource === 'human' ? { status: 'supplied', count: items.length } : HUMAN_PENDING,
    count: items.length,
    local,
    generatedAt: new Date().toISOString(),
  };
  if (!grader) {
    return {
      ...base,
      llm: {
        available: false,
        reason: 'OPENAI_API_KEY is not set, so no LLM grading was run. Set OPENAI_API_KEY (and optionally OPENAI_MODEL/OPENAI_BASE_URL) and re-run to compare; local metrics above are real, LLM metrics are not fabricated.',
      },
      agreement: null,
    };
  }

  const graded = rows.slice(0, Math.max(0, limit));
  const llmRows = [];
  let failures = 0;
  for (const row of graded) {
    try {
      // Sequential on purpose: bounded cost/rate against the provider.
      // eslint-disable-next-line no-await-in-loop
      const result = await grader(row.item.question, row.item.answer);
      const scores = result?.scores || result;
      const overall = Number.isFinite(Number(result?.overall)) ? Number(result.overall)
        : (scores ? Math.round(scores.technicalDepth * 0.45 + scores.relevance * 0.25
          + scores.communication * 0.15
          + (scores.clarityAssertiveness ?? scores.confidence) * 0.15) : NaN);
      if (!scores || !Number.isFinite(overall)
        || !DIMENSIONS.every((d) => Number.isFinite(Number(d === 'clarityAssertiveness'
          ? (scores[d] ?? scores.confidence) : scores[d])))) { failures += 1; continue; }
      const dimensionPredicted = {};
      for (const d of DIMENSIONS) {
        dimensionPredicted[d] = Number(d === 'clarityAssertiveness' ? (scores[d] ?? scores.confidence) : scores[d]);
      }
      llmRows.push({
        band: row.band, target: row.target, predicted: overall,
        dimensionTargets: row.dimensionTargets, dimensionPredicted,
        localPredicted: row.predicted, localDimensionPredicted: row.dimensionPredicted,
      });
    } catch { failures += 1; }
  }
  if (!llmRows.length) {
    return {
      ...base,
      llm: { available: false, reason: `LLM grader was configured but produced no usable grades (${failures} failure(s) over ${graded.length} item(s)).`, failures },
      agreement: null,
    };
  }
  const perDimensionMaeBetween = {};
  for (const dim of DIMENSIONS) {
    perDimensionMaeBetween[dim] = round1(mean(llmRows.map(
      (r) => Math.abs(r.dimensionPredicted[dim] - r.localDimensionPredicted[dim]),
    )));
  }
  return {
    ...base,
    llm: {
      available: true,
      model: llmGrader ? 'injected-grader' : (process.env.OPENAI_MODEL || 'gpt-4o-mini'),
      gradedCount: llmRows.length,
      failures,
      ...(llmRows.length < items.length
        ? { note: `LLM graded ${llmRows.length} of ${items.length} items (limit/failures); compare LLM metrics on that subset only.` } : {}),
      ...computeMetrics(llmRows),
      perDimension: computeDimensionMetrics(llmRows),
    },
    agreement: {
      count: llmRows.length,
      maeBetween: round1(mean(llmRows.map((r) => Math.abs(r.predicted - r.localPredicted)))),
      bandAgreementPct: round1((llmRows.filter((r) => bandOf(r.predicted) === bandOf(r.localPredicted)).length / llmRows.length) * 100),
      correlation: correlation(llmRows.map((r) => [r.localPredicted, r.predicted])),
      perDimensionMaeBetween,
    },
  };
}

// Inter-rater agreement for 2+ independent labellers:
// labelSets = [ [{id,band}], [{id,band}], ... ] -> pairwise agreement %
// and Cohen's kappa per pair, plus mean kappa. Bands only.
function interRaterAgreement(labelSets) {
  if (!Array.isArray(labelSets) || labelSets.length < 2) return null;
  const maps = labelSets.map((labels) => new Map(labels.map((l) => [l.id, l.band])));
  const pairs = [];
  for (let i = 0; i < maps.length; i++) {
    for (let j = i + 1; j < maps.length; j++) {
      const common = [...maps[i].keys()].filter((id) => maps[j].has(id));
      if (!common.length) continue;
      const agree = common.filter((id) => maps[i].get(id) === maps[j].get(id)).length;
      const po = agree / common.length;
      let pe = 0;
      for (const b of BANDS) {
        const pi = common.filter((id) => maps[i].get(id) === b).length / common.length;
        const pj = common.filter((id) => maps[j].get(id) === b).length / common.length;
        pe += pi * pj;
      }
      const kappa = pe === 1 ? 1 : (po - pe) / (1 - pe);
      pairs.push({
        labellers: [i + 1, j + 1], common: common.length,
        agreementPct: round1(po * 100),
        cohensKappa: round3(kappa),
      });
    }
  }
  if (!pairs.length) return null;
  return {
    pairs,
    meanAgreementPct: round1(mean(pairs.map((p) => p.agreementPct))),
    meanKappa: round3(mean(pairs.map((p) => p.cohensKappa))),
  };
}

module.exports = {
  runBenchmark, blindDataset, evaluateLabels, computeMetrics, computeDimensionMetrics,
  compareEvaluators, bandOf, interRaterAgreement, labelDimensionTargets,
  BANDS, BAND_TARGET, DIMENSIONS, DIMENSION_TARGETS,
};
