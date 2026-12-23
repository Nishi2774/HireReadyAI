// Built-in question bank (>=60). Each question carries keywords[] for rubric
// scoring, idealPoints[] shown as feedback, and a followUp probe used when an
// answer is shallow. Tuple: [topic, roles, difficulty, type, question,
// keywords(csv), idealPoints(; separated), followUp]
// Every question also carries a stored marking rubric (see buildRubric):
// required concepts (core marks), optional concepts (remaining marks),
// advanced concepts (bonus only, never penalised when absent), topic
// misconceptions to watch for, and the example expectation. The rubric is a
// scoring internal: publicQuestion() does not leak it before answering; it is
// returned with feedback after an answer is graded.
const ALL = ['SDE', 'Frontend', 'Backend', 'Full Stack', 'DevOps', 'Data Analyst', 'Data Scientist'];
const ENG = ['SDE', 'Frontend', 'Backend', 'Full Stack'];
const RAW = [
// ---- DSA (8) ----
['DSA',ENG,'Easy','Technical','How do you find two numbers in an array that add up to a target, and what is the time complexity?','hash map,complement,one pass,o(n),space','Use a hash map of seen values;For each number check target minus number;One pass gives O(n) time and O(n) space','Can you walk through an example where duplicates exist?'],
['DSA',ENG,'Easy','Technical','When would you use a stack versus a queue? Give one real example of each.','stack,lifo,queue,fifo,example','Stack is LIFO, queue is FIFO;Stack: undo / call stack / bracket matching;Queue: BFS / task scheduling','How would you implement a queue using two stacks?'],
['DSA',ENG,'Medium','Technical','Explain binary search: its precondition, complexity, and a common off-by-one pitfall.','sorted,log n,mid,low,high,boundary','Requires sorted input;Halve the range each step: O(log n);Careful with low<=high and mid overflow','How does binary search change when searching for the first occurrence?'],
['DSA',ENG,'Medium','Technical','Compare arrays and linked lists for insertion, deletion, and random access.','array,linked list,o(1),o(n),cache,pointer','Array random access O(1), insert/delete O(n);Linked list insert/delete O(1) at known node, access O(n);Arrays are cache friendly','Which would you pick for an LRU cache and why?'],
['DSA',ENG,'Medium','Technical','How do you detect a cycle in a linked list with O(1) extra space?','floyd,tortoise,hare,slow,fast,pointer','Floyd tortoise and hare pointers;Fast moves 2 steps, slow 1;They meet iff a cycle exists','How would you find the start node of the cycle?'],
['DSA',ENG,'Hard','Technical','Explain dynamic programming with an example: what makes a problem suitable for DP?','overlapping subproblems,optimal substructure,memoization,tabulation,state','Optimal substructure + overlapping subproblems;Define state and transition;Memoization (top-down) or tabulation (bottom-up)','How do you decide the state definition for a new DP problem?'],
['DSA',ENG,'Hard','Technical','How does a hash map handle collisions, and what is its worst-case lookup time?','hash function,collision,chaining,open addressing,load factor,o(n)','Hash function maps key to bucket;Chaining or open addressing resolves collisions;Average O(1), worst case O(n)','What role does the load factor and resizing play?'],
['DSA',ENG,'Medium','Coding','Given a string, check if it is a valid palindrome ignoring case and non-alphanumeric characters.','two pointers,left,right,alphanumeric,lowercase','Two pointers from both ends;Skip non-alphanumeric, compare lowercase;O(n) time, O(1) space','How would you allow deleting at most one character?'],
// ---- JavaScript (8) ----
['JavaScript',ENG,'Easy','Technical','What is the difference between var, let, and const in JavaScript?','scope,hoisting,block,reassign,temporal dead zone','var is function-scoped and hoisted;let/const are block-scoped with TDZ;const cannot be reassigned (but object contents can mutate)','What happens if you access a let variable before its declaration?'],
['JavaScript',ENG,'Easy','Technical','Explain == versus === and when, if ever, you would use ==.','strict,type coercion,equality,null,undefined','=== compares type and value without coercion;== coerces types first;Prefer ===; x == null checks null or undefined','What does [] == false evaluate to, and why?'],
['JavaScript',ENG,'Medium','Technical','What is a closure? Give a practical use case from a project.','closure,lexical scope,inner function,private,example','Inner function remembers its lexical scope;Used for private state, counters, factories;Common in event handlers and hooks','How can closures cause memory leaks?'],
['JavaScript',ENG,'Medium','Technical','Explain the event loop: call stack, microtasks, and macrotasks.','event loop,call stack,microtask,promise,settimeout,queue','JS is single-threaded with a call stack;Promises queue microtasks, timers queue macrotasks;Microtasks run before the next macrotask','In what order do console.log, Promise.then and setTimeout(0) run?'],
['JavaScript',ENG,'Medium','Technical','What are promises and async/await? How do you handle errors in async code?','promise,async,await,try catch,reject,pending','Promise represents a future value: pending/fulfilled/rejected;async/await is syntax over promises;Handle errors with try/catch or .catch','What is the difference between Promise.all and Promise.allSettled?'],
['JavaScript',ENG,'Hard','Technical','How does prototypal inheritance work, and how do classes relate to it?','prototype,__proto__,inheritance,class,syntactic sugar,constructor','Objects delegate to a prototype chain;Classes are syntactic sugar over prototypes;Methods live on the prototype, shared across instances','What is the difference between prototype and __proto__?'],
['JavaScript',ENG,'Medium','Technical','Explain debouncing versus throttling with a UI example.','debounce,throttle,delay,event,search input,scroll','Debounce waits for a pause before firing;Throttle fires at most once per interval;Debounce search input, throttle scroll handlers','How would you implement debounce from scratch?'],
['JavaScript',ENG,'Hard','Technical','What is hoisting, and how do function declarations, function expressions, and arrow functions differ?','hoisting,function declaration,arrow function,this,temporal dead zone','Declarations are hoisted;Function expressions are not usable before assignment;Arrow functions have lexical this and no arguments object','Why does an arrow function not work as a method needing this?'],
// ---- React (7) ----
['React',['Frontend','Full Stack','SDE'],'Easy','Technical','What is the virtual DOM and why does React use it?','virtual dom,diffing,reconciliation,render,performance','Lightweight copy of the DOM in memory;React diffs old vs new and patches only changes;Batching makes updates efficient','Does the virtual DOM always make apps faster? When not?'],
['React',['Frontend','Full Stack','SDE'],'Easy','Technical','Explain useState and useEffect with an example from your project.','usestate,useeffect,state,dependency array,cleanup,side effect','useState holds component state;useEffect runs side effects after render;Dependency array controls re-runs; return cleanup','What happens if you omit the dependency array?'],
['React',['Frontend','Full Stack'],'Medium','Technical','Why do lists need keys in React, and why is the array index a risky key?','key,reconciliation,identity,reorder,state','Keys give elements stable identity during diffing;Index keys break when items reorder/insert;State can attach to the wrong row','When is using the index actually safe?'],
['React',['Frontend','Full Stack'],'Medium','Technical','Controlled versus uncontrolled components: which do you prefer for forms and why?','controlled,uncontrolled,state,value,onchange,ref','Controlled: React state is the source of truth;Uncontrolled: DOM holds value, read via ref;Controlled enables validation and instant feedback','How do you handle a large form without re-rendering everything?'],
['React',['Frontend','Full Stack'],'Medium','Technical','How do you prevent unnecessary re-renders in React?','memo,usememo,usecallback,props,reference equality','React.memo skips render if props unchanged;useMemo caches values, useCallback caches functions;Keep state as low as possible','When does memoization hurt more than help?'],
['React',['Frontend','Full Stack'],'Hard','Technical','Explain state management options in React: Context, Redux, and server state libraries.','context,redux,global state,server state,react query,prop drilling','Local state first;Context for low-frequency global values;Redux/Zustand for complex client state;React Query/SWR for server state caching','Why is Context a poor fit for rapidly changing state?'],
['React',['Frontend','Full Stack'],'Hard','Technical','How does React handle rendering and commit phases, and what are hooks rules based on?','render phase,commit phase,hooks order,top level,state updates','Render phase computes UI, commit applies DOM changes;Hooks must be called unconditionally at top level;Order identifies each hook across renders','Why can you not call a hook inside a condition?'],
// ---- Node (7) ----
['Node',['Backend','Full Stack','SDE'],'Easy','Technical','What makes Node.js suitable for I/O-heavy applications?','event loop,non-blocking,asynchronous,single thread,i/o','Non-blocking async I/O on a single thread;Event loop handles many connections without thread-per-request;Weak for CPU-heavy work','What would you do for a CPU-heavy task in Node?'],
['Node',['Backend','Full Stack'],'Easy','Technical','Explain middleware in Express with an example you have written.','middleware,req,res,next,authentication,error handling','Functions with req, res, next run in order;Used for auth, logging, parsing, validation;Error middleware has four arguments','What happens if middleware neither responds nor calls next?'],
['Node',['Backend','Full Stack'],'Medium','Technical','How do you secure a REST API: authentication, authorization, and common attacks?','jwt,bcrypt,authorization,validation,rate limiting,https','Hash passwords with bcrypt, issue JWTs;Check authorization per resource, not just login;Validate input, rate limit, use HTTPS, set CORS carefully','Where should a JWT be stored in the browser, and what are the tradeoffs?'],
['Node',['Backend','Full Stack'],'Medium','Technical','REST versus GraphQL: tradeoffs for a student project API.','rest,graphql,over-fetching,endpoint,schema,caching','REST: simple, cacheable, many endpoints;GraphQL: one endpoint, client picks fields, avoids over-fetching;GraphQL adds complexity and caching difficulty','When would you still choose REST?'],
['Node',['Backend','Full Stack','DevOps'],'Medium','Technical','How do environment variables and config management work in a deployed Node app?','environment variables,dotenv,secret,config,production','Config via env vars, never hardcode secrets;.env locally, platform settings in production;Different values per environment','What do you do if a secret is accidentally committed to Git?'],
['Node',['Backend','Full Stack'],'Hard','Technical','How would you handle file uploads and large payloads safely in Express?','multer,streaming,size limit,file type,storage,s3','Stream uploads (multer) instead of buffering;Enforce size and MIME-type limits;Store in object storage, serve via CDN; scan/validate','Why is trusting the file extension dangerous?'],
['Node',['Backend','Full Stack','SDE'],'Hard','Technical','Explain streams and buffers in Node with a use case.','stream,buffer,backpressure,chunk,pipe,memory','Buffers hold raw bytes;Streams process data in chunks;Pipe with backpressure keeps memory bounded for large files','What happens if you read a 2GB file with fs.readFile?'],
// ---- DBMS (6) ----
['DBMS',ENG,'Easy','Technical','SQL versus NoSQL: how do you choose for a new project?','sql,nosql,schema,scaling,consistency,joins','SQL: structured schema, joins, ACID;NoSQL: flexible documents, horizontal scale;Choose by data shape and query patterns','Why did you pick MongoDB (or SQL) in your project?'],
['DBMS',ENG,'Medium','Technical','What is normalization? Explain 1NF, 2NF, and 3NF briefly.','normalization,1nf,2nf,3nf,redundancy,dependency','Removes redundancy and update anomalies;1NF atomic values;2NF no partial dependency;3NF no transitive dependency','When would you deliberately denormalize?'],
['DBMS',ENG,'Medium','Technical','How do database indexes work and what is their cost?','index,b-tree,lookup,write cost,query','B-tree index speeds lookups from scan to log n;Costs storage and slows writes;Index columns used in WHERE/JOIN/ORDER BY','Why can too many indexes hurt performance?'],
['DBMS',ENG,'Medium','Technical','Explain ACID properties with a bank transfer example.','acid,atomicity,consistency,isolation,durability,transaction','Atomicity: all or nothing;Consistency: valid state to valid state;Isolation: concurrent txns do not interfere;Durability: committed data survives crashes','What isolation level would you use for payments?'],
['DBMS',ENG,'Hard','Technical','What is the N+1 query problem and how do you fix it?','n+1,join,eager loading,populate,batch','One query for list + one per row for relations;Fix with JOIN, eager loading, or batching (DataLoader);Detect via query logging','How does Mongoose populate relate to this?'],
['DBMS',['Data Analyst','Data Scientist','SDE','Backend'],'Medium','Technical','Write the idea of a SQL query to find the second highest salary per department.','group by,window function,dense_rank,partition,subquery','Use DENSE_RANK() OVER (PARTITION BY dept ORDER BY salary DESC);Filter rank = 2;Or correlated subquery / LIMIT OFFSET per group','How do ROW_NUMBER, RANK and DENSE_RANK differ with ties?'],
// ---- OS (6) ----
['OS',ENG,'Easy','Technical','Process versus thread: what do they share and what is isolated?','process,thread,memory,shared,context switch','Process has its own memory space;Threads share memory within a process;Thread switch is cheaper; a crash can kill sibling threads','Why is Node single-threaded yet concurrent?'],
['OS',ENG,'Medium','Technical','What is deadlock? State the four necessary conditions.','deadlock,mutual exclusion,hold and wait,circular wait,no preemption','Mutual exclusion;Hold and wait;No preemption;Circular wait — break any one to prevent','How do you prevent deadlock with lock ordering?'],
['OS',ENG,'Medium','Technical','Explain virtual memory and paging in simple terms.','virtual memory,paging,page fault,ram,address space','Each process sees a large virtual address space;Pages map to physical frames on demand;Page fault loads a page from disk','What is thrashing?'],
['OS',ENG,'Medium','Technical','What happens when you type a URL and press Enter, from the OS/network view?','dns,tcp,http,tls,rendering','DNS resolves domain to IP;TCP + TLS handshake;HTTP request/response;Browser parses and renders','Where does caching happen in that flow?'],
['OS',['SDE','Backend','DevOps'],'Hard','Technical','Compare CPU scheduling algorithms: FCFS, SJF, and Round Robin.','scheduling,fcfs,sjf,round robin,quantum,starvation','FCFS simple but convoy effect;SJF optimal average wait, can starve;Round Robin fair with time quantum, context-switch cost','Which suits interactive systems and why?'],
['OS',['SDE','Backend','DevOps'],'Hard','Technical','What is a race condition and how do mutexes and semaphores help?','race condition,mutex,semaphore,critical section,synchronization','Concurrent access to shared data gives wrong results;Mutex allows one thread in critical section;Semaphore counts permits for limited resources','Mutex versus binary semaphore: any difference?'],
// ---- CN (6) ----
['CN',ENG,'Easy','Technical','TCP versus UDP: when do you use each?','tcp,udp,reliable,connection,packet loss,streaming','TCP reliable, ordered, connection-oriented;UDP fast, no guarantees;UDP for live video/gaming/DNS, TCP for web/files','Why does video calling tolerate UDP packet loss?'],
['CN',ENG,'Easy','Technical','Explain HTTP status code families with examples you have used.','status code,200,201,400,401,404,500','2xx success (200, 201 created);4xx client error (400, 401, 403, 404);5xx server error (500)','401 versus 403: what is the difference?'],
['CN',ENG,'Medium','Technical','How does DNS resolution work step by step?','dns,resolver,root,tld,authoritative,cache,ttl','Browser/OS cache, then recursive resolver;Root -> TLD -> authoritative server;Answer cached per TTL','What record types do you know (A, CNAME, MX)?'],
['CN',ENG,'Medium','Technical','What is HTTPS and how does TLS protect data in transit?','https,tls,certificate,encryption,handshake,public key','TLS handshake authenticates server via certificate;Negotiates symmetric session keys;Encrypts data against eavesdropping/tampering','What does a certificate authority actually guarantee?'],
['CN',['Backend','Full Stack','DevOps','SDE'],'Medium','Technical','Explain CORS: why browsers enforce it and how you configure it in Express.','cors,same-origin,preflight,origin,header','Same-origin policy blocks cross-origin reads by default;Server opts in with Access-Control-Allow-Origin;Preflight OPTIONS for non-simple requests','Why does CORS not protect your API from non-browser clients?'],
['CN',['SDE','Backend','DevOps'],'Hard','Technical','Walk through the OSI or TCP/IP layers with one protocol per layer.','osi,tcp/ip,layers,http,tcp,ip,ethernet','Application HTTP/DNS;Transport TCP/UDP;Network IP routing;Link Ethernet/Wi-Fi frames','At which layer does a load balancer operate?'],
// ---- OOP (6) ----
['OOP',ENG,'Easy','Technical','Explain the four pillars of OOP with a small example each.','encapsulation,abstraction,inheritance,polymorphism','Encapsulation hides state behind methods;Abstraction exposes only essentials;Inheritance reuses via is-a;Polymorphism: one interface, many behaviors','Which pillar do you use most in JavaScript/React?'],
['OOP',ENG,'Medium','Technical','Abstraction versus encapsulation: what is the real difference?','abstraction,encapsulation,interface,implementation,hiding','Abstraction hides complexity behind an interface;Encapsulation bundles data + methods and restricts access;One is design level, other implementation level','Give an example where you have both.'],
['OOP',ENG,'Medium','Technical','What are the SOLID principles? Explain two with examples.','solid,single responsibility,open closed,liskov,dependency inversion','Single responsibility: one reason to change;Open/closed: extend without modifying;Liskov, interface segregation, dependency inversion','How does dependency inversion help testing?'],
['OOP',ENG,'Medium','Technical','Inheritance versus composition: which do you prefer and why?','inheritance,composition,has-a,is-a,coupling,flexibility','Inheritance is-a, tight coupling, fragile hierarchies;Composition has-a, flexible, testable;Prefer composition in most app code','When is inheritance genuinely the right tool?'],
['OOP',ENG,'Hard','Technical','Explain polymorphism: compile-time versus runtime, with examples.','polymorphism,overloading,overriding,runtime,dispatch','Overloading: same name, different params (compile-time);Overriding: subclass redefines method (runtime dispatch);JS simulates via duck typing','How does JS achieve polymorphism without types?'],
['OOP',ENG,'Hard','Technical','What design patterns have you used? Explain Singleton or Factory and a downside.','design pattern,singleton,factory,observer,tradeoff','Singleton: one shared instance (DB connection);Factory: centralize object creation;Observer: pub/sub events;Singleton can hinder testing/global state','Where did you use a pattern in your project?'],
// ---- System Design (6) ----
['System Design',['SDE','Backend','Full Stack'],'Medium','Technical','Design a URL shortener: APIs, storage, and how you generate short codes.','hash,base62,database,redirect,collision,scale','POST /shorten, GET /:code redirects;Base62 of auto-increment id or hash with collision check;Index code, cache hot links','How would you handle 10k redirects per second?'],
['System Design',['SDE','Backend','Full Stack'],'Medium','Technical','How do you scale a web app from 100 to 100,000 users?','load balancer,caching,database,index,cdn,horizontal scaling','Stateless app servers behind a load balancer;Cache reads (Redis/CDN);Index and later shard/replicate DB;Move heavy work to queues','What breaks first, and how do you find out?'],
['System Design',['SDE','Backend','Full Stack'],'Hard','Technical','Design a real-time chat feature: transport, storage, and presence.','websocket,socket.io,rooms,presence,message storage,scaling','WebSockets/Socket.io rooms per conversation;Persist messages, paginate history;Presence via heartbeat;Redis adapter to scale across servers','How do you guarantee message ordering?'],
['System Design',['SDE','Backend','DevOps'],'Hard','Technical','Explain caching strategies and cache invalidation pitfalls.','cache,ttl,write-through,eviction,stale,invalidation','Cache-aside, write-through, TTL expiry;Eviction LRU;Stale data and stampede risks;Invalidate on write','When is caching the wrong answer?'],
['System Design',['SDE','Backend','Full Stack'],'Medium','Technical','Monolith versus microservices for a student startup product: your call?','monolith,microservices,deployment,complexity,team size','Monolith: faster to build/deploy, simpler debugging;Microservices: independent scaling/teams, high ops cost;Start monolith, split when pain is real','What signal tells you it is time to split?'],
['System Design',['SDE','Backend','DevOps'],'Hard','Technical','How do you design rate limiting for a public API?','rate limiting,token bucket,redis,window,429','Token bucket or fixed/sliding window per key/IP;Store counters in Redis;Return 429 with Retry-After;Stricter limits on auth endpoints','Fixed window versus sliding window tradeoffs?'],
// ---- HR (6) ----
['HR',ALL,'Easy','HR','Tell me about yourself in about two minutes.','background,skills,project,goal,role','Present: who you are and core skills;Past: one or two proof points/projects;Future: why this role and company','What is one thing not on your resume?'],
['HR',ALL,'Easy','HR','Why do you want to join this company and this role?','company,role,mission,growth,fit','Show you researched the company/product;Connect your skills to the role;Mention growth and contribution, not only salary/brand','What do you know about our product?'],
['HR',ALL,'Medium','HR','Describe a challenge you faced in a project and how you solved it.','challenge,star,situation,action,result,example','Use STAR: Situation, Task, Action, Result;Be specific about your own contribution;End with what you learned','What would you do differently now?'],
['HR',ALL,'Medium','HR','What is your biggest strength and a weakness you are actively improving?','strength,weakness,example,improving,evidence','Strength with a concrete example;Real but non-fatal weakness;Show concrete steps and progress','How has that weakness affected your work?'],
['HR',ALL,'Medium','HR','Tell me about a time you disagreed with a teammate. How did you handle it?','disagreement,communication,respect,data,compromise,example','Listen first, focus on the problem not the person;Use data/prototypes to decide;Commit once decided, keep the relationship','What if you were wrong in that disagreement?'],
['HR',ALL,'Hard','HR','Where do you see yourself in three years, and how does this role fit?','growth,skills,goal,learning,role,plan','Realistic growth in skills and ownership;Tie the plan to this role/company;Show ambition without sounding like you will leave immediately','What skills will you build in year one?'],
// ---- Project Viva (6) ----
['Project Viva',ENG,'Easy','Project Viva','Walk me through your main project: problem, users, and your exact contribution.','problem,users,contribution,features,architecture','Problem and target users first;Your specific modules/ownership;Key features and tech choices','Which part was hardest for you personally?'],
['Project Viva',ENG,'Medium','Project Viva','Why did you choose your tech stack? What alternatives did you consider?','stack,tradeoff,alternative,reason,experience','Match stack to requirements and team skills;Name a real alternative and why you rejected it;Mention a tradeoff you accepted','What would you change if you rebuilt it today?'],
['Project Viva',ENG,'Medium','Project Viva','How does data flow through your project from a user action to the database and back?','data flow,api,request,database,response,state','UI event -> API call with auth;Server validates, queries DB;Response updates UI state;Mention error/loading states','Where can that flow fail, and how do you handle it?'],
['Project Viva',ENG,'Medium','Project Viva','How did you test your project and verify features actually work end to end?','testing,manual,automated,edge case,verification','List concrete tests/checks you ran;Cover edge cases and failure paths;Distinguish code existing vs verified working','Tell me about a bug your testing caught.'],
['Project Viva',ENG,'Hard','Project Viva','If 10,000 users joined your project tomorrow, what breaks first and how do you fix it?','scaling,bottleneck,caching,database,load,monitoring','Identify likely bottleneck (DB, single server, no cache);Add indexes, caching, pagination, queues;Monitor before optimizing blindly','How would you measure where the bottleneck is?'],
['Project Viva',ENG,'Hard','Project Viva','What security measures did you implement, and what is still missing?','authentication,authorization,validation,password hashing,security','Hashed passwords, JWT/session auth;Authorization checks per resource;Input validation, rate limiting, HTTPS;Name an honest gap and fix','How would an attacker try to break your login?'],
];


