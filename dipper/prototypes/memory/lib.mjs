// Starts Dipper's web server as a host does, and makes requests of it as Acme's people.
import { spawn, execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { inspect } from "./inspector.mjs";

export const ROOT = resolve(import.meta.dirname, "../..");
export const OUT = process.env.MEMORY_OUT ?? join(ROOT, "memory-out");
export const DATA = join(homedir(), ".dipper/acme");
export const REPO = join(DATA, "repo");
export const ORIGIN = "http://127.0.0.1:5173";
mkdirSync(OUT, { recursive: true });
const PID = join(OUT, "web.pid");
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
export const log = (...words) => console.log(new Date().toISOString().slice(11, 19), ...words);

const write = (file, line) => appendFileSync(join(OUT, file), `${JSON.stringify(line)}\n`);

// ---- People and the scripted AI model, in Acme's throwaway repo.
export const PEOPLE = Array.from({ length: 60 }, (_, i) => {
  const role = i % 10 < 6 ? "viewer" : i % 10 < 9 ? "editor" : "developer";
  return { email: `user${String(i).padStart(2, "0")}@acme.com`, role };
});

export function prepareRepo() {
  const access = join(REPO, "access.yaml");
  const text = readFileSync(access, "utf8");
  if (text.includes("user00@acme.com")) return;
  const lines = PEOPLE.map(({ email, role }, i) =>
    `  - { email: ${email}, role: ${role}, groups: [${["marketing", "finance", "finance, marketing"][i % 3]}]${role === "developer" ? ", scopes: [pii, warehouse]" : ""} }`);
  writeFileSync(access, text.replace(/^people:\n/m, `people:\n${lines.join("\n")}\n`));
  appendFileSync(join(REPO, "dipper.config.yaml"), `
models: { primary: mine/large, fast: mine/large }
ai_providers:
  mine:
    api: openai-completions
    base_url: http://127.0.0.1:9797/v1
    keyless: true
    models: [{ id: large, context_window: 200000, max_output: 8000, price: { input: 0, output: 0 } }]
`);
  execFileSync("git", ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com", "commit", "-qam", "Add people and a scripted model"], { cwd: REPO });
}

// ---- The server.
let child;
let stopping = false;
export let probe;
const secret = randomBytes(24).toString("hex");

export async function startWeb({ readWorkers = 0, env = {}, nodeArgs = [], inspector = true } = {}) {
  stopping = false;
  const logFile = openSync(join(OUT, "web.log"), "a");
  child = spawn(
    join(ROOT, "stack/client.sh"),
    [join(ROOT, "stack/web-server.sh"), "node", ...(inspector ? ["--inspect=127.0.0.1:9229"] : []), ...nodeArgs,
      "packages/server/src/main.ts", "--fixed-port"],
    {
      cwd: ROOT,
      stdio: ["ignore", logFile, logFile],
      env: {
        PATH: process.env.PATH, HOME: process.env.HOME, USER: process.env.USER ?? "", LANG: "C.UTF-8",
        PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), ".cache/ms-playwright"),
        DIPPER_WEB_URL: ORIGIN,
        // Sign-in is on, as on a host, so Better Auth is loaded. Nobody gets an email: the picker chooses people.
        DIPPER_AUTH_SECRET: secret, DIPPER_POSTMARK_TOKEN: "unused", DIPPER_EMAIL_FROM: "dipper@acme.com",
        DIPPER_SANDBOX_RUNTIME: "runsc",
        DIPPER_AI_PRIVATE_HOSTS: "127.0.0.1",
        ...(readWorkers > 0 ? { DIPPER_READ_WORKERS: String(readWorkers) } : {}),
        ...env,
      },
    },
  );
  writeFileSync(PID, String(child.pid));
  const mine = child;
  mine.once("exit", (code, signal) => {
    if (Number(readFileSync(PID, "utf8")) !== mine.pid) return;
    if (!stopping) log("THE WEB SERVER DIED", code, signal);
  });
  const began = Date.now();
  while (Date.now() - began < 120_000) {
    if (child.exitCode !== null) throw new Error("The web server stopped. See web.log.");
    try {
      if ((await fetch(`${ORIGIN}/healthz`)).ok) break;
    } catch {}
    await sleep(100);
  }
  const startMs = Date.now() - began;
  if (inspector) {
    probe = await inspect();
    if (readWorkers > 0) await probe.watchWorkers();
  }
  return startMs;
}

export async function stopWeb() {
  stopping = true;
  probe?.close();
  probe = undefined;
  const old = child;
  if (old.exitCode === null && old.signalCode === null) {
    const ended = new Promise((done) => old.once("exit", done));
    old.kill("SIGTERM");
    // The timer holds this server, not whichever one runs when it fires.
    const timer = setTimeout(() => old.kill("SIGKILL"), 15_000);
    await ended;
    clearTimeout(timer);
  }
  writeFileSync(PID, "0");
}

