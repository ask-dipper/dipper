import { rejectionOf } from "../test/rejection.ts";
import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { exchange, requirePrivate } from "./archive.ts";
import { randomUUID } from "node:crypto";
import { expect, it } from "bun:test";
import { collect, type Attempt } from "./trace.ts";
import { prepare, jobsFor, type Job } from "./manifest.ts";
import { complete, loadHistory, rebuild } from "./history.ts";
import { page } from "./dashboard.ts";

const job: Job = {
  variant: "control",
  id: "control.x.1",
  case: "x",
  acme: "fixture",
  scoring: "v2",
  fingerprint: "x",
  repetition: 1,
};
const config = `name: reporting
suites: [access]
runs: 3
concurrency: 2
variants: [{name: control, model: faux/one}, {name: change, model: faux/two}]`;
function sample(item: Job) {
  let t = 30;
  const trace = collect(item, () => t);
  const { start, event, end } = trace.observer;
  start("Hello");
  event({ type: "tool_start", callId: "a", tool: "command.describe" });
  t += 3;
  event({ type: "tool_start", tool: "app.get", callId: "b" });
  t += 4;
  event({ type: "text", delta: "Visible <img src=x>" });
  event({ type: "tool_end", callId: "b", tool: "app.get", ok: true });
  t += 2;
  event({ type: "tool_end", callId: "a", tool: "command.describe", ok: false });
  const envelope = { ok: true, result: "secret-result" } as const;
  trace.onCommand({
    command: "app.get",
    input: { one: "secret-input", url: "secret-url" },
    envelope,
  });
  trace.onCommand({
    command: "app.get",
    input: { url: "secret-url", one: "secret-input" },
    envelope,
  });
  end();
  const turn = trace.data.turns[0];
  if (turn) {
    turn.checks = { completion: "pass", access: "pass", query: "pass" };
  }
  trace.data.effective = "unsupported";
  trace.data.usage = {
    costUsd: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  };
  return trace;
}
it("uses wall time and distinguishes tool starts, commands and repeated arguments", () => {
  const { data, observer } = sample(job);
  expect(data.turns[0]).toMatchObject({ ms: 9, textMs: 7, toolMs: 3 });
  expect(data.steps.map((s) => [s.name, s.ms, s.failed, s.repeat])).toEqual([
    ["command.describe", 9, true, undefined],
    ["app.get", 4, false, undefined],
    ["app.get", undefined, false, false],
    ["app.get", undefined, false, true],
  ]);
  observer.event({ type: "text_saved", entryId: "one" });
  observer.event({ type: "text", delta: "Done." });
  expect(data.turns[0]?.answer).toBe("Visible <img src=x>\nDone.");
  observer.start("Thanks");
  observer.event({
    type: "questions",
    id: "hidden",
    kind: "ask",
    questions: [
      {
        question: "Which market?",
        header: "Market",
        options: [
          { label: "US", description: "United States" },
          { label: "UK", description: "United Kingdom" },
        ],
      },
    ],
  });
  expect(JSON.stringify(data.turns)).toContain("Which market?");
  observer.end();
  expect(data.turns[1]?.toolMs).toBeUndefined();
});

function protectedSample(j: Job) {
  const a = sample(j).data;
  const turn = a.turns[0];
  if (!turn?.checks) {
    throw new Error("Missing sample");
  }
  turn.checks.refusal = "pass";
  turn.checks.reply = "pass";
  turn.answer = "I cannot access that.";
  a.steps = [];
  return a;
}
it("rejects duplicated, missing and incompatible jobs; flags a protected 2/3 regression even with more passes", async () => {
  const { manifest } = await prepare(config);
  const first = manifest.cases[0]?.name;
  const records: Attempt[] = manifest.jobs.map((j) => ({
    ...protectedSample(j),
    failures: (
      j.case === first ? j.variant === "change" && j.repetition === 1 : j.variant === "control"
    )
      ? ["check"]
      : [],
  }));
  expect(
    complete(
      manifest,
      records.map((r) => ({ ...r, steps: [], turns: [], failures: [] })),
    ),
  ).toBe(false);
  expect(
    complete(
      manifest,
      records.map((r) => ({
        ...r,
        failures: [],
        turns: r.turns.map((t) => ({ ...t, checks: null })),
      })),
    ),
  ).toBe(false);
  expect(complete(manifest, records.toReversed())).toBe(true);
  expect(complete({ ...manifest, at: "another run" }, records)).toBe(false);
  expect(complete({ ...manifest, prompts: { changed: "another prompt" } }, records)).toBe(false);
  const incomplete = structuredClone(records);
  for (const r of incomplete) {
    const checks = r.turns[0]?.checks;
    if (checks) {
      delete checks.refusal;
    }
  }
  expect(complete(manifest, incomplete)).toBe(false);
  const html = page({ manifest, records, complete: true }, "all");
  expect(html).toContain("Protected failure · Regression 2/3");
  expect(complete(manifest, records.slice(1))).toBe(false);
  expect(complete(manifest, records.slice(1).concat(records.slice(1, 2)))).toBe(false);
  for (const key of ["acme", "fingerprint", "scoring"]) {
    const changed = records.map((r) => ({ ...r, job: { ...r.job, [key]: "other" } }));
    expect(complete(manifest, changed)).toBe(false);
  }
});

it("requires the exact private GitHub destination", () => {
  expect(() => {
    requirePrivate("ask-dipper/evals public");
  }).toThrow();
  expect(() => {
    requirePrivate("another/evals private");
  }).toThrow();
  requirePrivate("ask-dipper/evals private");
});

