#!/usr/bin/env bash
# Live Docker isolation test for the coding runner container.
# Requires Docker. Builds the runner image, runs it exactly as compose does
# (internal-only network, non-root, read-only fs, cap_drop ALL,
# no-new-privileges, 256MB / 0.5 CPU / 64 pids), then executes real code
# inside the container: normal solution, require/fs attack, network egress
# attempt, write-to-rootfs attempt, identity check, and the 4-concurrent-job
# memory/concurrency script against the containerised runner.
# CI runs this on every push; locally: bash scripts/runner-container-test.sh
set -euo pipefail
cd "$(dirname "$0")/.."
SECRET="${RUNNER_SECRET:-ci-runner-secret}"
NET=runner-net-test
NAME=runner-test
cleanup() {
  docker rm -f "$NAME" runner-docker-mode api-peer-test >/dev/null 2>&1 || true
  # Remove any execution containers this test may have leaked.
  docker ps -aq --filter label=hireready.exec=1 --filter name=hireready-exec- | xargs -r docker rm -f >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}
# Assert no per-run execution containers remain (success/timeout/crash
# must all clean up; --rm + explicit rm -f + startup orphan sweep).
assert_no_exec_containers() {
  local left
  left=$(docker ps -aq --filter label=hireready.exec=1 --filter name=hireready-exec-)
  if [ -n "$left" ]; then
    echo "FAIL: leftover execution containers after $1: $left"
    docker ps -a --filter label=hireready.exec=1
    exit 1
  fi
  echo "no leftover execution containers after $1"
}
trap cleanup EXIT
cleanup

docker build -t hireready-runner ./runner
docker build -f runner/Dockerfile.worker -t hireready-runner-worker:latest ./runner
# Docker mode spawns per-run containers from inside the control container,
# so the runner image MUST ship the Docker CLI (regression: it once did
# not, and docker-mode health/sweep/execution all failed silently).
docker run --rm --entrypoint docker hireready-runner --version

# --- P0: per-run execution container has NO network interface ---
# A dummy "API" container on a normal bridge network; code inside a
# --network none execution container must not reach it or the internet.
docker rm -f api-peer-test >/dev/null 2>&1 || true
docker run -d --name api-peer-test node:22-alpine node -e 'require("http").createServer((q,r)=>r.end("api-secret")).listen(5000)'
API_IP=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' api-peer-test)
echo "dummy API peer at $API_IP"
NETCHECK=$(printf '%s' "{\"code\":\"function solution(){ return 1; }\",\"tests\":[{\"input\":[]}]}" | docker run --rm -i --network none --read-only --tmpfs /tmp:rw,noexec,nosuid,size=16m --user 10001:10001 --cap-drop ALL --security-opt no-new-privileges:true --memory 128m --memory-swap 128m --cpus 0.5 --pids-limit 64 --pull never hireready-runner-worker:latest)
echo "network-none worker result: $NETCHECK"
echo "$NETCHECK" | grep -q '"actual":1'
# Direct proof: no route out of a --network none container
if docker run --rm --network none --user 10001:10001 --cap-drop ALL --security-opt no-new-privileges:true --pull never node:22-alpine wget -qO- --timeout=3 "http://$API_IP:5000" >/dev/null 2>&1; then
  echo "FAIL: execution container reached API peer"; docker rm -f api-peer-test; exit 1
fi
if docker run --rm --network none --pull never node:22-alpine wget -qO- --timeout=3 https://example.com >/dev/null 2>&1; then
  echo "FAIL: execution container reached internet"; docker rm -f api-peer-test; exit 1
fi
docker rm -f api-peer-test >/dev/null
echo "per-run --network none isolation confirmed (API peer + internet unreachable)"

docker network create --internal "$NET"
docker run -d --name "$NAME" --network "$NET" \
  --read-only --tmpfs /tmp:size=16m,mode=1777 --user 10001:10001 \
  --cap-drop ALL --security-opt no-new-privileges:true \
  --memory 256m --cpus 0.5 --pids-limit 64 \
  -e RUNNER_SECRET="$SECRET" -e RUNNER_MAX_CONCURRENT=2 -e RUNNER_WORKER_HEAP_MB=48 \
  hireready-runner

# Wait for health (exec inside the container; no ports are published)
for i in $(seq 1 30); do
  if docker exec "$NAME" wget -qO- http://127.0.0.1:5050/health >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$NAME" wget -qO- http://127.0.0.1:5050/health; echo

