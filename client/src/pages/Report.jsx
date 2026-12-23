import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { api } from '../services/api';
import { EmptyState, ErrorBanner, LoadingState, formatDate, humanize } from '../components/ui';
import ScoreBreakdown from '../components/ScoreBreakdown';
import { PlanWeeks } from './Plan';

export default function Report() {
  const { id } = useParams();
  const location = useLocation();
  const [interview, setInterview] = useState(null);
  const [report, setReport] = useState(location.state?.report || null);
  const [loading, setLoading] = useState(true);
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState('');
  const endingRef = useRef(false);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const data = await api.getInterview(id);
      const iv = data.interview || data;
      setInterview(iv);
      setReport((r) => (r && Object.keys(r).length ? r : iv.report || data.report || null));
    } catch (err) {
      if (!location.state?.report) setError(err.message || 'Could not load this report.');
    } finally { setLoading(false); }
  }, [id, location.state]);

  useEffect(() => { load(); }, [load]);

  const finishNow = async () => {
    if (endingRef.current) return;
    endingRef.current = true;
    setEnding(true); setError('');
    try {
      const data = await api.endInterview(id);
      setReport(data.report || data.interview?.report || null);
      if (data.interview) setInterview(data.interview);
    } catch (err) {
      setError(err.message || 'Could not generate the report.');
    } finally { endingRef.current = false; setEnding(false); }
  };

  if (loading && !report) return <main className="page"><LoadingState label="Loading your report…" rows={6} /></main>;

  const answers = interview?.answers || [];
  const plan = report?.plan30 || report?.plan || [];

  return (
    <main className="page">
      <div className="page-head">
        <p className="eyebrow">Interview report</p>
        <h1>{interview?.role || 'Your interview'}{interview?.type ? ` · ${humanize(interview.type)}` : ''}</h1>
        {interview?.createdAt && <p className="muted">{formatDate(interview.createdAt)} · {interview.status || 'completed'}</p>}
      </div>

      <ErrorBanner message={error} onRetry={load} />

      {!report || Object.keys(report).length === 0 ? (
        <div className="card">
          <EmptyState title="No report yet"
            message="This interview has not been finished, so there is no report to show. End it now to generate one from the answers so far, or jump back into the room." />
          <div className="btn-row" style={{ justifyContent: 'center', marginTop: '1rem' }}>
            <Link className="btn btn-primary" to={`/interviews/${id}`}>Back to interview room</Link>
            <button type="button" className="btn btn-ghost" onClick={finishNow} disabled={ending}>
              {ending ? 'Generating…' : 'End & generate report'}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-2" style={{ alignItems: 'start' }}>
            <section className="card" style={{ textAlign: 'center' }}>
              <div className="stat-label">Overall score</div>
              <div className="big-score">{Math.round(report.overallScore ?? 0)}<span className="unit" style={{ fontSize: '1.2rem', color: 'var(--muted)' }}> / 100</span></div>
              {report.verdict && <p className="verdict" style={{ marginTop: '0.8rem' }}>{report.verdict}</p>}
              <div className="btn-row" style={{ justifyContent: 'center', marginTop: '1rem' }}>
                <Link className="btn btn-primary" to="/interview/start">Practise again</Link>
                <Link className="btn btn-ghost" to="/dashboard">Dashboard</Link>
              </div>
            </section>

            <section className="card">
              <h2>Category scores</h2>
              {report.categoryScores && Object.keys(report.categoryScores).length ? (
                <ScoreBreakdown scores={report.categoryScores} source={report} />
              ) : <p className="muted">Category breakdown is not available for this interview.</p>}
            </section>
          </div>

          <div className="grid grid-2">
            <section className="card">
              <h2>Strengths</h2>
              {report.strengths?.length ? (
                <ul className="tick-list">{report.strengths.map((s, i) => <li key={i}>{s}</li>)}</ul>
              ) : <p className="muted">No strengths recorded.</p>}
            </section>
            <section className="card">
              <h2>Gaps to close</h2>
              {report.gaps?.length ? (
                <ul className="tick-list gaps">{report.gaps.map((s, i) => <li key={i}>{s}</li>)}</ul>
              ) : <p className="muted">No gaps flagged — excellent.</p>}
            </section>
          </div>

          {answers.length > 0 && (
            <section className="card">
              <h2>Question-by-question review</h2>
              <div className="list-rows">
                {answers.map((a, i) => {
                  const qText = a.question?.question || a.questionText || a.question || `Question ${i + 1}`;
                  const fb = a.feedback || {};
                  const overall = fb.overall ?? a.score ?? a.overall;
                  return (
                    <article key={a.id || a._id || i} className="card" style={{ boxShadow: 'none' }}>
                      <div className="row-card">
                        <h3>{i + 1}. {String(qText)}</h3>
                        {overall != null && <span className="badge">{Math.round(overall)}/100</span>}
                        {a.skipped && <span className="badge badge-medium">Skipped</span>}
                      </div>
                      {a.answer && <p className="muted" style={{ whiteSpace: 'pre-wrap' }}>{a.answer}</p>}
                      {fb.scores && Object.keys(fb.scores).length > 0 && (
                        <ScoreBreakdown scores={fb.scores} source={fb} showExplanations={false} showLimitation={false} />
                      )}
                      {fb.strengths?.length > 0 && (
                        <ul className="tick-list">{fb.strengths.map((s, j) => <li key={j}>{s}</li>)}</ul>
                      )}
                      {fb.improvements?.length > 0 && (
                        <ul className="tick-list gaps">{fb.improvements.map((s, j) => <li key={j}>{s}</li>)}</ul>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {plan.length > 0 && (
            <section>
              <div className="page-head" style={{ marginTop: '1.6rem' }}>
                <h2>Your 30-day plan</h2>
                <p className="muted">Built from the gaps in this interview. Tick tasks off on the <Link to="/plan">plan page</Link>.</p>
              </div>
              <PlanWeeks plan={plan} storageKey={`hireready_plan_${id}`} />
            </section>
          )}
        </>
      )}
    </main>
  );
}
