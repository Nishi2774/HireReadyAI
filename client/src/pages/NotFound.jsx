import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export default function NotFound() {
  const { user } = useAuth();
  return (
    <main className="page page-narrow" style={{ textAlign: 'center', paddingTop: '4rem' }}>
      <p className="eyebrow">404</p>
      <h1>This page wandered off</h1>
      <p className="muted">The page you are looking for does not exist — but your next practice session does.</p>
      <div className="btn-row" style={{ justifyContent: 'center', marginTop: '1.2rem' }}>
        <Link className="btn btn-primary" to={user ? '/dashboard' : '/'}>{user ? 'Go to dashboard' : 'Go home'}</Link>
        {user && <Link className="btn btn-ghost" to="/interview/start">Start an interview</Link>}
      </div>
    </main>
  );
}
