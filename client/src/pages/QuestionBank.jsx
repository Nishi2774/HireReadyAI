import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { EmptyState, ErrorBanner, ROLES, LoadingState, humanize } from '../components/ui';

const TOPICS = ['', 'JavaScript', 'React', 'Node.js', 'Databases', 'Data Structures', 'Algorithms', 'System Design', 'Behavioral', 'HR', 'CSS', 'APIs', 'Testing'];

export default function QuestionBank() {
  const [filters, setFilters] = useState({ topic: '', role: '', difficulty: '' });
  const [questions, setQuestions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revealed, setRevealed] = useState({});

  const load = useCallback(async (params) => {
    setLoading(true); setError('');
    try {
      const data = await api.getQuestions(params);
      setQuestions(data.questions || []);
      setRevealed({});
    } catch (err) {
      setError(err.message || 'Could not load questions.');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(filters); }, [filters, load]);

  const set = (key) => (e) => setFilters((f) => ({ ...f, [key]: e.target.value }));

  return (
    <main className="page">
      <div className="page-head">
        <p className="eyebrow">Question bank</p>
        <h1>Drill the questions that trip you up</h1>
        <p className="muted">Think through your answer first, then reveal the hint to check your direction.</p>
      </div>

      <div className="filter-bar" role="search">
        <label className="field" htmlFor="qb-topic">
          <span>Topic</span>
          <select id="qb-topic" value={filters.topic} onChange={set('topic')}>
            {TOPICS.map((t) => <option key={t || 'all'} value={t}>{t || 'All topics'}</option>)}
          </select>
        </label>
        <label className="field" htmlFor="qb-role">
          <span>Role</span>
          <select id="qb-role" value={filters.role} onChange={set('role')}>
            <option value="">All roles</option>
            {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </label>
        <label className="field" htmlFor="qb-difficulty">
          <span>Difficulty</span>
          <select id="qb-difficulty" value={filters.difficulty} onChange={set('difficulty')}>
            <option value="">All difficulties</option>
            <option value="easy">Easy</option>
            <option value="medium">Medium</option>
            <option value="hard">Hard</option>
          </select>
        </label>
      </div>

      <ErrorBanner message={error} onRetry={() => load(filters)} />
      {loading ? <LoadingState label="Loading questions…" rows={5} /> : questions.length === 0 ? (
        <EmptyState title="No questions match those filters" message="Try a broader topic or difficulty — or start a full mock interview instead."
          actionLabel="Start mock interview" actionTo="/interview/start" />
      ) : (
        <>
          <p className="muted">{questions.length} question{questions.length === 1 ? '' : 's'}</p>
          <div className="list-rows">
            {questions.map((q) => {
              const qid = q.id || q._id;
              const open = Boolean(revealed[qid]);
              return (
                <article key={qid} className="card card-hover">
                  <div className="row-meta" style={{ marginBottom: '0.5rem' }}>
                    {q.topic && <span className="badge">{q.topic}</span>}
                    {q.role && <span className="badge">{q.role}</span>}
                    {q.difficulty && <span className={`badge badge-${q.difficulty}`}>{q.difficulty}</span>}
                    {q.type && <span className="badge">{humanize(q.type)}</span>}
                  </div>
                  <h3 style={{ fontSize: '1.1rem' }}>{q.question}</h3>
                  {q.hint ? (
                    <>
                      <button type="button" className="btn btn-ghost btn-sm" aria-expanded={open} aria-controls={`hint-${qid}`}
                        aria-label={`${open ? 'Hide' : 'Reveal'} hint for: ${q.question}`}
                        onClick={() => setRevealed((r) => ({ ...r, [qid]: !open }))}>
                        {open ? 'Hide hint' : 'Reveal hint'}
                      </button>
                      {open && <p className="alert alert-info" id={`hint-${qid}`} style={{ marginTop: '0.8rem' }}>💡 {q.hint}</p>}
                    </>
                  ) : <p className="muted">No hint for this one — trust your structure.</p>}
                </article>
              );
            })}
          </div>
          <p style={{ marginTop: '1.2rem' }}>Want scored feedback instead? <Link to="/interview/start">Start a mock interview →</Link></p>
        </>
      )}
    </main>
  );
}
