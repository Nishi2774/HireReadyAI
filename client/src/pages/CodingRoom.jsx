import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../services/api';
import { useToast } from '../components/Toast';
import { EmptyState, ErrorBanner, LoadingState } from '../components/ui';
import { clearDraft, codingDraftKey, loadDraft, saveDraft } from '../services/drafts';

function starterOf(problem) {
  const s = problem?.starterCode;
  if (!s) return '// Write your solution here\n';
  if (typeof s === 'string') return s;
  return s.javascript || s.js || Object.values(s)[0] || '// Write your solution here\n';
}

function exampleText(ex) {
  if (typeof ex === 'string') return ex;
  const parts = [];
  if (ex.input !== undefined) parts.push(`Input: ${typeof ex.input === 'string' ? ex.input : JSON.stringify(ex.input)}`);
  if (ex.output !== undefined) parts.push(`Output: ${typeof ex.output === 'string' ? ex.output : JSON.stringify(ex.output)}`);
  if (ex.expected !== undefined) parts.push(`Expected: ${typeof ex.expected === 'string' ? ex.expected : JSON.stringify(ex.expected)}`);
  if (ex.explanation) parts.push(`Explanation: ${ex.explanation}`);
  return parts.join('\n') || JSON.stringify(ex, null, 2);
}

const cell = (v) => (v === undefined || v === null ? '—' : typeof v === 'string' ? v : JSON.stringify(v));

