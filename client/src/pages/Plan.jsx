import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { useToast } from '../components/Toast';
import { EmptyState, ErrorBanner, LoadingState } from '../components/ui';

export function PlanWeeks({ plan, storageKey = 'hireready_plan_checks' }) {
  const [checked, setChecked] = useState(() => {
    try { return JSON.parse(localStorage.getItem(storageKey) || '{}'); } catch { return {}; }
  });

  const toggle = (key) => {
    setChecked((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };

  if (!plan || plan.length === 0) return null;
  const totalTasks = plan.reduce((n, w) => n + (w.tasks?.length || 0), 0);
  const doneTasks = plan.reduce(
    (n, w, wi) => n + (w.tasks || []).filter((_, ti) => checked[`${wi}-${ti}`]).length, 0
  );

  return (
    <>
      {totalTasks > 0 && (
        <p className="muted" aria-live="polite">{doneTasks} of {totalTasks} tasks done{doneTasks === totalTasks ? ' — plan complete. Time to re-interview!' : ''}</p>
      )}
      <div className="grid grid-2" style={{ alignItems: 'start' }}>
        {plan.map((week, wi) => (
          <section key={week.week ?? wi} className="card plan-week">
            <h3>Week {week.week ?? wi + 1}{week.focus ? ` — ${week.focus}` : ''}</h3>
            {(week.tasks || []).length === 0 ? <p className="muted">No tasks listed for this week.</p> : (
              <div>
                {week.tasks.map((task, ti) => {
                  const key = `${wi}-${ti}`;
                  const label = typeof task === 'string' ? task : task.title || task.task || JSON.stringify(task);
                  return (
                    <label key={key} className={`task-item ${checked[key] ? 'task-done' : ''}`}>
                      <input type="checkbox" checked={Boolean(checked[key])} onChange={() => toggle(key)}
                        aria-label={`Mark done: ${label}`} />
                      <span>{label}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </section>
        ))}
      </div>
    </>
  );
}

export default function Plan() {
  const { toast } = useToast();
  const [plan, setPlan] = useState(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');
  const generatingRef = useRef(false);

  const extract = (data) => data.plan || data.plan30 || data.report?.plan30 || [];

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const data = await api.getPlan();
      setPlan(extract(data));
    } catch (err) {
      if (err.status === 404) setPlan([]);
      else setError(err.message || 'Could not load your plan.');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const generate = async () => {
    if (generatingRef.current) return;
    generatingRef.current = true;
    setGenerating(true); setError('');
    try {
      const data = await api.generatePlan();
      setPlan(extract(data));
      toast('Your 30-day plan is ready.');
    } catch (err) {
      setError(err.message || 'Could not generate a plan. Analyse your resume or finish an interview first.');
    } finally { generatingRef.current = false; setGenerating(false); }
  };

  return (
    <main className="page">
      <div className="page-head">
        <p className="eyebrow">30-day plan</p>
        <h1>Close the gap, week by week</h1>
        <p className="muted">Generated from your resume gaps and interview performance. Tick tasks off as you complete them — progress is saved on this device.</p>
        <button type="button" className="btn btn-primary" onClick={generate} disabled={generating}>
          {generating ? 'Generating…' : plan?.length ? 'Regenerate plan' : 'Generate my plan'}
        </button>
      </div>
      <ErrorBanner message={error} onRetry={load} />
      {loading ? <LoadingState label="Loading your plan…" rows={5} /> : !plan || plan.length === 0 ? (
        <EmptyState title="No plan yet"
          message="Analyse your resume or complete a mock interview, then generate a personalised 30-day plan from your gaps."
          actionLabel="Analyse my resume" actionTo="/profile" />
      ) : (
        <>
          <PlanWeeks plan={plan} />
          <p style={{ marginTop: '1.2rem' }}>
            Finished a week? <Link to="/interview/start">Take another mock interview</Link> and see the score move.
          </p>
        </>
      )}
    </main>
  );
}
