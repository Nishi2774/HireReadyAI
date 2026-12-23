import { ScoreBar, humanize } from './ui';

// What each dimension actually measures, in plain language, so a number is
// never shown without its meaning. Keyed by canonical dimension name.
export const DIMENSION_EXPLANATIONS = {
  technicalDepth:
    'How correctly and deeply you explained the underlying concepts — mechanisms, trade-offs and edge cases, not just naming keywords.',
  relevance:
    'How directly your answer addressed the question asked, covering the points a strong answer is expected to cover.',
  communication:
    'How clearly the answer was structured and explained — ordering, signposting and examples a listener can follow.',
  clarityAssertiveness:
    'How clearly and directly you stated your points, based on wording signals in the answer text (e.g. hedging vs. direct statements, concrete numbers/examples).',
};

export const CLARITY_LIMITATION_NOTE =
  'Note on “Clarity & assertiveness”: this is inferred from the wording of your written/transcribed answer only. ' +
  'It does not measure your actual confidence, voice, body language or personality, and it can under-rate ' +
  'careful, nuanced phrasing or non-native phrasing. Treat it as a prompt to state conclusions directly, not as a judgement of you.';

const ORDER = ['technicalDepth', 'relevance', 'communication', 'clarityAssertiveness'];

// Normalise a scores object from the API: the backend renamed
// confidence -> clarityAssertiveness and keeps confidence as an alias, so
// accept either (prefer the new name) and never show the dimension twice.
export function normalizeScores(scores) {
  if (!scores || typeof scores !== 'object') return [];
  const merged = { ...scores };
  if (merged.clarityAssertiveness == null && merged.confidence != null) {
    merged.clarityAssertiveness = merged.confidence;
  }
  delete merged.confidence;
  const known = ORDER.filter((k) => merged[k] != null).map((k) => [k, merged[k]]);
  const extra = Object.entries(merged).filter(([k, v]) => !ORDER.includes(k) && v != null);
  return [...known, ...extra];
}

function rubricEntries(rubric) {
  if (!rubric) return [];
  if (typeof rubric === 'string') return [['Rubric feedback', rubric]];
  if (Array.isArray(rubric)) {
    return rubric
      .map((item) => {
        if (typeof item === 'string') return [null, item];
        if (item && typeof item === 'object') {
          const label = item.dimension || item.criterion || item.label || item.name || null;
          const text = item.feedback || item.comment || item.note || item.description || item.text || '';
          const score = item.score != null ? ` (${Math.round(item.score)}/100)` : '';
          return [label ? `${humanize(label)}${score}` : null, String(text)];
        }
        return [null, String(item)];
      })
      .filter(([, text]) => text);
  }
  if (typeof rubric === 'object') {
    return Object.entries(rubric)
      .map(([key, value]) => {
        if (typeof value === 'string') return [humanize(key), value];
        if (value && typeof value === 'object') {
          const text = value.feedback || value.comment || value.note || value.description || '';
          const score = value.score != null ? ` (${Math.round(value.score)}/100)` : '';
          return [`${humanize(key)}${score}`, String(text)];
        }
        return [humanize(key), String(value ?? '')];
      })
      .filter(([, text]) => text);
  }
  return [];
}

// Renders rubric feedback if the API provides it under any of the usual keys.
export function RubricFeedback({ source }) {
  if (!source || typeof source !== 'object') return null;
  const rubric = source.rubricFeedback ?? source.rubric ?? source.dimensionFeedback ?? source.explanations;
  const entries = rubricEntries(rubric);
  if (!entries.length) return null;
  return (
    <div className="rubric-feedback">
      <h3>Rubric feedback</h3>
      <ul className="tick-list">
        {entries.map(([label, text], i) => (
          <li key={i}>{label ? <><strong>{label}:</strong> {text}</> : text}</li>
        ))}
      </ul>
    </div>
  );
}

// Score bars + per-dimension explanation + clarity limitation note.
// `source` is the feedback/report object (for rubric feedback), `scores`
// defaults to source.scores / source.categoryScores.
export default function ScoreBreakdown({ scores, source, showExplanations = true, showLimitation = true }) {
  const entries = normalizeScores(scores ?? source?.scores ?? source?.categoryScores);
  if (!entries.length) return null;
  const hasClarity = entries.some(([k]) => k === 'clarityAssertiveness');
  return (
    <div className="score-breakdown">
      {entries.map(([key, value]) => (
        <div key={key} className="score-dimension">
          <ScoreBar label={humanize(key)} value={value} />
          {showExplanations && DIMENSION_EXPLANATIONS[key] && (
            <p className="score-explanation">{DIMENSION_EXPLANATIONS[key]}</p>
          )}
        </div>
      ))}
      {hasClarity && showLimitation && <p className="score-limitation">{CLARITY_LIMITATION_NOTE}</p>}
      <RubricFeedback source={source} />
    </div>
  );
}
