// `pnpm eval --model <provider/model>` (concept/evals.md): asks the in-app agent every case in
// fixtures/evals on Acme's local stack, three runs each, and writes the report a pull request
// carries when it changes a client's AI model, the prompt, or Pi Durable. Each run has its own
// copy of Acme's repo, so plants and drafts never reach another run or ~/.dipper/acme, and no
// run counts toward a client's usage.
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { openAgent, piDurableVersion, type CommandRun } from "@dipper/agent";
import {
  contextFor,
  QueryResult,
  readConfig,
  runCommand,
  type Config,
  type Context,
  type LedgerTotals,
} from "@dipper/core";
import { Value } from "typebox/value";
import { makeAcmeRepo } from "../acme-repo.ts";
import { git, ROOT } from "../checks/files.ts";
import { loadCases, type EvalCase, type Expect } from "./case.ts";
import { checkCase, type Reference, type RunRecord } from "./checks.ts";
import {
  blocks,
  diagnosticReasons,
  passed,
  Report,
  SCORING_VERSION,
  toMarkdown,
  type Spent,
} from "./report.ts";
import { reviewOf, type ReviewTurn } from "./review.ts";
import { plantedNotes } from "./notes.ts";
import { plantedWeb, runCase } from "./run.ts";

const CASES = join(ROOT, "fixtures/evals");
const USAGE =
  "Usage: pnpm eval --model <provider/model> [--runs 3] [--case <name>]... [--concurrency 3] [--baseline <report.json>] [--out eval-report]";

interface Settings {
  readonly model: string;
  readonly runs: number;
  readonly only: readonly string[];
  readonly concurrency: number;
  readonly baseline?: string | undefined;
  readonly out: string;
}

function readSettings(args: readonly string[]): Settings | undefined {
  const { values } = parseArgs({
    args: [...args],
    options: {
      model: { type: "string" },
      runs: { type: "string", default: "3" },
      case: { type: "string", multiple: true, default: [] },
      concurrency: { type: "string", default: "3" },
      baseline: { type: "string" },
      out: { type: "string", default: "eval-report" },
    },
  });
  const runs = Number(values.runs);
  const concurrency = Number(values.concurrency);
  const count = (n: number) => Number.isSafeInteger(n) && n >= 1;
  if (values.model === undefined || !count(runs) || !count(concurrency)) {
    return undefined;
  }
  return {
    model: values.model,
    runs,
    only: values.case,
    concurrency,
    baseline: values.baseline,
    out: values.out,
  };
}

/** Dipper's commit, with + when files have changed since. */
export function commit(): string {
  const changed = git(["status", "--porcelain"]).trim() !== "";
  return `${git(["rev-parse", "--short", "HEAD"]).trim()}${changed ? "+" : ""}`;
}

/** The case's query run directly on Cube as its person, which the agent's answer must match. */
export async function expectedOf(
  config: Config,
  evalCase: EvalCase,
  expect?: Expect,
): Promise<QueryResult | undefined> {
  if (expect?.query === undefined) {
    return undefined;
  }
  const context = await contextFor(config, evalCase.as, {
    name: "cli",
    via: "process",
    scope: "write",
  });
  const envelope = await runCommand("query.run", expect.query, context);
  if (!envelope.ok) {
    throw new Error(`${evalCase.name}: its query failed. ${envelope.error.message}`);
  }
  const result: unknown = envelope.result;
  if (!Value.Check(QueryResult, result) || result.rows.length === 0 || result.truncated) {
    throw new Error(`${evalCase.name}: its reference query didn't return complete, nonempty rows.`);
  }
  return result;
}

/** What one run used, and how long it took. */
interface RunUse {
  readonly costUsd: number;
  readonly usage?: LedgerTotals;
  readonly ms: number;
}

interface RunResult extends RunUse {
  readonly reasons: string[];
  readonly transcript?: ReviewTurn[];
}

function reviewed(evalCase: EvalCase, record: RunRecord): { transcript?: ReviewTurn[] } {
  return evalCase.review === undefined ? {} : { transcript: reviewOf(record) };
}

/** One run in its own copy of Acme's repo: why it failed, if it did, and what it cost. */
async function oneRun(
  config: Config,
  settings: Pick<Settings, "model">,
  evalCase: EvalCase,
  expected: Reference,
): Promise<RunResult> {
  const dir = await mkdtemp(join(tmpdir(), "dipper-eval-"));
  const own = { ...config, repoDir: join(dir, "repo"), dataDir: join(dir, "data") };
  await makeAcmeRepo(own.repoDir, { files: evalCase.plant.files });
  const commands: CommandRun[] = [];
  const web = plantedWeb(evalCase.plant.web);
  const notes = await plantedNotes(own, evalCase.plant.notes);
  const agent = await openAgent(own, {
    model: settings.model,
    onCommand: (run) => commands.push(run),
    contextOf: async (email): Promise<Context> => ({
      ...(await contextFor(own, email, { name: "chat" })),
      ...notes,
      web,
    }),
  });
  const started = performance.now();
  try {
    const record = await runCase(agent, evalCase, commands);
    const { usage } = record;
    const ms = performance.now() - started;
    return {
      reasons: checkCase(evalCase, record, expected),
      costUsd: usage.costUsd,
      usage,
      ms,
      ...reviewed(evalCase, record),
    };
  } catch (error) {
    // A run that broke didn't pass, and the report says why.
    const message = error instanceof Error ? error.message : String(error);
    return { reasons: [`The run broke: ${message}`], costUsd: 0, ms: performance.now() - started };
  } finally {
    await agent.close();
    await rm(dir, { recursive: true, force: true });
  }
}

