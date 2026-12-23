// Known-skill dictionary (canonical name -> aliases) and role requirements.
// Aliases include common alternative names/spellings (ReactJS, NodeJS,
// ECMAScript, Postgres, k8s, containerisation, RESTful APIs, ...) so resumes
// and JDs that use a different name for the same skill still match.
// Extraction is local/deterministic: no AI key needed.

const SKILL_DICTIONARY = {
  JavaScript: ['javascript', 'js', 'es6', 'es2015', 'es2020', 'ecmascript', 'vanilla js', 'vanilla javascript'],
  TypeScript: ['typescript', 'ts', 'type script'],
  React: ['react', 'reactjs', 'react.js', 'react js', 'react hooks', 'hooks', 'redux', 'next.js', 'nextjs'],
  'Node.js': ['node.js', 'nodejs', 'node js', 'node'],
  Express: ['express', 'express.js', 'expressjs', 'express js'],
  MongoDB: ['mongodb', 'mongo db', 'mongo', 'mongoose', 'atlas'],
  SQL: ['sql', 'mysql', 'postgresql', 'postgres', 'sqlite', 'sql server', 'mssql', 'structured query language'],
  Python: ['python', 'python3', 'pandas', 'numpy', 'py'],
  Java: ['java', 'core java', 'spring', 'spring boot', 'springboot', 'jvm'],
  'C++': ['c++', 'cpp', 'c plus plus'],
  'Data Structures': ['data structures', 'data structure', 'dsa', 'algorithms', 'algorithmic problem solving', 'problem solving', 'leetcode', 'competitive programming'],
  HTML: ['html', 'html5', 'html 5', 'semantic html'],
  CSS: ['css', 'css3', 'css 3', 'tailwind', 'tailwind css', 'tailwindcss', 'sass', 'scss', 'bootstrap', 'flexbox', 'css grid'],
  Git: ['git', 'github', 'gitlab', 'bitbucket', 'version control', 'source control'],
  REST: ['rest', 'rest api', 'rest apis', 'restful', 'restful api', 'restful apis', 'api design', 'api development', 'web apis'],
  'System Design': ['system design', 'scalability', 'scalable systems', 'microservices', 'micro services', 'load balancing', 'caching', 'distributed systems', 'high level design', 'hld'],
  Docker: ['docker', 'containers', 'containerization', 'containerisation', 'containerized', 'containerised', 'dockerfile', 'docker compose'],
  Kubernetes: ['kubernetes', 'k8s', 'helm'],
  AWS: ['aws', 'amazon web services', 'ec2', 's3', 'lambda', 'dynamodb', 'cloudfront'],
  Linux: ['linux', 'bash', 'shell scripting', 'shell', 'unix', 'ubuntu', 'command line'],
  'CI/CD': ['ci/cd', 'ci cd', 'cicd', 'jenkins', 'github actions', 'gitlab ci', 'continuous integration', 'continuous delivery', 'continuous deployment', 'devops pipeline'],
  Testing: ['testing', 'jest', 'unit tests', 'unit testing', 'integration testing', 'e2e testing', 'end to end testing', 'vitest', 'cypress', 'playwright', 'tdd', 'test driven development', 'mocha', 'chai'],
  'Machine Learning': ['machine learning', 'ml', 'scikit-learn', 'sklearn', 'tensorflow', 'pytorch', 'deep learning', 'neural networks', 'nlp', 'computer vision'],
  Statistics: ['statistics', 'statistical analysis', 'probability', 'hypothesis testing', 'a/b testing', 'ab testing'],
  Excel: ['excel', 'ms excel', 'microsoft excel', 'spreadsheets', 'pivot tables', 'vlookup'],
  'Power BI': ['power bi', 'powerbi', 'tableau', 'data visualization', 'data visualisation', 'dashboards', 'looker'],
  DBMS: ['dbms', 'database management', 'database design', 'normalization', 'normalisation', 'indexing', 'rdbms', 'relational databases'],
  OS: ['operating systems', 'operating system', 'os concepts', 'multithreading', 'multi-threading', 'concurrency', 'process management'],
  Networking: ['computer networks', 'computer networking', 'networking', 'tcp/ip', 'http', 'https', 'dns', 'cn concepts'],
  OOP: ['oop', 'oops', 'object oriented', 'object-oriented', 'object oriented programming', 'solid principles', 'design patterns'],
  Authentication: ['authentication', 'auth', 'jwt', 'oauth', 'oauth2', 'authorization', 'authorisation', 'bcrypt', 'session management'],
  'Socket.io': ['socket.io', 'socketio', 'websockets', 'websocket', 'real-time', 'real time', 'realtime'],
  GraphQL: ['graphql', 'graph ql', 'apollo'],
  Firebase: ['firebase', 'firestore', 'firebase auth'],
  'Data Analysis': ['data analysis', 'data analytics', 'eda', 'exploratory data analysis', 'data cleaning', 'data wrangling'],
  Angular: ['angular', 'angularjs'], Vue: ['vue', 'vue.js', 'vuejs', 'nuxt'], 'Next.js': ['next.js', 'nextjs', 'next js'],
  Django: ['django', 'django rest framework', 'drf'], Flask: ['flask'], Laravel: ['laravel', 'php'], Go: ['golang', 'go programming', 'go language'],
  Rust: ['rust', 'rustlang'], Kotlin: ['kotlin', 'android', 'android development'], Swift: ['swift', 'ios development', 'ios'],
  Redis: ['redis', 'redis cache'], Kafka: ['kafka', 'apache kafka', 'event streaming'], PostgreSQL: ['postgresql', 'postgres', 'psql'],
  MySQL: ['mysql', 'my sql'], Tailwind: ['tailwind', 'tailwindcss', 'tailwind css'], 'React Native': ['react native', 'react-native'],
  Flutter: ['flutter', 'dart'],
  Communication: ['communication', 'presentation', 'teamwork', 'collaboration', 'stakeholder management'],
  Azure: ['azure', 'microsoft azure'], GCP: ['gcp', 'google cloud', 'google cloud platform'],
  'C#': ['c#', 'csharp', 'c sharp'], '.NET': ['.net', 'dotnet', 'asp.net', 'asp.net core'],
  PHP: ['php'], Ruby: ['ruby', 'ruby on rails', 'rails'], Scala: ['scala'],
  Agile: ['agile', 'scrum', 'jira', 'kanban', 'sprint planning'],
  'Spring Boot': ['spring boot', 'springboot'], 'Data Engineering': ['data engineering', 'etl', 'data pipelines', 'spark', 'apache spark', 'airflow'],
  'Generative AI': ['generative ai', 'genai', 'llm', 'large language models', 'prompt engineering', 'rag', 'langchain'],
};

