// Semantic, concept-based local evaluation (deterministic, explainable).
// Beyond keyword presence it checks: rubric concept coverage with synonym /
// paraphrase groups (partial credit for alternative explanations),
// misconception detection that understands negation and refutation framing
// (correctly saying "a JWT is NOT encrypted by default" is not penalised),
// relevance, examples & tradeoffs, substance density and repetition (a long
// low-substance or repetitive answer cannot buy communication marks with
// length), and keyword-stuffing. Optional LLM grading lives in aiProvider.js.
//
// Dimension naming: the fourth dimension is `clarityAssertiveness` (how
// clearly and assertively the answer is expressed — it never measured the
// candidate's inner "confidence"). `confidence` is kept as a deprecated
// backward-compatible alias with the identical value for old clients/records.
const { buildRubric } = require('../data/questions');

const STRUCTURE_MARKERS = ['first', 'second', 'third', 'finally', 'because', 'for example', 'example', 'tradeoff', 'trade-off', 'however', 'therefore', 'in my project', 'we used', 'i used', 'approach', 'step', 'result', 'so that', 'instead', 'compared to', 'on the other hand', 'for instance', 'in practice'];
const HEDGE_WORDS = ['maybe', 'probably', 'i think', 'not sure', 'something like', 'kind of', 'sort of', 'i guess', 'perhaps', 'might be'];
const EXPLAIN_VERBS = ['because', 'means', 'works', 'allows', 'prevents', 'ensures', 'returns', 'stores', 'checks', 'compares', 'when', 'if', 'so that', 'used for', 'helps', 'avoids', 'reduces', 'increases', 'handles', 'decides', 'keeps', 'maps', 'sends', 'receives'];
const FILLER_PHRASES = ['in today\'s world', 'as we all know', 'very important', 'plays a vital role', 'plays an important role', 'needless to say', 'at the end of the day', 'in my opinion it is very', 'it is worth mentioning', 'various aspects', 'many things', 'and so on', 'etc etc', 'basically basically'];
const STOPWORDS = new Set('the a an and or of to in is are was were be been it its this that these those i we you they he she with for on as at by from so but if then than too very can will would should could do does did have has had not no yes my our your their me us them what when where which who how why all any each other into about over under more most such only own same'.split(' '));

