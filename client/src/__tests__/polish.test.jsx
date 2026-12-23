import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
    register: vi.fn(), login: vi.fn(), me: vi.fn(), updateMe: vi.fn(),
    analyzeResume: vi.fn(), getProfile: vi.fn(), getQuestions: vi.fn(),
    createInterview: vi.fn(), getInterviews: vi.fn(), getInterview: vi.fn(),
    answerInterview: vi.fn(), skipInterview: vi.fn(), endInterview: vi.fn(),
    getProblems: vi.fn(), getProblem: vi.fn(), runCode: vi.fn(), submitCode: vi.fn(),
    getDashboard: vi.fn(), getPlan: vi.fn(), generatePlan: vi.fn(),
    uploadResume: vi.fn(), jdMatch: vi.fn(), deleteMyData: vi.fn(),
    getCompanies: vi.fn().mockResolvedValue({ companies: [] }),
    getBenchmark: vi.fn().mockResolvedValue({ benchmark: null }),
    getBenchmarkDataset: vi.fn().mockResolvedValue({ items: [] }),
    evaluateLabels: vi.fn(), getMetrics: vi.fn(),
    getSubmissions: vi.fn().mockResolvedValue({ submissions: [] }),
    getSubmission: vi.fn(), logout: vi.fn().mockResolvedValue({}),
  },
  };
});

import { api, setToken, refreshSession } from '../services/api';
import { AuthProvider } from '../context/AuthContext';
import { ToastProvider } from '../components/Toast';
import { AppRoutes } from '../App';
import { EmptyState, ErrorState, LoadingState, humanize } from '../components/ui';
import ScoreBreakdown, { normalizeScores } from '../components/ScoreBreakdown';
import { codingDraftKey, interviewDraftKey, loadDraft, saveDraft, clearDraft } from '../services/drafts';
import { SESSION_EXPIRED_EVENT } from '../services/session';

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

function mockInterview() {
  api.getInterview.mockResolvedValue({
    success: true,
    interview: {
      id: 'iv1', role: 'Frontend Developer', type: 'technical', status: 'in-progress',
      totalQuestions: 2, currentIndex: 0, answers: [],
      currentQuestion: { id: 'q1', question: 'Explain the virtual DOM.', topic: 'React', difficulty: 'medium', type: 'technical' },
    },
  });
}

const LONG_ANSWER = 'The virtual DOM is an in-memory representation that React diffs against the previous tree to batch minimal updates.';

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  setToken(null);
  refreshSession.mockResolvedValue(null);
  api.me.mockRejectedValue(Object.assign(new Error('unauthorized'), { status: 401 }));
  api.logout.mockResolvedValue({});
  api.getCompanies.mockResolvedValue({ companies: [] });
  api.getSubmissions.mockResolvedValue({ submissions: [] });
});

describe('draft storage', () => {
  it('round-trips, is scoped per interview/question and problem, and clears', () => {
    saveDraft(interviewDraftKey('iv1', 'q1'), 'draft answer');
    saveDraft(interviewDraftKey('iv1', 'q2'), 'other answer');
    saveDraft(codingDraftKey('p1'), 'code');
    expect(loadDraft(interviewDraftKey('iv1', 'q1'))).toBe('draft answer');
    expect(loadDraft(interviewDraftKey('iv1', 'q2'))).toBe('other answer');
    expect(loadDraft(codingDraftKey('p1'))).toBe('code');
    clearDraft(interviewDraftKey('iv1', 'q1'));
    expect(loadDraft(interviewDraftKey('iv1', 'q1'))).toBeNull();
    saveDraft(interviewDraftKey('iv1', 'q2'), '');
    expect(loadDraft(interviewDraftKey('iv1', 'q2'))).toBeNull();
  });
});

