import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

const steps = [
  ['1', 'Paste your resume', 'We extract your skills, match them against your target role, and surface the gaps that matter.'],
  ['2', 'Practise out loud', 'Answer realistic interview questions by typing or speaking, with follow-ups that probe deeper.'],
  ['3', 'Get scored feedback', 'Every answer is scored on technical depth, relevance, communication, and clarity & assertiveness.'],
  ['4', 'Follow your 30-day plan', 'Turn weak topics into a week-by-week plan, then re-interview and watch your score climb.'],
];

const features = [
  ['🎙️', 'Voice interviews', 'Speak your answers with speech recognition and hear questions read aloud — like the real room.'],
  ['📄', 'Resume gap analysis', 'See extracted skills, matched skills, and exactly what is missing for your target role.'],
  ['💻', 'Coding practice', 'Solve problems in the built-in editor and run them against tests before you submit.'],
  ['📊', 'Progress dashboard', 'Track average and best scores, score trend, and your strongest and weakest topics.'],
  ['🧠', 'Question bank', 'Filter by topic, role, and difficulty, reveal hints, and drill what you keep missing.'],
  ['🗓️', '30-day plan', 'A concrete week-by-week plan generated from your gaps — tick tasks off as you go.'],
];

export default function Landing() {
  const { user } = useAuth();
  return (
    <main className="page">
      <section className="hero">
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
        <p className="hero-proof">No credit card · Voice or typed answers · Feedback on every answer</p>
        {import.meta.env.DEV && (
          <p className="dev-hint">
            Dev hint: if your local API seeds a demo account, sign in with it on the login page to explore quickly.
          </p>
        )}
      </section>

      <section className="section" aria-labelledby="how-heading">
        <h2 id="how-heading">How it works</h2>
        <p className="section-sub">Four steps from “I hope they don’t ask that” to “ask me anything.”</p>
        <div className="grid grid-4">
          {steps.map(([num, title, body]) => (
            <article key={num} className="card">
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
            <article key={title} className="card">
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
