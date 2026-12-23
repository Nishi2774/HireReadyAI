// Seed a demo user with profile + one completed sample interview.
// Idempotent-ish: deletes the demo user (and their interviews) first.
// Usage: npm run seed   (requires MONGO_URI in .env)
require('dotenv').config();
const mongoose = require('mongoose');
const { connectDB } = require('./config/db');
const User = require('./models/User');
const Interview = require('./models/Interview');
const { analyzeProfile } = require('./data/skills');
const { questions } = require('./data/questions');
const { scoreAnswer, feedbackFor } = require('./services/scoring');
const { buildReport, generatePlan } = require('./services/report');
const { encryptText } = require('./services/crypto');
const { parseStructured } = require('./services/resumeParser');

const DEMO_EMAIL = 'demo@hireready.dev';

async function seed() {
  // Hard guard: demo/admin credentials are public in the README, so they must
  // never exist in a production database.
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to seed demo accounts with NODE_ENV=production');
  }
  await connectDB();
  const existing = await User.findOne({ email: DEMO_EMAIL });
  if (existing) {
    await Interview.deleteMany({ user: existing._id });
    await User.deleteOne({ _id: existing._id });
    console.log('Removed previous demo user.');
  }

  const resumeText = 'Final-year B.Tech student. Skills: JavaScript, React, Node.js, Express, MongoDB, HTML, CSS, Git, REST APIs, JWT authentication. Built full-stack projects with the MERN stack.';
  const projectText = 'SkillSwap: a peer-to-peer student skill-exchange platform built with React, Node.js, Express and MongoDB. Implemented JWT authentication, real-time chat with Socket.io, REST APIs and deployed on Vercel and Render.';
  const analysis = analyzeProfile({ resumeText, projectText, targetRole: 'Full Stack' });

  const user = await User.create({
    name: 'Demo Student', email: DEMO_EMAIL, password: 'Demo@123',
    targetRole: 'Full Stack', skills: analysis.extractedSkills,
    resumeTextEncrypted: encryptText(resumeText).ciphertext,
    projectTextEncrypted: encryptText(projectText).ciphertext,
    structuredProfile: parseStructured(`${resumeText}\nProjects\n${projectText}`),
    extractedSkills: analysis.extractedSkills, matchedSkills: analysis.matchedSkills,
    gaps: analysis.gaps, readinessScore: analysis.readinessScore,
    plan: { generatedAt: new Date(), focusAreas: analysis.gaps, plan30: generatePlan(analysis.gaps) },
    codingAttempts: [{ problemId: 'two-sum', score: 100, passedCount: 5, total: 5, solved: true }],
  });

  // One completed sample interview with real rubric-scored answers.
  const picked = ['closure', 'useState', 'middleware', 'SQL versus NoSQL', 'Tell me about yourself']
    .map((needle) => questions.find((q) => q.question.includes(needle)))
    .filter(Boolean);
  const sampleAnswers = [
    'A closure is when an inner function remembers variables from its lexical scope even after the outer function returns. For example, in my project I used closures for private counters and event handlers, because they keep state encapsulated without a class. The tradeoff is memory: closures can retain large objects and cause leaks if not released.',
    'useState holds component state and useEffect runs side effects after render, controlled by the dependency array. In my project I fetched data in useEffect and returned a cleanup function to cancel stale requests. First render shows loading, then state updates re-render with data, so the UI stays in sync.',
    'Middleware in Express are functions with req, res and next that run in order. I wrote authentication middleware that verifies the JWT, attaches the user to req, and calls next, plus a four-argument error handler. For example, protected routes reuse it instead of repeating checks, which keeps the code DRY.',
    'SQL databases use a fixed schema with joins and ACID transactions, while NoSQL like MongoDB stores flexible documents and scales horizontally. I chose MongoDB because my project data was document-shaped and evolving, but the tradeoff is weaker multi-document transactions compared to SQL.',
    'I am a final-year student who builds full-stack products with React and Node.js. My main project is a skill-exchange platform used by students, where I owned authentication and real-time chat. I want this role because it matches my skills and I can grow into owning features end to end.',
  ];
  const snapshots = picked.map((q) => ({
    qid: q.id, question: q.question, topic: q.topic, difficulty: q.difficulty, type: q.type,
    hint: q.hint, keywords: q.keywords, idealPoints: q.idealPoints, followUp: q.followUp,
  }));
  const answers = picked.map((q, i) => {
    const scored = scoreAnswer(q, sampleAnswers[i]);
    const fb = feedbackFor(q, sampleAnswers[i], scored);
    return {
      qid: q.id, question: q.question, topic: q.topic, answer: sampleAnswers[i],
      timeTakenSec: 90, skipped: false, scores: scored.scores, overall: scored.overall,
      strengths: fb.strengths, improvements: fb.improvements, idealPoints: q.idealPoints,
    };
  });
  const interview = new Interview({
    user: user._id, role: 'Full Stack', type: 'Mixed', difficulty: 'Medium',
    status: 'completed', questions: snapshots, answers,
    currentIndex: snapshots.length, completedAt: new Date(),
  });
  interview.report = buildReport(interview);
  await interview.save();

  const existingAdmin = await User.findOne({ email: 'admin@hireready.dev' });
  if (!existingAdmin) await User.create({ name: 'Demo Admin', email: 'admin@hireready.dev', password: 'Admin@123', role: 'admin' });
  console.log('Seeded local admin admin@hireready.dev / Admin@123 (local seed only, never production).');
  console.log(`Seeded demo user ${DEMO_EMAIL} / Demo@123 (readiness ${analysis.readinessScore}, sample interview score ${interview.report.overallScore}).`);
}

seed()
  .then(() => mongoose.disconnect())
  .catch(async (err) => { console.error(err); await mongoose.disconnect(); process.exit(1); });
