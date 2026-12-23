import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { ErrorBanner, ROLES } from '../components/ui';

const TYPES = [
  ['technical', 'Technical', 'Concepts, depth, and how things actually work.'],
  ['behavioral', 'Behavioral', 'Stories, teamwork, and how you handle pressure.'],
  ['mixed', 'Mixed', 'A realistic blend, like most real interviews.'],
  ['hr', 'HR / Culture fit', 'Motivation, goals, and working style.'],
];

export default function StartInterview() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({
    role: user?.targetRole || ROLES[2],
    type: 'mixed',
    difficulty: 'medium',
    questionCount: 5,
    company: 'General',
  });
  const [companies, setCompanies] = useState([]);
  const [companiesError, setCompaniesError] = useState('');
  const loadCompanies = useCallback(() => {
    setCompaniesError('');
    api.getCompanies()
      .then((d) => setCompanies(d.companies || []))
      .catch(() => setCompaniesError('Could not load company patterns — the general pattern still works.'));
  }, []);
  useEffect(() => { loadCompanies(); }, [loadCompanies]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const busyRef = useRef(false);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const onSubmit = async (e) => {
    e.preventDefault();
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setError('');
    try {
      const data = await api.createInterview({ ...form, questionCount: Number(form.questionCount) });
      const interview = data.interview || {};
      navigate(`/interviews/${interview.id || interview._id}`, { state: { interview } });
    } catch (err) {
      setError(err.message || 'Could not start the interview. Please try again.');
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <main className="page page-narrow">
      <div className="page-head">
        <p className="eyebrow">Mock interview</p>
        <h1>Set up your session</h1>
        <p className="muted">Answer by typing or speaking. You will get scored feedback after every answer.</p>
      </div>
      <ErrorBanner message={error} />
      <ErrorBanner message={companiesError} onRetry={loadCompanies} />
      <form className="card" onSubmit={onSubmit}>
        <label className="field" htmlFor="iv-role">
          <span>Role</span>
          <select id="iv-role" value={form.role} onChange={set('role')}>
            {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </label>

        <label className="field" htmlFor="iv-company">
          <span>Company pattern</span>
          <select id="iv-company" value={form.company} onChange={set('company')}>
            {(companies.length ? companies : [{ id: 'General', label: 'General / Any company' }]).map((c) => (
              <option key={c.id} value={c.id}>{c.label}{c.style ? ` — ${c.style}` : ''}</option>
            ))}
          </select>
          <span className="hint">Question mix and difficulty adapt to the company pattern and your answers.</span>
        </label>

        <fieldset className="field" style={{ border: 'none', padding: 0, margin: '0 0 1rem' }}>
          <legend className="field-label">Interview type</legend>
          <div className="grid grid-2">
            {TYPES.map(([value, label, desc]) => (
              <label key={value} className="card option-card" style={{ padding: '0.9rem 1rem', cursor: 'pointer', borderColor: form.type === value ? 'var(--teal-500)' : undefined }}>
                <input type="radio" name="type" value={value} checked={form.type === value} onChange={set('type')} style={{ marginRight: '0.5rem', width: 20, height: 20, accentColor: 'var(--teal-500)' }} />
                <strong>{label}</strong>
                <span className="muted" style={{ display: 'block', fontSize: '0.9rem', marginTop: '0.25rem' }}>{desc}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="form-grid">
          <label className="field" htmlFor="iv-difficulty">
            <span>Difficulty</span>
            <select id="iv-difficulty" value={form.difficulty} onChange={set('difficulty')}>
              <option value="easy">Easy — warm up</option>
              <option value="medium">Medium — realistic</option>
              <option value="hard">Hard — stretch me</option>
            </select>
          </label>
          <label className="field" htmlFor="iv-count">
            <span>Number of questions</span>
            <select id="iv-count" value={form.questionCount} onChange={set('questionCount')}>
              {[3, 5, 8, 10].map((n) => <option key={n} value={n}>{n} questions</option>)}
            </select>
          </label>
        </div>

        <button type="submit" className="btn btn-primary btn-lg" style={{ width: '100%' }} disabled={busy}>
          {busy ? 'Preparing your interview…' : 'Start interview'}
        </button>
        <p className="muted" style={{ textAlign: 'center', marginTop: '0.8rem', fontSize: '0.9rem' }}>
          Tip: allow microphone access in the room if you want to answer by voice.
        </p>
      </form>
    </main>
  );
}
