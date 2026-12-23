import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { EmptyState, ErrorBanner, LoadingState } from '../components/ui';

export default function CodingList() {
  const [problems, setProblems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [difficulty, setDifficulty] = useState('');
  const [search, setSearch] = useState('');
  const [submissions, setSubmissions] = useState([]);
  const [report, setReport] = useState(null);
  const [reportBusyId, setReportBusyId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const data = await api.getProblems();
      setProblems(data.problems || []);
      api.getSubmissions().then((d) => setSubmissions(d.submissions || [])).catch(() => {});
    } catch (err) {
      setError(err.message || 'Could not load coding problems.');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const filtered = useMemo(() => problems.filter((p) => {
    if (difficulty && p.difficulty !== difficulty) return false;
    if (search && !`${p.title} ${p.topic || ''}`.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  }), [problems, difficulty, search]);

  return (
    <main className="page">
      <div className="page-head">
        <p className="eyebrow">Coding practice</p>
        <h1>Problems that show up in interviews</h1>
        <p className="muted">Write JavaScript, run it against sample tests, then submit for a score.</p>
      </div>
      <ErrorBanner message={error} onRetry={load} />
      <div className="filter-bar">
        <label className="field" htmlFor="coding-search">
          <span>Search</span>
          <input id="coding-search" type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Title or topic…" />
        </label>
        <label className="field" htmlFor="coding-difficulty">
          <span>Difficulty</span>
          <select id="coding-difficulty" value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
            <option value="">All difficulties</option>
            <option value="easy">Easy</option>
            <option value="medium">Medium</option>
            <option value="hard">Hard</option>
          </select>
        </label>
      </div>
      {submissions.length > 0 && (
        <section className="card card-hover" style={{ marginBottom: '1rem' }}>
          <h2>Submission history</h2>
          <div className="list-rows">
            {submissions.map((sub) => (
              <div key={sub.id} className="row-card">
                <div><strong>{sub.title || sub.problemId}</strong>
                  <div className="row-meta"><span>{sub.passedCount}/{sub.total} tests</span><span>Score {sub.score}</span><span>{sub.solved ? 'Solved ✓' : 'Not solved'}</span></div>
                </div>
                <button type="button" className="btn btn-ghost btn-sm" disabled={reportBusyId === sub.id}
                  aria-label={`View test report for ${sub.title || sub.problemId}`}
                  onClick={() => {
                    if (reportBusyId) return;
                    setReportBusyId(sub.id); setError('');
                    api.getSubmission(sub.id)
                      .then((d) => setReport(d.submission))
                      .catch((err) => setError(err.message || 'Could not load that test report.'))
                      .finally(() => setReportBusyId(null));
                  }}>{reportBusyId === sub.id ? 'Loading…' : 'Test report'}</button>
              </div>
            ))}
          </div>
          {report && (
            <div style={{ marginTop: '0.8rem' }} aria-live="polite">
              <h3>{report.title} — {report.passedCount}/{report.total} passed</h3>
              <ul className="tick-list">
                {(report.results || []).map((r, i) => (
                  <li key={i}>{r.hidden ? 'Hidden test' : `Sample test ${i + 1}`}: {r.passed ? 'passed ✓' : `failed — ${r.error || 'wrong answer'}`}</li>
                ))}
              </ul>
              <pre style={{ overflowX: 'auto' }}>{report.code}</pre>
            </div>
          )}
        </section>
      )}
      {loading ? <LoadingState label="Loading coding problems…" rows={5} /> : filtered.length === 0 ? (
        <EmptyState title={problems.length ? 'No problems match those filters' : 'No problems available yet'}
          message={problems.length ? 'Try clearing the search or choosing a different difficulty.' : 'Check back soon — or drill theory in the question bank meanwhile.'}
          actionLabel="Browse question bank" actionTo="/questions" />
      ) : (
        <div className="list-rows">
          {filtered.map((p) => (
            <article key={p.id || p._id} className="card row-card">
              <div>
                <h3>{p.title}</h3>
                <div className="row-meta">
                  {p.topic && <span>{p.topic}</span>}
                  {p.difficulty && <span className={`badge badge-${p.difficulty}`}>{p.difficulty}</span>}
                  {p.solved && <span className="pass">Solved ✓</span>}
                </div>
              </div>
              <Link className="btn btn-primary btn-sm" to={`/coding/${p.id || p._id}`}>Solve</Link>
            </article>
          ))}
        </div>
      )}
    </main>
  );
}
