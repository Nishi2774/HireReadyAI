// Structured resume intelligence: sections, projects, experience, education,
// links, skill evidence, and job-description matching. Deterministic/local.
//
// Robustness notes:
// - Section headings tolerate markdown (## Projects), numbering (1. Projects),
//   trailing punctuation (PROJECTS —), ALL CAPS, and aliases (Personal
//   Projects, Work History, Core Competencies, ...). "Skills: React, Node"
//   inline-heading lines keep their content.
// - Project titles tolerate bullets/numbering/bold, dates, links, tech in
//   parentheses/brackets, lowercase slugs, and Name | tech / Name — desc /
//   Name: desc separators. Action-verb bullet lines are descriptions, not
//   titles.
// - Experience entries separate title, company, dates and responsibilities.
// - JD matching separates required vs preferred skills (headings, inline
//   markers, negations) and weights readiness 80/20 when both are present.
// - Every matched skill carries one evidence sentence (preferring a
//   project/experience sentence with an action verb over a skills-list line).
// Privacy: extracted project descriptions / skill evidence are minimised here
// (truncated) and encrypted at rest by services/crypto.js via the User model
// hook; the owner API decrypts them back (routes/profile.js).
const { extractSkills, SKILL_DICTIONARY, findSkillAlias } = require('../data/skills');

const SECTION_ALIASES = {
  summary: ['summary', 'professional summary', 'objective', 'career objective', 'profile', 'about', 'about me'],
  skills: ['skills', 'technical skills', 'core competencies', 'competencies', 'technologies', 'tech stack', 'technical proficiencies', 'tools', 'tools and technologies', 'skills and tools', 'technical skills and tools', 'languages and tools', 'key skills'],
  projects: ['projects', 'project', 'personal projects', 'selected projects', 'academic projects', 'project work', 'side projects', 'notable projects', 'key projects', 'project experience'],
  experience: ['experience', 'work experience', 'professional experience', 'employment history', 'work history', 'internships', 'internship', 'internship experience', 'professional background', 'career history'],
  education: ['education', 'educational background', 'academic background', 'academics', 'education and certifications'],
  certifications: ['certifications', 'certification', 'certificates', 'achievements', 'awards', 'honors', 'honours', 'certifications and achievements'],
  links: ['links', 'profiles', 'online profiles', 'contact'],
};
const ALIAS_TO_SECTION = {};
for (const [canonical, aliases] of Object.entries(SECTION_ALIASES)) {
  for (const alias of aliases) ALIAS_TO_SECTION[alias] = canonical;
}

function cleanHeading(line) {
  return line
    .replace(/^#{1,6}\s*/, '')
    .replace(/^[•\-*·▪◦]\s*/, '')
    .replace(/^\d+[.)]\s*/, '')
    .replace(/\*\*/g, '')
    .replace(/[:\-–—|]+\s*$/, '')
    .trim().toLowerCase().replace(/&/g, ' and ').replace(/\s+/g, ' ');
}

// Returns {section, inline} when a line is a section heading (inline = content
// after "Skills:" on the same line), else null.
function headingOf(line) {
  const whole = cleanHeading(line);
  if (ALIAS_TO_SECTION[whole]) return { section: ALIAS_TO_SECTION[whole], inline: '' };
  const m = line.match(/^#{0,6}\s*(?:\d+[.)]\s*)?([A-Za-z][A-Za-z &/]{2,40}?)\s*[:\-–—]\s+(.+)$/);
  if (m) {
    const key = cleanHeading(m[1]);
    // Inline form only for headings that commonly carry same-line content,
    // so "Experience: 2 years with React" in a summary is not a heading
    // unless it really is the experience section opener... it is ambiguous;
    // skills/projects/education inline content is unambiguous enough.
    if (ALIAS_TO_SECTION[key] && ['skills', 'projects', 'education', 'certifications', 'links'].includes(ALIAS_TO_SECTION[key])) {
      return { section: ALIAS_TO_SECTION[key], inline: m[2].trim() };
    }
  }
  return null;
}

function splitSections(text) {
  const sections = { other: [] };
  let current = 'other';
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const heading = headingOf(line);
    if (heading) {
      current = heading.section;
      sections[current] = sections[current] || [];
      if (heading.inline) sections[current].push(heading.inline);
      continue;
    }
    (sections[current] = sections[current] || []).push(line);
  }
  return sections;
}