// Topic-level rubric material: advanced stretch concepts, misconceptions a
// marker should watch for, and what a convincing example looks like.
const TOPIC_RUBRIC = {
  DSA: { advanced: ['amortized analysis', 'edge cases'],
    misconceptions: [
      { claim: 'A hash map always guarantees O(1) lookup', correction: 'Average O(1); worst case O(n) under collisions.' },
      { claim: 'Binary search works on any (unsorted) array', correction: 'Binary search requires sorted input.' }],
    example: 'Walk through a tiny concrete input (3-6 elements) step by step and state time/space complexity.' },
  JavaScript: { advanced: ['memory leak', 'event loop phases'],
    misconceptions: [
      { claim: 'const makes an object/array immutable', correction: 'const prevents rebinding, not mutation of contents.' },
      { claim: 'JavaScript is multi-threaded', correction: 'Execution is single-threaded with an event loop; workers are separate.' },
      { claim: 'let/const are not hoisted', correction: 'They are hoisted into the temporal dead zone until declaration.' }],
    example: 'Give a short code-shaped example or a project situation where the behaviour actually bit/helped you.' },
  React: { advanced: ['concurrent rendering', 'profiling'],
    misconceptions: [
      { claim: 'The virtual DOM always/guarantees faster rendering', correction: 'It trades overhead for predictable updates; not always faster.' },
      { claim: 'Array index is always a safe list key', correction: 'Index keys break identity when items reorder/insert.' }],
    example: 'Name a component from your project, the state/props involved, and the visible effect.' },
  Node: { advanced: ['worker threads', 'graceful shutdown'],
    misconceptions: [
      { claim: 'A JWT is encrypted by default', correction: 'A JWT is signed and base64-encoded; the payload is readable.' },
      { claim: 'CORS protects an API from non-browser clients', correction: 'CORS is a browser policy; server-side auth/validation still required.' }],
    example: 'Describe a real endpoint/middleware you wrote: request in, checks performed, response out.' },
  DBMS: { advanced: ['query planner', 'replication'],
    misconceptions: [
      { claim: 'Indexes always speed up every query/write', correction: 'Indexes speed reads but slow writes and cost storage.' },
      { claim: 'SQL injection is prevented by hiding/renaming schema objects', correction: 'Use parameterised queries/prepared statements.' }],
    example: 'Use a concrete table/query (or bank-transfer style scenario) and say what changes with your approach.' },
  OS: { advanced: ['page replacement', 'starvation'],
    misconceptions: [
      { claim: 'Threads are fully isolated like processes', correction: 'Threads share memory within a process; a crash can kill siblings.' }],
    example: 'Ground it in a concrete scenario (two threads/processes, a page fault, a schedule) rather than definitions alone.' },
  CN: { advanced: ['congestion control', 'http/2'],
    misconceptions: [
      { claim: 'UDP is reliable / guarantees delivery', correction: 'UDP guarantees neither delivery nor ordering; TCP does.' },
      { claim: 'HTTPS means a site is safe/trustworthy', correction: 'HTTPS encrypts transport; it does not prove trustworthiness.' }],
    example: 'Trace one real request/flow (URL, API call, video call) and name where each mechanism acts.' },
  OOP: { advanced: ['dependency injection', 'interface segregation'],
    misconceptions: [
      { claim: 'Inheritance is always better than composition', correction: 'Composition is usually more flexible/testable; inheritance is tight coupling.' }],
    example: 'Give a small class/object example (ideally from your code) showing the principle, not just its name.' },
  'System Design': { advanced: ['sharding', 'observability'],
    misconceptions: [
      { claim: 'Microservices are always the scalable choice', correction: 'They add ops complexity; a monolith often scales far enough first.' }],
    example: 'Sketch the request/data flow for a concrete load number and name the first bottleneck and its fix.' },
  HR: { advanced: ['quantified impact', 'reflection'],
    misconceptions: [
      { claim: 'Generic claims with no evidence (hardworking, team player)', correction: 'Markers credit specific evidence: situation, your action, measurable result.' }],
    example: 'Use one specific STAR story: situation, your task/action, and a result (numbers if you have them).' },
  'Project Viva': { advanced: ['monitoring', 'failure modes'],
    misconceptions: [
      { claim: 'A feature existing in code means it works', correction: 'Credit goes to verified behaviour: tests/checks you actually ran.' }],
    example: 'Point to your exact module/decision in the project and how you verified it end to end.' },
};
const DEFAULT_RUBRIC = { advanced: ['tradeoff'], misconceptions: [],
  example: 'Give one concrete example and state the tradeoff.' };