/** The largest pieces of the server's own memory, by what mapped them. */
function mappings() {
  try {
    const all = [];
    for (const block of readFileSync(`/proc/${child.pid}/smaps`, "utf8").split(/\n(?=[0-9a-f]+-[0-9a-f]+ )/)) {
      const [, from, to, perms, name = ""] = /^([0-9a-f]+)-([0-9a-f]+) (\S+) \S+ \S+ \S+ *(.*)/.exec(block) ?? [];
      const anon = Number(/^Anonymous:\s+(\d+)/m.exec(block)?.[1] ?? 0) / 1024;
      if (from !== undefined) all.push({ from, size: (parseInt(to, 16) - parseInt(from, 16)) / 1048576, perms, name, anon });
    }
    const by = {};
    for (const { from, size, perms, name, anon } of all) {
      const start = parseInt(from, 16);
      const kind = name === "[heap]" ? "glibc main" : name.startsWith("[anon") ? name : name !== "" ? "libraries' data"
        // A glibc arena starts on a 64 MB line, and the part in use comes first.
        : perms.startsWith("rw") && start % 67108864 === 0 && size <= 64 ? "glibc arenas"
        : size >= 256 ? "very large" : size <= 1 ? "up to 1 MB" : size <= 8 ? "1 to 8 MB" : "8 to 256 MB";
      by[kind] = Math.round((by[kind] ?? 0) + anon);
    }
    const top = all.toSorted((a, b) => b.anon - a.anon).slice(0, 12).map(({ from, size, perms, name, anon }) => `${from} ${perms} ${name} ${Math.round(size)}MB holds ${Math.round(anon)}`);
    return { by, top };
  } catch (error) {
    return { error: String(error) };
  }
}

const status = (name) => {
  try {
    return Number(new RegExp(`^${name}:\\s+(\\d+)`, "m").exec(readFileSync(`/proc/${child.pid}/status`, "utf8"))?.[1]) / 1024;
  } catch {
    return 0;
  }
};

// ---- Phases: named spans of time the summary cuts the samples by.
let current;
const latencies = [];
export async function phase(name, work, meta = {}) {
  current = name;
  const first = latencies.length;
  // Starts VmHWM, the kernel's own peak, over again.
  if (child !== undefined) try { writeFileSync(`/proc/${child.pid}/clear_refs`, "5"); } catch {}
  const before = status("VmRSS");
  const start = Date.now();
  let error;
  try {
    await work?.();
  } catch (problem) {
    error = String(problem?.message ?? problem).slice(0, 500);
    log(`${name} FAILED`, error);
  }
  const end = Date.now();
  const heap = await probe?.memory().catch(() => undefined);
  const times = latencies.slice(first);
  const maps = child === undefined ? undefined : mappings();
  const line = { name, start, end, rssBefore: before, rssAfter: status("VmRSS"), hwm: status("VmHWM"), heap, maps, error, ...meta, latency: tally(times) };
  write("phases.jsonl", line);
  log(name, `${((end - start) / 1000).toFixed(0)}s`, `rss ${before.toFixed(0)} -> ${line.rssAfter.toFixed(0)}, peak ${line.hwm.toFixed(0)} MB`, heap ? `heap ${heap.used}/${heap.total}` : "");
  return line;
}

