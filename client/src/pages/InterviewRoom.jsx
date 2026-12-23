import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api } from '../services/api';
import { useToast } from '../components/Toast';
import { EmptyState, ErrorBanner, LoadingState, formatClock, humanize } from '../components/ui';
import ScoreBreakdown from '../components/ScoreBreakdown';
import { clearDraft, interviewDraftKey, loadDraft, saveDraft } from '../services/drafts';

export function questionKeyOf(question, fallbackIndex) {
  return question?.id || question?._id || (question?.question ? `q:${question.question}` : `index:${fallbackIndex ?? 0}`);
}

function pickQuestion(interview) {
  if (!interview) return null;
  if (interview.currentQuestion) return interview.currentQuestion;
  if (Array.isArray(interview.questions)) {
    return interview.questions[interview.currentIndex || 0] || null;
  }
  return null;
}

export function FeedbackPanel({ feedback, headingRef }) {
  if (!feedback) return null;
  const scores = feedback.scores || {};
  return (
    <section className="card feedback-panel" aria-live="polite" aria-label="Feedback on your answer">
      <div className="row-card">
        <h2 ref={headingRef} tabIndex={-1}>Feedback</h2>
        <div>
          <span className="feedback-overall">{Math.round(feedback.overall ?? 0)}</span>
          <span className="muted"> / 100 overall</span>
        </div>
      </div>
      <ScoreBreakdown scores={scores} source={feedback} />
      {feedback.breakdown && (
        <p className="muted" style={{ marginTop: '0.6rem' }}>
          Concept coverage {feedback.breakdown.conceptCoverage}% · Correctness {feedback.breakdown.correctness}%
          {feedback.breakdown.examples ? ' · Example given' : ' · No example'}
          {feedback.breakdown.tradeoffs ? ' · Tradeoffs discussed' : ''}
          {feedback.breakdown.keywordStuffing ? ' · Keyword listing detected (explain, don\'t list)' : ''}
        </p>
      )}
      {feedback.misconceptions?.length > 0 && (
        <div className="error-banner" role="alert" style={{ marginTop: '0.6rem' }}>
          <strong>Misconception flagged:</strong>
          <ul>{feedback.misconceptions.map((m, i) => <li key={i}>{m}</li>)}</ul>
        </div>
      )}
      {feedback.evidence?.length > 0 && (
        <div style={{ marginTop: '0.6rem' }}>
          <h3>Evidence from your answer</h3>
          <ul className="tick-list">
            {feedback.evidence.map((e, i) => <li key={i}><strong>{e.claim}</strong>{e.quote ? <> — “{e.quote}”</> : null}</li>)}
          </ul>
        </div>
      )}
      {feedback.disclosure && <p className="muted" style={{ fontSize: '0.85rem' }}>{feedback.disclosure}</p>}
      <div className="two-col-list">
        <div>
          <h3>What worked</h3>
          {feedback.strengths?.length ? (
            <ul className="tick-list">{feedback.strengths.map((s, i) => <li key={i}>{s}</li>)}</ul>
          ) : <p className="muted">Keep going — strengths will show here.</p>}
        </div>
        <div>
          <h3>Improve next time</h3>
          {feedback.improvements?.length ? (
            <ul className="tick-list gaps">{feedback.improvements.map((s, i) => <li key={i}>{s}</li>)}</ul>
          ) : <p className="muted">Nothing flagged — strong answer.</p>}
        </div>
      </div>
      {feedback.idealPoints?.length > 0 && (
        <>
          <h3 style={{ marginTop: '1rem' }}>Points a great answer covers</h3>
          <ul className="tick-list">{feedback.idealPoints.map((s, i) => <li key={i}>{s}</li>)}</ul>
        </>
      )}
    </section>
  );
}

