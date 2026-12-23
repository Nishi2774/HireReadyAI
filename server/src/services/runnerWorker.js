// Isolated coding-runner worker. Spawned as a SEPARATE Node process per run
// by codingRunner.js with: empty env (no secrets), tmp cwd, memory cap,
// wall-clock kill, Node permission model (no fs/child-process/worker access
// beyond reading this file), and capped stdout. User code additionally runs
// in a fresh vm context inside this disposable process (defence in depth).
// Protocol: stdin JSON {code, tests:[{input}]} -> stdout JSON {results:[{actual|error}]}
const vm = require('node:vm');
let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { raw += c; if (raw.length > 512 * 1024) process.exit(2); });
process.stdin.on('end', () => {
  let payload;
  try { payload = JSON.parse(raw); } catch { process.stdout.write(JSON.stringify({ fatal: 'Bad runner payload' })); return; }
  const { code, tests } = payload;
  const logs = [];
  const sandbox = Object.create(null);
  sandbox.console = { log: (...a) => { if (logs.join('').length < 2000) logs.push(a.map(String).join(' ')); }, error() {}, warn() {} };
  const context = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } });
  const fail = (error) => process.stdout.write(JSON.stringify({ results: tests.map(() => ({ error })), logs }));
  try {
    new vm.Script(`${code}\n;globalThis.__solution = (typeof solution === 'function') ? solution : undefined;`, { filename: 'solution.js' })
      .runInContext(context, { timeout: 1500 });
  } catch (err) {
    return fail(err.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' ? 'Time limit exceeded.' : `Error: ${String(err.message).slice(0, 300)}`);
  }
  let has = false;
  try { has = new vm.Script(`typeof __solution === 'function'`).runInContext(context, { timeout: 300 }); } catch { has = false; }
  if (!has) return fail('Define a function named solution(...).');
  const results = tests.map((t) => {
    try {
      sandbox.__inputJson = JSON.stringify(t.input);
      const out = new vm.Script(
        `(() => { const r = __solution(...JSON.parse(__inputJson)); return r === undefined ? '__UNDEFINED__' : JSON.stringify(r); })()`,
        { filename: 'test.js' },
      ).runInContext(context, { timeout: 1500 });
      return { actual: out === '__UNDEFINED__' ? null : JSON.parse(out) };
    } catch (err) {
      return { error: err.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' ? 'Time limit exceeded.' : `Error: ${String(err.message).slice(0, 300)}` };
    } finally { delete sandbox.__inputJson; }
  });
  process.stdout.write(JSON.stringify({ results, logs }));
});