const ROLE_REQUIREMENTS = {
  SDE: ['Data Structures', 'JavaScript', 'OOP', 'DBMS', 'OS', 'Networking', 'System Design', 'Git', 'SQL', 'Testing'],
  Frontend: ['HTML', 'CSS', 'JavaScript', 'React', 'TypeScript', 'Git', 'REST', 'Testing'],
  Backend: ['Node.js', 'Express', 'MongoDB', 'SQL', 'REST', 'Authentication', 'System Design', 'Git', 'Testing'],
  'Data Analyst': ['SQL', 'Excel', 'Python', 'Statistics', 'Power BI', 'Data Analysis', 'Communication'],
  'Data Scientist': ['Python', 'Statistics', 'Machine Learning', 'SQL', 'Data Analysis', 'Data Structures', 'Communication'],
  DevOps: ['Linux', 'Docker', 'Kubernetes', 'AWS', 'CI/CD', 'Networking', 'Git', 'Python'],
  'Full Stack': ['HTML', 'CSS', 'JavaScript', 'React', 'Node.js', 'Express', 'MongoDB', 'REST', 'Authentication', 'Git'],
};

const ROLE_ALIASES = {
  sde: 'SDE', 'software engineer': 'SDE', 'software developer': 'SDE', swe: 'SDE',
  frontend: 'Frontend', 'front end': 'Frontend', 'frontend developer': 'Frontend', 'front-end developer': 'Frontend',
  backend: 'Backend', 'back end': 'Backend', 'backend developer': 'Backend', 'back-end developer': 'Backend',
  'data analyst': 'Data Analyst', 'data scientist': 'Data Scientist', 'data science': 'Data Scientist',
  devops: 'DevOps', 'full stack': 'Full Stack', 'fullstack': 'Full Stack', 'full-stack developer': 'Full Stack',
};

