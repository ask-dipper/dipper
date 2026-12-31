// Cuts the samples by phase and writes a table and summary.json: node summary.mjs [folder]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2] ?? process.env.MEMORY_OUT;
const lines = (file) =>
  existsSync(join(dir, file)) ? readFileSync(join(dir, file), "utf8").split("\n").filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } }) : [];
const samples = lines("samples.jsonl");
const heaps = lines("heap.jsonl");
const mid = (list, q = 0.5) => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * q))] : 0; };
const need = ({ anon, shmem }) => anon + shmem;

function parts({ proc, cg }) {
  const out = {};
  for (const [name, row] of Object.entries(proc)) out[name] = { need: need(row), file: row.file, n: row.n, rss: row.rss };
  for (const [name, row] of Object.entries(cg)) out[`c:${name}`] = { need: row.need, file: row.cache, n: row.n };
  const app = Object.entries(out).filter(([name]) => !name.startsWith("host:"));
  out.TOTAL = { need: app.reduce((sum, [, row]) => sum + row.need, 0), file: app.reduce((sum, [, row]) => sum + row.file, 0) };
  return out;
}

const phases = lines("phases.jsonl").map((phase) => {
  const within = samples.filter(({ t }) => t >= phase.start && t <= phase.end + 500);
  const cut = within.map(parts);
  const names = new Set(cut.flatMap((each) => Object.keys(each)));
  const by = {};
  for (const name of names) {
    const wants = cut.map((each) => each[name]?.need ?? 0);
    by[name] = { typical: Math.round(mid(wants)), p95: Math.round(mid(wants, 0.95)), max: Math.round(Math.max(...wants)), file: Math.round(mid(cut.map((each) => each[name]?.file ?? 0))), most: Math.max(...cut.map((each) => each[name]?.n ?? 0)) };
  }
  const h = heaps.filter(({ t }) => t >= phase.start && t <= phase.end);
  const top = (key) => Math.round(Math.max(0, ...h.map(({ main }) => main[key])));
  const heap = h.length === 0 ? undefined : { used: Math.round(mid(h.map(({ main }) => main.used))), usedMax: top("used"), totalMax: top("total"), externalMax: top("external"), buffersMax: top("buffers"), workersUsedMax: Math.round(Math.max(0, ...h.map(({ workers = [] }) => workers.reduce((s, w) => s + w.used, 0)))), workersTotalMax: Math.round(Math.max(0, ...h.map(({ workers = [] }) => workers.reduce((s, w) => s + w.total, 0)))) };
  const available = within.map(({ host }) => host.available);
  return { ...phase, samples: within.length, by, heapSeen: heap, minAvailable: Math.round(Math.min(...available)) };
});
writeFileSync(join(dir, "summary.json"), JSON.stringify({ phases }));
const cell = (row) => (row === undefined ? "" : `${row.typical}/${row.max}`);
const cols = [...new Set(phases.flatMap(({ by }) => Object.keys(by)))].filter((name) => !name.startsWith("host:")).sort();
console.log("Memory that can't be dropped, MB: median/max of one sample a second.\n");
console.log(`| phase | s | hwm | heap | ${cols.join(" | ")} |`);
console.log(`|${"---|".repeat(cols.length + 4)}`);
for (const p of phases) console.log(`| ${p.name}${p.error ? " (FAILED)" : ""} | ${Math.round((p.end - p.start) / 1000)} | ${Math.round(p.rssBefore)}>${Math.round(p.hwm)}>${Math.round(p.rssAfter)} | ${p.heap ? `${p.heap.used}/${p.heap.total} ext ${p.heap.external}` : ""} | ${cols.map((c) => cell(p.by[c])).join(" | ")} |`);
console.log("\nFile pages (median), MB");
for (const p of phases.slice(0, 2)) console.log(p.name, Object.entries(p.by).map(([k, v]) => `${k}=${v.file}`).join(" "));
console.log("\nHost daemons, MB");
for (const p of phases.slice(0, 4)) console.log(p.name, Object.entries(p.by).filter(([k]) => k.startsWith("host:")).map(([k, v]) => `${k}=${v.typical}/${v.max}`).join(" "));
console.log("\nThe web server's own memory at the end of each phase, by mapping, MB");
for (const p of phases) if (p.maps?.by) console.log(`maps ${p.name} | ${Object.entries(p.maps.by).sort((a, b) => b[1] - a[1]).filter(([, v]) => v >= 5).map(([k, v]) => `${k}=${v}`).join(", ")}`);
console.log("\nLatency, ms");
for (const p of phases) for (const [label, l] of Object.entries(p.latency ?? {})) if (l.n > 0 || l.failed) console.log(`${p.name} | ${label} | n ${l.n} p50 ${l.p50} p95 ${l.p95} max ${l.max} ${l.failed ? JSON.stringify(l.failed) : ""}`);