describe('score dimensions', () => {
  it('normalises confidence alias to clarityAssertiveness without duplicating', () => {
    expect(normalizeScores({ confidence: 60 })).toEqual([['clarityAssertiveness', 60]]);
    expect(normalizeScores({ confidence: 60, clarityAssertiveness: 75 }))
      .toEqual([['clarityAssertiveness', 75]]);
    expect(humanize('confidence')).toBe('Clarity & assertiveness');
    expect(humanize('clarityAssertiveness')).toBe('Clarity & assertiveness');
  });

  it('shows label, explanation, limitation note and rubric feedback', () => {
    render(
      <ScoreBreakdown
        scores={{ technicalDepth: 80, confidence: 55 }}
        source={{ rubricFeedback: { technicalDepth: 'Mechanism explained well.' } }}
      />
    );
    expect(screen.getByText('Clarity & assertiveness')).toBeInTheDocument();
    expect(screen.queryByText('Confidence')).not.toBeInTheDocument();
    expect(screen.getByText(/does not measure your actual confidence/i)).toBeInTheDocument();
    expect(screen.getByText(/how correctly and deeply/i)).toBeInTheDocument();
    expect(screen.getByText(/mechanism explained well/i)).toBeInTheDocument();
  });
});

describe('shared states', () => {
  it('LoadingState announces, ErrorState retries, EmptyState action fires', () => {
    const onRetry = vi.fn();
    const onAction = vi.fn();
    render(
      <>
        <LoadingState label="Loading things…" />
        <ErrorState message="Boom" onRetry={onRetry} />
        <EmptyState title="Nothing" actionLabel="Do it" onAction={onAction} />
      </>
    );
    expect(screen.getByRole('status', { name: /loading things/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^retry$/i }));
    fireEvent.click(screen.getByRole('button', { name: /do it/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('history error offers retry and recovers', async () => {
    seedAuth();
    api.getInterviews
      .mockRejectedValueOnce(new Error('Server unavailable'))
      .mockResolvedValue({ success: true, interviews: [] });
    renderAt('/history');
    expect(await screen.findByText(/server unavailable/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    await waitFor(() => expect(api.getInterviews).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText(/server unavailable/i)).not.toBeInTheDocument());
  });
});

describe('interview room drafts + double-submit', () => {
  it('restores a draft, keeps it on failure, clears it on success, submits once', async () => {
    seedAuth();
    mockInterview();
    saveDraft(interviewDraftKey('iv1', 'q1'), LONG_ANSWER);
    renderAt('/interviews/iv1');
    const box = await screen.findByLabelText(/your answer/i);
    await waitFor(() => expect(box).toHaveValue(LONG_ANSWER));
    expect(screen.getByText(/draft restored/i)).toBeInTheDocument();

    // First submit fails (network): answer + draft preserved, retry hint shown.
    api.answerInterview.mockRejectedValueOnce(
      Object.assign(new Error('Network problem — could not reach the server.'), { code: 'NETWORK_ERROR' })
    );
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }));
    expect(await screen.findByText(/kept below and saved as a draft/i)).toBeInTheDocument();
    expect(box).toHaveValue(LONG_ANSWER);
    expect(loadDraft(interviewDraftKey('iv1', 'q1'))).toBe(LONG_ANSWER);

    // Retry with a pending promise: rapid double click must call API once.
    let resolveSubmit;
    api.answerInterview.mockImplementationOnce(() => new Promise((r) => { resolveSubmit = r; }));
    const submitBtn = screen.getByRole('button', { name: /submit answer/i });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);
    expect(api.answerInterview).toHaveBeenCalledTimes(2); // 1 failed + 1 in flight
    expect(submitBtn).toBeDisabled();
    await act(async () => {
      resolveSubmit({
        success: true,
        feedback: { scores: { clarityAssertiveness: 70 }, overall: 70, strengths: [], improvements: [] },
        nextQuestion: { id: 'q2', question: 'What is a closure?', topic: 'JavaScript', difficulty: 'easy', type: 'technical' },
        completed: false,
      });
    });
    expect(await screen.findByText('Clarity & assertiveness')).toBeInTheDocument();
    expect(loadDraft(interviewDraftKey('iv1', 'q1'))).toBeNull();
  });

  it('auto-saves typing as a draft', async () => {
    seedAuth();
    mockInterview();
    renderAt('/interviews/iv1');
    const box = await screen.findByLabelText(/your answer/i);
    fireEvent.change(box, { target: { value: 'half-written thought' } });
    await waitFor(() => expect(loadDraft(interviewDraftKey('iv1', 'q1'))).toBe('half-written thought'));
  });
});

describe('coding room drafts + double-submit', () => {
  it('restores code draft, keeps it on failed submit, clears after success, submits once', async () => {
    seedAuth();
    api.getProblem.mockResolvedValue({
      success: true,
      problem: { id: 'p1', title: 'Two Sum', topic: 'Arrays', difficulty: 'easy', description: 'Find two numbers.', starterCode: '// starter\n', examples: [] },
    });
    saveDraft(codingDraftKey('p1'), 'function solve() { return 42; }');
    renderAt('/coding/p1');
    const editor = await screen.findByLabelText(/your solution/i);
    await waitFor(() => expect(editor).toHaveValue('function solve() { return 42; }'));
    expect(screen.getByText(/draft restored/i)).toBeInTheDocument();

    api.submitCode.mockRejectedValueOnce(new Error('Network problem'));
    fireEvent.click(screen.getByRole('button', { name: /submit solution/i }));
    expect(await screen.findByText(/saved as a draft/i)).toBeInTheDocument();
    expect(editor).toHaveValue('function solve() { return 42; }');
    expect(loadDraft(codingDraftKey('p1'))).toBe('function solve() { return 42; }');

    let resolveSubmit;
    api.submitCode.mockImplementationOnce(() => new Promise((r) => { resolveSubmit = r; }));
    const btn = screen.getByRole('button', { name: /submit solution/i });
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(api.submitCode).toHaveBeenCalledTimes(2);
    expect(btn).toBeDisabled();
    await act(async () => { resolveSubmit({ passedCount: 3, total: 3, score: 100, results: [] }); });
    expect(await screen.findByText(/3\/3 passed/i)).toBeInTheDocument();
    expect(loadDraft(codingDraftKey('p1'))).toBeNull();
  });
});

describe('expired session + offline UX', () => {
  it('401 expiry redirects to login with a message and keeps the draft', async () => {
    seedAuth();
    mockInterview();
    saveDraft(interviewDraftKey('iv1', 'q1'), LONG_ANSWER);
    renderAt('/interviews/iv1');
    expect(await screen.findByText('Explain the virtual DOM.')).toBeInTheDocument();
    act(() => { window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT)); });
    expect(await screen.findByRole('heading', { name: /log in to hireready ai/i })).toBeInTheDocument();
    expect(screen.getByText(/your session expired/i)).toBeInTheDocument();
    expect(loadDraft(interviewDraftKey('iv1', 'q1'))).toBe(LONG_ANSWER);
    expect(localStorage.getItem('hireready_token')).toBeNull();
  });

  it('shows an offline banner and a back-online notice', async () => {
    renderAt('/');
    act(() => { window.dispatchEvent(new Event('offline')); });
    expect(await screen.findByText(/you appear to be offline/i)).toBeInTheDocument();
    act(() => { window.dispatchEvent(new Event('online')); });
    expect(await screen.findByText(/back online/i)).toBeInTheDocument();
  });
});

