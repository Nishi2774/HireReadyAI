// Local-vs-LLM evaluator comparison harness.
//   node scripts/compare-evaluators.js [--labels human-labels.csv|json]
//                                      [--limit 25] [--out BENCHMARK-compare.md]
// Grades the same answers with the local engine and the raw (unblended) LLM
// grader, reporting each against the labels (synthetic by default — human
// labels pending and stated as such) plus local<->LLM agreement.
// Without OPENAI_API_KEY the LLM side is reported unavailable; no LLM numbers
// are fabricated. --limit caps LLM-graded items (default 25, cost control);
// local metrics always cover the full set.
const fs = require('node:fs');
const path = require('node:path');
const { compareEvaluators, DIMENSIONS } = require('../server/src/services/benchmark');

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function readLabels(file) {
  const raw = fs.readFileSync(file, 'utf8');
  if (!file.endsWith('.csv')) {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : parsed.labels;
  }
  const lines = raw.trim().split(/\r?\n/).filter(Boolean);
  const header = lines[0].split(',').map((h) => h.trim());
  const idx = (name) => header.indexOf(name);
  return lines.slice(1).map((line) => {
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
}

function metricsTable(title, m) {
  if (!m) return '';
  const dims = m.perDimension
    ? `\n| Dimension | MAE | Correlation | Band accuracy |\n|---|---|---|---|\n${DIMENSIONS.filter((d) => m.perDimension[d]).map((d) => `| ${d} | ${m.perDimension[d].mae} | ${m.perDimension[d].correlation} | ${m.perDimension[d].bandAccuracy}% |`).join('\n')}\n`
    : '\nPer-dimension labels not supplied for this side.\n';
  return `## ${title}\n\n| Metric | Value |\n|---|---|\n| Answers graded | ${m.count} |\n| Band accuracy | ${m.bandAccuracy}% |\n| MAE vs target | ${m.mae} |\n| Pearson correlation | ${m.correlation} |\n${dims}`;
}

async function main() {
  const labelsFile = argValue('--labels');
  const limit = Number(argValue('--limit') || 25);
  const outFile = argValue('--out') || 'BENCHMARK-compare.md';
  const result = await compareEvaluators({
    labels: labelsFile ? readLabels(labelsFile) : null,
    limit: Number.isFinite(limit) && limit > 0 ? limit : 25,
  });
  console.log(JSON.stringify(result, null, 2));
  const llmSection = result.llm.available
    ? `${metricsTable(`LLM evaluator (raw, unblended; model: ${result.llm.model})`, result.llm)}${result.llm.note ? `\n${result.llm.note}\n` : ''}\n## Local <-> LLM agreement (${result.agreement.count} items)\n\n| Metric | Value |\n|---|---|\n| MAE between overall scores | ${result.agreement.maeBetween} |\n| Band agreement | ${result.agreement.bandAgreementPct}% |\n| Correlation | ${result.agreement.correlation} |\n${DIMENSIONS.map((d) => `| MAE between (${d}) | ${result.agreement.perDimensionMaeBetween[d]} |`).join('\n')}\n`
    : `## LLM evaluator\n\nUnavailable: ${result.llm.reason}\n`;
  const md = `# Local vs LLM Evaluator Comparison\n\nLabel source: ${result.labelSource}. Human labels: ${result.humanLabels.status}${result.humanLabels.note ? ` — ${result.humanLabels.note}` : ''}\n\n${metricsTable('Local evaluator', result.local)}\n${llmSection}\nGenerated ${result.generatedAt}.\n`;
  fs.writeFileSync(path.isAbsolute(outFile) ? outFile : path.join(__dirname, '..', outFile), md);
  console.log(`Wrote ${outFile}`);
}

main().catch((err) => { console.error(err.message); process.exit(1); });
