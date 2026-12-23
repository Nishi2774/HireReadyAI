import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../services/api', () => {
  let mockToken = null;
  return {
  TOKEN_KEY: 'hireready_token',
  USER_KEY: 'hireready_user',
  getToken: () => mockToken,
  setToken: (t) => { mockToken = t || null; },
  clearToken: () => { mockToken = null; },
  refreshSession: vi.fn(async () => mockToken),
  broadcastAuth: vi.fn(),
  onAuthMessage: vi.fn(() => () => {}),
  api: {
    register: vi.fn(),
    login: vi.fn(),
    me: vi.fn(),
    updateMe: vi.fn(),
    analyzeResume: vi.fn(),
    getProfile: vi.fn(),
    getQuestions: vi.fn(),
    createInterview: vi.fn(),
    getInterviews: vi.fn(),
    getInterview: vi.fn(),
    answerInterview: vi.fn(),
    skipInterview: vi.fn(),
    endInterview: vi.fn(),
    getProblems: vi.fn(),
    getProblem: vi.fn(),
    runCode: vi.fn(),
    submitCode: vi.fn(),
    getDashboard: vi.fn(),
    getPlan: vi.fn(),
    generatePlan: vi.fn(),
    uploadResume: vi.fn(),
    jdMatch: vi.fn(),
    deleteMyData: vi.fn(),
    getCompanies: vi.fn().mockResolvedValue({ companies: [] }),
    getBenchmark: vi.fn().mockResolvedValue({ benchmark: null }),
    getBenchmarkDataset: vi.fn().mockResolvedValue({ items: [] }),
    evaluateLabels: vi.fn(),
    getMetrics: vi.fn(),
    getSubmissions: vi.fn().mockResolvedValue({ submissions: [] }),
    getSubmission: vi.fn(),
    logout: vi.fn().mockResolvedValue({}),
  },
  };
});

import { api, setToken, refreshSession } from '../services/api';
import { AuthProvider } from '../context/AuthContext';
import { ToastProvider } from '../components/Toast';
import { AppRoutes } from '../App';

const testUser = { id: 'u1', name: 'Test User', email: 'test@example.com', targetRole: 'Frontend Developer', skills: [] };

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <ToastProvider>
          <AppRoutes />
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>
  );
}

function seedAuth() {
  setToken('test-token');
  refreshSession.mockResolvedValue('test-token');
  localStorage.setItem('hireready_user', JSON.stringify(testUser));
  api.me.mockResolvedValue({ success: true, user: testUser });
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  setToken(null);
  refreshSession.mockResolvedValue(null);
  api.me.mockRejectedValue(Object.assign(new Error('unauthorized'), { status: 401 }));
});

describe('Landing', () => {
  it('renders hero, how it works, features and CTA', () => {
    renderAt('/');
    expect(screen.getByRole('heading', { name: /walk in ready/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /how it works/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /everything you need to prepare/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /start practising free/i })).toHaveAttribute('href', '/register');
    expect(screen.getByText(/voice interviews/i)).toBeInTheDocument();
  });
});

describe('Login validation', () => {
  it('shows inline errors and does not call the API for empty fields', async () => {
    renderAt('/login');
    fireEvent.click(screen.getByRole('button', { name: /^log in$/i }));
    expect(await screen.findByText(/email is required/i)).toBeInTheDocument();
    expect(screen.getByText(/password is required/i)).toBeInTheDocument();
    expect(api.login).not.toHaveBeenCalled();
  });

  it('rejects a malformed email and a short password', async () => {
    renderAt('/login');
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'not-an-email' } });
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: /^log in$/i }));
    expect(await screen.findByText(/valid email address/i)).toBeInTheDocument();
    expect(screen.getByText(/at least 6 characters/i)).toBeInTheDocument();
    expect(api.login).not.toHaveBeenCalled();
  });
});

describe('Protected routes', () => {
  it('redirects unauthenticated users from /dashboard to login', async () => {
    renderAt('/dashboard');
    expect(await screen.findByRole('heading', { name: /log in to hireready ai/i })).toBeInTheDocument();
    expect(api.getDashboard).not.toHaveBeenCalled();
  });

  it('renders the dashboard for an authenticated user', async () => {
    seedAuth();
    api.getDashboard.mockResolvedValue({
      success: true,
      dashboard: {
        totalInterviews: 3, avgScore: 72, bestScore: 88, readinessScore: 76,
        scoreTrend: [{ date: '2026-12-20', score: 65 }, { date: '2026-12-21', score: 88 }],
        weakTopics: ['System Design'], strongTopics: ['React'],
        codingAttempts: 5, codingSolved: 2,
      },
    });
    api.getInterviews.mockResolvedValue({ success: true, interviews: [] });
    renderAt('/dashboard');
    expect(await screen.findByText(/ready to practise/i)).toBeInTheDocument();
    expect(await screen.findByText('System Design')).toBeInTheDocument();
    expect(screen.getByText('React')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /start mock interview/i })).toBeInTheDocument();
  });
});