// Concept groups: alternative names / paraphrases that earn FULL credit for a
// rubric concept even when the exact keyword never appears.
const SYNONYMS = {
  'hash map': ['hashmap', 'hash table', 'dictionary', 'map of seen', 'seen map', 'lookup table', 'key value store', 'key-value store'],
  complement: ['target minus', 'remaining value', 'difference', 'what is left to reach', 'needed value', 'pair value'],
  'one pass': ['single pass', 'single traversal', 'iterate once', 'one traversal', 'single loop', 'walk through once'],
  sorted: ['ordered', 'ascending order', 'in order', 'already ordered'],
  lifo: ['last in first out', 'last-in-first-out', 'most recent first'],
  fifo: ['first in first out', 'first-in-first-out', 'oldest first', 'in arrival order'],
  closure: ['lexical scope', 'captures variables', 'remembers its scope', 'remembers variables', 'enclosed variables', 'function factory'],
  'lexical scope': ['scope where it was defined', 'surrounding scope', 'outer scope', 'defined scope'],
  'inner function': ['nested function', 'function inside'],
  'temporal dead zone': ['tdz', 'dead zone', 'before declaration error', 'cannot access before initialization'],
  'type coercion': ['coerces', 'coercion', 'converts type', 'type conversion', 'implicit conversion', 'converts the type'],
  'virtual dom': ['virtual document', 'in-memory copy of the dom', 'lightweight copy of the dom', 'virtual tree'],
  index: ['indexing', 'b-tree', 'btree', 'indexed'],
  normalization: ['normal form', 'normalised', 'normalized', 'remove redundancy', 'removing redundancy'],
  'load balancing': ['load balancer', 'distribute traffic', 'spread traffic', 'distributes requests'],
  'load balancer': ['distribute traffic', 'spread traffic', 'distributes requests', 'balances load'],
  caching: ['cache', 'cached', 'store the result', 'reuse the result'],
  cache: ['cached', 'caching', 'stored result'],
  'race condition': ['race conditions', 'concurrent access bug', 'timing bug', 'shared data race'],
  deadlock: ['deadlocks', 'circular wait', 'circular waiting', 'mutual waiting'],
  authentication: ['authn', 'identity verification', 'verify identity', 'who you are', 'login check'],
  authorization: ['authz', 'permission check', 'what you are allowed', 'access control', 'permission'],
  'o(n)': ['linear time', 'linear complexity', 'grows linearly', 'proportional to n'],
  'o(1)': ['constant time', 'constant complexity', 'same time regardless'],
  'log n': ['logarithmic', 'o(log n)', 'halving'],
  'two pointers': ['two pointer', 'left and right pointers', 'pointers from both ends', 'both ends'],
  'linked list': ['linkedlist', 'nodes pointing', 'chain of nodes'],
  array: ['contiguous', 'indexed list'],
  pointer: ['reference to the next', 'points to'],
  'binary search': ['halve the range', 'halving the search'],
  mid: ['middle element', 'midpoint'],
  boundary: ['off by one', 'off-by-one', 'edge condition', 'low <= high', 'low<=high'],
  memoization: ['memoisation', 'cache subproblem', 'caching subproblem', 'store computed', 'top-down', 'top down'],
  tabulation: ['bottom-up', 'bottom up', 'fill a table', 'dp table'],
  'overlapping subproblems': ['repeated subproblems', 'same subproblem', 'subproblems repeat'],
  'optimal substructure': ['optimal solution built from', 'subproblem optimum'],
  'hash function': ['hashing function', 'hash of the key', 'maps key to bucket', 'key to bucket'],
  collision: ['collisions', 'same bucket', 'hash clash'],
  chaining: ['linked list per bucket', 'list in each bucket', 'chain per bucket'],
  'open addressing': ['linear probing', 'probe for', 'next free slot'],
  'load factor': ['entries per bucket', 'fullness', 'resize threshold'],
  scope: ['visibility', 'where it is accessible', 'accessible region'],
  hoisting: ['hoisted', 'moved to the top', 'declarations are lifted', 'lifted to the top'],
  block: ['block scoped', 'block-scoped', 'curly braces', 'inside the block'],
  reassign: ['reassignment', 'reassigned', 'assign again', 'change the binding'],
  strict: ['strict equality', 'without coercion', 'no coercion', 'type and value'],
  equality: ['equal', 'comparison'],
  null: ['no value', 'empty value'],
  undefined: ['not assigned', 'unassigned'],
  'event loop': ['eventloop', 'loop that processes', 'task loop'],
  'call stack': ['execution stack', 'stack of calls', 'function stack'],
  microtask: ['microtasks', 'promise queue', 'microtask queue'],
  promise: ['promises', 'future value', 'eventual value'],
  async: ['asynchronous', 'non-blocking', 'non blocking'],
  asynchronous: ['async', 'non-blocking', 'non blocking', 'without waiting'],
  await: ['wait for the promise', 'pauses until'],
  'try catch': ['try/catch', 'catch block', 'error handling block'],
  reject: ['rejected', 'rejection', 'failure state'],
  pending: ['not yet settled', 'waiting state'],
  prototype: ['prototype chain', 'delegate to', 'inherits from'],
  __proto__: ['proto', 'prototype link'],
  inheritance: ['inherits', 'is-a', 'is a relationship', 'extends'],
  'syntactic sugar': ['syntax sugar', 'sugar over', 'nicer syntax'],
  constructor: ['constructor function', 'new keyword'],
  debounce: ['debouncing', 'wait for a pause', 'after typing stops', 'quiet period'],
  throttle: ['throttling', 'at most once per', 'rate limit the handler', 'once per interval'],
  diffing: ['diff', 'compare old and new', 'compares trees', 'reconciliation'],
  reconciliation: ['diffing', 'compare old and new', 'patch only'],
  render: ['renders', 'rendering', 're-render'],
  usestate: ['use state', 'state hook'],
  useeffect: ['use effect', 'effect hook'],
  'dependency array': ['dependency list', 'deps array', 'array of dependencies'],
  cleanup: ['clean up', 'cleanup function', 'unsubscribe'],
  'side effect': ['side effects', 'effect like fetching', 'data fetching'],
  key: ['keys', 'stable identity', 'unique id per item'],
  identity: ['stable identity', 'which item is which'],
  reorder: ['reordering', 'order changes', 'items move'],
  controlled: ['state is the source of truth', 'react controls', 'value from state'],
  uncontrolled: ['dom holds the value', 'read via ref', 'ref based'],
  onchange: ['on change', 'change handler'],
  ref: ['reference to the dom', 'useref'],
  memo: ['react.memo', 'memoized component', 'memoised'],
  usememo: ['use memo', 'cache the computed value', 'memoize value'],
  usecallback: ['use callback', 'cache the function', 'stable function reference'],
  props: ['properties passed', 'passed from parent'],
  'reference equality': ['same reference', 'referential equality', 'object identity'],
  context: ['context api', 'provider', 'usecontext'],
  redux: ['global store', 'redux store'],
  'global state': ['shared state', 'app-wide state', 'state across components'],
  'server state': ['data from the server', 'remote data', 'fetched data cache'],
  'react query': ['tanstack query', 'swr', 'server state library'],
  'prop drilling': ['passing props down', 'props through layers', 'drilling props'],
  'render phase': ['rendering phase', 'computing the ui'],
  'commit phase': ['applying dom changes', 'commit to the dom'],
  'hooks order': ['order of hooks', 'same order every render', 'call order'],
  'top level': ['top-level', 'not in conditions', 'unconditionally'],
  'single thread': ['single-threaded', 'one thread'],
  'non-blocking': ['non blocking', 'does not block', 'without blocking'],
  middleware: ['middlewares', 'handler chain', 'functions in between'],
  next: ['next()', 'call next', 'pass control'],
  jwt: ['json web token', 'token based auth', 'bearer token'],
  bcrypt: ['password hashing', 'hash passwords', 'hashed password'],
  validation: ['validate input', 'input checking', 'sanitize', 'sanitise'],
  'rate limiting': ['rate limit', 'throttle requests', 'limit requests'],
  https: ['tls', 'encrypted connection', 'secure http'],
  rest: ['restful', 'rest api', 'http endpoints'],
  graphql: ['graph ql', 'query language for apis'],
  'over-fetching': ['over fetching', 'fetching too much', 'extra fields'],
  endpoint: ['endpoints', 'route', 'api route'],
  schema: ['data model', 'structure of data', 'document shape'],
  'environment variables': ['env vars', 'env variables', 'process.env', 'environment config'],
  dotenv: ['.env', 'env file'],
  secret: ['secrets', 'api key', 'credentials'],
  config: ['configuration', 'settings per environment'],
  production: ['prod', 'deployed environment', 'live environment'],
  multer: ['upload middleware', 'multipart'],
  streaming: ['streams', 'chunk by chunk', 'in chunks'],
  stream: ['streams', 'chunk by chunk', 'in chunks'],
  buffer: ['buffers', 'raw bytes', 'byte array'],
  backpressure: ['slow consumer', 'pause the producer', 'flow control'],
  chunk: ['chunks', 'pieces of data', 'blocks of data'],
  pipe: ['piping', 'pipe into'],
  sql: ['relational', 'tables and rows', 'structured query'],
  nosql: ['document database', 'non-relational', 'flexible schema'],
  scaling: ['scale', 'horizontal scale', 'handle more users'],
  consistency: ['consistent state', 'valid state'],
  joins: ['join', 'joining tables'],
  join: ['joins', 'joining'],
  redundancy: ['duplicate data', 'duplication', 'repeated data'],
  dependency: ['dependencies', 'depends on'],
  'b-tree': ['btree', 'balanced tree', 'b tree'],
  lookup: ['lookups', 'search by key', 'find quickly'],
  'write cost': ['slows writes', 'write overhead', 'cost on insert'],
  acid: ['acid properties', 'transaction guarantees'],
  atomicity: ['all or nothing', 'atomic'],
  isolation: ['concurrent transactions do not interfere', 'isolated transactions'],
  durability: ['survives crashes', 'persisted after commit', 'committed data survives'],
  transaction: ['transactions', 'unit of work'],
  'n+1': ['n plus one', 'one query per row', 'query per item'],
  'eager loading': ['eager load', 'load upfront', 'fetch relations together'],
  populate: ['mongoose populate', 'join-like', 'replace references'],
  batch: ['batching', 'dataloader', 'load in batches'],
  'group by': ['grouping', 'group rows'],
  'window function': ['window functions', 'over clause', 'partition by'],
  dense_rank: ['dense rank', 'ranking function'],
  partition: ['partition by', 'per group'],
  subquery: ['nested query', 'query inside'],
  process: ['processes', 'own memory space', 'separate memory'],
  thread: ['threads', 'lightweight process', 'shared memory'],
  memory: ['ram', 'memory space'],
  shared: ['sharing', 'common memory'],
  'context switch': ['context switching', 'switching between'],
  'mutual exclusion': ['only one at a time', 'exclusive access'],
  'hold and wait': ['holds and waits', 'holding while waiting'],
  'circular wait': ['circular waiting', 'cycle of waiting'],
  'no preemption': ['cannot be taken away', 'not preempted', 'no forced release'],
  'virtual memory': ['virtual address', 'address space illusion'],
  paging: ['pages', 'page table', 'frames'],
  'page fault': ['page faults', 'page not in memory', 'load page from disk'],
  ram: ['physical memory', 'main memory'],
  'address space': ['virtual addresses', 'memory addresses'],
  dns: ['domain name system', 'resolve domain', 'name resolution'],
  tcp: ['transmission control', 'reliable transport'],
  http: ['hypertext', 'web requests'],
  tls: ['ssl', 'transport layer security', 'handshake encryption'],
  rendering: ['render', 'painting the page', 'browser draws'],
  scheduling: ['scheduler', 'cpu scheduling'],
  fcfs: ['first come first served', 'first-come-first-served'],
  sjf: ['shortest job first', 'shortest job'],
  'round robin': ['time slice', 'quantum based', 'taking turns'],
  quantum: ['time quantum', 'time slice'],
  starvation: ['starve', 'never gets cpu', 'waits forever'],
  mutex: ['mutual exclusion lock', 'lock', 'binary lock'],
  semaphore: ['semaphores', 'counting permits', 'permit count'],
  'critical section': ['shared code section', 'protected section'],
  synchronization: ['synchronisation', 'sync primitives', 'coordination'],
  udp: ['user datagram', 'datagram'],
  reliable: ['reliability', 'guaranteed delivery', 'ordered delivery'],
  connection: ['connection-oriented', 'connection oriented', 'handshake based'],
  'packet loss': ['lost packets', 'dropped packets', 'lossy'],
  'status code': ['status codes', 'http codes', 'response codes'],
  resolver: ['recursive resolver', 'dns resolver'],
  root: ['root server', 'root nameserver'],
  tld: ['top level domain', 'top-level domain'],
  authoritative: ['authoritative server', 'final source'],
  ttl: ['time to live', 'cache duration', 'expiry time'],
  certificate: ['cert', 'x.509', 'ssl certificate'],
  encryption: ['encrypt', 'encrypted', 'cipher'],
  handshake: ['negotiation', 'hello exchange'],
  'public key': ['asymmetric', 'public/private key', 'key pair'],
  cors: ['cross-origin', 'cross origin'],
  'same-origin': ['same origin', 'same-origin policy', 'origin policy'],
  preflight: ['options request', 'preflight request'],
  origin: ['domain origin', 'scheme host port'],
  header: ['headers', 'response header'],
  osi: ['osi model', 'seven layers', '7 layers'],
  'tcp/ip': ['tcp ip', 'internet protocol suite'],
  layers: ['layered', 'protocol layers'],
  ip: ['internet protocol', 'ip address'],
  ethernet: ['link layer', 'wifi frames', 'wi-fi'],
  encapsulation: ['hides internal state', 'bundling data', 'private fields', 'data hiding'],
  abstraction: ['hide complexity', 'hiding complexity', 'simple interface', 'essential features'],
  polymorphism: ['many forms', 'one interface many', 'same call different'],
  interface: ['contract', 'public api of the class'],
  implementation: ['internal details', 'how it works inside'],
  hiding: ['hide', 'hidden', 'conceal'],
  solid: ['solid principles', 'design principles'],
  'single responsibility': ['one reason to change', 'one job per class', 'single purpose'],
  'open closed': ['open for extension', 'closed for modification', 'extend without modifying'],
  liskov: ['liskov substitution', 'substitutable', 'subtype substitution'],
  'dependency inversion': ['depend on abstractions', 'invert dependencies', 'inject dependencies'],
  composition: ['has-a', 'has a', 'composed of', 'building from parts'],
  'has-a': ['has a', 'composition'],
  'is-a': ['is a', 'inheritance relationship'],
  coupling: ['tightly coupled', 'loose coupling', 'dependency between'],
  flexibility: ['flexible', 'easy to change'],
  overloading: ['same name different parameters', 'method overloading', 'different signatures'],
  overriding: ['method overriding', 'redefine in subclass', 'override'],
  runtime: ['at runtime', 'run time', 'during execution'],
  dispatch: ['dynamic dispatch', 'method resolution', 'virtual dispatch'],
  'design pattern': ['design patterns', 'pattern like singleton'],
  singleton: ['single instance', 'one shared instance', 'only one object'],
  factory: ['factory method', 'object creation', 'create objects centrally'],
  observer: ['pub/sub', 'pub sub', 'publish subscribe', 'event subscribers'],
  tradeoff: ['trade-off', 'trade off', 'downside', 'cost benefit', 'pros and cons'],
  hash: ['hashing', 'hashed', 'digest'],
  base62: ['base 62', 'short code encoding', '62 characters'],
  database: ['db', 'data store', 'storage layer'],
  redirect: ['redirects', '302', 'send to original'],
  scale: ['scaling', 'handle load', 'more traffic'],
  cdn: ['content delivery', 'edge cache', 'edge servers'],
  'horizontal scaling': ['scale out', 'add more servers', 'more instances'],
  websocket: ['websockets', 'socket.io', 'real-time connection', 'persistent connection'],
  'socket.io': ['socketio', 'websockets', 'websocket'],
  rooms: ['room per', 'chat rooms', 'channels'],
  presence: ['online status', 'who is online', 'heartbeat'],
  'message storage': ['store messages', 'persist messages', 'message history'],
  eviction: ['evict', 'lru', 'remove old entries'],
  stale: ['stale data', 'outdated cache', 'old value'],
  invalidation: ['invalidate', 'cache busting', 'clear the cache'],
  'write-through': ['write through', 'write to cache and db'],
  monolith: ['monolithic', 'single codebase', 'one deployable'],
  microservices: ['micro services', 'small services', 'independent services'],
  deployment: ['deploy', 'deploying', 'release process'],
  complexity: ['complex', 'operational overhead', 'harder to operate'],
  'team size': ['small team', 'team of'],
  'token bucket': ['bucket of tokens', 'tokens refill'],
  redis: ['in-memory store', 'redis counters'],
  window: ['time window', 'sliding window', 'fixed window'],
  429: ['too many requests', 'rate limit response'],
  background: ['my background', 'i am a', 'final year', 'student'],
  skills: ['skill set', 'tech stack', 'technologies'],
  project: ['projects', 'built', 'developed'],
  goal: ['goals', 'aim', 'aspire'],
  role: ['position', 'job role'],
  company: ['organisation', 'organization', 'your product'],
  mission: ['vision', 'what the company does', 'product'],
  growth: ['grow', 'learning opportunities', 'career growth'],
  fit: ['good fit', 'align', 'matches my'],
  challenge: ['challenges', 'difficult problem', 'hard problem'],
  star: ['situation task action result', 'situation, task'],
  situation: ['context', 'the problem was'],
  action: ['i did', 'steps i took', 'my actions'],
  result: ['outcome', 'impact', 'improved by', 'resulted in'],
  strength: ['strengths', 'good at', 'strong at'],
  weakness: ['weaknesses', 'area to improve', 'struggle with'],
  improving: ['working on', 'practising', 'practicing', 'getting better'],
  evidence: ['proof', 'example shows', 'demonstrated'],
  disagreement: ['disagreed', 'conflict', 'different opinion'],
  communication: ['communicate', 'discussed', 'talked it through'],
  respect: ['respectful', 'listened', 'heard them out'],
  data: ['evidence based', 'measured', 'prototype'],
  compromise: ['middle ground', 'agreed', 'consensus'],
  learning: ['learn', 'upskill', 'new skills'],
  plan: ['roadmap', 'steps', 'strategy'],
  problem: ['pain point', 'issue we solved'],
  users: ['target users', 'students', 'customers'],
  contribution: ['my role', 'i owned', 'i built', 'my part', 'responsible for'],
  features: ['feature', 'functionality'],
  architecture: ['system design', 'components', 'structure of the app', 'client server'],
  alternative: ['alternatives', 'considered', 'instead of', 'other option'],
  reason: ['because', 'chose it since', 'rationale'],
  experience: ['familiar with', 'worked with', 'hands-on'],
  'data flow': ['flow of data', 'request flow', 'user action to'],
  api: ['apis', 'endpoint', 'rest call', 'http request'],
  request: ['requests', 'api call'],
  response: ['responses', 'returns json', 'reply'],
  state: ['component state', 'ui state', 'stored state'],
  testing: ['tests', 'tested', 'test cases', 'verification'],
  manual: ['manually', 'by hand', 'manual testing'],
  automated: ['automation', 'automated tests', 'test suite'],
  'edge case': ['edge cases', 'corner case', 'boundary case'],
  verification: ['verified', 'verify', 'checked end to end', 'confirmed working'],
  bottleneck: ['bottlenecks', 'slowest part', 'what breaks first', 'limiting factor'],
  load: ['traffic', 'users at once', 'request load'],
  monitoring: ['monitor', 'logs and metrics', 'observability', 'alerts'],
  security: ['secure', 'protection', 'attack surface'],
  'password hashing': ['bcrypt', 'hashed passwords', 'hash the password'],
  example: ['for example', 'for instance', 'e.g.', 'such as'],
  'search input': ['search box', 'typing in search'],
  scroll: ['scrolling', 'scroll handler'],
  delay: ['wait', 'pause', 'timeout'],
  event: ['events', 'user action', 'click'],
  'file type': ['mime type', 'file extension check', 'content type'],
  'size limit': ['max size', 'file size cap', 'limit the size'],
  storage: ['store files', 'object storage', 's3 bucket'],
  s3: ['object storage', 'amazon s3', 'bucket'],
  value: ['values', 'stored value'],
  left: ['left pointer', 'start pointer', 'beginning'],
  right: ['right pointer', 'end pointer'],
  alphanumeric: ['letters and digits', 'alphanumeric characters', 'ignore punctuation'],
  lowercase: ['lower case', 'case-insensitive', 'case insensitive', 'ignore case'],
  fast: ['fast pointer', 'moves two steps', 'two steps'],
  slow: ['slow pointer', 'moves one step', 'one step'],
  floyd: ['tortoise and hare', 'cycle detection algorithm'],
  tortoise: ['slow pointer'],
  hare: ['fast pointer'],
  'arrow function': ['arrow functions', 'fat arrow', '=>'],
  'function declaration': ['declared function', 'function statement'],
  this: ['this keyword', 'lexical this'],
  'class': ['classes', 'class syntax'],
  private: ['private state', 'encapsulated', 'not accessible outside'],
  performance: ['fast', 'efficient', 'speed'],
  space: ['extra space', 'extra memory', 'memory usage', 'memory cost', 'space complexity', 'o(n) space'],
  'amortized analysis': ['amortised', 'amortized', 'average over operations'],
  'edge cases': ['edge case', 'corner cases'],
};

