import { useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import { ErrorBanner } from '../components/ui';

export function validateLogin({ email, password }) {
  const errors = {};
  if (!email.trim()) errors.email = 'Email is required.';
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) errors.email = 'Enter a valid email address.';
  if (!password) errors.password = 'Password is required.';
  else if (password.length < 6) errors.password = 'Password must be at least 6 characters.';
  return errors;
}

export default function Login() {
  const { login } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState({ email: '', password: '' });
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const onSubmit = async (e) => {
    e.preventDefault();
    const errs = validateLogin(form);
    setErrors(errs);
    setServerError('');
    if (Object.keys(errs).length || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const user = await login(form.email.trim(), form.password);
      toast(`Welcome back${user?.name ? `, ${user.name.split(' ')[0]}` : ''}!`);
      navigate(location.state?.from || '/dashboard', { replace: true });
    } catch (err) {
      setServerError(err.message || 'Login failed. Please try again.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <main className="page page-narrow">
      <div className="card auth-card">
        <p className="eyebrow">Welcome back</p>
        <h1>Log in to HireReady AI</h1>
        <p className="muted">Pick up your practice where you left off.</p>
        {location.state?.message && (
          <div className="alert alert-info" role="status"><span>{location.state.message}</span></div>
        )}
        <ErrorBanner message={serverError} />
        <form onSubmit={onSubmit} noValidate>
          <label className="field" htmlFor="login-email">
            <span>Email</span>
            <input id="login-email" type="email" autoComplete="email" value={form.email} onChange={set('email')}
              aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? 'login-email-error' : undefined} placeholder="you@example.com" />
            {errors.email && <span className="field-error" id="login-email-error">{errors.email}</span>}
          </label>
          <label className="field" htmlFor="login-password">
            <span>Password</span>
            <input id="login-password" type="password" autoComplete="current-password" value={form.password} onChange={set('password')}
              aria-invalid={Boolean(errors.password)} aria-describedby={errors.password ? 'login-password-error' : undefined} placeholder="Your password" />
            {errors.password && <span className="field-error" id="login-password-error">{errors.password}</span>}
          </label>
          <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={busy}>
            {busy ? 'Logging in…' : 'Log in'}
          </button>
        </form>
        {import.meta.env.DEV && (
          <p className="dev-hint">Dev hint: use the demo account seeded by your local API, if one exists.</p>
        )}
        <p className="auth-switch">New here? <Link to="/register">Create an account</Link></p>
      </div>
    </main>
  );
}