function extractLinks(text) {
  const urls = String(text || '').match(/https?:\/\/[^\s)]+|(?:github\.com|linkedin\.com)\/[^\s)]+/gi) || [];
  return [...new Set(urls.map((u) => u.replace(/[.,;]+$/, '')))].slice(0, 10);
}

const ACTION_VERBS = /\b(built|build|developed|develop|designed|design|implemented|implement|created|create|used|using|deployed|deploy|integrated|automated|improved|led|owned|worked|wrote|shipped|launched|migrated|optimised|optimized|maintained|delivered|engineered|architected|trained|analysed|analyzed)\b/i;

function sentencesOf(line) {
  return String(line).split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
}

// Candidate evidence units with their source section, best-first scoring.
function evidenceCandidates(sections, fullText) {
  const pool = [];
  const push = (lines, source) => {
    for (const line of lines || []) {
      for (const sentence of sentencesOf(line.replace(/^[•\-*·]\s*/, '').replace(/\*\*/g, ''))) {
        pool.push({ text: sentence, source });
      }
    }
  };
  if (sections) {
    push(sections.projects, 'project');
    push(sections.experience, 'experience');
    push(sections.summary, 'summary');
    push(sections.skills, 'skills-list');
    push(sections.other, 'other');
    push(sections.education, 'education');
  }
  if (!pool.length && fullText) push(String(fullText).split(/\r?\n/), 'other');
  return pool;
}

function bestEvidence(skill, pool) {
  let best = null;
  for (const cand of pool) {
    const alias = findSkillAlias(skill, cand.text);
    if (!alias) continue;
    let score = 0;
    if (cand.source === 'project' || cand.source === 'experience') score += 3;
    if (cand.source === 'skills-list') score -= 3;
    if (ACTION_VERBS.test(cand.text)) score += 3;
    if (/\d/.test(cand.text)) score += 1;
    if (cand.text.length >= 30 && cand.text.length <= 240) score += 1;
    if ((cand.text.match(/,/g) || []).length >= 4) score -= 2; // list-like
    if (!best || score > best.score) best = { ...cand, alias, score };
  }
  return best;
}

function skillEvidence(text, sections = null) {
  const pool = evidenceCandidates(sections, text);
  return extractSkills(text).map((skill) => {
    const best = bestEvidence(skill, pool);
    return {
      skill,
      evidence: best ? best.text.slice(0, 240) : '',
      matchedAlias: best ? best.alias : null,
      evidenceSource: best ? best.source : null,
    };
  });
}

