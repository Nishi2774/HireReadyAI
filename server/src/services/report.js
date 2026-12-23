// Interview report + 30-day plan generation from answer history / skill gaps.
const avg = (xs) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);

const TOPIC_TASKS = {
  DSA: ['Solve 2 array/string problems daily (hash map, two pointers)', 'Revise binary search, stacks/queues, linked lists', 'One timed mock: 2 problems in 45 minutes'],
  JavaScript: ['Revise closures, event loop, promises with examples', 'Write debounce/throttle and polyfills from scratch', 'Explain 5 JS concepts aloud in 2 minutes each'],
  React: ['Rebuild a small app with hooks: state, effects, forms', 'Practice memo/useMemo and list keys questions', 'Explain rendering, Context vs Redux tradeoffs'],
  Node: ['Build a REST API with auth, validation, error handling', 'Revise middleware, JWT security, env config', 'Add rate limiting and tests to your API'],
  DBMS: ['Practice 10 SQL queries: joins, GROUP BY, window functions', 'Revise normalization, indexing, ACID', 'Design schemas for 2 apps and justify choices'],
  OS: ['Revise process vs thread, deadlock, virtual memory', 'Explain scheduling and race conditions aloud', 'Answer 10 OS rapid-fire questions'],
  CN: ['Revise TCP/UDP, DNS, HTTPS/TLS, CORS', 'Trace a URL request end to end', 'Memorize HTTP status families with examples'],
  OOP: ['Revise 4 pillars + SOLID with code examples', 'Practice inheritance vs composition tradeoffs', 'Explain 2 design patterns you have used'],
  'System Design': ['Design URL shortener + chat on paper', 'Revise caching, load balancing, queues', 'Practice capacity estimation basics'],
  HR: ['Write and rehearse STAR stories (3)', 'Prepare tell-me-about-yourself in 2 minutes', 'Research target companies and role fit'],
  'Project Viva': ['Write a 1-page project brief: problem, stack, tradeoffs', 'Rehearse data-flow and scaling answers', 'List security measures and honest gaps'],
};
const DEFAULT_TASKS = ['Study core concepts with examples', 'Practice 5 interview questions aloud', 'Build a small proof-of-concept and note tradeoffs'];

function tasksFor(focus) {
  return TOPIC_TASKS[focus] || [
    `Learn ${focus} fundamentals with official docs / a focused course`,
    `Build a mini-project using ${focus} and push it to GitHub`,
    `Practice 5 ${focus} interview questions aloud and note weak spots`,
  ];
}

function generatePlan(focusAreas = []) {
  const focus = [...new Set(focusAreas.filter(Boolean))];
  const weeks = [];
  for (let w = 0; w < 4; w++) {
    const primary = focus[w] || focus[w % Math.max(1, focus.length)] || ['DSA', 'JavaScript', 'Project Viva', 'HR'][w];
    const secondary = focus[w + 4];
    const tasks = [...tasksFor(primary)];
    if (secondary && secondary !== primary) tasks.push(`Also start ${secondary}: ${tasksFor(secondary)[0].toLowerCase()}`);
    if (w === 3) tasks.push('Full mock interview (Mixed, Medium) + revise your report gaps', 'Final resume polish: quantify project impact');
    weeks.push({ week: w + 1, focus: primary, tasks });
  }
  return weeks;
}

function buildReport(interview) {
  const answers = interview.answers || [];
  const scored = answers.filter((a) => !a.skipped);
  const categoryScores = {
    technicalDepth: avg(answers.map((a) => a.scores?.technicalDepth || 0)),
    relevance: avg(answers.map((a) => a.scores?.relevance || 0)),
    communication: avg(answers.map((a) => a.scores?.communication || 0)),
    // clarityAssertiveness is the dimension name; confidence is its
    // deprecated alias (identical value) for older clients/records.
    clarityAssertiveness: avg(answers.map((a) => a.scores?.clarityAssertiveness ?? a.scores?.confidence ?? 0)),
    confidence: avg(answers.map((a) => a.scores?.clarityAssertiveness ?? a.scores?.confidence ?? 0)),
  };
  const overallScore = avg(answers.map((a) => a.overall || 0));

  const byTopic = {};
  for (const a of answers) {
    (byTopic[a.topic] = byTopic[a.topic] || []).push(a.overall || 0);
  }
  const topicAvg = Object.entries(byTopic).map(([topic, xs]) => ({ topic, score: avg(xs) }));
  const strengths = topicAvg.filter((t) => t.score >= 65).sort((a, b) => b.score - a.score).map((t) => t.topic);
  const gaps = topicAvg.filter((t) => t.score < 55).sort((a, b) => a.score - b.score).map((t) => t.topic);
  if (categoryScores.communication >= 70) strengths.push('Communication');
  if (categoryScores.technicalDepth < 50 && !gaps.includes('Technical depth')) gaps.push('Technical depth');

  const verdict = !answers.length
    ? 'No answers recorded — take a full mock to get a verdict.'
    : overallScore >= 80 ? 'Interview-ready: polish and apply with confidence.'
    : overallScore >= 65 ? 'Nearly ready: fix the gaps below and you are set.'
    : overallScore >= 45 ? 'Getting there: focused practice on weak topics will move you fast.'
    : 'Early stage: follow the 30-day plan, then retake this mock.';

  return {
    overallScore, categoryScores,
    strengths: [...new Set(strengths)],
    gaps: [...new Set(gaps)],
    verdict,
    plan30: generatePlan(gaps.length ? gaps : topicAvg.sort((a, b) => a.score - b.score).map((t) => t.topic)),
    answeredCount: scored.length,
    skippedCount: answers.length - scored.length,
  };
}

module.exports = { buildReport, generatePlan, avg };