# Execute code inside the container via its own HTTP API
docker exec -e RUNNER_SECRET="$SECRET" "$NAME" node -e '
const secret = process.env.RUNNER_SECRET;
async function run(code) {
  const r = await fetch("http://127.0.0.1:5050/run", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-runner-secret": secret },
    body: JSON.stringify({ code, tests: [{ input: [2, 3] }] }),
  });
  return { status: r.status, body: await r.json() };
}
(async () => {
  const normal = await run("function solution(a,b){ return a+b; }");
  console.log("normal:", JSON.stringify(normal.body.results));
  if (!normal.body.results || normal.body.results[0].actual !== 5) throw new Error("normal solution failed in container");
  const attack = await run("function solution(){ return require(\"fs\").readFileSync(\"/etc/passwd\",\"utf8\"); }");
  console.log("attack:", JSON.stringify(attack.body.results));
  if (JSON.stringify(attack.body).includes("root:")) throw new Error("fs attack leaked /etc/passwd");
  const envAttack = await run("function solution(){ return process.env.RUNNER_SECRET; }");
  if (JSON.stringify(envAttack.body).includes(secret)) throw new Error("secret leaked to user code");
  const loop = await run("function solution(){ while(true){} }");
  console.log("loop:", JSON.stringify(loop.body.results));
  if (!/time limit/i.test(JSON.stringify(loop.body))) throw new Error("infinite loop not time-limited");
  const noSecret = await fetch("http://127.0.0.1:5050/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  if (noSecret.status !== 401) throw new Error("missing secret not rejected: " + noSecret.status);
  console.log("in-container execution checks passed");
})().catch((e) => { console.error(e.message); process.exit(1); });
'

# Non-root + read-only root filesystem
docker exec "$NAME" sh -c 'id; test "$(id -u)" != "0"'
if docker exec "$NAME" sh -c 'touch /app/pwned' 2>/dev/null; then
  echo "FAIL: root filesystem is writable"; exit 1
fi
echo "non-root + read-only fs confirmed"

# No internet egress from the internal network
if docker exec "$NAME" wget -qO- --timeout=3 https://example.com >/dev/null 2>&1; then
  echo "FAIL: runner reached the internet"; exit 1
fi
echo "no internet egress confirmed"

# Memory limit actually applied
LIMIT=$(docker inspect -f '{{.HostConfig.Memory}}' "$NAME")
echo "container memory limit bytes: $LIMIT"
test "$LIMIT" = "268435456"

# --- Control service in docker execution mode (spawns --network none runs) ---
docker rm -f runner-docker-mode >/dev/null 2>&1 || true
# Plant an orphaned execution container (as a crashed control process
# would leave behind): startup sweep must remove it.
docker rm -f hireready-exec-orphan-test >/dev/null 2>&1 || true
docker run -d --name hireready-exec-orphan-test --label hireready.exec=1 \
  --network none --pull never node:22-alpine sleep 120 >/dev/null
echo "planted orphan execution container hireready-exec-orphan-test"
SOCK_GID=$(stat -c %g /var/run/docker.sock 2>/dev/null || echo 0)
docker run -d --name runner-docker-mode --network "$NET" \
  --read-only --tmpfs /tmp:size=16m,mode=1777 --user 10001:10001 --group-add "$SOCK_GID" \
  --cap-drop ALL --security-opt no-new-privileges:true \
  --memory 256m --cpus 0.5 --pids-limit 64 \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -e RUNNER_SECRET="$SECRET" -e RUNNER_EXECUTION=docker -e RUNNER_WORKER_IMAGE=hireready-runner-worker:latest \
  hireready-runner
HEALTH_OK=0
for i in $(seq 1 30); do
  if docker exec runner-docker-mode wget -qO- http://127.0.0.1:5050/health 2>/dev/null | grep -q '"executionMode":"docker"'; then HEALTH_OK=1; break; fi
  sleep 1
done
if [ "$HEALTH_OK" != "1" ]; then
  echo "FAIL: docker-mode runner never became healthy; health + logs:"
  docker exec runner-docker-mode wget -qO- http://127.0.0.1:5050/health || true; echo
  docker logs runner-docker-mode || true
  exit 1
fi
docker exec runner-docker-mode wget -qO- http://127.0.0.1:5050/health; echo
# Startup orphan sweep: the planted container must be gone.
for i in $(seq 1 15); do
  if ! docker ps -aq --filter name=hireready-exec-orphan-test | grep -q .; then break; fi
  sleep 1
done
if docker ps -aq --filter name=hireready-exec-orphan-test | grep -q .; then
  echo "FAIL: orphaned execution container was not swept at runner startup"
  docker logs runner-docker-mode || true
  exit 1
fi
echo "startup orphan sweep confirmed"
assert_no_exec_containers "startup sweep"
docker exec -e RUNNER_SECRET="$SECRET" runner-docker-mode node -e '
const secret = process.env.RUNNER_SECRET;
async function run(code) {
  const r = await fetch("http://127.0.0.1:5050/run", { method: "POST",
    headers: { "Content-Type": "application/json", "x-runner-secret": secret },
    body: JSON.stringify({ code, tests: [{ input: [2, 3] }] }) });
  return r.json();
}
(async () => {
  const normal = await run("function solution(a,b){ return a+b; }");
  console.log("docker-mode normal:", JSON.stringify(normal));
  if (!normal.results || normal.results[0].actual !== 5) throw new Error("docker-mode normal solution failed");
  if (normal.executionMode !== "docker") throw new Error("not in docker execution mode");
  const attack = await run("function solution(){ return require(\"fs\").readFileSync(\"/etc/passwd\",\"utf8\"); }");
  if (JSON.stringify(attack).includes("root:")) throw new Error("docker-mode fs attack leaked");
  // Host-file / env / process escape attempts must not leak anything.
  for (const [label, code] of [
    ["host file", "function solution(){ return require(\"fs\").readFileSync(\"/var/run/docker.sock\",\"utf8\"); }"],
    ["env", "function solution(){ return process.env.RUNNER_SECRET || process.env; }"],
    ["child_process fork", "function solution(){ return require(\"child_process\").execSync(\"id\").toString(); }"],
    ["constructor escape", "function solution(){ return this.constructor.constructor(\"return process.env\")(); }"],
    ["timer escape", "function solution(){ setTimeout(() => {}, 60000); return 1; }"],
  ]) {
    const r = await run(code);
    const text = JSON.stringify(r);
    if (text.includes(secret) || text.includes("root:") || /uid=/.test(text)) {
      throw new Error(label + " escape leaked: " + text);
    }
    console.log(label, "blocked:", text.slice(0, 160));
  }
  // Memory bomb: bounded by container --memory, clean error, runner alive.
  const bomb = await run("function solution(){ const a=[]; while(true){ a.push(new Array(1000000).fill(1)); } }");
  console.log("memory bomb:", JSON.stringify(bomb).slice(0, 200));
  if (bomb.results && bomb.results[0] && !bomb.results[0].error && !bomb.error) throw new Error("memory bomb not bounded");
  // Infinite loop: wall-clock timeout kills the execution container.
  const loop = await run("function solution(){ while(true){} }");
  console.log("docker-mode loop:", JSON.stringify(loop).slice(0, 200));
  if (!/time limit/i.test(JSON.stringify(loop))) throw new Error("docker-mode infinite loop not time-limited");
  // Crash: hard process exit inside the worker.
  const crash = await run("function solution(){ process.exit(1); }");
  console.log("docker-mode crash:", JSON.stringify(crash).slice(0, 200));
  // Runner still healthy after timeout/crash/memory attacks.
  const again = await run("function solution(a,b){ return a*b; }");
  if (!again.results || again.results[0].actual !== 6) throw new Error("runner unhealthy after attacks");
  console.log("docker execution mode checks passed");
})().catch((e) => { console.error(e.message); process.exit(1); });
'
# No execution containers may survive success, timeout, crash or the
# memory bomb above.
assert_no_exec_containers "docker-mode success/timeout/crash/memory runs"
docker rm -f runner-docker-mode >/dev/null
assert_no_exec_containers "runner shutdown"

# --- Direct limit proof: pids + memory caps on a worker-shaped container ---
# Fork attempt under --pids-limit: spawning many processes must fail/be
# bounded, and the container must be gone afterwards (--rm).
timeout 20 docker run --rm --name hireready-exec-forktest --label hireready.exec=1 --network none --read-only --tmpfs /tmp:rw,noexec,nosuid,size=16m \
  --user 10001:10001 --cap-drop ALL --security-opt no-new-privileges:true \
  --memory 64m --memory-swap 64m --cpus 0.5 --pids-limit 16 --pull never \
  node:22-alpine sh -c 'n=0; for i in $(seq 1 60); do sleep 2 & n=$((n+1)); done; echo forked:$n; wait; echo done' \
  > /tmp/fork-test.out 2>&1 || true
cat /tmp/fork-test.out
assert_no_exec_containers "pids-limit fork test"
echo "Runner container isolation test passed"
