import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import { ErrorBanner, ROLES } from '../components/ui';
import { validateLogin } from './Login';

export default function Register() {
  const { register } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', password: '', targetRole: ROLES[2] });
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const onSubmit = async (e) => {
    e.preventDefault();
    const errs = { ...validateLogin(form) };
    if (!form.name.trim()) errs.name = 'Name is required.';
    if (!form.targetRole) errs.targetRole = 'Choose a target role.';
    setErrors(errs);
    setServerError('');
    if (Object.keys(errs).length || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await register({ name: form.name.trim(), email: form.email.trim(), password: form.password, targetRole: form.targetRole });
      toast('Account created — let’s analyse your resume next.');
      navigate('/profile', { replace: true });
    } catch (err) {
      setServerError(err.message || 'Registration failed. Please try again.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <main className="page page-narrow">
      <div className="card auth-card">
        <p className="eyebrow">Get started</p>
        <h1>Create your account</h1>
        <p className="muted">Tell us the role you are aiming for — everything else adapts to it.</p>
        <ErrorBanner message={serverError} />
        <form onSubmit={onSubmit} noValidate>
          <label className="field" htmlFor="reg-name">
            <span>Full name</span>
            <input id="reg-name" type="text" autoComplete="name" value={form.name} onChange={set('name')}
              aria-invalid={Boolean(errors.name)} aria-describedby={errors.name ? 'reg-name-error' : undefined} placeholder="Your name" />
            {errors.name && <span className="field-error" id="reg-name-error">{errors.name}</span>}
          </label>
          <label className="field" htmlFor="reg-email">
            <span>Email</span>
            <input id="reg-email" type="email" autoComplete="email" value={form.email} onChange={set('email')}
              aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? 'reg-email-error' : undefined} placeholder="you@example.com" />
            {errors.email && <span className="field-error" id="reg-email-error">{errors.email}</span>}
          </label>
          <label className="field" htmlFor="reg-password">
            <span>Password</span>
            <input id="reg-password" type="password" autoComplete="new-password" value={form.password} onChange={set('password')}
              aria-invalid={Boolean(errors.password)} aria-describedby={errors.password ? 'reg-password-error' : undefined} placeholder="At least 6 characters" />
            {errors.password && <span className="field-error" id="reg-password-error">{errors.password}</span>}
          </label>
          <label className="field" htmlFor="reg-role">
            <span>Target role</span>
            <select id="reg-role" value={form.targetRole} onChange={set('targetRole')} aria-invalid={Boolean(errors.targetRole)}>
              {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
            {errors.targetRole && <span className="field-error">{errors.targetRole}</span>}
          </label>
          <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={busy}>
            {busy ? 'Creating account…' : 'Create account'}
          </button>
        </form>
        <p className="auth-switch">Already have an account? <Link to="/login">Log in</Link></p>
      </div>
    </main>
  );
}