// Build (and store on the question) its marking rubric. Required concepts are
// the core of the keyword list; the rest are optional marks; topic advanced
// concepts are bonus-only. Partial credit: a concept explained in other words
// (synonym/paraphrase groups in services/scoring.js) still earns its marks.
function buildRubric(q) {
  const kw = [...new Set((q.keywords || []).map((k) => String(k).toLowerCase().trim()).filter(Boolean))];
  const requiredCount = kw.length ? Math.max(2, Math.ceil(kw.length * 0.6)) : 0;
  const topic = TOPIC_RUBRIC[q.topic] || DEFAULT_RUBRIC;
  const concept = (name, weight) => ({ concept: name, weight });
  return {
    requiredConcepts: kw.slice(0, requiredCount).map((c) => concept(c, 2)),
    optionalConcepts: kw.slice(requiredCount).map((c) => concept(c, 1)),
    advancedConcepts: topic.advanced.filter((c) => !kw.includes(c)).map((c) => concept(c, 1)),
    misconceptions: topic.misconceptions.map((m) => ({ ...m })),
    exampleExpectation: topic.example,
    marking: {
      requiredWeight: 0.75, optionalWeight: 0.25, advancedBonusMax: 5,
      partialCredit: 'Synonyms and paraphrased explanations of a concept earn full or half marks; merely listing a term without explaining it earns reduced marks.',
      misconceptionRule: 'A stated misconception caps the score; correctly negating/refuting one is not penalised.',
    },
  };
}

const questions = RAW.map((r, i) => {
  const [topic, roles, difficulty, type, question, keywords, idealPoints, followUp] = r;
  const kw = keywords.split(',').map((s) => s.trim()).filter(Boolean);
  const q = {
    id: `q${i + 1}`,
    topic, roles, role: roles[0], difficulty, type, question,
    hint: `Think about: ${kw.slice(0, 3).join(', ')}. Structure your answer with a definition, an example, and a tradeoff.`,
    keywords: kw,
    idealPoints: idealPoints.split(';').map((s) => s.trim()).filter(Boolean),
    followUp,
  };
  q.rubric = buildRubric(q);
  return q;
});

function publicQuestion(q) {
  return { id: q.id, topic: q.topic, role: q.role, roles: q.roles, difficulty: q.difficulty, type: q.type, question: q.question, hint: q.hint };
}

module.exports = { questions, publicQuestion, buildRubric, TOPIC_RUBRIC };