// Partial-credit relatives: naming a neighbouring idea earns half marks for a
// concept (alternative explanation, incomplete), never full marks.
const PARTIAL = {
  'hash map': ['map', 'seen values', 'dictionary'],
  complement: ['target', 'pair'],
  closure: ['scope', 'inner function'],
  'event loop': ['queue', 'callback'],
  'virtual dom': ['dom', 'diff'],
  normalization: ['redundancy', 'tables'],
  index: ['faster lookup', 'search faster'],
  authentication: ['login', 'token'],
  authorization: ['permission', 'role check'],
  deadlock: ['waiting', 'lock'],
  'race condition': ['concurrent', 'shared'],
  caching: ['store', 'memory'],
  'load balancer': ['servers', 'traffic'],
  debounce: ['delay', 'wait'],
  throttle: ['interval', 'limit'],
  prototype: ['inheritance', 'chain'],
  'temporal dead zone': ['hoisting', 'before declaration'],
  'type coercion': ['conversion', 'convert'],
  memoization: ['cache', 'store results'],
  'binary search': ['sorted', 'half'],
  sorted: ['order'],
  'two pointers': ['pointers', 'both ends'],
  jwt: ['token'],
  https: ['encryption', 'secure'],
  cors: ['origin', 'browser'],
  'rate limiting': ['limit', '429'],
  'data flow': ['api', 'database'],
  testing: ['checked', 'verified'],
  architecture: ['components', 'client', 'server'],
  contribution: ['my role', 'i worked'],
  tradeoff: ['downside', 'however'],
  example: ['project', 'used'],
  result: ['outcome', 'improved'],
  challenge: ['problem', 'difficult'],
};