const at = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
function tally(times) {
  const by = {};
  for (const { label, ms, ok, code } of times) {
    const row = (by[label] ??= { all: [], failed: {} });
    if (ok) row.all.push(ms);
    else row.failed[code] = (row.failed[code] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(by).map(([label, { all, failed }]) => {
    all.sort((a, b) => a - b);
    return [label, { n: all.length, p50: Math.round(at(all, 0.5) ?? 0), p95: Math.round(at(all, 0.95) ?? 0), max: Math.round(all.at(-1) ?? 0), ...(Object.keys(failed).length ? { failed } : {}) }];
  }));
}

export async function heapEvery(ms, stop) {
  while (!stop.aborted) {
    const [main, workers] = await Promise.all([
      probe?.memory().catch(() => undefined),
      probe?.workers().catch(() => []),
    ]);
    if (main) write("heap.jsonl", { t: Date.now(), phase: current, main, workers });
    await sleep(ms);
  }
}

// ---- Requests.
const seen = new Set();
export async function send(email, label, method, path, body, { timeout = 240_000, headers = {} } = {}) {
  const start = performance.now();
  const record = (ok, code) => latencies.push({ label, ms: performance.now() - start, ok, code });
  try {
    const response = await fetch(`${ORIGIN}${path}`, {
      method,
      headers: { cookie: `dipper_as=${encodeURIComponent(email)}`, origin: ORIGIN, ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
      ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
      signal: AbortSignal.timeout(timeout),
    });
    const type = response.headers.get("content-type") ?? "";
    if (!type.includes("json")) {
      let bytes = 0;
      for await (const chunk of response.body ?? []) bytes += chunk.length;
      record(response.ok, response.status);
      return { ok: response.ok, bytes, status: response.status };
    }
    const reply = await response.json();
    const ok = response.ok && reply.ok !== false;
    record(ok, reply.error?.code ?? response.status);
    if (!ok) {
      const key = `${label}: ${reply.error?.code} ${reply.error?.message ?? ""}`.slice(0, 600);
      if (!seen.has(key) && seen.size < 60) {
        seen.add(key);
        log("refused", key);
      }
    }
    return { ...reply, ok };
  } catch (error) {
    record(false, error?.name ?? "error");
    return { ok: false, error: { message: String(error) } };
  }
}
export const command = (email, name, input = {}, label = name) =>
  send(email, label, "POST", `/api/commands/${name}`, input);
export async function must(reply) {
  const got = await reply;
  if (!got.ok) throw new Error(got.error?.message ?? `status ${got.status}`);
  return got.result;
}

/** One chat message, sent and followed to the end of the reply, on the scripted model. */
export async function chat(email, run, label = "chat", conversation) {
  const start = performance.now();
  const id = conversation ?? (await must(send(email, "chat.create", "POST", "/api/chat/conversations", {}))).id;
  const text = run === undefined ? "How did orders do?" : `Please check this. [[${JSON.stringify(run)}]]`;
  await must(send(email, "chat.send", "POST", `/api/chat/conversations/${id}/messages`, { text, requestId: crypto.randomUUID() }));
  const stop = AbortSignal.timeout(150_000);
  const events = await fetch(`${ORIGIN}/api/chat/conversations/${id}/events`, {
    headers: { cookie: `dipper_as=${encodeURIComponent(email)}` }, signal: stop,
  });
  let text2 = "";
  const decoder = new TextDecoder();
  for await (const chunk of events.body) {
    text2 += decoder.decode(chunk, { stream: true });
    if (/"type":"idle"/.test(text2.slice(-20_000))) break;
  }
  latencies.push({ label, ms: performance.now() - start, ok: true });
  if (!seen.has(label)) {
    // Once for each kind, so a tool that was refused shows in the log.
    seen.add(label);
    const results = text2.split("\n").filter((line) => /tool|result|error/i.test(line));
    log("first", label, (results.at(-1) ?? text2.slice(-700)).slice(0, 700));
    write("chats.jsonl", { label, text: text2.slice(0, 40_000) });
    const kept = await fetch(`${ORIGIN}/api/chat/conversations/${id}`, { headers: { cookie: `dipper_as=${encodeURIComponent(email)}` } });
    const all = await kept.text();
    write("chats.jsonl", { label, conversation: all.slice(0, 40_000) });
    if (/"ok":false/.test(results.at(-1) ?? "")) log("tool failed", label, all.slice(-1800));
  }
  return { id, text: text2 };
}

/** Cube's heap, read inside its container through the inspector the workflow turns on, after a full collection if asked. */
export async function cubeHeap(collect = false) {
  const id = execFileSync("docker", ["ps", "-q", "--filter", "label=com.docker.compose.service=cube"], { encoding: "utf8" }).trim();
  const source = `${readFileSync(join(import.meta.dirname, "inspector.mjs"), "utf8")}
const cube = await inspect();
const heap = await cube.${collect ? "collect" : "memory"}();
// What Cube's in-memory query cache holds: entries, those past their time, and their text's size.
const store = await cube.evaluate(\`(() => {
  const { createRequire } = process.getBuiltinModule("module");
  const { LocalCacheDriver } = createRequire("/cube/node_modules/@cubejs-backend/query-orchestrator/package.json")("./dist/src/orchestrator/LocalCacheDriver.js");
  const all = Object.values(new LocalCacheDriver().store);
  let mb = 0; let rows = 0; let hours = 0;
  for (const { value, exp } of all) { try { mb += JSON.stringify(value)?.length ?? 0; } catch {} rows += value?.result?.length ?? 0; hours = Math.max(hours, (exp - Date.now()) / 3600000); }
  return JSON.stringify({ entries: all.length, expired: all.filter(({ exp }) => exp < Date.now()).length, mb: Math.round(mb / 1048576), rows, longestHours: Math.round(hours * 10) / 10 });
})()\`);
console.log("HEAP" + JSON.stringify({ ...heap, store: JSON.parse(store ?? "null") }));
process.exit(0);`;
  const said = execFileSync("docker", ["exec", "-i", "-e", "NODE_OPTIONS=", id, "node", "--input-type=module", "-"], { input: source, encoding: "utf8", timeout: 60_000 });
  return JSON.parse(/HEAP(.*)/.exec(said)[1]);
}

/** Writes a snapshot of Cube's heap, taken inside its container, to a file here. */
export async function cubeSnapshot(path) {
  const id = execFileSync("docker", ["ps", "-q", "--filter", "label=com.docker.compose.service=cube"], { encoding: "utf8" }).trim();
  const source = `${readFileSync(join(import.meta.dirname, "inspector.mjs"), "utf8")}
const cube = await inspect();
await cube.collect();
await cube.snapshot("/tmp/cube.heapsnapshot");
process.exit(0);`;
  execFileSync("docker", ["exec", "-i", "-e", "NODE_OPTIONS=", id, "node", "--input-type=module", "-"], { input: source, encoding: "utf8", timeout: 300_000 });
  execFileSync("docker", ["cp", `${id}:/tmp/cube.heapsnapshot`, path]);
}