export default function InterviewRoom() {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { toast } = useToast();

  const [interview, setInterview] = useState(location.state?.interview || null);
  const [question, setQuestion] = useState(() => pickQuestion(location.state?.interview));
  const [answer, setAnswer] = useState('');
  const [feedback, setFeedback] = useState(null);
  const [pendingNext, setPendingNext] = useState(undefined); // undefined = not answered yet
  const [completedReport, setCompletedReport] = useState(null);
  const [interviewerMessage, setInterviewerMessage] = useState(location.state?.interviewerMessage || '');
  const [loading, setLoading] = useState(!location.state?.interview);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [questionSec, setQuestionSec] = useState(0);
  const [totalSec, setTotalSec] = useState(0);
  const [listening, setListening] = useState(false);
  const [speakOn, setSpeakOn] = useState(false);
  const recognitionRef = useRef(null);
  const answeredCountRef = useRef(0);
  const busyRef = useRef(''); // synchronous double-submit guard (state lags a render)
  const draftKeyRef = useRef(null);
  const suppressSaveRef = useRef(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const questionHeadingRef = useRef(null);
  const feedbackHeadingRef = useRef(null);

  const speechSupported = typeof window !== 'undefined' && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  const synthSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const data = await api.getInterview(id);
      const iv = data.interview || data;
      setInterview(iv);
      setQuestion(pickQuestion(iv));
      answeredCountRef.current = iv.answers?.length || iv.currentIndex || 0;
      if (iv.status === 'completed' && iv.report) setCompletedReport(iv.report);
    } catch (err) {
      setError(err.message || 'Could not load this interview.');
    } finally { setLoading(false); }
  }, [id]);

  useEffect(() => { if (!location.state?.interview) load(); }, [load, location.state]);

  // Restore any saved draft for this interview+question (refresh, failed
  // submit, network drop or expired session all land back here).
  const currentDraftKey = question ? interviewDraftKey(id, questionKeyOf(question, answeredCountRef.current)) : null;
  useEffect(() => {
    if (!currentDraftKey || draftKeyRef.current === currentDraftKey) return;
    draftKeyRef.current = currentDraftKey;
    suppressSaveRef.current = currentDraftKey; // don't let the save effect wipe the draft before restore applies
    const draft = loadDraft(currentDraftKey);
    if (draft) {
      setAnswer(draft);
      setDraftRestored(true);
    } else {
      setDraftRestored(false);
    }
  }, [currentDraftKey]);

  // Persist every edit (typing or voice) so nothing is lost on failure.
  useEffect(() => {
    if (!currentDraftKey || draftKeyRef.current !== currentDraftKey || feedback) return;
    if (suppressSaveRef.current === currentDraftKey) { suppressSaveRef.current = null; return; }
    saveDraft(currentDraftKey, answer);
  }, [answer, currentDraftKey, feedback]);

  // Move keyboard/screen-reader focus to new content instead of <body>.
  useEffect(() => {
    if (feedback) feedbackHeadingRef.current?.focus();
  }, [feedback]);

  // Timers: total always runs; per-question pauses while reading feedback.
  useEffect(() => {
    const t = setInterval(() => {
      setTotalSec((s) => s + 1);
      if (!feedback) setQuestionSec((s) => s + 1);
    }, 1000);
    return () => clearInterval(t);
  }, [feedback]);

  const speak = useCallback((text) => {
    if (!synthSupported || !text) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 0.98;
    window.speechSynthesis.speak(utter);
  }, [synthSupported]);

  useEffect(() => {
    if (speakOn && question?.question && !feedback) speak(question.question);
  }, [question, speakOn, feedback, speak]);

  useEffect(() => () => {
    recognitionRef.current?.stop?.();
    if (synthSupported) window.speechSynthesis.cancel();
  }, [synthSupported]);

  const toggleListening = () => {
    if (!speechSupported) return;
    if (listening) { recognitionRef.current?.stop(); setListening(false); return; }
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const rec = new Recognition();
    rec.lang = 'en-IN';
    rec.interimResults = true;
    rec.continuous = true;
    rec.onresult = (event) => {
      let transcript = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        if (event.results[i].isFinal) transcript += event.results[i][0].transcript;
      }
      if (transcript) setAnswer((a) => `${a}${a && !a.endsWith(' ') ? ' ' : ''}${transcript.trim()} `);
    };
    rec.onerror = () => { setListening(false); toast('Voice input stopped — check microphone permission, or type your answer.', 'error'); };
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    try { rec.start(); setListening(true); } catch { toast('Could not start voice input in this browser.', 'error'); }
  };

  const goToReport = (report) => navigate(`/interviews/${id}/report`, { state: { report } });

  const submit = async () => {
    if (busyRef.current) return;
    if (answer.trim().length < 10) {
      setError('Give a fuller answer (at least a sentence or two) so feedback is meaningful — or skip this question.');
      return;
    }
    busyRef.current = 'submit';
    setBusy('submit'); setError('');
    recognitionRef.current?.stop();
    try {
      const data = await api.answerInterview(id, { answer: answer.trim(), timeTakenSec: questionSec });
      if (currentDraftKey) clearDraft(currentDraftKey);
      setDraftRestored(false);
      answeredCountRef.current += 1;
      setFeedback(data.feedback || null);
      if (data.interviewerMessage) setInterviewerMessage(data.interviewerMessage);
      setPendingNext(data.nextQuestion || null);
      if (data.completed) setCompletedReport(data.report || {});
      if (!data.feedback) {
        // No feedback payload: move straight on.
        advance(data.nextQuestion, data.completed, data.report);
      }
    } catch (err) {
      setError(`${err.message || 'Could not submit your answer.'} Your answer is kept below and saved as a draft — press Submit answer to retry.`);
    } finally { busyRef.current = ''; setBusy(''); }
  };

  const advance = (next, completed, report) => {
    draftKeyRef.current = null;
    setDraftRestored(false);
    setFeedback(null);
    setPendingNext(undefined);
    setAnswer('');
    setQuestionSec(0);
    if (completed || !next) {
      goToReport(report || completedReport || {});
    } else {
      setQuestion(next);
      requestAnimationFrame(() => questionHeadingRef.current?.focus());
    }
  };

  const skip = async () => {
    if (busyRef.current) return;
    busyRef.current = 'skip';
    setBusy('skip'); setError('');
    recognitionRef.current?.stop();
    try {
      const data = await api.skipInterview(id);
      if (currentDraftKey) clearDraft(currentDraftKey);
      draftKeyRef.current = null;
      setDraftRestored(false);
      answeredCountRef.current += 1;
      const next = data.nextQuestion || pickQuestion(data.interview);
      if (data.completed || !next) goToReport(data.report || data.interview?.report || {});
      else { setQuestion(next); setAnswer(''); setQuestionSec(0); toast('Question skipped.'); }
    } catch (err) {
      setError(err.message || 'Could not skip. Please try again.');
    } finally { busyRef.current = ''; setBusy(''); }
  };

  const end = async () => {
    if (busyRef.current) return;
    busyRef.current = 'end';
    setBusy('end'); setError('');
    recognitionRef.current?.stop();
    try {
      const data = await api.endInterview(id);
      goToReport(data.report || data.interview?.report || {});
    } catch (err) {
      setError(err.message || 'Could not end the interview. Please try again.');
      busyRef.current = '';
      setBusy('');
    }
  };

  if (loading) return <main className="page"><LoadingState label="Loading your interview…" rows={6} /></main>;

  const total = interview?.totalQuestions || interview?.questionCount || null;
  const currentNumber = Math.min((answeredCountRef.current || 0) + (feedback ? 0 : 1), total || 99);

  return (
    <main className="page">
      <div className="page-head">
        <p className="eyebrow">Interview room</p>
        <h1>{interview?.role || 'Mock interview'}{interview?.type ? ` · ${humanize(interview.type)}` : ''}</h1>
      </div>

      <ErrorBanner message={error} onRetry={!question && !feedback ? load : undefined} />

      {!question && !feedback ? (
        <EmptyState title="No active question" message="This interview may already be finished. View your report or start a fresh session."
          actionLabel="View report" actionTo={`/interviews/${id}/report`} />
      ) : (
        <>
          {interviewerMessage && !feedback && <p className="card" style={{ padding: '0.8rem 1rem' }}>🎙️ {interviewerMessage}</p>}
          <div className="room-meta">
            {total && <span className="badge">Question {currentNumber} of {total}</span>}
            {question?.topic && <span className="badge">{question.topic}</span>}
            {question?.difficulty && <span className={`badge badge-${question.difficulty}`}>{question.difficulty}</span>}
            {question?.type && <span className="badge">{humanize(question.type)}</span>}
            {question?.isFollowUp && <span className="badge badge-followup">Follow-up</span>}
            {interview?.company && <span className="badge">{interview.company} pattern</span>}
            {interview?.adaptiveLevel && <span className="badge">Adaptive level {interview.adaptiveLevel}/5</span>}
            <span className="timer-pill"><span className="timer-label">This question</span>{formatClock(questionSec)}</span>
            <span className="timer-pill"><span className="timer-label">Total</span>{formatClock(totalSec)}</span>
          </div>
          {total > 0 && (
            <div className="progress-track" role="progressbar" aria-label="Interview progress"
              aria-valuemin={0} aria-valuemax={total} aria-valuenow={Math.min(currentNumber, total)}>
              <div className="progress-fill" style={{ width: `${Math.min(100, (currentNumber / total) * 100)}%` }} />
            </div>
          )}

          {feedback ? (
            <>
              <FeedbackPanel feedback={feedback} headingRef={feedbackHeadingRef} />
              <div className="btn-row" style={{ marginTop: '1.1rem' }}>
                {completedReport || !pendingNext ? (
                  <button type="button" className="btn btn-primary btn-lg" onClick={() => goToReport(completedReport || {})}>
                    See my full report
                  </button>
                ) : (
                  <button type="button" className="btn btn-primary btn-lg" onClick={() => advance(pendingNext, false)}>
                    Next question →
                  </button>
                )}
                <button type="button" className="btn btn-danger-ghost" onClick={end} disabled={busy === 'end'}>
                  {busy === 'end' ? 'Ending…' : 'End interview'}
                </button>
              </div>
            </>
          ) : (
            <section className="card">
              <h2 className="sr-only">Current question</h2>
              <p className="question-text" ref={questionHeadingRef} tabIndex={-1}>{question.question}</p>
              {draftRestored && answer && (
                <p className="draft-note" role="status">Draft restored from this device — pick up where you left off. It clears once your answer is submitted.</p>
              )}

              <div className="voice-row">
                {speechSupported ? (
                  <button type="button" className={listening ? 'btn btn-amber' : 'btn btn-ghost'} onClick={toggleListening}
                    aria-pressed={listening} aria-label={listening ? 'Stop voice input' : 'Answer by voice'}>
                    {listening && <span className="recording-dot" aria-hidden="true" />}
                    {listening ? 'Listening… tap to stop' : '🎙️ Answer by voice'}
                  </button>
                ) : (
                  <p className="muted" style={{ margin: 0 }}>
                    Voice input is not supported in this browser — typing works just as well. (Chrome or Edge support speech recognition.)
                  </p>
                )}
                {synthSupported && (
                  <>
                    <button type="button" className="btn btn-ghost" aria-pressed={speakOn}
                      onClick={() => { setSpeakOn((s) => !s); if (speakOn) window.speechSynthesis.cancel(); }}>
                      {speakOn ? '🔊 Reading questions aloud: on' : '🔇 Read questions aloud: off'}
                    </button>
                    <button type="button" className="btn btn-ghost" onClick={() => speak(question.question)}>
                      ▶ Hear this question
                    </button>
                  </>
                )}
              </div>

              <label className="field" htmlFor="answer-text">
                <span>Your answer</span>
                <textarea id="answer-text" className="answer-box" value={answer} onChange={(e) => setAnswer(e.target.value)}
                  placeholder="Structure it: context → what you did / how it works → result or trade-offs. Speak or type…"
                  aria-describedby="answer-hint" />
                <span className="hint" id="answer-hint">{answer.trim() ? `${answer.trim().split(/\s+/).length} words · draft auto-saved on this device` : 'Aim for 60–150 words for a strong, scorable answer. Drafts auto-save on this device.'}</span>
              </label>

              <div className="btn-row">
                <button type="button" className="btn btn-primary btn-lg" onClick={submit} disabled={busy !== ''} aria-busy={busy === 'submit'}>
                  {busy === 'submit' ? 'Scoring your answer…' : 'Submit answer'}
                </button>
                <button type="button" className="btn btn-ghost" onClick={skip} disabled={busy !== ''}>
                  {busy === 'skip' ? 'Skipping…' : 'Skip question'}
                </button>
                <button type="button" className="btn btn-danger-ghost" onClick={end} disabled={busy !== ''}>
                  {busy === 'end' ? 'Ending…' : 'End interview'}
                </button>
              </div>
            </section>
          )}
          <p style={{ marginTop: '1rem' }}><Link to="/history">← Back to interview history</Link></p>
        </>
      )}
    </main>
  );
}