// Paraphrase patterns: regex explanations that earn full credit without the
// keyword (e.g. describing the mechanism instead of naming it).
const PARAPHRASES = {
  complement: [/target\s*-\s*\w+/, /subtract\w* .{0,20}from (the )?target/, /what (number|value) (do i|we) need/],
  'one pass': [/only (go|walk|iterate|loop) through .{0,20}once/, /(go|walk|iterate|loop) through .{0,30}only once/, /single (loop|iteration)/],
  'hash map': [/remember (the )?values? (i|we) (have )?seen/, /store (seen|previous) values/],
  closure: [/remembers? .{0,40}(after|even after) .{0,30}(returns|finished|executed)/, /keeps? access to .{0,30}outer/],
  'event loop': [/microtasks? (run|execute) before/, /call stack (is )?empty .{0,40}queue/],
  'virtual dom': [/compares? .{0,30}(old|previous) .{0,30}(new|tree)/, /patches? only (the )?changed/],
  debounce: [/only (fires|runs|calls) after .{0,30}(stop|pause|quiet)/],
  throttle: [/at most once (every|per)/, /ignores? .{0,20}until .{0,20}interval/],
  index: [/like (a )?book index/, /find rows without scanning/, /avoid(s|ing)? (a )?full (table )?scan/],
  normalization: [/split .{0,30}tables? (so|to) .{0,30}(duplicate|redundan)/, /each fact (stored )?once/],
  'race condition': [/two (threads|requests) .{0,40}(same time|simultaneous)/, /result depends on (the )?timing/],
  deadlock: [/each (thread|process) waits for .{0,30}(other|another)/, /none (can|will) proceed/],
  'load balancer': [/spreads? (requests|traffic) (across|over) .{0,20}servers/],
  caching: [/keep (the )?result (in memory|so)/, /avoid recomputing/],
  'two pointers': [/one (pointer )?at (the )?start .{0,40}(other|one) at (the )?end/, /move (them )?towards each other/],
  'rate limiting': [/too many requests .{0,30}(block|reject|429)/, /limit .{0,20}requests per/],
  authentication: [/proves? who (you|the user) (are|is)/],
  authorization: [/checks? what .{0,20}(allowed|permitted|can access)/],
  'data flow': [/click .{0,60}api .{0,60}database/, /ui .{0,40}server .{0,40}database .{0,40}back/],
  contribution: [/my (exact )?(role|part|responsibility) was/, /i (personally )?(built|owned|implemented|wrote)/],
  testing: [/tested .{0,30}(end to end|manually|with two accounts)/, /ran .{0,20}tests?/],
  result: [/improved .{0,30}\d+\s*%/, /reduced .{0,30}(by|to) \d+/],
  'password hashing': [/never store (the )?plain/, /store (only )?(a )?hash of/],
  'same-origin': [/browser blocks? .{0,40}(different|another) (origin|domain)/],
  'n+1': [/one query .{0,40}then .{0,30}(each|every) row/],
  'optimal substructure': [/best answer .{0,40}best answers? of .{0,20}smaller/],
  'overlapping subproblems': [/same smaller problem .{0,30}(again|repeatedly)/],
};

