import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { ToastProvider } from './components/Toast';
import Navbar from './components/Navbar';
import { OfflineBanner } from './components/ui';
import ProtectedRoute from './components/ProtectedRoute';
import Landing from './pages/Landing';
import Login from './pages/Login';
import Register from './pages/Register';
import Dashboard from './pages/Dashboard';
import Profile from './pages/Profile';
import StartInterview from './pages/StartInterview';
import InterviewRoom from './pages/InterviewRoom';
import Report from './pages/Report';
import History from './pages/History';
import CodingList from './pages/CodingList';
import CodingRoom from './pages/CodingRoom';
import QuestionBank from './pages/QuestionBank';
import Plan from './pages/Plan';
import BenchmarkLabelling from './pages/BenchmarkLabelling';
import NotFound from './pages/NotFound';

export function AppRoutes() {
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <Navbar />
      <OfflineBanner />
      <div id="main-content" tabIndex={-1} className="main-wrap">
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route element={<ProtectedRoute />}>
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/interview/start" element={<StartInterview />} />
          <Route path="/interviews/:id" element={<InterviewRoom />} />
          <Route path="/interviews/:id/report" element={<Report />} />
          <Route path="/history" element={<History />} />
          <Route path="/coding" element={<CodingList />} />
          <Route path="/coding/:id" element={<CodingRoom />} />
          <Route path="/questions" element={<QuestionBank />} />
          <Route path="/plan" element={<Plan />} />
          <Route path="/benchmark-labelling" element={<BenchmarkLabelling />} />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Routes>
      </div>
      <footer className="footer"><strong>HireReady AI</strong> — practise deliberately, interview confidently.<br /><span>Resume analysis · Voice mock interviews · Coding drills · 30-day plan</span></footer>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <AppRoutes />
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
