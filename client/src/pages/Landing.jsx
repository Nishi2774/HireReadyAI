import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

const steps = [
  ['1', 'Paste your resume', 'We extract your skills, match them against your target role, and surface the gaps that matter.'],
  ['2', 'Practise out loud', 'Answer realistic interview questions by typing or speaking, with follow-ups that probe deeper.'],
  ['3', 'Get scored feedback', 'Every answer is scored on technical depth, relevance, communication, and clarity & assertiveness.'],
  ['4', 'Follow your 30-day plan', 'Turn weak topics into a week-by-week plan, then re-interview and watch your score climb.'],
];

const iconProps = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: false };
const icons = {
  mic: <svg {...iconProps}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>,
  doc: <svg {...iconProps}><path d="M7 3h7l4 4v14H7z" /><path d="M14 3v4h4M10 12h5M10 16h5" /></svg>,
  code: <svg {...iconProps}><path d="m8 8-4 4 4 4M16 8l4 4-4 4" /></svg>,
  chart: <svg {...iconProps}><path d="M4 20V10M10 20V4M16 20v-8M22 20H2" /></svg>,
  brain: <svg {...iconProps}><circle cx="12" cy="12" r="8.5" /><path d="M9.5 9.5a2.6 2.6 0 1 1 3.4 2.5c-.7.3-.9.8-.9 1.6" /><circle cx="12" cy="17" r="0.6" fill="currentColor" /></svg>,
  cal: <svg {...iconProps}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4M8 15l2.5 2.5L16 13" /></svg>,
};

const features = [
  [icons.mic, 'Voice interviews', 'Speak your answers with speech recognition and hear questions read aloud — like the real room.'],
  [icons.doc, 'Resume gap analysis', 'See extracted skills, matched skills, and exactly what is missing for your target role.'],
  [icons.code, 'Coding practice', 'Solve problems in the built-in editor and run them against tests before you submit.'],
  [icons.chart, 'Progress dashboard', 'Track average and best scores, score trend, and your strongest and weakest topics.'],
  [icons.brain, 'Question bank', 'Filter by topic, role, and difficulty, reveal hints, and drill what you keep missing.'],
  [icons.cal, '30-day plan', 'A concrete week-by-week plan generated from your gaps — tick tasks off as you go.'],
];

const trust = [
  ['72', 'curated questions'],
  ['7', 'company patterns'],
  ['4', 'scored dimensions'],
  ['30-day', 'improvement plan'],
];

function MockPanel() {
  const bars = [['Technical depth', 84], ['Relevance', 92], ['Communication', 76]];
  return (
    <div className="hero-visual" aria-hidden="true">
      <div className="mock-badge-float">Follow-up asked ↳</div>
      <div className="mock-panel">
        <div className="mock-head">
          <span className="mock-dots"><i /><i /><i /></span>
          <span className="badge badge-followup">Mock interview · Mixed</span>
        </div>
        <p className="mock-question">“Explain how the virtual DOM works — and when it can hurt performance.”</p>
        <p className="mock-answer">“React keeps a lightweight tree, diffs it against the previous one, and batches the minimal DOM updates…”</p>
        <div className="mock-score-row">
          <div>
            <div className="mock-score">84</div>
            <div className="muted" style={{ fontSize: '0.85rem' }}>answer score / 100</div>
          </div>
          <div style={{ flex: 1 }}>
            {bars.map(([label, v]) => (
              <div key={label} className="score-bar" style={{ marginBottom: '0.55rem' }}>
                <div className="score-bar-head" style={{ fontSize: '0.85rem' }}><span>{label}</span><strong>{v}</strong></div>
                <div className="score-track"><div className="score-fill score-good" style={{ width: `${v}%` }} /></div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function Landing() {
  const { user } = useAuth();
  return (
    <main className="page">
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">Interview practice, minus the guesswork</p>
          <h1>Walk in <span className="gradient-text">ready</span>, not just hopeful.</h1>
          <p className="lead">
            HireReady AI turns your resume into a personalised practice loop: mock interviews with
            per-answer feedback, coding drills, and a 30-day plan that closes your skill gaps.
          </p>
          <div className="hero-ctas">
            {user ? (
              <>
                <Link className="btn btn-primary btn-lg" to="/interview/start">Start a mock interview</Link>
                <Link className="btn btn-ghost btn-lg" to="/dashboard">View dashboard</Link>
              </>
            ) : (
              <>
                <Link className="btn btn-primary btn-lg" to="/register">Start practising free</Link>
                <Link className="btn btn-ghost btn-lg" to="/login">Log in</Link>
              </>
            )}
          </div>
          <p className="hero-proof">
            <span>No credit card</span><span>Voice or typed answers</span><span>Feedback on every answer</span>
          </p>
          {import.meta.env.DEV && (
            <p className="dev-hint">
              Dev hint: if your local API seeds a demo account, sign in with it on the login page to explore quickly.
            </p>
          )}
        </div>
        <MockPanel />
      </section>

      <section className="card trust-strip" aria-label="HireReady AI at a glance">
        {trust.map(([value, label]) => (
          <div key={label} className="trust-item">
            <div className="trust-value">{value}</div>
            <div className="trust-label">{label}</div>
          </div>
        ))}
      </section>

      <section className="section" aria-labelledby="how-heading">
        <h2 id="how-heading">How it works</h2>
        <p className="section-sub">Four steps from “I hope they don’t ask that” to “ask me anything.”</p>
        <div className="grid grid-4">
          {steps.map(([num, title, body]) => (
            <article key={num} className="card card-hover">
              <div className="step-num" aria-hidden="true">{num}</div>
              <h3>{title}</h3>
              <p className="muted">{body}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="section" aria-labelledby="features-heading">
        <h2 id="features-heading">Everything you need to prepare</h2>
        <p className="section-sub">One loop: analyse, practise, measure, improve.</p>
        <div className="grid grid-3">
          {features.map(([icon, title, body]) => (
            <article key={title} className="card card-hover">
              <div className="feature-icon" aria-hidden="true">{icon}</div>
              <h3>{title}</h3>
              <p className="muted">{body}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="section">
        <div className="cta-band">
          <h2>Your next interview could be this week.</h2>
          <p className="muted">Spend 15 minutes today finding out exactly where you stand.</p>
          <Link className="btn btn-amber btn-lg" to={user ? '/interview/start' : '/register'}>
            {user ? 'Start an interview' : 'Create your free account'}
          </Link>
        </div>
      </section>
    </main>
  );
}