// --- Projects ---------------------------------------------------------------
const DATE_RANGE_RE = /\(?\b((?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{4}|\d{4})\s*(?:[-–—]|to)\s*((?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{4}|\d{4}|present|current|now)\)?/i;
const SINGLE_DATE_RE = /\(?\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{4}\)?|\(\d{4}\)/i;
const DESCRIPTION_START = /^(built|developed|designed|implemented|created|used|using|worked|added|integrated|deployed|improved|led|owned|wrote|shipped|features?|includes?|supports?|allows?|enables?|responsible|helped|collaborated|maintained|automated|tested|documented)\b/i;

function cleanProjectLine(line) {
  return line
    .replace(/^[•\-*·▪◦]\s*/, '')
    .replace(/^\d+[.)]\s*/, '')
    .replace(/\*\*/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // markdown link -> label
    .trim();
}

// Parse one project-section line as a title; returns null for description lines.
function projectTitleOf(rawLine) {
  const line = cleanProjectLine(rawLine);
  if (!line || line.length > 140) return null;
  if (DESCRIPTION_START.test(line)) return null;
  if (/[.!?]$/.test(line) && line.split(/\s+/).length > 7) return null;

  let rest = line.replace(/^project\s*[:\-–—]\s*/i, '');
  let dates = null;
  const dateMatch = rest.match(DATE_RANGE_RE) || rest.match(SINGLE_DATE_RE);
  if (dateMatch) {
    dates = dateMatch[0].replace(/[()]/g, '').trim();
    rest = rest.replace(dateMatch[0], ' ').replace(/\s{2,}/g, ' ').replace(/[\s|,\-–—]+$/, '').trim();
  }
  rest = rest.replace(/https?:\/\/\S+/g, '').replace(/\s{2,}/g, ' ').trim();
  if (!rest) return null;

  // Name (Tech, Tech) / Name [Tech] suffix.
  let techFromTitle = [];
  const bracket = rest.match(/^(.+?)\s*[([]([^)\]]{2,80})[)\]]\s*(?:[-–—|:]\s*(.*))?$/);
  if (bracket && extractSkills(bracket[2]).length) {
    techFromTitle = extractSkills(bracket[2]);
    rest = bracket[3] ? `${bracket[1].trim()} — ${bracket[3].trim()}` : bracket[1].trim();
  }

  const sep = rest.match(/^(.{2,70}?)\s*(?:[-–—|:]|\s-\s)\s+(.+)$/) || rest.match(/^(.{2,70}?)\s*[:|]\s*(.+)$/);
  if (sep) {
    const name = sep[1].trim();
    const tail = sep[2].trim();
    // A separator line is a title when the name part is name-like (few words,
    // no sentence verb start) — description sentences were filtered above.
    if (name.split(/\s+/).length <= 8 && !DESCRIPTION_START.test(name)) {
      return { name, description: tail, dates, tech: [...new Set([...techFromTitle, ...extractSkills(line)])] };
    }
    return null;
  }
  // Standalone title: short, no sentence punctuation, name-like casing/slug.
  const words = rest.split(/\s+/);
  const nameLike = words.length <= 7 && !/[.!?;,]$/.test(rest)
    && (/^[A-Z0-9]/.test(rest) || /^[a-z0-9]+(?:[-_][a-z0-9]+)+$/.test(rest) || /^[a-z]+[A-Z]/.test(rest));
  if (nameLike) return { name: rest, description: '', dates, tech: [...new Set([...techFromTitle, ...extractSkills(line)])] };
  return null;
}

function parseProjects(sections, fullText) {
  const lines = sections.projects || [];
  const projects = [];
  let current = null;
  for (const raw of lines) {
    const title = projectTitleOf(raw);
    if (title) {
      if (current) projects.push(current);
      current = { name: title.name, description: title.description || '', tech: title.tech || [], dates: title.dates || null };
    } else if (current) {
      const line = cleanProjectLine(raw);
      current.description = `${current.description} ${line}`.trim().slice(0, 600);
      current.tech = [...new Set([...current.tech, ...extractSkills(line)])];
    } else if (raw.trim().length >= 30) {
      // Description-first project text with no title line: keep it as an
      // unnamed project rather than dropping the evidence.
      current = { name: 'Project', description: cleanProjectLine(raw).slice(0, 600), tech: extractSkills(raw), dates: null };
    }
  }
  if (current) projects.push(current);
  if (!projects.length) {
    const mentions = [...String(fullText || '').matchAll(/([A-Z][A-Za-z0-9]+(?: [A-Z][A-Za-z0-9]+){0,3})\s+(?:project|app|platform|system)/g)]
      .map((m) => m[1]).filter((n) => !/^(The|This|My|Final Year)$/i.test(n));
    for (const name of [...new Set(mentions)].slice(0, 5)) {
      projects.push({ name, description: '', tech: extractSkills(fullText), dates: null });
    }
  }
  return projects.slice(0, 8).map((p) => ({ ...p, description: (p.description || '').slice(0, 600) }));
}

