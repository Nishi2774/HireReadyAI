// Run: node scripts/benchmark.js [--labels human-labels.json|csv]
// Default: synthetic benchmark -> BENCHMARK.md (overall + per-dimension
// synthetic metrics; human labels pending, stated in the output).
// With --labels (blind human labels from /benchmark-labelling or
// scripts/label-benchmark.js), evaluates those labels instead and writes
// BENCHMARK-human.md. Label CSV columns: id,band,target[,technicalDepth,
// relevance,communication,clarityAssertiveness],... (dimension columns
// optional; per-dimension human accuracy needs them).
// Local-vs-LLM comparison: node scripts/compare-evaluators.js [--labels f]
const fs = require('node:fs');
const path = require('node:path');
const { runBenchmark, evaluateLabels, interRaterAgreement, DIMENSIONS } = require('../server/src/services/benchmark');
const labelFiles = process.argv.reduce((acc, a, i) => (a === '--labels' ? [...acc, process.argv[i + 1]] : acc), []);
let result; let outFile = 'BENCHMARK.md'; let interRater = null;
function readLabels(file) {
  const raw = fs.readFileSync(file, 'utf8');
  let labels;
  if (file.endsWith('.csv')) {
    const lines = raw.trim().split(/\r?\n/).filter(Boolean);
    const header = lines[0].split(',').map((h) => h.trim());
    const idx = (name) => header.indexOf(name);
    // Label columns precede the quoted question/answer text, so a plain
    // comma split is safe for the fields we read.
    labels = lines.slice(1).map((line) => {
      const cols = line.split(',');
      const get = (name) => (idx(name) >= 0 ? (cols[idx(name)] || '').trim() : '');
      const num = (name) => (get(name) === '' ? undefined : Number(get(name)));
      return {
        id: get('id'), band: get('band'), target: num('target'),
        technicalDepth: num('technicalDepth'), relevance: num('relevance'),
        communication: num('communication'),
        clarityAssertiveness: num('clarityAssertiveness') ?? num('confidence'),
      };
    }).filter((l) => l.id && l.band);
  } else {
    const parsed = JSON.parse(raw);
    labels = Array.isArray(parsed) ? parsed : parsed.labels;
  }
  return labels;
}
if (labelFiles.length) {
  if (labelFiles.some((f) => !f)) { console.error('Usage: node scripts/benchmark.js --labels <a.csv> [--labels <b.csv> ...]'); process.exit(1); }
  const labelSets = labelFiles.map(readLabels);
  result = evaluateLabels(labelSets[0]);
  interRater = interRaterAgreement(labelSets);
  if (interRater) result.interRater = interRater;
  outFile = 'BENCHMARK-human.md';
} else {
  result = runBenchmark();
}
console.log(JSON.stringify(result, null, 2));
const bands = Object.keys(result.perBand);
const dimensionSection = result.perDimension
  ? `\n## Per-dimension accuracy (${result.labelSource} labels)\n\n| Dimension | Count | MAE | Correlation | Band accuracy | Avg target | Avg predicted | Calibration error |\n|---|---|---|---|---|---|---|---|\n${DIMENSIONS.filter((d) => result.perDimension[d]).map((d) => { const v = result.perDimension[d]; return `| ${d} | ${v.count} | ${v.mae} | ${v.correlation} | ${v.bandAccuracy}% | ${v.avgTarget} | ${v.avgPredicted} | ${v.calibrationError > 0 ? '+' : ''}${v.calibrationError} |`; }).join('\n')}\n`
  : `\n## Per-dimension accuracy\n\n${result.perDimensionNote || 'Per-dimension labels not supplied; per-dimension accuracy is pending.'}\n`;
const md = `# AI Evaluator Benchmark\n\n${result.dataset}\n\n| Metric | Value |\n|---|---|\n| Answers | ${result.count} |\n| Band accuracy | ${result.bandAccuracy}% |\n| MAE vs target | ${result.mae} |\n| Pearson correlation | ${result.correlation} |\n| Label source | ${result.labelSource} |\n| Human labels | ${result.humanLabels?.status || 'pending'} |\n${dimensionSection}\n## Calibration (predicted vs target)\n\n| Band | Count | Target | Avg predicted | Calibration error |\n|---|---|---|---|---|\n${bands.map((b) => { const v = result.perBand[b]; return `| ${b} | ${v.count} | ${v.target} | ${v.avgPredicted} | ${v.calibrationError > 0 ? '+' : ''}${v.calibrationError} |`; }).join('\n')}\n\n## Confusion matrix (rows = labelled, columns = predicted)\n\n|  | ${bands.join(' | ')} |\n|---|${bands.map(() => '---').join('|')}|\n${bands.map((b) => `| **${b}** | ${bands.map((p) => result.confusion[b][p]).join(' | ')} |`).join('\n')}\n\n## Precision / recall per band\n\n| Band | Precision | Recall | Support |\n|---|---|---|---|\n${bands.map((b) => `| ${b} | ${result.perClass[b].precision} | ${result.perClass[b].recall} | ${result.perClass[b].support} |`).join('\n')}\n\n${interRater ? `\n## Inter-rater agreement (${labelFiles.length} labellers)\n\nMean agreement ${interRater.meanAgreementPct}%, mean Cohen's kappa ${interRater.meanKappa}.\n\n| Labellers | Common | Agreement | Cohen's kappa |\n|---|---|---|---|\n${interRater.pairs.map((p) => `| ${p.labellers.join(' vs ')} | ${p.common} | ${p.agreementPct}% | ${p.cohensKappa} |`).join('\n')}\n` : ''}\n## Collecting independent human labels\n\nSynthetic metrics above measure consistency, not real grading accuracy. Human-labelled accuracy is pending until independent labellers label the blind set:\n\n1. Export: \`node scripts/label-benchmark.js export labels-a.csv\` (or /benchmark-labelling in the app). No bands/scores are shown.\n2. Each labeller independently fills band (excellent|good|weak|wrong), optional target 0-100, and optional per-dimension targets (technicalDepth, relevance, communication, clarityAssertiveness) for all 100 answers, without seeing evaluator output or each other's labels.\n3. Evaluate: \`node scripts/benchmark.js --labels labels-a.csv --labels labels-b.csv\` -> accuracy, MAE, correlation, per-dimension accuracy (when dimension targets supplied), calibration, confusion matrix, precision/recall, inter-rater agreement % and Cohen's kappa (2+ files). Writes BENCHMARK-human.md.\n4. Local vs LLM: \`node scripts/compare-evaluators.js [--labels labels-a.csv] [--limit 25]\` -> local and raw-LLM metrics against the same labels plus agreement. Without OPENAI_API_KEY it reports the LLM as unavailable instead of inventing numbers.\n\nGenerated ${result.generatedAt}.\n`;
fs.writeFileSync(path.join(__dirname, '..', outFile), md);
console.log(`Wrote ${outFile}`);