// Wrong claims. `negatable`: a negation inside the matched span ("is NOT
// encrypted", "does not coerce") means the candidate is stating the correct
// fact, so it must not be penalised. Non-negatable entries are claims whose
// negation IS the error ("let is not hoisted", "const cannot change object
// contents") — those are still suppressed when explicitly refuted
// ("it is wrong to say let is not hoisted").
const MISCONCEPTION_RULES = [
  { re: /\bconst\b[^.]{0,60}\b(immutable|freezes)\b/i, why: 'const prevents reassignment of the binding, not mutation of object/array contents.', negatable: true },
  { re: /\bconst\b[^.]{0,60}\bcannot (be )?change[ds]? (the )?(object|array|contents)\b/i, why: 'const prevents reassignment of the binding, not mutation of object/array contents.', negatable: false },
  { re: /javascript is (a )?multi-?threaded/i, why: 'JavaScript execution is single-threaded (event loop); workers are separate threads with their own heap.', negatable: true },
  { re: /hash ?map[^.]{0,50}(always|guaranteed)[^.]{0,30}o\(1\)/i, why: 'Hash map lookup is average O(1), worst-case O(n) with collisions.', negatable: true },
  { re: /binary search[^.]{0,60}(works? on (an? )?(unsorted|any array)|unsorted array is fine)/i, why: 'Binary search requires sorted input.', negatable: true },
  { re: /binary search[^.]{0,60}does(n\'t| not) (need|require) (a )?sorted/i, why: 'Binary search requires sorted input.', negatable: false },
  { re: /===[^.]{0,40}(coerc|converts? (the )?type)/i, why: '=== does not coerce types; == does.', negatable: true },
  { re: /(?<![=])==(?![=])\s*(checks?|compares?)[^.]{0,30}(type and value|both type)/i, why: '== coerces types before comparing; === checks type and value.', negatable: true },
  { re: /jwt[^.]{0,50}(is )?encrypted by default/i, why: 'A JWT is signed and base64-encoded, not encrypted by default — payload is readable.', negatable: true },
  { re: /udp[^.]{0,50}(is reliable|reliable delivery|guarantees delivery|retransmits)|is udp reliable/i, why: 'UDP does not guarantee delivery or ordering; TCP does.', negatable: true },
  { re: /tcp is faster than udp/i, why: 'UDP has lower overhead/latency; TCP adds reliability at a cost.', negatable: true },
  { re: /index(es|ing)?[^.]{0,60}(always|speeds? up (all|every|writes|inserts))/i, why: 'Indexes speed reads but slow writes and cost storage.', negatable: true },
  { re: /virtual dom[^.]{0,50}(always|guarantees?)[^.]{0,30}faster/i, why: 'The virtual DOM is not always faster; it trades overhead for predictable updates.', negatable: true },
  { re: /\blet\b[^.]{0,40}(is )?not hoisted/i, why: 'let/const are hoisted but stay in the temporal dead zone until declaration.', negatable: false },
  { re: /(prevent\w*|stop\w*|avoid\w*) sql injection[^.]{0,50}(hide|hiding|rename|obscure)|sql injection[^.]{0,70}(hide|hiding|rename|obscure)/i, why: 'SQL injection is prevented by parameterised queries/prepared statements, not hiding schema names.', negatable: true },
  { re: /https[^.]{0,50}(makes?|means)[^.]{0,40}(site|website) (is )?(safe|trustworthy|legit)/i, why: 'HTTPS encrypts transport; it does not prove a site is trustworthy.', negatable: true },
  { re: /recursion[^.]{0,50}(always|is) (faster|more efficient) than (a )?loop/i, why: 'Recursion is not inherently faster; it can add stack overhead.', negatable: true },
  { re: /mongodb[^.]{0,60}(no schema|schema-?less)[^.]{0,40}(no validation|anything goes)/i, why: 'MongoDB is flexible-schema but validation/indexes still matter in production.', negatable: true },
  { re: /big o[^.]{0,50}(exact|precise) (time|runtime|seconds)/i, why: 'Big O describes growth rate, not exact runtime.', negatable: true },
  { re: /cors[^.]{0,60}(protects?|secures?) (the |your )?api/i, why: 'CORS is a browser policy; it does not protect an API from non-browser clients.', negatable: true },
  { re: /microservices?[^.]{0,50}(always|guarantees?) (better|faster|scal)/i, why: 'Microservices add operational complexity; they are not automatically better or more scalable.', negatable: true },
];
// Backward-compatible export shape: [regex, explanation] pairs.
const MISCONCEPTIONS = MISCONCEPTION_RULES.map((r) => [r.re, r.why]);

// Framing that marks a claim as being quoted/refuted rather than asserted.
const REFUTATION_RE = /\b(misconception|myth|incorrect|wrong to say|not true|isn'?t true|is false|that'?s false|common mistake|people (often )?(think|believe|say)|some (people )?(think|say|believe)|does ?n'?t mean|does not mean|not the same as|contrary to|in reality|the truth is|actually,? [^.]{0,60}\bnot\b|no,? [^.]{0,30}\bnot\b)/i;
const NEGATION_RE = /\b(not|n'?t|never|no longer|cannot|can'?t|without|isn'?t|aren'?t|doesn'?t|don'?t|won'?t)\b/i;
const CONTRAST_RE = /\b(unlike|whereas|in contrast|compared to|while)\b/i;

const clamp = (n) => Math.max(0, Math.min(100, Math.round(n)));
const norm = (s) => ` ${String(s || '').toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, ' ')} `;
const stem = (w) => w.replace(/(ing|edly|edly|ed|es|s)$/, '');

function splitSentences(text) {
  return String(text || '').split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
}

// Detect asserted misconceptions, sentence by sentence, so negation and
// refutation context can suppress false positives. A refutation in the
// following sentence ("Some say UDP is reliable. That is false.") also counts.
function detectMisconceptions(text) {
  const sentences = splitSentences(text);
  const found = [];
  sentences.forEach((sentence, i) => {
    const context = `${sentence} ${sentences[i + 1] || ''}`;
    for (const rule of MISCONCEPTION_RULES) {
      const m = sentence.match(rule.re);
      if (!m) continue;
      const before = sentence.slice(0, m.index + m[0].length);
      // Quoted/refuted claim, or contrast framing ("unlike UDP, TCP is
      // reliable" — the reliable subject is TCP, not UDP).
      if (REFUTATION_RE.test(before) || REFUTATION_RE.test(context.slice(sentence.length))) continue;
      if (CONTRAST_RE.test(before) && /\b(tcp|===|==)\b/i.test(m[0])) continue;
      // Negation may sit just before the match ("you cannot prevent SQL
      // injection by hiding..."); "not only X" is an assertion, not negation.
      const negWindow = sentence.slice(Math.max(0, m.index - 32), m.index + m[0].length)
        .replace(/not only/gi, '');
      if (rule.negatable && NEGATION_RE.test(negWindow)) continue;
      if (!found.includes(rule.why)) found.push(rule.why);
    }
  });
  return found;
}

// Credit for one rubric concept: 1 = named/explained (synonym or paraphrase),
// 0.5 = neighbouring idea only, 0 = absent.
function conceptCredit(concept, lower, rawText) {
  const c = String(concept).toLowerCase();
  if (lower.includes(c)) return 1;
  // Hyphen/space and plural variants: "trade-off" ~ "tradeoff" ~ "trade off".
  const variants = [c.replace(/-/g, ' '), c.replace(/-/g, ''), c.replace(/\s+/g, '-'), `${c}s`, c.replace(/s$/, '')];
  if (variants.some((v) => v && lower.includes(v))) return 1;
  if ((SYNONYMS[c] || []).some((s) => lower.includes(s))) return 1;
  if ((PARAPHRASES[c] || []).some((re) => re.test(rawText))) return 1;
  // All content tokens of a multi-word concept present close together, in any
  // order ("the scope is lexical" -> lexical scope), stem-tolerant.
  const tokens = c.split(/[^a-z0-9+#]+/).filter((t) => t.length > 2);
  if (tokens.length >= 2) {
    const words = lower.split(/[^a-z0-9+#]+/).filter(Boolean);
    const stems = words.map(stem);
    const positions = tokens.map((t) => stems.findIndex((w) => w === stem(t) || w.startsWith(stem(t))));
    if (positions.every((p) => p >= 0) && Math.max(...positions) - Math.min(...positions) <= 8) return 1;
    if (positions.some((p) => p >= 0)) return 0.5;
  }
  if ((PARTIAL[c] || []).some((s) => lower.includes(s))) return 0.5;
  return 0;
}
const conceptHit = (concept, lower) => conceptCredit(concept, lower, lower) >= 1;

// Substance metrics: how much actual content per word, and how repetitive.
// Long answers only help when they keep adding concepts/explanations.
function substanceMetrics(text, conceptCredits) {
  const words = String(text || '').toLowerCase().split(/[^a-z0-9+#]+/).filter(Boolean);
  const content = words.filter((w) => !STOPWORDS.has(w) && w.length > 2);
  const uniqueRatio = words.length ? new Set(words).size / words.length : 0;
  const trigrams = [];
  for (let i = 0; i + 2 < words.length; i++) trigrams.push(words.slice(i, i + 3).join(' '));
  const repetitionRatio = trigrams.length
    ? Math.round((1 - new Set(trigrams).size / trigrams.length) * 1000) / 1000 : 0;
  const lower = norm(text);
  const fillerCount = FILLER_PHRASES.reduce((n, f) => n + (lower.split(f).length - 1), 0);
  const explainUnique = EXPLAIN_VERBS.filter((m) => lower.includes(m)).length;
  const conceptPoints = conceptCredits.reduce((a, b) => a + b, 0);
  // Substance points per 100 words: concepts dominate, explanation verbs help,
  // filler and repetition subtract.
  const raw = conceptPoints * 3 + Math.min(8, explainUnique) + Math.min(4, (String(text).match(/\d+/g) || []).length);
  const density = words.length ? Math.round((raw / Math.max(40, words.length)) * 1000) / 10 : 0;
  const lowSubstance = words.length >= 80 && (density < 6 || repetitionRatio > 0.25 || fillerCount >= 3);
  return {
    wordCount: words.length, contentWordRatio: words.length ? Math.round((content.length / words.length) * 100) / 100 : 0,
    uniqueWordRatio: Math.round(uniqueRatio * 100) / 100,
    repetitionRatio, fillerCount, substanceDensity: density, lowSubstance,
  };
}

function rubricFor(question) {
  if (question && question.rubric && Array.isArray(question.rubric.requiredConcepts)) return question.rubric;
  return buildRubric(question || {});
}

function scoreAnswer(question, answer = '') {
  const text = String(answer || '').trim();
  const lower = norm(text);
  const words = text ? text.split(/\s+/).filter(Boolean) : [];
  const rubric = rubricFor(question);
  const required = rubric.requiredConcepts || [];
  const optional = rubric.optionalConcepts || [];
  const advanced = rubric.advancedConcepts || [];
  const creditOf = (list) => list.map((c) => ({ concept: c.concept, credit: conceptCredit(c.concept, lower, text) }));
  const reqCredits = creditOf(required);
  const optCredits = creditOf(optional);
  const advCredits = creditOf(advanced);
  const ratio = (credits) => (credits.length ? credits.reduce((a, c) => a + c.credit, 0) / credits.length : 0);
  const requiredRatio = ratio(reqCredits);
  const optionalRatio = ratio(optCredits);
  // Rubric-weighted coverage; advanced concepts are bonus-only.
  const coverage = required.length || optional.length
    ? (required.length ? requiredRatio * 0.75 : 0) + (optional.length ? optionalRatio * 0.25 : (required.length ? requiredRatio * 0.25 : 0))
    : 0;
  const advancedBonus = Math.min(5, advCredits.reduce((a, c) => a + c.credit, 0) * 2.5);
  const allCredits = [...reqCredits, ...optCredits];
  const hit = allCredits.filter((c) => c.credit >= 1).map((c) => c.concept);
  const partial = allCredits.filter((c) => c.credit === 0.5).map((c) => c.concept);
  const missed = allCredits.filter((c) => c.credit === 0).map((c) => c.concept);
  const misconceptions = detectMisconceptions(text);
  const markerHit = (m) => lower.includes(m)
    || new RegExp(`\\b${m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\w*`).test(lower);
  const structureHits = STRUCTURE_MARKERS.filter(markerHit).length;
  const explainHits = EXPLAIN_VERBS.filter(markerHit).length;
  const numbers = (text.match(/\d+/g) || []).length;
  const hedges = HEDGE_WORDS.filter((h) => lower.includes(h)).length;
  const sentences = Math.max(0, (text.match(/[.!?]/g) || []).length);
  const hasExample = /for example|for instance|in my project|we used|i used|in practice|e\.g\.|such as when/.test(lower);
  const hasTradeoff = /trade-?off|however|downside|limitation|compared to|on the other hand|whereas/.test(lower);
  const substance = substanceMetrics(text, allCredits.map((c) => c.credit));
  // Keyword stuffing: many concepts, almost no explanation/structure, in a
  // list-like or repetitive form. A full-sentence paraphrase that happens to
  // use few marker verbs is not stuffing.
  const avgSentenceWords = sentences ? words.length / sentences : words.length;
  const listLike = (text.match(/,/g) || []).length >= hit.length || avgSentenceWords < 8
    || substance.repetitionRatio > 0.25;
  const stuffing = hit.length >= 3 && explainHits <= 2 && structureHits <= 1 && listLike;
  // Diminishing returns for length: full length credit by ~70 words, none
  // beyond — padding a long answer earns nothing extra.
  const lengthScore = Math.min(1, Math.log1p(words.length) / Math.log1p(70));

  const rubricAssessment = {
    requiredMet: reqCredits.filter((c) => c.credit >= 1).map((c) => c.concept),
    requiredPartial: reqCredits.filter((c) => c.credit === 0.5).map((c) => c.concept),
    requiredMissed: reqCredits.filter((c) => c.credit === 0).map((c) => c.concept),
    optionalMet: optCredits.filter((c) => c.credit >= 1).map((c) => c.concept),
    optionalPartial: optCredits.filter((c) => c.credit === 0.5).map((c) => c.concept),
    advancedMet: advCredits.filter((c) => c.credit >= 1).map((c) => c.concept),
    misconceptionsFlagged: misconceptions,
    exampleGiven: hasExample,
    exampleExpectation: rubric.exampleExpectation || '',
  };

  if (!text) {
    const scores = { technicalDepth: 0, relevance: 0, communication: 0, clarityAssertiveness: 0, confidence: 0 };
    return { scores, overall: 0, matchedKeywords: [], partialKeywords: [], missedKeywords: missed,
      misconceptions: [], evidence: [], rubric, rubricAssessment,
      breakdown: { conceptCoverage: 0, requiredCoverage: 0, optionalCoverage: 0, correctness: 0, relevance: 0, examples: 0, tradeoffs: 0, structure: 0, keywordStuffing: false, ...substance } };
  }

  // Base credit for a genuine, on-topic attempt: naming a correct core
  // concept is worth real marks even when the answer is short/hedged.
  const attemptCredit = hit.length && coverage <= 0.34 && !misconceptions.length ? 18 : 0;
  let technicalDepth = attemptCredit + coverage * 58 + advancedBonus
    + Math.min(15, explainHits * 3) + (hasExample ? 8 : 0) + (hasTradeoff ? 7 : 0);
  let relevance = attemptCredit + coverage * 62 + Math.min(15, structureHits * 4) + (hasExample ? 10 : 0) - (words.length < 8 ? 15 : 0);
  // Communication rewards structure + substance density, not raw length.
  let communication = (words.length < 40 ? 15 : 0) + lengthScore * 18
    + Math.min(35, structureHits * 7) + Math.min(15, sentences * 4)
    + Math.min(17, substance.substanceDensity * 1.4) + (words.length >= 25 ? 5 : 0);
  let clarityAssertiveness = (words.length < 40 ? 34 : 28) + lengthScore * 18
    + Math.min(20, numbers * 4) + Math.min(15, explainHits * 3)
    + Math.min(10, substance.substanceDensity) - hedges * 6;

  // Repetition / filler / low substance: fluent padding is not communication.
  const repetitionPenalty = Math.min(24, Math.max(0, (substance.repetitionRatio - 0.12)) * 80);
  const fillerPenalty = Math.min(12, substance.fillerCount * 4);
  communication -= repetitionPenalty + fillerPenalty;
  clarityAssertiveness -= repetitionPenalty * 0.7 + fillerPenalty * 0.5;
  if (substance.lowSubstance) {
    communication = Math.min(communication, 45);
    clarityAssertiveness = Math.min(clarityAssertiveness, 50);
    technicalDepth = Math.min(technicalDepth, Math.max(technicalDepth - 10, coverage * 70));
  }
  // Communication cannot run far ahead of technical substance: a polished
  // but empty answer is capped relative to its technical depth.
  const communicationCap = 30 + clamp(technicalDepth) * 0.7;
  communication = Math.min(communication, communicationCap);

  if (stuffing) { technicalDepth = Math.min(technicalDepth, 18); relevance = Math.min(relevance, 22); communication = Math.min(communication, 30); clarityAssertiveness = Math.min(clarityAssertiveness, 35); }
  if (misconceptions.length) {
    const cap = Math.max(8, 22 - (misconceptions.length - 1) * 7);
    technicalDepth = Math.min(technicalDepth, cap);
    relevance = Math.min(relevance, cap + 6);
    communication = Math.min(communication, 35);
    clarityAssertiveness = Math.min(clarityAssertiveness, 35);
  }
  const clarity = clamp(clarityAssertiveness);
  const scores = {
    technicalDepth: clamp(technicalDepth), relevance: clamp(relevance),
    communication: clamp(communication), clarityAssertiveness: clarity,
    confidence: clarity, // deprecated alias, identical value
  };
  let overall = clamp(scores.technicalDepth * 0.45 + scores.relevance * 0.25 + scores.communication * 0.15 + scores.clarityAssertiveness * 0.15);
  if (misconceptions.length) overall = Math.min(overall, misconceptions.length > 1 ? 15 : 22);
  if (stuffing) overall = Math.min(overall, 25);
  if (substance.lowSubstance && coverage < 0.34) overall = Math.min(overall, 40);

  const sentencesList = splitSentences(text);
  const evidence = [];
  for (const k of hit.slice(0, 3)) {
    const quote = sentencesList.find((x) => conceptCredit(k, norm(x), x) >= 1);
    if (quote) evidence.push({ claim: `Covered concept: ${k}`, quote: quote.slice(0, 220) });
  }
  for (const m of misconceptions) {
    const quote = sentencesList.find((x) => detectMisconceptions(x).includes(m));
    evidence.push({ claim: `Misconception: ${m}`, quote: (quote || '').slice(0, 220) });
  }
  if (hasExample) {
    const quote = sentencesList.find((x) => /for example|for instance|in my project|we used|i used/i.test(x));
    if (quote) evidence.push({ claim: 'Concrete example given', quote: quote.slice(0, 220) });
  }
  return {
    scores, overall, evidence, rubric, rubricAssessment,
    matchedKeywords: hit, partialKeywords: partial, missedKeywords: missed,
    misconceptions,
    breakdown: {
      conceptCoverage: clamp(coverage * 100),
      requiredCoverage: clamp(requiredRatio * 100),
      optionalCoverage: clamp(optionalRatio * 100),
      correctness: misconceptions.length ? clamp(100 - misconceptions.length * 35) : 100,
      relevance: scores.relevance,
      examples: hasExample ? 100 : 0, tradeoffs: hasTradeoff ? 100 : 0,
      structure: clamp(structureHits * 20), keywordStuffing: stuffing,
      substanceDensity: substance.substanceDensity,
      repetitionRatio: substance.repetitionRatio,
      uniqueWordRatio: substance.uniqueWordRatio,
      fillerCount: substance.fillerCount,
      lowSubstance: substance.lowSubstance,
      communicationCap: clamp(communicationCap),
    },
  };
}

function feedbackFor(question, answer, scored) {
  const strengths = []; const improvements = [];
  const ra = scored.rubricAssessment || {};
  if (ra.requiredMet?.length) strengths.push(`Met required rubric concepts: ${ra.requiredMet.slice(0, 4).join(', ')}.`);
  else if (scored.matchedKeywords.length) strengths.push(`Covered key concepts: ${scored.matchedKeywords.slice(0, 4).join(', ')}.`);
  if (ra.optionalMet?.length) strengths.push(`Also covered optional concepts: ${ra.optionalMet.slice(0, 3).join(', ')}.`);
  if (ra.advancedMet?.length) strengths.push(`Advanced point credited: ${ra.advancedMet.join(', ')}.`);
  if (scored.breakdown?.examples) strengths.push('Grounded the answer with a concrete example.');
  if (scored.breakdown?.tradeoffs) strengths.push('Discussed tradeoffs — exactly what interviewers probe.');
  if (scored.scores.communication >= 65) strengths.push('Answer was structured and easy to follow.');
  if (!strengths.length) strengths.push('You attempted the question — now add depth and structure.');
  for (const m of scored.misconceptions || []) improvements.push(`Correctness: ${m}`);
  if (scored.breakdown?.keywordStuffing) improvements.push('You listed terms without explaining them — explain how/why each concept works, with an example.');
  if (scored.breakdown?.lowSubstance) improvements.push('Long but low-substance: cut repetition/filler and add concepts, a concrete example, and numbers.');
  else if ((scored.breakdown?.repetitionRatio || 0) > 0.25) improvements.push('You repeated the same phrasing — each sentence should add a new point.');
  const missedRequired = ra.requiredMissed?.length ? ra.requiredMissed : scored.missedKeywords;
  if (missedRequired?.length) improvements.push(`Add missing required concepts: ${missedRequired.slice(0, 4).join(', ')}.`);
  if (ra.requiredPartial?.length) improvements.push(`You touched on ${ra.requiredPartial.slice(0, 3).join(', ')} — explain the mechanism for full marks.`);
  const words = String(answer || '').trim().split(/\s+/).filter(Boolean).length;
  if (words < 40) improvements.push('Answer is too short — aim for 80-150 words: definition, example, tradeoff.');
  if (!scored.breakdown?.examples) {
    improvements.push(ra.exampleExpectation
      ? `Add a concrete example. Marker expectation: ${ra.exampleExpectation}`
      : 'Add one concrete example from your project.');
  }
  if (scored.scores.communication < 55 && !scored.breakdown?.lowSubstance) improvements.push('Structure it: definition, example, tradeoff, summary.');
  if (!improvements.length) improvements.push('Polish: end with a one-line summary of the tradeoff.');
  return { strengths, improvements };
}

module.exports = {
  scoreAnswer, feedbackFor, clamp, MISCONCEPTIONS, MISCONCEPTION_RULES,
  detectMisconceptions, conceptCredit, substanceMetrics, rubricFor,
  SYNONYMS, PARTIAL, PARAPHRASES,
};
