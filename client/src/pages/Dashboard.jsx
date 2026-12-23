import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { ChipList, EmptyState, ErrorBanner, ErrorState, LoadingState, ScoreBar, formatDate } from '../components/ui';

function TrendChart({ trend }) {
  if (!trend || trend.length === 0) {
    return <p className="chart-empty">Complete an interview and your score trend will appear here.</p>;
  }
  const W = 640; const H = 200; const PAD = 28;
  const max = 100;
  const stepX = trend.length > 1 ? (W - PAD * 2) / (trend.length - 1) : 0;
  const points = trend.map((p, i) => {
    const x = trend.length > 1 ? PAD + i * stepX : W / 2;
    const y = H - PAD - ((Math.min(max, Number(p.score) || 0)) / max) * (H - PAD * 2);
    return { x, y, ...p };
  });
  const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  return (
    <div className="chart-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height="200" role="img"
        aria-label={`Score trend: ${trend.map((p) => `${formatDate(p.date)} ${Math.round(p.score)}`).join(', ')}`}>
        {[0, 25, 50, 75, 100].map((v) => {
          const y = H - PAD - (v / max) * (H - PAD * 2);
          return (
            <g key={v}>
              <line x1={PAD} x2={W - PAD} y1={y} y2={y} stroke="rgba(94,135,190,0.35)" strokeDasharray="3 4" />
              <text x={4} y={y + 4} fill="#a3b8d2" fontSize="11">{v}</text>
            </g>
          );
        })}
        <defs><linearGradient id="trendFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#2dd4bf" stopOpacity="0.45" /><stop offset="100%" stopColor="#2dd4bf" stopOpacity="0.02" /></linearGradient></defs>
        {points.length > 1 && <path d={`${path} L${points[points.length-1].x.toFixed(1)},${H-PAD} L${points[0].x.toFixed(1)},${H-PAD} Z`} fill="url(#trendFill)" />}
        {points.length > 1 && <path d={path} fill="none" stroke="#2dd4bf" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />}
        {points.map((p, i) => (
          <g key={i}>
            <rect x={p.x - 11} y={p.y} width="22" height={H - PAD - p.y} rx="4" fill="rgba(20,184,166,0.28)" />
            <circle cx={p.x} cy={p.y} r="5" fill="#fbbf24" stroke="#0a1730" strokeWidth="2" />
            <text x={p.x} y={p.y - 10} fill="#e8eef7" fontSize="12" fontWeight="700" textAnchor="middle">{Math.round(p.score)}</text>
          </g>
        ))}
      </svg>
    </div>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  const [dash, setDash] = useState(null);
  const [recent, setRecent] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [benchmark, setBenchmark] = useState(null);
  const [metrics, setMetrics] = useState(null);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [d, iv] = await Promise.all([
        api.getDashboard(),
        api.getInterviews().catch(() => ({ interviews: [] })),
      ]);
      setDash(d.dashboard || {});
      api.getBenchmark().then((b) => setBenchmark(b.benchmark)).catch(() => {});
      if (user?.role === 'admin') api.getMetrics().then((m) => setMetrics(m.metrics)).catch(() => {});
      setRecent((iv.interviews || []).slice(0, 5));
    } catch (err) {
      setError(err.message || 'Could not load your dashboard.');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const stats = dash ? [
    ['Readiness score', dash.readinessScore ?? '—', '/ 100', 'Based on skills + practice'],
    ['Interviews taken', dash.totalInterviews ?? 0, '', 'Mock interviews completed'],
    ['Average score', dash.avgScore != null ? Math.round(dash.avgScore) : '—', '/ 100', 'Across all interviews'],
    ['Best score', dash.bestScore != null ? Math.round(dash.bestScore) : '—', '/ 100', 'Your personal record'],
    ['Coding solved', dash.codingSolved ?? 0, '', `${dash.codingAttempts ?? 0} attempts so far`],
  ] : [];

  return (
    <main className="page">
      <div className="page-head">
        <p className="eyebrow">Dashboard</p>
        <h1>Hi{user?.name ? `, ${user.name.split(' ')[0]}` : ''} — ready to practise?</h1>
        <p className="muted">
          {user?.targetRole ? <>Target role: <strong>{user.targetRole}</strong>. </> : null}
          Small, regular sessions beat one panicked cram.
        </p>
        <div className="btn-row">
          <Link className="btn btn-primary btn-lg" to="/interview/start">Start mock interview</Link>
          <Link className="btn btn-ghost" to="/coding">Coding practice</Link>
          <Link className="btn btn-ghost" to="/profile">Update resume analysis</Link>
        </div>
      </div>

      {dash && <ErrorBanner message={error} onRetry={load} />}
      {loading ? <LoadingState label="Loading your dashboard…" rows={5} /> : !dash ? (
        <ErrorState title="Couldn't load your dashboard" message={error || 'Please try again.'} onRetry={load} />
      ) : (
        <>
          <div className="grid grid-5">
            {stats.map(([label, value, unit, sub]) => (
              <div key={label} className="card stat-card">
                <div className="stat-label">{label}</div>
                <div className="stat-value">{value} {unit && <span className="unit">{unit}</span>}</div>
                <div className="stat-sub">{sub}</div>
              </div>
            ))}
          </div>

          <div className="card">
            <div className="section-head"><h2>Score trend</h2><span className="badge badge-followup">per interview</span></div>
            <TrendChart trend={dash.scoreTrend} />
          </div>

          <div className="grid grid-2">
            <div className="card">
              <h2>Strong topics</h2>
              <ChipList items={dash.strongTopics} tone="good" empty="Finish an interview to discover your strengths." />
            </div>
            <div className="card">
              <h2>Topics to work on</h2>
              <ChipList items={dash.weakTopics} tone="gap" empty="No weak topics flagged yet — nice." />
              {dash.weakTopics?.length > 0 && (
                <p style={{ marginTop: '0.8rem' }}><Link to="/plan">See your 30-day plan →</Link></p>
              )}
            </div>
          </div>

          <div className="grid grid-2">
            <div className="card">
              <h2>Topic mastery</h2>
              {dash.topicMastery?.length ? dash.topicMastery.map((t) => (
                <ScoreBar key={t.topic} label={`${t.topic} (${t.count})`} value={t.score} />
              )) : <p className="muted">Finish an interview to see topic mastery.</p>}
              <p className="muted">Avg time/question: {dash.avgTimePerQuestionSec || 0}s · Misconceptions flagged: {dash.misconceptionsFlagged || 0}</p>
              {dash.difficultyPerformance?.map((d) => (
                <p key={d.difficulty} className="muted">{d.difficulty}: {d.score}/100 across {d.count} answers</p>
              ))}
            </div>
            <div className="card">
              <h2>Company readiness</h2>
              {dash.companyReadiness?.length ? dash.companyReadiness.map((c) => (
                <ScoreBar key={c.company} label={c.company} value={c.readiness} />
              )) : <p className="muted">Add your resume to estimate company readiness.</p>}
            </div>
          </div>

          {benchmark && (
            <div className="card">
              <h2>AI evaluator benchmark</h2>
              <p className="muted">{benchmark.dataset}</p>
              <p>Band accuracy <strong>{benchmark.bandAccuracy}%</strong> · MAE {benchmark.mae} · Correlation {benchmark.correlation} · {benchmark.count} answers</p>
              <p className="muted">Wrong-but-long answers average {benchmark.perBand?.wrong?.avgPredicted}/100 (low band).</p>
            </div>
          )}
          {metrics && (
            <div className="card">
              <h2>System metrics (admin)</h2>
              <p>Requests {metrics.requests} · Errors {metrics.errors} ({metrics.errorRate}%) · Latency p50 {metrics.latencyMs.p50}ms / p95 {metrics.latencyMs.p95}ms</p>
              <p>AI external calls {metrics.ai.externalCalls} (est. ${metrics.ai.estimatedCostUsd}) · Local scoring {metrics.ai.localCalls} · Coding runs {metrics.codingRuns} · Cache {metrics.cacheBackend}</p>
            </div>
          )}
          <div className="card">
            <h2>Recent interviews</h2>
            {recent.length === 0 ? (
              <EmptyState title="No interviews yet" message="Your first mock interview takes about ten minutes and unlocks your full report."
                actionLabel="Start your first interview" actionTo="/interview/start" />
            ) : (
              <div className="list-rows">
                {recent.map((iv) => (
                  <div key={iv.id || iv._id} className="row-card">
                    <div>
                      <h3>{iv.role || 'Interview'} <span className="badge">{iv.type || 'mixed'}</span></h3>
                      <div className="row-meta">
                        <span>{formatDate(iv.createdAt || iv.date)}</span>
                        <span>{iv.status || 'completed'}</span>
                        {iv.report?.overallScore != null && <span>Score {Math.round(iv.report.overallScore)}/100</span>}
                        {iv.overallScore != null && <span>Score {Math.round(iv.overallScore)}/100</span>}
                      </div>
                    </div>
                    <Link className="btn btn-ghost btn-sm" to={`/interviews/${iv.id || iv._id}/report`}>View report</Link>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </main>
  );
}