// --- Experience -------------------------------------------------------------
const MONTHS = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', sept: '09', oct: '10', nov: '11', dec: '12' };
function normalizeDate(raw) {
  if (!raw) return null;
  const s = String(raw).trim().toLowerCase();
  if (/present|current|now/.test(s)) return 'present';
  const m = s.match(/(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(\d{4})/);
  if (m) return `${m[2]}-${MONTHS[m[1]]}`;
  const my = s.match(/\b(\d{1,2})[/-](\d{4})\b/);
  if (my) return `${my[2]}-${my[1].padStart(2, '0')}`;
  const y = s.match(/\b(\d{4})\b/);
  return y ? y[1] : null;
}
const ROLE_WORDS = /\b(intern|internship|engineer|developer|analyst|trainee|associate|lead|manager|designer|consultant|assistant|architect|scientist|specialist|executive|fellow|apprentice|sde|swe|programmer|administrator|coordinator)\b/i;

function parseExperienceEntryHeader(rawLine) {
  let line = cleanProjectLine(rawLine);
  let dates = null;
  const dm = line.match(DATE_RANGE_RE)
    || line.match(/\(?\b\d{1,2}[/-]\d{4}\s*(?:[-–—]|to)\s*(?:\d{1,2}[/-]\d{4}|present|current)\)?/i);
  if (dm) {
    const parts = dm[0].replace(/[()]/g, '').split(/\s*(?:[-–—]|to)\s*/i).filter(Boolean);
    dates = {
      raw: dm[0].replace(/[()]/g, '').trim(),
      start: normalizeDate(parts[0]),
      end: normalizeDate(parts[1]),
      current: /present|current|now/i.test(dm[0]),
    };
    line = line.replace(dm[0], ' ').replace(/\s{2,}/g, ' ').replace(/[\s|,\-–—]+$/, '').trim();
  }
  if (!line) return dates ? { title: '', company: '', dates, responsibilities: [] } : null;
  if (DESCRIPTION_START.test(line) && !dates) return null;

  let title = ''; let company = '';
  const at = line.match(/^(.+?)\s+(?:at|@)\s+(.+)$/i);
  if (at) { title = at[1].trim(); company = at[2].trim(); } else {
    const parts = line.split(/\s*(?:\||[-–—]|,)\s*/).map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const roleIdx = parts.findIndex((p) => ROLE_WORDS.test(p));
      if (roleIdx >= 0) {
        title = parts[roleIdx];
        company = parts.filter((_, i) => i !== roleIdx).join(', ');
      } else if (dates) {
        [title, company] = [parts[0], parts.slice(1).join(', ')];
      } else {
        return null; // ambiguous comma line without dates: likely a responsibility
      }
    } else if (ROLE_WORDS.test(line)) {
      // "Software Intern built REST APIs" -> title + responsibility tail.
      const m = line.match(/^((?:[A-Za-z]+\s+){0,3}?(?:intern|engineer|developer|analyst|trainee|associate|designer|consultant|assistant))\b\s*(.*)$/i);
      if (m && m[2] && DESCRIPTION_START.test(m[2])) {
        return { title: m[1].trim(), company: '', dates, responsibilities: [m[2].trim()] };
      }
      title = line;
    } else if (dates) {
      company = line;
    } else {
      return null;
    }
  }
  company = company.replace(/\s*\((?:remote|hybrid|on-?site)\)\s*$/i, '').trim();
  return { title, company, dates, responsibilities: [] };
}

function parseExperience(sections) {
  const lines = sections.experience || [];
  const entries = [];
  let current = null;
  for (const raw of lines) {
    const header = parseExperienceEntryHeader(raw);
    if (header && (header.title || header.company)) {
      if (current) entries.push(current);
      current = header;
    } else if (current) {
      const line = cleanProjectLine(raw);
      if (line) current.responsibilities.push(line.slice(0, 300));
    } else if (raw.trim()) {
      current = { title: '', company: '', dates: null, responsibilities: [cleanProjectLine(raw).slice(0, 300)] };
    }
  }
  if (current) entries.push(current);
  return entries.slice(0, 8).map((e) => ({
    ...e, responsibilities: e.responsibilities.slice(0, 10),
  }));
}

function parseStructured(text) {
  const sections = splitSections(text);
  const pick = (...names) => names.flatMap((n) => sections[n] || []);
  return {
    skills: skillEvidence(text, sections),
    projects: parseProjects(sections, text),
    // Backward-compatible raw lines, plus structured entries.
    experience: pick('experience').slice(0, 12),
    experienceEntries: parseExperience(sections),
    education: pick('education').slice(0, 8),
    certifications: pick('certifications').slice(0, 8),
    summary: pick('summary').slice(0, 6),
    links: extractLinks(text),
    sectionsFound: Object.keys(sections).filter((k) => sections[k].length),
  };
}