function normalizeRole(role) {
  if (!role || typeof role !== 'string') return 'SDE';
  const key = role.trim().toLowerCase();
  if (ROLE_ALIASES[key]) return ROLE_ALIASES[key];
  const exact = Object.keys(ROLE_REQUIREMENTS).find((r) => r.toLowerCase() === key);
  return exact || role.trim();
}

function escapeRegExp(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function aliasRegex(alias) {
  // Word-ish boundary that still works for c++, node.js, ci/cd, c#. The dot
  // in the lookbehind stops alias 'js' matching inside 'node.js'.
  return new RegExp(`(?<![a-z0-9.])${escapeRegExp(alias)}(?![a-z0-9])`, 'i');
}

// Which alias of `skill` appears in `text` (longest first, so "react.js"
// beats "react"), or null. Used for evidence sentences.
function findSkillAlias(skill, text = '') {
  const hay = ` ${String(text).toLowerCase()} `;
  const aliases = [...(SKILL_DICTIONARY[skill] || [skill.toLowerCase()])]
    .sort((a, b) => b.length - a.length);
  return aliases.find((alias) => aliasRegex(alias).test(hay)) || null;
}

function extractSkills(text = '') {
  const hay = ` ${String(text).toLowerCase()} `;
  const found = [];
  for (const [canonical, aliases] of Object.entries(SKILL_DICTIONARY)) {
    if (aliases.some((alias) => aliasRegex(alias).test(hay))) found.push(canonical);
  }
  // Stack acronyms name their member skills explicitly: MERN = MongoDB,
  // Express, React, Node.js; MEAN swaps React for Angular.
  const stacks = [
    [/(?<![a-z0-9])mern(?![a-z0-9])/i, ['MongoDB', 'Express', 'React', 'Node.js']],
    [/(?<![a-z0-9])mean(?![a-z0-9])/i, ['MongoDB', 'Express', 'Angular', 'Node.js']],
  ];
  for (const [re, members] of stacks) {
    if (re.test(hay)) for (const m of members) if (!found.includes(m)) found.push(m);
  }
  return found;
}

function analyzeProfile({ resumeText = '', projectText = '', targetRole } = {}) {
  const role = normalizeRole(targetRole);
  const extractedSkills = extractSkills(`${resumeText}\n${projectText}`);
  const required = ROLE_REQUIREMENTS[role] || ROLE_REQUIREMENTS.SDE;
  const matchedSkills = required.filter((s) => extractedSkills.includes(s));
  const gaps = required.filter((s) => !extractedSkills.includes(s));
  const coverage = required.length ? matchedSkills.length / required.length : 0;
  // Up to +15 for concrete project evidence (length + skills named in projects).
  const projectSkills = extractSkills(projectText).length;
  const projectBonus = Math.min(15, (projectText.trim().length >= 80 ? 7 : projectText.trim().length >= 30 ? 4 : 0) + Math.min(8, projectSkills * 2));
  const readinessScore = Math.max(0, Math.min(100, Math.round(coverage * 85 + projectBonus)));
  return { extractedSkills, matchedSkills, gaps, readinessScore, targetRole: role, requiredSkills: required };
}

module.exports = { SKILL_DICTIONARY, ROLE_REQUIREMENTS, normalizeRole, extractSkills, analyzeProfile, findSkillAlias };
