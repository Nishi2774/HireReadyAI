// Company interview patterns: rounds, focus topics (weights), difficulty bias,
// question-type mix. Used for selection, conversational framing and readiness.
const COMPANIES = {
  General: { label: 'General / Any company', rounds: ['Technical', 'Project deep-dive', 'HR'], focus: { DSA: 2, JavaScript: 1, DBMS: 1, 'Project Viva': 2, HR: 1 }, difficultyBias: 0, style: 'balanced' },
  TCS: { label: 'TCS', rounds: ['Aptitude + Coding', 'Technical', 'Managerial/HR'], focus: { DSA: 2, OOP: 2, DBMS: 2, Java: 1, HR: 2, 'Project Viva': 1 }, difficultyBias: -1, style: 'fundamentals + communication' },
  Infosys: { label: 'Infosys', rounds: ['Online test', 'Technical', 'HR'], focus: { DSA: 2, OOP: 2, DBMS: 1, OS: 1, HR: 2, 'Project Viva': 1 }, difficultyBias: -1, style: 'fundamentals + project clarity' },
  Wipro: { label: 'Wipro', rounds: ['Aptitude + Coding', 'Technical', 'HR'], focus: { DSA: 2, OOP: 1, DBMS: 2, CN: 1, HR: 2 }, difficultyBias: -1, style: 'core CS + HR fit' },
  Amazon: { label: 'Amazon', rounds: ['Online assessment', 'DSA loops', 'System design', 'Bar raiser / Leadership Principles'], focus: { DSA: 4, 'System Design': 3, OOP: 2, HR: 2, 'Project Viva': 1 }, difficultyBias: 1, style: 'DSA depth + Leadership Principles stories' },
  Microsoft: { label: 'Microsoft', rounds: ['Online assessment', 'DSA + design loops', 'As-appropriate'], focus: { DSA: 4, OOP: 2, 'System Design': 2, OS: 1, 'Project Viva': 1 }, difficultyBias: 1, style: 'problem solving + clean design thinking' },
  Google: { label: 'Google', rounds: ['Phone screen', 'Coding loops', 'System design', 'Googleyness'], focus: { DSA: 5, 'System Design': 3, OS: 1, CN: 1, HR: 1 }, difficultyBias: 1, style: 'algorithms + complexity analysis' },
  Startup: { label: 'Startup', rounds: ['Practical coding', 'Project deep-dive', 'Founder fit'], focus: { JavaScript: 2, React: 2, Node: 2, 'Project Viva': 3, 'System Design': 1, HR: 1 }, difficultyBias: 0, style: 'ship-it practicality + ownership' },
};
function normalizeCompany(name) {
  if (!name || typeof name !== 'string') return 'General';
  const hit = Object.keys(COMPANIES).find((c) => c.toLowerCase() === name.trim().toLowerCase());
  return hit || 'General';
}
module.exports = { COMPANIES, normalizeCompany };
