// Blind human-labelling helper (no predicted scores are ever shown).
//   node scripts/label-benchmark.js export [labels.csv]
//     -> CSV with id,band,target,technicalDepth,relevance,communication,
//        clarityAssertiveness,topic,question,answer (label columns blank)
//        Fill band (excellent|good|weak|wrong), optionally target 0-100 and
//        optionally per-dimension targets 0-100, in a spreadsheet WITHOUT
//        looking at evaluator output. Per-dimension human accuracy is
//        reported only when those columns are filled.
//   node scripts/benchmark.js --labels labels.csv
//     -> accuracy, MAE, correlation, calibration, confusion, precision/recall
// Or use the in-app page: /benchmark-labelling (export/import JSON).
const fs = require('node:fs');
const { blindDataset } = require('../server/src/services/benchmark');

const cmd = process.argv[2] || 'export';
if (cmd !== 'export') {
  console.error('Usage: node scripts/label-benchmark.js export [labels.csv]');
  process.exit(1);
}
const out = process.argv[3] || 'human-labels.csv';
const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;
const rows = blindDataset().map((i) => [i.id, '', '', '', '', '', '', i.topic, esc(i.question), esc(i.answer)].join(','));
fs.writeFileSync(out, `id,band,target,technicalDepth,relevance,communication,clarityAssertiveness,topic,question,answer\n${rows.join('\n')}\n`);
console.log(`Wrote ${rows.length} blind items to ${out}. Fill band/target, then run: node scripts/benchmark.js --labels ${out}`);