describe('report explanations', () => {
  it('renders category explanations, alias label, limitation and rubric feedback', async () => {
    seedAuth();
    api.getInterview.mockResolvedValue({
      success: true,
      interview: {
        id: 'iv9', role: 'Frontend Developer', type: 'technical', status: 'completed',
        answers: [{
          questionText: 'Explain closures.', answer: 'A closure captures scope.',
          feedback: {
            overall: 70, scores: { technicalDepth: 70, clarityAssertiveness: 66 },
            strengths: [], improvements: [],
            rubricFeedback: [{ dimension: 'communication', feedback: 'Structure was clear.', score: 80 }],
          },
        }],
        report: {
          overallScore: 72,
          categoryScores: { technicalDepth: 70, relevance: 74, communication: 68, confidence: 60 },
          strengths: [], gaps: [], plan30: [],
          rubricFeedback: { relevance: 'Answered the question directly.' },
        },
      },
    });
    renderAt('/interviews/iv9/report');
    expect(await screen.findByText(/category scores/i)).toBeInTheDocument();
    expect(screen.getAllByText('Clarity & assertiveness').length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText('Confidence')).not.toBeInTheDocument();
    expect(screen.getByText(/does not measure your actual confidence/i)).toBeInTheDocument();
    expect(screen.getByText(/how directly your answer addressed/i)).toBeInTheDocument();
    expect(screen.getByText(/answered the question directly/i)).toBeInTheDocument();
    expect(screen.getByText(/structure was clear/i)).toBeInTheDocument();
  });
});
