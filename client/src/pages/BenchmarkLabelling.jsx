import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../services/api';
import { EmptyState, ErrorState, LoadingState } from '../components/ui';

const BANDS = ['excellent', 'good', 'weak', 'wrong'];

// Blind human labelling: predicted scores and synthetic labels are never
// shown. Label each answer, export JSON, or evaluate in place.
export default function BenchmarkLabelling() {
  const [items, setItems] = useState([]);
  const [labels, setLabels] = useState({});
  const [index, setIndex] = useState(0);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [evaluating, setEvaluating] = useState(false);
  const evaluatingRef = useRef(false);

  const load = useCallback(() => {
    setLoading(true); setError('');
    api.getBenchmarkDataset()
      .then((d) => setItems(d.items || []))
      .catch((e) => setError(e.message || 'Could not load the labelling dataset.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  const labelled = useMemo(
    () => Object.entries(labels).filter(([, v]) => v.band).map(([id, v]) => ({ id, ...v })),
    [labels],
  );
  const item = items[index];

  const setLabel = (patch) => {
    if (!item) return;
    setLabels((prev) => ({ ...prev, [item.id]: { ...prev[item.id], ...patch } }));
  };
  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ labels: labelled }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'human-labels.json'; a.click();
    URL.revokeObjectURL(url);
  };
  const evaluate = async () => {
    if (evaluatingRef.current) return;
    evaluatingRef.current = true;
    setEvaluating(true);
    try {
      const data = await api.evaluateLabels(labelled);
      setResult(data.benchmark);
    } catch (e) { setError(e.message || 'Evaluation failed. Please try again.'); }
    finally { evaluatingRef.current = false; setEvaluating(false); }
  };

  if (loading) return <main className="page"><LoadingState label="Loading blind labelling dataset…" rows={5} /></main>;
  if (error && !item) return <main className="page"><ErrorState title="Couldn't load the dataset" message={error} onRetry={load} /></main>;
  if (!item) return <main className="page"><EmptyState title="No labelling items" message="The blind labelling dataset is empty right now." actionLabel="Retry" onAction={load} /></main>;

  return (
    <main className="page">
      <h1>Benchmark labelling (blind)</h1>
      <p className="muted">
        Label each answer honestly without seeing any evaluator score. {labelled.length}/{items.length} labelled.
        Aim for all 100, ideally with a second labeller for agreement checks.
      </p>
      <p className="alert" role="note">
        Honesty note: the published benchmark (98% band accuracy, MAE 2.7) is
        <strong> synthetic</strong> — it measures consistency against authored
        labels, not accuracy on real candidate answers. Human-labelled accuracy
        is <strong>pending</strong> until independent reviewers label answers
        here; results below are labelled with their source.
      </p>
      <p><strong>{index + 1}. [{item.topic}]</strong> {item.question}</p>
      <blockquote>{item.answer}</blockquote>
      <div>
        {BANDS.map((band) => (
          <button key={band} type="button" className="btn btn-ghost btn-sm" onClick={() => setLabel({ band })}
            aria-pressed={labels[item.id]?.band === band}
            aria-label={`Label this answer as ${band}`}
            style={{ fontWeight: labels[item.id]?.band === band ? 'bold' : 'normal', marginRight: 8 }}>
            {band}
          </button>
        ))}
        <label htmlFor="benchmark-target" style={{ marginLeft: 12 }}>
          Target score (0-100, optional){' '}
          <input id="benchmark-target" type="number" min="0" max="100" value={labels[item.id]?.target ?? ''}
            onChange={(e) => setLabel({ target: e.target.value === '' ? undefined : Number(e.target.value) })} />
        </label>
      </div>
      <div style={{ marginTop: 16 }}>
        <button type="button" className="btn btn-ghost btn-sm" disabled={index === 0} onClick={() => setIndex(index - 1)}>Previous</button>{' '}
        <button type="button" className="btn btn-ghost btn-sm" disabled={index >= items.length - 1} onClick={() => setIndex(index + 1)}>Next</button>{' '}
        <button type="button" className="btn btn-ghost btn-sm" disabled={!labelled.length} onClick={exportJson}>Export labels JSON</button>{' '}
        <button type="button" className="btn btn-primary btn-sm" disabled={!labelled.length || evaluating} aria-busy={evaluating} onClick={evaluate}>{evaluating ? 'Evaluating…' : 'Evaluate my labels'}</button>
      </div>
      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {result && (
        <section>
          <h2>Results vs your labels (source: {result.labelSource || 'human'})</h2>
          <p>{result.dataset}</p>
          <p>Band accuracy <strong>{result.bandAccuracy}%</strong> · MAE {result.mae} · Correlation {result.correlation} · {result.count} answers</p>
          <ul>
            {Object.entries(result.perBand).map(([band, v]) => (
              <li key={band}>{band}: avg predicted {v.avgPredicted} vs target {v.target} (calibration {v.calibrationError > 0 ? '+' : ''}{v.calibrationError}), precision {result.perClass[band].precision}, recall {result.perClass[band].recall}</li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