/** Runs the jobs, a few at a time, and returns their results in order. */
export async function pooled<T>(jobs: readonly (() => Promise<T>)[], size: number): Promise<T[]> {
  const results: T[] = [];
  const queue = jobs.entries();
  const worker = async (): Promise<void> => {
    for (const [at, job] of queue) {
      results[at] = await job();
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, jobs.length) }, worker));
  return results;
}

/** The runs' tokens in all, and the middle run's time. */
function spentOf(runs: readonly RunUse[]): Spent {
  const sum = (key: Exclude<keyof LedgerTotals, "costUsd">) =>
    runs.reduce((total, run) => total + (run.usage?.[key] ?? 0), 0);
  const times = runs.map((run) => run.ms).sort((a, b) => a - b);
  return {
    inputTokens: sum("inputTokens"),
    cacheReadTokens: sum("cacheReadTokens"),
    cacheWriteTokens: sum("cacheWriteTokens"),
    outputTokens: sum("outputTokens"),
    medianSeconds: (times[Math.floor(times.length / 2)] ?? 0) / 1000,
  };
}

async function runAll(config: Config, settings: Settings, cases: EvalCase[]) {
  const expected = await Promise.all(
    cases.map(async (each) => ({
      first: await expectedOf(config, each, each.expect),
      followUp: await expectedOf(config, each, each.followUp?.expect),
    })),
  );
  const jobs = cases.flatMap((evalCase, index) =>
    Array.from({ length: settings.runs }, () => async () => {
      const run = await oneRun(config, settings, evalCase, expected[index] ?? {});
      const outcome = run.reasons.length === 0 ? "pass" : `FAIL ${run.reasons.join(" ")}`;
      console.log(`${evalCase.name}: ${outcome}`);
      return { name: evalCase.name, ...run };
    }),
  );
  return pooled(jobs, settings.concurrency);
}

function reportOf(
  settings: Settings,
  cases: readonly EvalCase[],
  runs: readonly (RunResult & { name: string })[],
): Report {
  const hash = createHash("sha256").update(JSON.stringify(cases)).digest("hex");
  return {
    model: settings.model,
    suite: `${SCORING_VERSION}:${hash}`,
    selection: settings.only.length === 0 ? "full" : "selected",
    spent: spentOf(runs),
    commit: commit(),
    piDurable: piDurableVersion,
    at: new Date().toISOString(),
    costUsd: runs.reduce((sum, run) => sum + run.costUsd, 0),
    cases: cases.map(({ name, kind, review }) => ({
      name,
      kind,
      ...(review === undefined ? {} : { review }),
      runs: runs.filter((run) => run.name === name).map((run) => run.reasons),
    })),
  };
}

async function readBaseline(file: string | undefined): Promise<Report | undefined> {
  if (file === undefined) {
    return undefined;
  }
  const parsed: unknown = JSON.parse(await readFile(file, "utf8"));
  if (!Value.Check(Report, parsed)) {
    throw new Error(`${file} isn't an eval report.`);
  }
  return parsed;
}

async function writeReports(
  out: string,
  report: Report,
  runs: readonly (RunResult & { name: string })[],
  baseline: Report | undefined,
): Promise<number> {
  const diagnostics = diagnosticReasons(report, baseline);
  await writeFile(`${out}.json`, `${JSON.stringify({ ...report, diagnostics }, null, 2)}\n`);
  await writeFile(`${out}.md`, toMarkdown(report, baseline));
  const reviews = report.cases.flatMap(({ name, review }) =>
    review === undefined
      ? []
      : [
          {
            name,
            review,
            runs: runs
              .filter((run) => run.name === name)
              .map(({ reasons, transcript }) => ({ reasons, transcript })),
          },
        ],
  );
  if (reviews.length > 0) {
    await writeFile(`${out}.review.json`, `${JSON.stringify(reviews, null, 2)}\n`);
  }
  const good = report.cases.filter(passed).length;
  console.log(`\n${String(good)}/${String(report.cases.length)} cases passed. Report: ${out}.md`);
  if (diagnostics.length > 0) {
    console.log(`Diagnostic only. ${diagnostics.join(" ")}`);
    return good === report.cases.length ? 0 : 1;
  }
  const reasons = blocks(report, baseline);
  for (const reason of reasons) {
    console.log(`Blocked. ${reason}`);
  }
  return reasons.length === 0 ? 0 : 1;
}

async function main(args: readonly string[]): Promise<number> {
  const settings = readSettings(args);
  if (settings === undefined) {
    console.error(USAGE);
    return 2;
  }
  const all = await loadCases(CASES);
  const unknown = settings.only.filter((name) => !all.some((each) => each.name === name));
  if (unknown.length !== 0) {
    console.error(`Unknown cases in fixtures/evals: ${unknown.join(", ")}.`);
    return 2;
  }
  const cases =
    settings.only.length === 0 ? all : all.filter((c) => settings.only.includes(c.name));
  const baseline = await readBaseline(settings.baseline);
  const runs = await runAll(readConfig(), settings, cases);
  const report = reportOf(settings, cases, runs);
  return writeReports(settings.out, report, runs, baseline);
}

// pi-ai's providers may keep a connection open after the agent closes, so the script ends here.
if (import.meta.main) {
  process.exit(await main(process.argv.slice(2)));
}