export default function CodingRoom() {
  const { id } = useParams();
  const { toast } = useToast();
  const [problem, setProblem] = useState(null);
  const [code, setCode] = useState('');
  const [result, setResult] = useState(null);
  const [resultKind, setResultKind] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [errorRetryable, setErrorRetryable] = useState(false);
  const [draftRestored, setDraftRestored] = useState(false);
  const editorRef = useRef(null);
  const busyRef = useRef(''); // synchronous double-submit guard
  const draftReadyRef = useRef(false);

  const load = useCallback(async () => {
    setLoading(true); setError(''); setErrorRetryable(false);
    try {
      const data = await api.getProblem(id);
      const p = data.problem || data;
      setProblem(p);
      const draft = loadDraft(codingDraftKey(id));
      if (draft && draft !== starterOf(p)) {
        setCode(draft);
        setDraftRestored(true);
      } else {
        setCode(starterOf(p));
        setDraftRestored(false);
      }
      draftReadyRef.current = true;
    } catch (err) {
      setError(err.message || 'Could not load this problem.');
      setErrorRetryable(true);
    } finally { setLoading(false); }
  }, [id]);

  // Persist code edits so refresh/failure/expiry never loses work.
  useEffect(() => {
    if (draftReadyRef.current && problem) saveDraft(codingDraftKey(id), code);
  }, [code, id, problem]);

  useEffect(() => { load(); }, [load]);

  const run = async (kind) => {
    if (busyRef.current || !problem) return;
    busyRef.current = kind;
    setBusy(kind); setError(''); setErrorRetryable(false);
    try {
      const payload = { problemId: problem.id || problem._id || id, code };
      const data = kind === 'run' ? await api.runCode(payload) : await api.submitCode(payload);
      setResult(data);
      setResultKind(kind);
      if (kind === 'submit') {
        // Submitted successfully: the draft has served its purpose.
        clearDraft(codingDraftKey(id));
        setDraftRestored(false);
      }
      if (kind === 'submit') {
        toast(data.passedCount === data.total ? 'All tests passed — problem solved!' : `Submitted: ${data.passedCount}/${data.total} tests passed.`,
          data.passedCount === data.total ? 'success' : 'error');
      }
    } catch (err) {
      setError(`${err.message || `Could not ${kind} your code.`} Your code is kept below and saved as a draft — press ${kind === 'submit' ? 'Submit solution' : 'Run'} to retry.`);
    } finally { busyRef.current = ''; setBusy(''); }
  };

  const resetCode = () => {
    if (busyRef.current) return;
    clearDraft(codingDraftKey(id));
    setDraftRestored(false);
    setCode(starterOf(problem));
  };

  const onEditorKeyDown = (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const el = editorRef.current;
      const { selectionStart, selectionEnd } = el;
      const next = `${code.slice(0, selectionStart)}  ${code.slice(selectionEnd)}`;
      setCode(next);
      requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = selectionStart + 2; });
    }
  };

  if (loading) return <main className="page"><LoadingState label="Loading coding problem…" rows={6} /></main>;

  return (
    <main className="page">
      <p><Link to="/coding">← All problems</Link></p>
      <ErrorBanner message={error} onRetry={errorRetryable ? load : undefined} />
      {!problem ? (
        <EmptyState title="Problem not found" message="It may have been removed. Pick another from the list."
          actionLabel="Back to problems" actionTo="/coding" />
      ) : (
        <div className="grid grid-2" style={{ alignItems: 'start' }}>
          <section className="card">
            <h1 style={{ fontSize: '1.6rem' }}>{problem.title}</h1>
            <div className="row-meta" style={{ marginBottom: '0.9rem' }}>
              {problem.topic && <span className="badge">{problem.topic}</span>}
              {problem.difficulty && <span className={`badge badge-${problem.difficulty}`}>{problem.difficulty}</span>}
            </div>
            <p style={{ whiteSpace: 'pre-wrap' }}>{problem.description}</p>
            {problem.examples?.length > 0 && (
              <>
                <h2 style={{ fontSize: '1.1rem', marginTop: '1.1rem' }}>Examples</h2>
                {problem.examples.map((ex, i) => (
                  <div key={i} className="example-box">{exampleText(ex)}</div>
                ))}
              </>
            )}
            {problem.sampleTests?.length > 0 && (
              <>
                <h2 style={{ fontSize: '1.1rem', marginTop: '1.1rem' }}>Sample tests</h2>
                {problem.sampleTests.map((t, i) => (
                  <div key={i} className="example-box">{`Input: ${cell(t.input)}\nExpected: ${cell(t.expected)}`}</div>
                ))}
              </>
            )}
          </section>

          <section className="card">
            <label className="field" htmlFor="code-editor">
              <span>Your solution <span className="muted">(JavaScript)</span></span>
              <textarea id="code-editor" ref={editorRef} className="code-editor" value={code}
                onChange={(e) => setCode(e.target.value)} onKeyDown={onEditorKeyDown}
                spellCheck={false} autoCapitalize="off" autoCorrect="off"
                aria-describedby="editor-hint" />
              <span className="hint" id="editor-hint">Tab inserts two spaces. Run checks sample tests; Submit scores against the full set. Draft auto-saves on this device.</span>
              {draftRestored && <span className="draft-note" role="status">Draft restored from this device — it clears after a successful submit, or use Reset code to start over.</span>}
            </label>
            <div className="btn-row">
              <button type="button" className="btn btn-ghost" onClick={() => run('run')} disabled={busy !== ''}>
                {busy === 'run' ? 'Running…' : '▶ Run'}
              </button>
              <button type="button" className="btn btn-primary" onClick={() => run('submit')} disabled={busy !== ''} aria-busy={busy === 'submit'}>
                {busy === 'submit' ? 'Submitting…' : 'Submit solution'}
              </button>
              <button type="button" className="btn btn-ghost" onClick={resetCode} disabled={busy !== ''}>
                Reset code
              </button>
            </div>

            {result && (
              <div style={{ marginTop: '1.2rem' }} aria-live="polite">
                <h2 style={{ fontSize: '1.15rem' }}>
                  {resultKind === 'submit' ? 'Submission result' : 'Run result'}:{' '}
                  <span className={result.passedCount === result.total ? 'pass' : 'fail'}>
                    {result.passedCount}/{result.total} passed
                  </span>
                  {result.score != null && <span className="muted"> · Score {Math.round(result.score)}/100</span>}
                </h2>
                {result.results?.length > 0 && (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr><th scope="col">#</th><th scope="col">Result</th><th scope="col">Input</th><th scope="col">Expected</th><th scope="col">Actual</th></tr>
                      </thead>
                      <tbody>
                        {result.results.map((r, i) => (
                          <tr key={i}>
                            <td>{i + 1}</td>
                            <td className={r.passed ? 'pass' : 'fail'}>{r.passed ? '✓ Pass' : '✗ Fail'}{r.error ? <div className="mono">{r.error}</div> : null}</td>
                            <td><code>{cell(r.input)}</code></td>
                            <td><code>{cell(r.expected)}</code></td>
                            <td><code>{cell(r.actual)}</code></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
