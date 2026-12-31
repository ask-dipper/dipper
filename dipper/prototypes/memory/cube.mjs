// How Cube's memory grows with the model's size and with drafts:
//   node cube.mjs   (after `pnpm stack`; leaves Acme's model as it found it)
import { createHmac } from "node:crypto";
import { execFileSync } from "node:child_process";
import { appendFileSync, cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { DATA, OUT, REPO, cubeHeap, cubeSnapshot, log, sleep } from "./lib.mjs";

const API = "http://127.0.0.1:4000/cubejs-api/v1";
const MODEL = join(REPO, "model");
const DRAFTS = join(DATA, "cube-drafts");
const KEPT = join(tmpdir(), "model-kept");
const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
let every = 1;
function token(claims) {
  const now = Math.floor(Date.now() / 1000 / every) * every;
  const body = `${part({ alg: "HS256", typ: "JWT" })}.${part({ groups: ["everyone"], ...claims, iat: now, exp: now + 7200 })}`;
  return `${body}.${createHmac("sha256", "local-dev-only").update(body).digest("base64url")}`;
}
async function ask(path, claims = {}) {
  const start = performance.now();
  for (let i = 0; i < 600; i += 1) {
    const reply = await (await fetch(`${API}${path}`, { headers: { authorization: token(claims) } })).json();
    if (reply.error === "Continue wait") continue;
    if (reply.error) throw new Error(String(reply.error).slice(0, 500));
    return Math.round(performance.now() - start);
  }
  throw new Error("Cube never answered.");
}
const load = (query, claims) => ask(`/load?query=${encodeURIComponent(JSON.stringify(query))}`, claims);

const id = execFileSync("docker", ["ps", "-q", "--no-trunc", "--filter", "label=com.docker.compose.service=cube"], { encoding: "utf8" }).trim();
const find = execFileSync("find", ["/sys/fs/cgroup", "-maxdepth", "4", "-type", "d", "-name", `*${id}*`], { encoding: "utf8" }).split("\n")[0];
function need() {
  const stat = readFileSync(join(find, "memory.stat"), "utf8");
  const of = (name) => Number(new RegExp(`^${name} (\\d+)`, "m").exec(stat)[1]) / 1048576;
  return Math.round(of("anon") + of("shmem") + of("kernel") - of("slab_reclaimable"));
}
let most = 0;
setInterval(() => { try { most = Math.max(most, need()); } catch {} }, 200);

async function restart() {
  execFileSync("docker", ["restart", id]);
  for (let i = 0; i < 240; i += 1) {
    try { await ask("/meta"); return; } catch { await sleep(1000); }
  }
  throw new Error("Cube didn't come back.");
}

// The geography lookups are most of the model's text, and a larger model still has one set of them.
// orders.yml holds a 1 MB lookup of its own.
const own = (file) => !file.startsWith("geo") && file !== "orders.yml";
const names = readdirSync(join(MODEL, "cubes")).filter(own).map((file) => basename(file, ".yml"));
function grow(times) {
  const files = readdirSync(join(KEPT, "cubes")).filter(own);
  for (let k = 1; k < times; k += 1) {
    for (const file of files) {
      let text = readFileSync(join(KEPT, "cubes", file), "utf8");
      const any = names.join("|");
      text = text.replaceAll(new RegExp(`\\{(${any})([.}])`, "g"), `{$1_${k}$2`).replaceAll(new RegExp(`^(\\s*- name: )(${any})$`, "gm"), `$1$2_${k}`);
      writeFileSync(join(MODEL, "cubes", `${basename(file, ".yml")}_${k}.yml`), text);
    }
  }
  return readdirSync(join(MODEL, "cubes")).reduce((sum, file) => sum + statSync(join(MODEL, "cubes", file)).size, 0) / 1024;
}
function reset() {
  rmSync(join(MODEL, "cubes"), { recursive: true, force: true });
  cpSync(join(KEPT, "cubes"), join(MODEL, "cubes"), { recursive: true });
  for (const each of readdirSync(DRAFTS)) if (each.startsWith("mem-")) rmSync(join(DRAFTS, each), { recursive: true });
}
const record = async (line) => {
  most = 0;
  await sleep(3000);
  const settled = need();
  const heap = await cubeHeap(true).catch((error) => { log("cube heap", error.message); });
  await sleep(1500);
  const row = { ...line, settled, afterGc: need(), heap };
  appendFileSync(join(OUT, "cube.jsonl"), `${JSON.stringify(row)}\n`);
  log(JSON.stringify(row));
};

mkdirSync(DRAFTS, { recursive: true });
cpSync(MODEL, KEPT, { recursive: true });
if (process.argv.includes("--leaks")) {
  // One kind of request at a time, over and over. After a full collection, what each leaves is a leak.
  await restart();
  const small = { measures: ["orders.count"], dimensions: ["orders.sales_channel"] };
  const large = { measures: ["orders.count"], dimensions: ["orders.shipping_city"], timeDimensions: [{ dimension: "orders.ordered_at", granularity: "week" }], limit: 5000 };
  const kinds = {
    "one small query": () => load(small),
    "one query of 5,000 rows": () => load(large),
    "one query, compared periods": () => load({ measures: ["orders.count"], timeDimensions: [{ dimension: "orders.ordered_at", granularity: "day", compareDateRange: [["2026-01-01", "2026-03-31"], ["2025-01-01", "2025-03-31"]] }] }),
    meta: () => ask("/meta"),
    "meta, extended": () => ask("/meta?extended=true"),
    sql: () => ask(`/sql?query=${encodeURIComponent(JSON.stringify(small))}`),
    "location inside the query": () => load(small, { inlineLocation: true }),
  };
  for (const [step, work] of Object.entries(kinds)) {
    for (let i = 0; i < 20; i += 1) await work().catch((error) => { if (i === 0) log(step, error.message); });
    await record({ step: `leaks: ${step}`, asked: 0 });
    for (let i = 0; i < 100; i += 1) await Promise.all(Array.from({ length: 5 }, () => work().catch(() => {})));
    await record({ step: `leaks: ${step}`, asked: 500 });
  }
  // The same again, with a token whose times change once an hour in place of once a second.
  every = 3600;
  for (const step of ["one small query", "location inside the query"]) {
    for (let i = 0; i < 20; i += 1) await kinds[step]();
    await record({ step: `leaks, steady token: ${step}`, asked: 0 });
    for (let i = 0; i < 100; i += 1) await Promise.all(Array.from({ length: 5 }, () => kinds[step]()));
    await record({ step: `leaks, steady token: ${step}`, asked: 500 });
  }
  process.exit(0);
}
const QUERIES = [["orders.count"], ["sales.net_revenue"], ["visits.sessions"]];
try {
  // Different questions, each asked once, as people changing dates and filters do.
  most = 0;
  await restart();
  await record({ step: "distinct queries", queries: 0, peak: most });
  for (let n = 1; n <= 400; n += 1) {
    if (n === 1) most = 0;
    const day = new Date(Date.UTC(2026, 5, 1 + (n % 180))).toISOString().slice(0, 10);
    await load({ measures: ["orders.count", "orders.order_value"], dimensions: ["orders.shipping_city", "orders.sales_channel"], timeDimensions: [{ dimension: "orders.ordered_at", granularity: "day", dateRange: ["2026-01-01", day] }], limit: 3000 + n });
    if ([50, 100, 200, 300, 400].includes(n)) await record({ step: "distinct queries", queries: n, peak: most });
  }
  await sleep(11 * 60_000);
  await record({ step: "distinct queries, 11 min later", queries: 400, peak: most });
  if (process.argv.includes("--queries-only")) process.exit(0);
  for (const times of [1, 4, 12]) {
    reset();
    const kb = Math.round(grow(times));
    most = 0;
    await restart();
    const cubes = readdirSync(join(MODEL, "cubes")).length;
    await record({ step: "model", times, cubes, kb, peak: most });
    most = 0;
    const ms = [];
    for (const measures of QUERIES) ms.push(await load({ measures }));
    await record({ step: "model, 3 queries", times, cubes, kb, peak: most, ms });
    // Each draft changes one file, as a metric draft does, and Cube compiles the whole model for it.
    const drafts = 14;
    const source = readFileSync(join(KEPT, "cubes/orders.yml"), "utf8");
    for (let n = 1; n <= drafts; n += 1) {
      const draft = `mem-draft-${String(n).padStart(4, "0")}`;
      mkdirSync(join(DRAFTS, draft, "cubes"), { recursive: true });
      writeFileSync(join(DRAFTS, draft, "cubes/orders.yml"), source.replace("title: Orders", `title: Orders ${n}`));
      most = 0;
      const took = await load({ measures: ["orders.count"] }, { draft });
      if ([1, 2, 4, 6, 8, 10, 14].includes(n)) await record({ step: "drafts", times, cubes, kb, drafts: n, peak: most, ms: [took] });
    }
    // Edits to the live model: each one compiles again.
    for (let n = 1; n <= 6; n += 1) {
      writeFileSync(join(MODEL, "cubes/orders.yml"), `${source}\n# ${n}\n`);
      most = 0;
      const took = await load({ measures: ["orders.count"] });
      if (n === 1 || n === 6) await record({ step: "live edits", times, cubes, kb, edits: n, peak: most, ms: [took] });
    }
  }
} finally {
  reset();
}
process.exit(0);