describe('Interview room', () => {
  it('submits an answer, shows scored feedback, then advances to the next question', async () => {
    seedAuth();
    api.getInterview.mockResolvedValue({
      success: true,
      interview: {
        id: 'iv1', role: 'Frontend Developer', type: 'technical', difficulty: 'medium',
        status: 'in-progress', totalQuestions: 2, currentIndex: 0, answers: [],
        currentQuestion: { id: 'q1', question: 'Explain the virtual DOM.', topic: 'React', difficulty: 'medium', type: 'technical', isFollowUp: false },
      },
    });
    api.answerInterview.mockResolvedValue({
      success: true,
      feedback: {
        scores: { technicalDepth: 80, relevance: 90, communication: 70, confidence: 75 },
        overall: 79,
        strengths: ['Clear structure'],
        improvements: ['Mention reconciliation cost'],
        idealPoints: ['Diffing algorithm'],
        misconceptions: ['The virtual DOM is not always faster.'],
        breakdown: { conceptCoverage: 80, correctness: 65, examples: 0, tradeoffs: 100, keywordStuffing: false },
        disclosure: 'Scored locally on this server. Your answer was not sent to any external AI provider.',
      },
      nextQuestion: { id: 'q2', question: 'What is a closure?', topic: 'JavaScript', difficulty: 'easy', type: 'technical', isFollowUp: false },
      completed: false,
      report: null,
    });

    renderAt('/interviews/iv1');
    expect(await screen.findByText('Explain the virtual DOM.')).toBeInTheDocument();
    // jsdom has no SpeechRecognition: graceful fallback must show.
    expect(screen.getByText(/voice input is not supported in this browser/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/your answer/i), {
      target: { value: 'The virtual DOM is an in-memory representation that React diffs against the previous tree to batch minimal updates.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }));

    expect(await screen.findByRole('heading', { name: /^feedback$/i })).toBeInTheDocument();
    expect(screen.getByText(/79/)).toBeInTheDocument();
    expect(screen.getByText('Technical Depth')).toBeInTheDocument();
    expect(screen.getByText('Clear structure')).toBeInTheDocument();
    expect(screen.getByText('Mention reconciliation cost')).toBeInTheDocument();
    expect(screen.getByText(/misconception flagged/i)).toBeInTheDocument();
    expect(screen.getByText(/concept coverage 80%/i)).toBeInTheDocument();
    expect(screen.getByText(/not sent to any external ai provider/i)).toBeInTheDocument();
    expect(api.answerInterview).toHaveBeenCalledWith('iv1', expect.objectContaining({ timeTakenSec: expect.any(Number) }));

    fireEvent.click(screen.getByRole('button', { name: /next question/i }));
    expect(await screen.findByText('What is a closure?')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('heading', { name: /^feedback$/i })).not.toBeInTheDocument());
  });

  it('blocks submitting a too-short answer with an inline error', async () => {
    seedAuth();
    api.getInterview.mockResolvedValue({
      success: true,
      interview: {
        id: 'iv2', role: 'Backend Developer', type: 'mixed', difficulty: 'easy',
        status: 'in-progress', totalQuestions: 1, currentIndex: 0, answers: [],
        currentQuestion: { id: 'q1', question: 'What is REST?', topic: 'APIs', difficulty: 'easy', type: 'technical' },
      },
    });
    renderAt('/interviews/iv2');
    expect(await screen.findByText('What is REST?')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/your answer/i), { target: { value: 'api' } });
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }));
    expect(await screen.findByText(/fuller answer/i)).toBeInTheDocument();
    expect(api.answerInterview).not.toHaveBeenCalled();
  });
});

describe('Question bank', () => {
  it('reveals a hint on demand', async () => {
    seedAuth();
    api.getQuestions.mockResolvedValue({
      success: true,
      questions: [{ id: 'q1', topic: 'React', role: 'Frontend Developer', difficulty: 'medium', type: 'technical', question: 'How does useEffect cleanup work?', hint: 'Return a function from the effect.' }],
    });
    renderAt('/questions');
    expect(await screen.findByText('How does useEffect cleanup work?')).toBeInTheDocument();
    expect(screen.queryByText(/return a function/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /reveal hint/i }));
    expect(await screen.findByText(/return a function/i)).toBeInTheDocument();
  });
});
