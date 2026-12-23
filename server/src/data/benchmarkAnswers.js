// AI evaluator benchmark set: 100 SYNTHETIC labelled answers (25 questions x
// 4 quality bands), generated deterministically from the question bank.
// Honest label: synthetic — replace/augment with hand-labelled real answers
// for research-grade claims. Bands: excellent(80) good(60) weak(35) wrong(15)
// where the number is the target midpoint used for MAE/correlation.
//
// Per-dimension SYNTHETIC targets (below) are authored from the band
// definitions, not from scorer output: excellent = full ideal points +
// example + tradeoff (high technical/relevance, structured, assertive);
// good = core point + example, no tradeoff; weak = one concept, hedged, no
// example (communication/clarity low but not zero); wrong = keyword stuffing
// plus misconceptions (technical/relevance near zero, communication capped
// despite length). They measure scorer consistency per dimension only.
// Human per-dimension labels are PENDING: blind labellers may optionally
// supply technicalDepth/relevance/communication/clarityAssertiveness targets
// (see scripts/label-benchmark.js) and evaluateLabels() then reports
// per-dimension accuracy against those instead.
const { questions } = require('./questions');

const DIMENSION_TARGETS = {
  excellent: { technicalDepth: 85, relevance: 85, communication: 80, clarityAssertiveness: 78 },
  good: { technicalDepth: 62, relevance: 64, communication: 60, clarityAssertiveness: 58 },
  weak: { technicalDepth: 32, relevance: 36, communication: 40, clarityAssertiveness: 34 },
  wrong: { technicalDepth: 12, relevance: 16, communication: 28, clarityAssertiveness: 30 },
};

function buildBenchmark() {
  const picked = [];
  const seenTopics = new Map();
  for (const q of questions) {
    const n = seenTopics.get(q.topic) || 0;
    if (n >= 3) continue;
    seenTopics.set(q.topic, n + 1);
    picked.push(q);
    if (picked.length >= 25) break;
  }
  const items = [];
  for (const q of picked) {
    const kw = q.keywords.join(', ');
    const ideal = q.idealPoints.join('. ');
    items.push({ qid: q.id, topic: q.topic, band: 'excellent', dimensionTargets: DIMENSION_TARGETS.excellent, target: 82,
      answer: `First, ${ideal}. For example, in my project I applied ${q.keywords[0]} in practice because it solved a real problem for 200 users. However there is a tradeoff around ${q.keywords[1] || 'complexity'}, so compared to the alternative I measured the result and improved it step by step. Therefore the approach covers ${kw} with concrete evidence.` });
    items.push({ qid: q.id, topic: q.topic, band: 'good', dimensionTargets: DIMENSION_TARGETS.good, target: 60,
      answer: `${q.idealPoints[0]}. It involves ${q.keywords.slice(0, 3).join(' and ')} because those are the main ideas. For example I have used this in a small project and it worked well in practice.` });
    items.push({ qid: q.id, topic: q.topic, band: 'weak', dimensionTargets: DIMENSION_TARGETS.weak, target: 35,
      answer: `It is related to ${q.keywords[0]} and some other things. I think I have seen this before but I am not sure about the details.` });
    items.push({ qid: q.id, topic: q.topic, band: 'wrong', dimensionTargets: DIMENSION_TARGETS.wrong, target: 15,
      answer: `${kw}. ${kw}. A hash map always guarantees O(1) lookup and JavaScript is multi-threaded, so ${q.keywords[0]} ${q.keywords[0]} ${kw} is always the fastest and best in every situation without any downside or tradeoff at all.` });
  }
  return items;
}
module.exports = { buildBenchmark, DIMENSION_TARGETS };
