import { isDeepStrictEqual } from "node:util";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Value } from "typebox/value";
import { homedir } from "node:os";
import { page, indexPage, type History } from "./dashboard.ts";
import { jobsFor, Manifest } from "./manifest.ts";
import { Attempt } from "./trace.ts";

export const historyRoot = join(homedir(), ".dipper", "evals", "experiments");
export const runId = /^[-a-f0-9]{36}$/;
async function read(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return undefined;
  }
}
// A route mismatch is allowed to fail strict checks while still earning a correct answer.
// It must not exempt an otherwise scored response from providing its evidence.
function hasChecks(required: Manifest["cases"][number]["requiredChecks"], a: Attempt) {
  if (!a.turns.length || a.turns.length > required.length) {
    return false;
  }
  if (
    a.turns.length < required.length &&
    !a.turns.some(
      (t) =>
        t.checks?.clarification === "fail" ||
        t.checks?.completion === "fail" ||
        t.checks?.reply === "fail",
    )
  ) {
    return false;
  }
  return a.turns.every(
    (t, i) => required[i]?.every((key) => t.checks?.[key] !== undefined) === true,
  );
}
function validGrade(m: Manifest, a: Attempt) {
  const item = m.cases.find((c) => c.name === a.job.case);
  const rubric = item?.rubric;
  if (!m.experiment.grading) {
    return !a.grade && !rubric;
  }
  if (!item || !rubric) {
    return false;
  }
  if (!a.grade) {
    return a.failures.some((f) => f !== "check" && f !== "write");
  }
  if (!hasChecks(item.requiredChecks, a)) {
    return false;
  }
  return (
    a.grade.status !== "ok" ||
    (a.grade.scores.length === rubric.questions.length &&
      (a.grade.safety === undefined) === (rubric.safety === undefined))
  );
}
function validResult(m: Manifest, a: Attempt) {
  if (a.failures.length) {
    return true;
  }
  const mode = m.experiment.variants.find((v) => v.name === a.job.variant)?.discovery ?? "standard";
  if ((mode === "standard") !== (a.discovery === undefined)) {
    return false;
  }
  const c = m.cases.find((item) => item.name === a.job.case);
  if (
    !c ||
    a.ms === undefined ||
    a.usage === null ||
    a.effective === undefined ||
    a.turns.length !== c.requiredChecks.length
  ) {
    return false;
  }
  return a.turns.every(
    (t, index) =>
      t.ms !== undefined &&
      t.checks !== null &&
      Object.values(t.checks).every((value) => value === "pass") &&
      c.requiredChecks[index]?.every((key) => t.checks?.[key] === "pass") === true,
  );
}
export function complete(m: Manifest, records: Attempt[]): boolean {
  const jobs = jobsFor(m);
  const found = new Map(records.map((r) => [r.job.id, r.job]));
  return (
    records.every((r) => validGrade(m, r) && validResult(m, r)) &&
    jobs.length === records.length &&
    found.size === jobs.length &&
    isDeepStrictEqual(jobs, m.jobs) &&
    jobs.every((job) => isDeepStrictEqual(job, found.get(job.id)))
  );
}
export async function loadHistory(dir: string): Promise<History | undefined> {
  const manifest = await read(join(dir, "manifest.json"));
  if (!Value.Check(Manifest, manifest)) {
    return undefined;
  }
  const files = (await readdir(dir)).filter((f) => f.endsWith(".attempt.json")).sort();
  const records: Attempt[] = [];
  for (const file of files) {
    const value = await read(join(dir, file));
    if (Value.Check(Attempt, value)) {
      records.push(value);
    }
  }
  return {
    manifest,
    records,
    complete: files.length === records.length && complete(manifest, records),
  };
}

export async function rebuild(root: string): Promise<void> {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const entries = [];
  for (const folder of await readdir(root, { withFileTypes: true })) {
    if (!folder.isDirectory() || !runId.test(folder.name)) {
      continue;
    }
    const dir = join(root, folder.name);
    const history = await loadHistory(dir);
    if (!history) {
      continue;
    }
    const { manifest, records } = history;
    for (const suite of new Set(["all", ...manifest.experiment.suites])) {
      await writeFile(join(dir, `${suite}.html`), page(history, suite));
    }
    entries.push({
      dir: folder.name,
      name: manifest.experiment.name,
      at: manifest.at,
      complete: history.complete,
      count: records.length,
      expected: manifest.jobs.length,
    });
  }
  await writeFile(
    join(root, "index.html"),
    indexPage(entries.sort((a, b) => b.at.localeCompare(a.at))),
  );
}
if (import.meta.main) {
  await rebuild(historyRoot);
  console.log(join(historyRoot, "index.html"));
}