// --- JD matching: required vs preferred --------------------------------------
const JD_REQUIRED_HEADING = /^(requirements?|required skills?|must[- ]haves?|qualifications?|what you(?:'ll| will) need|skills required|essential skills?|key requirements?|minimum qualifications?)\b/i;
const JD_PREFERRED_HEADING = /^(preferred|nice[- ]to[- ]haves?|bonus|good[- ]to[- ]haves?|preferred skills?|desired skills?|plus points?|additional skills?)\b/i;
const JD_OTHER_HEADING = /^(responsibilities|about (the )?(role|company|us)|what you(?:'ll| will) do|benefits|perks|who we are|job description|role overview|overview)\b/i;
const PREFERRED_MARKER = /\b(nice[- ]to[- ]have|preferred|preference|bonus|good[- ]to[- ]have|a plus|is a plus|would be a plus|ideally|desirable|added advantage|extra credit)\b/i;
const REQUIRED_MARKER = /\b(must|required|requirement|essential|mandatory|strong (experience|knowledge|skills?)|proven experience|expertise in|proficient in|hands[- ]on experience)\b/i;
const NEGATED_SKILL = /\b(no|not|never|without)\b[^.;]{0,40}\b(required|needed|necessary|experience|knowledge)\b|\bnot (a )?requirement\b/i;

function classifyJobDescription(jobDescription) {
  const required = new Set();
  const preferred = new Set();
  const excluded = new Set();
  let mode = 'required'; // default: a mentioned skill is expected
  const addClause = (clause, clauseMode) => {
    const skills = extractSkills(clause);
    if (!skills.length) return;
    if (NEGATED_SKILL.test(clause) && !REQUIRED_MARKER.test(clause.replace(NEGATED_SKILL, ''))) {
      skills.forEach((s) => excluded.add(s));
      return;
    }
    let target = clauseMode;
    if (PREFERRED_MARKER.test(clause) && !/\b(must|required|essential|mandatory)\b/i.test(clause)) target = 'preferred';
    else if (REQUIRED_MARKER.test(clause)) target = 'required';
    skills.forEach((s) => (target === 'preferred' ? preferred : required).add(s));
  };
  for (const rawLine of String(jobDescription || '').split(/\r?\n/)) {
    const line = rawLine.replace(/^[•\-*·▪◦]\s*/, '').trim();
    if (!line) continue;
    const headingText = cleanHeading(line);
    // A heading is short and/or colon-terminated; "Must have RESTful APIs
    // and Postgres." is a requirement sentence, not a "Must have" heading.
    const headingLike = /:\s*$/.test(line) || headingText.split(' ').length <= 4
      || /^[^:]{2,40}:\s+\S/.test(line);
    if (headingLike && JD_PREFERRED_HEADING.test(headingText)) {
      mode = 'preferred';
      const inline = line.split(/[:\-–—]/).slice(1).join(':').trim();
      // Sentence-level: "Requirements: React required. Nice to have: Docker
      // is a plus." on one line must not swallow the preferred part.
      if (inline) sentencesOf(inline).forEach((sentence) => addClause(sentence, mode));
      continue;
    }
    if (headingLike && JD_REQUIRED_HEADING.test(headingText)) {
      mode = 'required';
      const inline = line.split(/[:\-–—]/).slice(1).join(':').trim();
      if (inline) sentencesOf(inline).forEach((sentence) => addClause(sentence, mode));
      continue;
    }
    if (JD_OTHER_HEADING.test(headingText) && line.length < 60) { mode = 'required'; continue; }
    // Clause-level so "React (required), Docker (nice to have)" splits well;
    // clauses without markers inherit the section mode.
    for (const sentence of sentencesOf(line)) {
      const clauses = sentence.split(/[,;]/).map((c) => c.trim()).filter(Boolean);
      if (clauses.length > 1 && clauses.some((c) => PREFERRED_MARKER.test(c) || REQUIRED_MARKER.test(c) || NEGATED_SKILL.test(c))) {
        clauses.forEach((c) => addClause(c, mode));
      } else {
        addClause(sentence, mode);
      }
    }
  }
  // Required wins over preferred; explicit exclusions win over both unless
  // the skill is also required somewhere.
  for (const s of required) preferred.delete(s);
  for (const s of excluded) if (!required.has(s)) preferred.delete(s);
  return { required: [...required], preferred: [...preferred] };
}

function matchJobDescription({ resumeText = '', projectText = '', jobDescription = '' }) {
  const { required, preferred } = classifyJobDescription(jobDescription);
  const jdSkills = [...required, ...preferred];
  const profileText = `${resumeText}\n${projectText}`;
  const mySkills = extractSkills(profileText);
  const sections = splitSections(profileText);
  const pool = evidenceCandidates(sections, profileText);
  const evidenceFor = (skill, requirement) => {
    const matched = mySkills.includes(skill);
    const best = matched ? bestEvidence(skill, pool) : null;
    return {
      skill, requirement, matched,
      evidence: best ? best.text.slice(0, 240) : '',
      matchedAlias: best ? best.alias : null,
      evidenceSource: best ? best.source : null,
    };
  };
  const matchedRequired = required.filter((s) => mySkills.includes(s));
  const missingRequired = required.filter((s) => !mySkills.includes(s));
  const matchedPreferred = preferred.filter((s) => mySkills.includes(s));
  const missingPreferred = preferred.filter((s) => !mySkills.includes(s));
  const pct = (hit, total) => (total ? Math.round((hit / total) * 100) : null);
  const requiredReadiness = pct(matchedRequired.length, required.length);
  const preferredReadiness = pct(matchedPreferred.length, preferred.length);
  // Required skills dominate readiness; preferred skills are a bonus signal.
  const readiness = required.length && preferred.length
    ? Math.round(requiredReadiness * 0.8 + preferredReadiness * 0.2)
    : (requiredReadiness ?? preferredReadiness ?? 0);
  const matched = [...matchedRequired, ...matchedPreferred];
  const missing = [...missingRequired, ...missingPreferred];
  return {
    jdSkills, matchedSkills: matched, missingSkills: missing, readinessScore: readiness,
    requiredSkills: required, preferredSkills: preferred,
    matchedRequired, missingRequired, matchedPreferred, missingPreferred,
    requiredReadiness, preferredReadiness,
    skillEvidence: [
      ...required.map((s) => evidenceFor(s, 'required')),
      ...preferred.map((s) => evidenceFor(s, 'preferred')),
    ],
    verdict: !jdSkills.length ? 'No recognisable skills found in that job description — paste the full JD.'
      : missingRequired.length && readiness < 75
        ? `Missing required skill(s): ${missingRequired.slice(0, 4).join(', ')}. Close those first${missingPreferred.length ? `; preferred gaps (${missingPreferred.slice(0, 3).join(', ')}) are bonus, not blockers` : ''}.`
        : readiness >= 75 ? 'Strong match — prepare project stories for the matched required skills.'
          : readiness >= 50 ? 'Partial match — close the missing required skills or show adjacent evidence.'
            : 'Weak match right now — prioritise the missing required skills in your 30-day plan.',
  };
}

async function extractTextFromUpload(buffer, kind) {
  if (kind === 'pdf') {
    const { PDFParse } = require('pdf-parse');
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await parser.getText();
      return typeof result === 'string' ? result : (result.text || '');
    } finally { await parser.destroy?.().catch(() => {}); }
  }
  if (kind === 'docx') {
    const mammoth = require('mammoth');
    const result = await mammoth.extractRawText({ buffer });
    return result.value || '';
  }
  throw Object.assign(new Error('Only PDF and DOCX resumes are supported.'), { status: 400 });
}

function detectUploadKind(buffer, filename = '') {
  if (buffer.length >= 4 && buffer.subarray(0, 4).toString('latin1') === '%PDF') return 'pdf';
  // DOCX is a ZIP container (PK\x03\x04) — extension must also agree.
  if (buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && /\.docx$/i.test(filename)) return 'docx';
  return null;
}

module.exports = {
  parseStructured, matchJobDescription, extractTextFromUpload, detectUploadKind,
  splitSections, classifyJobDescription, parseProjects, parseExperience, skillEvidence,
};
