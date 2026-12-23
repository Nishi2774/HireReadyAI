// AI provider abstraction.
// Default: local semantic engine (scoring.js) — deterministic, offline.
// If OPENAI_API_KEY is set, the candidate's answer + question + marking rubric
// are sent to the configured OpenAI-compatible provider for semantic grading
// (disclosed in UI/README and in the `provider`/`disclosure` response fields).
// LLM scores are validated/clamped and blended 60% LLM / 40% local;
// misconceptions detected locally always cap the score. Any error -> local
// fallback. The fourth dimension is clarityAssertiveness (how clearly and
// assertively the answer is expressed); `confidence` is a deprecated alias
// kept with the identical value for backward compatibility.
const { scoreAnswer, feedbackFor, clamp, rubricFor } = require('./scoring');
const { recordAi } = require('./observability');

const DISCLOSURE_LOCAL = 'Scored locally on this server. Your answer was not sent to any external AI provider.';
const DISCLOSURE_LLM = 'Your answer was sent to the configured external AI provider for semantic grading, blended with local scoring.';
const DIMENSIONS = ['technicalDepth', 'relevance', 'communication', 'clarityAssertiveness'];

// Raw (unblended) LLM grade, or null when no key is configured / the call
// fails. Exported for the local-vs-LLM benchmark harness, which must compare
// the pure LLM judgement against the pure local one. Accepts either
// `clarityAssertiveness` or the legacy `confidence` key from the model.
async function gradeWithOpenAIRaw(question, answer) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;
  const base = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
  const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';
  const rubric = rubricFor(question);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model, temperature: 0.2, max_tokens: 500,
        messages: [
          { role: 'system', content: 'You are a strict technical interviewer grading one answer against the supplied marking rubric. Reply ONLY JSON: {"technicalDepth":0-100,"relevance":0-100,"communication":0-100,"clarityAssertiveness":0-100,"strengths":["..."],"improvements":["..."],"misconceptions":["wrong claims, if any"]}. clarityAssertiveness = how clearly and assertively the answer is expressed. Give partial credit for correct paraphrases of required concepts; penalise factual errors heavily; keyword listing, repetition and long low-substance padding score low. Correctly negating a misconception is not an error.' },
          { role: 'user', content: `Question: ${question.question}\nIdeal points: ${(question.idealPoints || []).join('; ')}\nRubric required concepts: ${rubric.requiredConcepts.map((c) => c.concept).join(', ')}\nRubric optional concepts: ${rubric.optionalConcepts.map((c) => c.concept).join(', ')}\nRubric misconceptions to watch: ${rubric.misconceptions.map((m) => m.claim).join('; ') || 'none listed'}\nExample expectation: ${rubric.exampleExpectation}\nCandidate answer: ${String(answer).slice(0, 3000)}` },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const parsed = JSON.parse(String(data?.choices?.[0]?.message?.content || '').replace(/^```json?|```$/g, '').trim());
    const clarity = parsed.clarityAssertiveness ?? parsed.confidence;
    const raw = {
      technicalDepth: parsed.technicalDepth, relevance: parsed.relevance,
      communication: parsed.communication, clarityAssertiveness: clarity,
    };
    if (!DIMENSIONS.every((d) => Number.isFinite(Number(raw[d])))) return null;
    const scores = {};
    for (const d of DIMENSIONS) scores[d] = clamp(Number(raw[d]));
    scores.confidence = scores.clarityAssertiveness; // deprecated alias
    return {
      scores,
      overall: clamp(scores.technicalDepth * 0.45 + scores.relevance * 0.25
        + scores.communication * 0.15 + scores.clarityAssertiveness * 0.15),
      misconceptions: Array.isArray(parsed.misconceptions) ? parsed.misconceptions.map(String).slice(0, 3) : [],
      strengths: Array.isArray(parsed.strengths) ? parsed.strengths.slice(0, 3).map(String) : [],
      improvements: Array.isArray(parsed.improvements) ? parsed.improvements.slice(0, 3).map(String) : [],
    };
  } catch { return null; } finally { clearTimeout(timer); }
}

async function gradeWithOpenAI(question, answer, local) {
  const raw = await gradeWithOpenAIRaw(question, answer);
  if (!raw) return null;
  const scores = {};
  for (const d of DIMENSIONS) scores[d] = clamp(raw.scores[d] * 0.6 + local.scores[d] * 0.4);
  scores.confidence = scores.clarityAssertiveness; // deprecated alias
  let overall = clamp(scores.technicalDepth * 0.45 + scores.relevance * 0.25
    + scores.communication * 0.15 + scores.clarityAssertiveness * 0.15);
  const misconceptions = [...new Set([...(local.misconceptions || []), ...raw.misconceptions])];
  if (misconceptions.length) overall = Math.min(overall, 40);
  return { scores, overall, misconceptions, strengths: raw.strengths, improvements: raw.improvements };
}

async function evaluateAnswer(question, answer) {
  const local = scoreAnswer(question, answer);
  const localFeedback = feedbackFor(question, answer, local);
  const llm = await gradeWithOpenAI(question, answer, local);
  recordAi(llm ? 'openai-semantic' : 'local-semantic', String(answer || '').length);
  const shared = {
    idealPoints: question.idealPoints || [],
    breakdown: local.breakdown, evidence: local.evidence || [],
    rubric: local.rubric, rubricAssessment: local.rubricAssessment,
  };
  if (llm) {
    return {
      scores: llm.scores, overall: llm.overall,
      strengths: llm.strengths.length ? llm.strengths : localFeedback.strengths,
      improvements: [...llm.misconceptions.map((m) => `Correctness: ${m}`), ...llm.improvements].slice(0, 5),
      misconceptions: llm.misconceptions,
      ...shared, provider: 'openai-semantic', disclosure: DISCLOSURE_LLM,
    };
  }
  return {
    scores: local.scores, overall: local.overall,
    strengths: localFeedback.strengths, improvements: localFeedback.improvements,
    misconceptions: local.misconceptions || [],
    ...shared, provider: 'local-semantic', disclosure: DISCLOSURE_LOCAL,
  };
}

module.exports = { evaluateAnswer, gradeWithOpenAI, gradeWithOpenAIRaw, DISCLOSURE_LOCAL, DISCLOSURE_LLM, DIMENSIONS };
