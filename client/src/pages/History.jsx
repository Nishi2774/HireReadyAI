import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { EmptyState, ErrorBanner, LoadingState, formatDate, humanize } from '../components/ui';

export default function History() {
  const [interviews, setInterviews] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const data = await api.getInterviews();
      setInterviews(data.interviews || []);
    } catch (err) {
      setError(err.message || 'Could not load your interview history.');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  return (
    <main className="page">
      <div className="page-head">
        <p className="eyebrow">History</p>
        <h1>Your past interviews</h1>
        <p className="muted">Revisit reports, or resume a session you left mid-way.</p>
        <Link className="btn btn-primary" to="/interview/start">Start a new interview</Link>
      </div>
      <ErrorBanner message={error} onRetry={load} />
      {loading ? <LoadingState label="Loading interview history…" rows={5} /> : interviews.length === 0 ? (
        <EmptyState title="No interviews yet" message="Once you complete a mock interview it will show up here with its score and report."
          actionLabel="Start your first interview" actionTo="/interview/start" />
      ) : (
        <div className="list-rows">
          {interviews.map((iv) => {
            const id = iv.id || iv._id;
            const score = iv.report?.overallScore ?? iv.overallScore;
            const done = iv.status === 'completed';
            return (
              <article key={id} className="card row-card">
                <div>
                  <h3>{iv.role || 'Interview'} <span className="badge">{humanize(iv.type || 'mixed')}</span>{' '}
                    {iv.difficulty && <span className={`badge badge-${iv.difficulty}`}>{iv.difficulty}</span>}
                  </h3>
                  <div className="row-meta">
                    <span>{formatDate(iv.createdAt || iv.date)}</span>
                    <span>{done ? 'Completed' : humanize(iv.status || 'in progress')}</span>
                    {iv.totalQuestions != null && <span>{iv.answers?.length ?? iv.currentIndex ?? 0}/{iv.totalQuestions} answered</span>}
                    {score != null && <span><strong>{Math.round(score)}/100</strong></span>}
                  </div>
                </div>
                <div className="btn-row">
                  {!done && <Link className="btn btn-primary btn-sm" to={`/interviews/${id}`}>Resume</Link>}
                  <Link className="btn btn-ghost btn-sm" to={`/interviews/${id}/report`}>Report</Link>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </main>
  );
}