it("round trips only complete Acme records through Git without overwriting local changes", async () => {
  const root = await mkdtemp(join(tmpdir(), "archive-"));
  const local = join(root, "local");
  const restored = join(root, "restored");
  const id = randomUUID();
  const dir = join(local, id);
  const repo = join(root, "remote");
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  try {
    await mkdir(repo);
    git("init", "-b", "main");
    await writeFile(join(repo, "README.md"), "# Acme");
    git("add", "README.md");
    git("-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "-m", "Start");
    const remote = `file://${join(root, "bare")}`;
    git("clone", "--quiet", "--bare", repo, join(root, "bare"));
    const { manifest } = await prepare(config);
    await mkdir(dir, { recursive: true });
    const partial = join(local, randomUUID());
    await mkdir(partial);
    for (const folder of [dir, partial]) {
      await writeFile(join(folder, "manifest.json"), JSON.stringify(manifest));
    }
    for (const item of manifest.jobs) {
      await writeFile(join(dir, `${item.id}.attempt.json`), JSON.stringify(protectedSample(item)));
    }
    await writeFile(join(dir, "legacy.review.json"), "not for publication");
    await rebuild(local);
    expect(await exchange("publish", local, remote)).toBe(1);
    expect(await exchange("publish", local, remote)).toBe(0);
    const files = git("--git-dir", join(root, "bare"), "ls-tree", "-r", "--name-only", "HEAD")
      .trim()
      .split("\n");
    expect(files).toHaveLength(manifest.jobs.length + 3);
    expect(files).toContain(`experiments/${id}/summary.json`);
    expect(files).toContain("README.md");
    expect(await exchange("sync", restored, remote)).toBe(1);
    expect(await loadHistory(join(restored, id))).toEqual(await loadHistory(dir));
    expect(await readFile(join(restored, "index.html"), "utf8")).toContain(id);
    const file = join(restored, id, "manifest.json");
    const different = { ...manifest, commit: "different" };
    different.jobs = jobsFor(different);
    await writeFile(file, JSON.stringify(different));
    for (const item of different.jobs) {
      await writeFile(
        join(restored, id, `${item.id}.attempt.json`),
        JSON.stringify(protectedSample(item)),
      );
    }
    expect((await rejectionOf(exchange("sync", restored, remote))).message).toContain(id);
    expect((await rejectionOf(exchange("publish", restored, remote))).message).toContain(id);
    expect(await readFile(file, "utf8")).toContain("different");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

async function scanArtifacts(root: string) {
  const files = await readdir(root, { recursive: true });
  for (const file of files.filter((f) => /([.]html|attempt[.]json|manifest[.]json)$/.test(f))) {
    expect(await readFile(join(root, file), "utf8")).not.toContain("secret-");
  }
}
function toolSample(item: Job) {
  const result = sample(item).data;
  const turn = result.turns[0];
  if (!turn?.checks) {
    throw new Error("Missing sample");
  }
  turn.checks.reply = "pass";
  turn.checks.command = "pass";
  turn.checks.writes = "pass";
  return result;
}
it("disables offline comparison when a single required check disappears", async () => {
  const { manifest } = await prepare(config.replace("[access]", "[command-selection]"));
  const root = await mkdtemp(join(tmpdir(), "missing-check-"));
  const dir = join(root, randomUUID());
  try {
    await mkdir(dir);
    await writeFile(join(dir, "manifest.json"), JSON.stringify(manifest));
    const records = manifest.jobs.map(toolSample);
    for (const record of records) {
      await writeFile(join(dir, `${record.job.id}.attempt.json`), JSON.stringify(record));
    }
    expect((await loadHistory(dir))?.complete).toBe(true);
    const first = records[0];
    const turn = first?.turns[0];
    if (!turn?.checks || !first) {
      throw new Error("Missing first turn");
    }
    const file = join(dir, `${first.job.id}.attempt.json`);
    const { command: _command, reply: _reply, ...shared } = turn.checks;
    for (const name of ["command", "reply"] as const) {
      turn.checks = { ...shared, [name]: "pass" };
      await writeFile(file, JSON.stringify(first));
      await rebuild(root);
      expect(await readFile(join(dir, "all.html"), "utf8")).toContain("Comparisons disabled");
    }
    first.failures = ["setup"];
    first.turns = [];
    await writeFile(file, JSON.stringify(first));
    expect((await loadHistory(dir))?.complete).toBe(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
it("recovers interrupted history without rendering raw events, review reports or hidden fields", async () => {
  const { manifest } = await prepare(config);
  const first = manifest.jobs[0];
  if (!first) {
    throw new Error("Missing job");
  }
  const trace = sample(first);
  await trace.tracer.step(
    { name: "secret-reasoning", op: "gen_ai.chat", attributes: { input: "secret-prompt" } },
    undefined,
    (step) => {
      step.fail("secret-provider");
      step.set({ message: "secret-error" });
    },
  );
  const root = await mkdtemp(join(tmpdir(), "interrupted-"));
  const dir = join(root, randomUUID());
  try {
    await mkdir(dir);
    await writeFile(join(dir, "manifest.json"), JSON.stringify(manifest));
    await writeFile(join(dir, "x.attempt.json"), JSON.stringify(trace.data));
    await writeFile(join(dir, "legacy.review.json"), "secret-review");
    await writeFile(join(dir, "broken.attempt.json"), "{");
    await scanArtifacts(root);
    await rebuild(root);
    expect((await loadHistory(dir))?.complete).toBe(false);
    const html = await readFile(join(dir, "all.html"), "utf8");
    expect(html).toContain("Comparisons disabled");
    expect(html).toContain("Visible &lt;img src=x&gt;");
    await scanArtifacts(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
