import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import { ChipList, EmptyState, ErrorBanner, LoadingState, ROLES } from '../components/ui';

function ReadinessRing({ score }) {
  const value = Math.max(0, Math.min(100, Number(score) || 0));
  const r = 54; const c = 2 * Math.PI * r;
  return (
    <div className="readiness-ring" role="img" aria-label={`Readiness score ${Math.round(value)} out of 100`}>
      <svg width="128" height="128" viewBox="0 0 128 128">
        <circle cx="64" cy="64" r={r} fill="none" stroke="#173158" strokeWidth="11" />
        <circle cx="64" cy="64" r={r} fill="none" stroke="#14b8a6" strokeWidth="11" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c - (value / 100) * c} />
      </svg>
      <div className="ring-value">{Math.round(value)}</div>
    </div>
  );
}

export default function Profile() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [form, setForm] = useState({ resumeText: '', projectText: '', targetRole: user?.targetRole || ROLES[2] });
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [jd, setJd] = useState('');
  const [jdBusy, setJdBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setLoadError('');
    try {
      const data = await api.getProfile();
      if (data.profile) {
        setProfile(data.profile);
        setForm((f) => ({
          resumeText: data.profile.resumeText || f.resumeText,
          projectText: data.profile.projectText || f.projectText,
          targetRole: data.profile.targetRole || f.targetRole,
        }));
      }
    } catch (err) {
      if (err.status !== 404) setLoadError(err.message || 'Could not load your profile.');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const onSubmit = async (e) => {
    e.preventDefault();
    if (form.resumeText.trim().length < 30) {
      setError('Paste a bit more of your resume (at least a few lines) so we can extract your skills.');
      return;
    }
    setBusy(true); setError('');
    try {
      const data = await api.analyzeResume(form);
      setProfile(data.profile);
      toast('Resume analysed — here is where you stand.');
    } catch (err) {
      setError(err.message || 'Analysis failed. Please try again.');
    } finally { setBusy(false); }
  };

  const onUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true); setError('');
    try {
      const data = await api.uploadResume(file, form.targetRole);
      setProfile(data.profile);
      setForm((f) => ({ ...f, resumeText: data.profile.resumeText || f.resumeText }));
      toast(`Resume parsed from ${data.upload?.kind?.toUpperCase() || 'file'} — analysis updated.`);
    } catch (err) { setError(err.message || 'Upload failed.'); }
    finally { setBusy(false); e.target.value = ''; }
  };

  const onJd = async () => {
    if (jd.trim().length < 30) { setError('Paste a fuller job description first.'); return; }
    setJdBusy(true); setError('');
    try {
      const data = await api.jdMatch(jd);
      setProfile((p) => ({ ...(p || {}), jdAnalysis: data.jdAnalysis }));
      toast('Job-description match ready.');
    } catch (err) { setError(err.message || 'JD match failed.'); }
    finally { setJdBusy(false); }
  };

  const onDeleteData = async () => {
    if (!window.confirm('Delete your resume, interviews, coding attempts and plan? Your account login stays.')) return;
    setBusy(true); setError('');
    try {
      await api.deleteMyData();
      setProfile(null); setForm((f) => ({ ...f, resumeText: '', projectText: '' })); setJd('');
      toast('Your data has been deleted.');
    } catch (err) { setError(err.message || 'Delete failed.'); }
    finally { setBusy(false); }
  };

  return (
    <main className="page">
      <div className="page-head">
        <p className="eyebrow">Resume & profile</p>
        <h1>Know your gaps before they do</h1>
        <p className="muted">Paste your resume and project details. We extract your skills, match them to your target role, and score your readiness.</p>
      </div>

      <ErrorBanner message={loadError} onRetry={load} />
      <ErrorBanner message={error} />
      <div className="grid grid-2" style={{ alignItems: 'start' }}>
        <form className="card" onSubmit={onSubmit}>
          <h2>Analyse your resume</h2>
          <label className="field" htmlFor="resume-text">
            <span>Resume text</span>
            <textarea id="resume-text" rows={10} value={form.resumeText} onChange={set('resumeText')}
              placeholder="Paste your resume here — skills, experience, education…" />
          </label>
          <label className="field" htmlFor="project-text">
            <span>Project details <span className="muted">(optional)</span></span>
            <textarea id="project-text" rows={5} value={form.projectText} onChange={set('projectText')}
              placeholder="Describe projects you have built: what, with which tools, and the outcome." />
          </label>
          <label className="field" htmlFor="profile-role">
            <span>Target role</span>
            <select id="profile-role" value={form.targetRole} onChange={set('targetRole')}>
              {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Analysing…' : profile ? 'Re-analyse' : 'Analyse my resume'}
          </button>
          <label className="field" htmlFor="resume-upload" style={{ marginTop: '1rem' }}>
            <span>Or upload resume (PDF / DOCX, max 2MB)</span>
            <input id="resume-upload" type="file" accept=".pdf,.docx,application/pdf" onChange={onUpload} disabled={busy} />
          </label>
          <label className="field" htmlFor="jd-text">
            <span>Job description match</span>
            <textarea id="jd-text" rows={4} value={jd} onChange={(e) => setJd(e.target.value)}
              placeholder="Paste a job description to see matched / missing skills…" />
          </label>
          <button type="button" className="btn btn-ghost" onClick={onJd} disabled={jdBusy}>
            {jdBusy ? 'Matching…' : 'Match against this JD'}
          </button>
          {profile?.jdAnalysis && (
            <div style={{ marginTop: '0.8rem' }} aria-live="polite">
              <p><strong>JD readiness: {profile.jdAnalysis.readinessScore}/100</strong> — {profile.jdAnalysis.verdict}</p>
              <h3>Matched</h3><ChipList items={profile.jdAnalysis.matchedSkills} tone="good" empty="None yet." />
              <h3 style={{ marginTop: '0.6rem' }}>Missing</h3><ChipList items={profile.jdAnalysis.missingSkills} tone="gap" empty="No missing skills." />
            </div>
          )}
          <div className="card" style={{ marginTop: '1rem', padding: '0.9rem 1rem' }}>
            <h3>Privacy</h3>
            <p className="muted">{profile?.privacy?.stored || 'Your raw resume text is stored encrypted (AES-256-GCM); extracted skills personalise interviews.'}</p>
            <p className="muted">{profile?.privacy?.externalAI || 'If an external AI provider is configured by the server, answers are sent to it for grading and disclosed per answer.'}</p>
            <button type="button" className="btn btn-danger-ghost btn-sm" onClick={onDeleteData} disabled={busy}>Delete my data</button>
          </div>
        </form>

        <section className="card" aria-live="polite">
          <h2>Your readiness</h2>
          {loading ? <LoadingState label="Loading your profile…" rows={4} /> : !profile ? (
            <EmptyState title="No analysis yet" message="Paste your resume and we will show your extracted skills, matches, and gaps here." />
          ) : (
            <>
              <div className="readiness">
                <ReadinessRing score={profile.readinessScore} />
                <div>
                  <p><strong>{profile.targetRole || form.targetRole}</strong></p>
                  <p className="muted">
                    {(profile.matchedSkills?.length || 0)} matched skills · {(profile.gaps?.length || 0)} gaps to close.
                    {profile.readinessScore >= 75 ? ' You are close — polish with mock interviews.'
                      : profile.readinessScore >= 50 ? ' Solid base — targeted practice will move this fast.'
                      : ' A clear starting point — your plan will prioritise the biggest wins.'}
                  </p>
                  <Link className="btn btn-amber btn-sm" to="/interview/start">Practise for this role</Link>
                </div>
              </div>
              <h3 style={{ marginTop: '1.2rem' }}>Extracted from your resume</h3>
              <ChipList items={profile.extractedSkills} tone="teal" empty="No skills detected yet." />
              <h3 style={{ marginTop: '1rem' }}>Matched for the role</h3>
              <ChipList items={profile.matchedSkills} tone="good" empty="No matches yet — add more detail to your resume." />
              <h3 style={{ marginTop: '1rem' }}>Gaps to close</h3>
              <ChipList items={profile.gaps} tone="gap" empty="No gaps flagged. Impressive!" />
              {profile.gaps?.length > 0 && <p style={{ marginTop: '0.8rem' }}><Link to="/plan">Turn these gaps into a 30-day plan →</Link></p>}
              {profile.structuredProfile?.projects?.length > 0 && (
                <>
                  <h3 style={{ marginTop: '1rem' }}>Projects detected (used for viva questions)</h3>
                  <ul className="tick-list">
                    {profile.structuredProfile.projects.map((proj, i) => (
                      <li key={i}><strong>{proj.name}</strong>{proj.tech?.length ? ` — ${proj.tech.join(', ')}` : ''}</li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
