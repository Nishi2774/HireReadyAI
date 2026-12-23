import { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

const links = [
  ['/dashboard', 'Dashboard'],
  ['/interview/start', 'Interview'],
  ['/coding', 'Coding'],
  ['/questions', 'Questions'],
  ['/profile', 'Profile'],
  ['/plan', 'Plan'],
  ['/history', 'History'],
];

export default function Navbar() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  const handleLogout = () => {
    logout();
    setOpen(false);
    navigate('/');
  };

  return (
    <header className="navbar">
      <Link to={user ? '/dashboard' : '/'} className="brand" aria-label="HireReady AI home">
        <span className="brand-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="m4 13 5 5L20 6" /></svg></span>
        <span>HireReady <span className="brand-accent">AI</span></span>
      </Link>

      {user ? (
        <>
          <button
            type="button"
            className="nav-toggle"
            aria-expanded={open}
            aria-controls="primary-nav"
            aria-label="Toggle navigation"
            onClick={() => setOpen((o) => !o)}
          >
            ☰
          </button>
          <nav id="primary-nav" className={`nav-links ${open ? 'nav-open' : ''}`} aria-label="Primary">
            {links.map(([to, label]) => (
              <NavLink key={to} to={to} onClick={() => setOpen(false)} className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}>
                {label}
              </NavLink>
            ))}
            <span className="nav-user" title={user.email}><span className="nav-avatar" aria-hidden="true">{(user.name?.trim()?.[0] || 'Y').toUpperCase()}</span>{user.name?.split(' ')[0] || 'You'}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleLogout}>Log out</button>
          </nav>
        </>
      ) : (
        <nav className="nav-links nav-static" aria-label="Primary">
          <NavLink to="/login" className="nav-link">Log in</NavLink>
          <Link to="/register" className="btn btn-primary btn-sm">Get started</Link>
        </nav>
      )}
    </header>
  );
}
