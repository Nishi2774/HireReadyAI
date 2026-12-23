import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { Spinner } from './ui';

export default function ProtectedRoute() {
  const { user, token, loading, sessionExpired, sessionExpiredMessage } = useAuth();
  const location = useLocation();
  if (loading) return <main className="page"><Spinner label="Checking your session…" /></main>;
  if (!token || !user) {
    return (
      <Navigate to="/login" replace
        state={{ from: location.pathname, ...(sessionExpired ? { message: sessionExpiredMessage } : {}) }} />
    );
  }
  return <Outlet />;
}
