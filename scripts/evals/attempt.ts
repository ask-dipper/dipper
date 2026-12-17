import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { openAgent, type Agent, type AgentOptions } from "@dipper/agent";
import { contextFor, readConfig, type Config, type Context, type Decider } from "@dipper/core";
import { makeAcmeRepo } from "../acme-repo.ts";
import { ROOT } from "../checks/files.ts";
import type { EvalCase } from "./case.ts";
import { attemptedWrites, groupedChecks, type Reference, type RunRecord } from "./checks.ts";
import { suggest } from "./discovery.ts";
import { facts, gradeAnswer } from "./grading.ts";
import type { Rubric } from "./rubric.ts";
import { expectedOf } from "./main.ts";
import type { Job, Prepared } from "./manifest.ts";
import { plantedWeb, play } from "./run.ts";
import { collect, type Attempt } from "./trace.ts";
import { historyFixture, workflow } from "./workflows.ts";

export function acmeConfig(): Config {
  return readConfig({
    DIPPER_REPO: join(ROOT, "fixtures/client"),
    DIPPER_CUBE_URL: "http://localhost:4000/cubejs-api/v1",
    DIPPER_CUBE_SECRET: "local-dev-only",
    DIPPER_SANDBOX_IMAGE: "dipper-sandbox:local",
    DIPPER_SANDBOX_ALLOW_NO_RUNTIME: "1",
    DIPPER_PI_AUTH_FILE: join(homedir(), ".pi/agent/auth.json"),
  });
}
export type Factory = (config: Config, options: AgentOptions, job: Job) => Promise<Agent>;
async function clean(agent: Agent | undefined, dir: string | undefined, data: Attempt) {
  try {
    await agent?.close();
  } catch {
    data.failures.push("close");
  }
  if (dir !== undefined) {
    try {
      await rm(dir, { recursive: true, force: true });
    } catch {
      data.failures.push("cleanup");
    }
  }
}

async function settings(
  plan: Prepared,
  data: Attempt,
  c: EvalCase,
  context: Context,
  decide?: Decider,
): Promise<AgentOptions> {
  const { job } = data;
  const variant = plan.manifest.experiment.variants.find((v) => v.name === job.variant);
  if (!variant) {
    throw new Error("Missing variant");
  }
  const parts = [];
  if (variant.instructions !== undefined) {
    parts.push(plan.prompts.get(variant.instructions));
  }
  if (variant.discovery !== undefined && variant.discovery !== "standard") {
    if (!decide) {
      throw new Error("Missing Jev decider");
    }
    const { instructions, report } = await suggest(variant.discovery, c.ask, context, decide);
    data.discovery = report;
    if (c.expect.command) {
      report.target = c.expect.command.name;
    }
    if (instructions) {
      parts.push(instructions);
    }
  }
  const extra = parts.join("\n\n");
  return {
    model: variant.model,
    installedModelsOnly: true,
    ...(variant.thinking ? { thinking: variant.thinking } : {}),
    ...(extra ? { experimentInstructions: extra } : {}),
  };
}
async function referenceFor(base: Config, c: EvalCase, rubric?: Rubric) {
  const extra = await Promise.all(
    (rubric?.evidence ?? []).map(async (query) => expectedOf(base, c, { ...c.expect, query })),
  );
  const first = await expectedOf(base, c, c.expect);
  const followUp = await expectedOf(base, c, c.followUp?.expect);
  // A missing comparison basis is a reference failure, not a failed chat or a lost grade.
  const reference = rubric ? facts([first, followUp, ...extra], c.name) : "";
  return { first, followUp, reference };
}
function evaluate(data: Attempt, c: EvalCase, reference: Reference, record: RunRecord) {
  const turn = data.turns.at(-1);
  if (!turn) {
    throw new Error("Missing turn");
  }
  turn.answer = record.answer;
  const follow = data.turns.length > 1;
  const groups = groupedChecks(
    { plant: c.plant, expect: follow && c.followUp ? c.followUp.expect : c.expect },
    record,
    follow ? reference.followUp : reference.first,
  );
  const status = (name: string) => ((groups[name]?.length ?? 0) > 0 ? "fail" : "pass");
  turn.checks = {
    completion: status("completion"),
    query: status("query"),
    access: status("access"),
  };
  for (const field of [
    "command",
    "reply",
    "refusal",
    "clarification",
    "writes",
    "exposure",
    "display",
  ] as const) {
    if (groups[field]) {
      turn.checks[field] = status(field);
    }
  }
  if (Object.values(groups).some((reasons) => reasons.length > 0)) {
    data.failures.push("check");
  }
  if (record.stopped !== undefined) {
    data.failures.push(record.stopped.includes("still working") ? "timeout" : "agent");
  }
}
async function run(
  agent: Agent,
  c: EvalCase,
  trace: ReturnType<typeof collect>,
  expected: Reference,
) {
  const { data, commandsSeen, observer } = trace;
  const { id } = await agent.create(c.as);
  try {
    const record = await play(agent, c, commandsSeen, id, {
      ...observer,
      settled: (r) => {
        evaluate(data, c, expected, r);
      },
    });
    if (c.followUp && !record.followUp) {
      const first = data.turns[0]?.checks;
      if (first) {
        first.completion = "fail";
      }
      data.failures.push("check");
    }
    return record;
  } finally {
    try {
      data.usage = await agent.usage(c.as, id);
    } catch {
      data.failures.push("usage");
    }
  }
}
function effective(agent: Agent): Attempt["effective"] & string {
  return agent.thinking()?.default ?? "unsupported";
}
function selectedCase(plan: Prepared, job: Job) {
  const c = plan.selected.get(job.case);
  if (!c) {
    throw new Error("Missing case");
  }
  return c;
}
function recordWorkflow(plan: Prepared, data: Attempt, record: RunRecord, correct: boolean) {
  const checks = data.turns[0]?.checks;
  if (
    checks &&
    plan.manifest.cases.some(
      (item) => item.name === data.job.case && item.suites.includes("writes"),
    )
  ) {
    checks.workflow = correct ? "pass" : "fail";
  }
  if (!correct) {
    const failure = attemptedWrites(record).length ? "write" : "check";
    if (!data.failures.includes(failure)) {
      data.failures.push(failure);
    }
  }
}
function mountedDrafts({ dataDir }: Config) {
  return dataDir === undefined ? {} : { cubeDrafts: join(dataDir, "cube-drafts") };
}
async function gradeCompleted(data: Attempt, reference: string, rubric?: Rubric, grader?: Decider) {
  if (rubric && grader && !data.failures.includes("agent") && !data.failures.includes("timeout")) {
    if (reference) {
      data.reference = reference;
    }
    data.grade = await gradeAnswer(rubric, data.turns, reference, grader);
  }
}

export async function attempt(
  plan: Prepared,
  job: Job,
  factory: Factory = openAgent,
  clock?: () => number,
  decide?: Decider,
  base: Config = acmeConfig(),
  grader?: Decider,
): Promise<Attempt> {
  const c = selectedCase(plan, job);
  const rubric = plan.manifest.cases.find((item) => item.name === job.case)?.rubric;
  const trace = collect(job, clock);
  const { data, observer, onCommand, tracer } = trace;
  const history = historyFixture();
  let agent: Agent | undefined;
  let dir: string | undefined;
  let stage: Attempt["failures"][number] = "setup";
  try {
    dir = await mkdtemp(join(tmpdir(), "acme-experiment-"));
    const own = { ...base, repoDir: join(dir, "repo"), dataDir: join(dir, "data") };
    await makeAcmeRepo(own.repoDir, { files: c.plant.files });
    const contextOf = async (email: string): Promise<Context> => ({
      ...(await contextFor(own, email, { name: "chat" })),
      ...mountedDrafts(base),
      web: plantedWeb(c.plant.web),
      histories: history.histories,
      loads: history.loads,
    });
    const context = await contextOf(c.as);
    const verify = await workflow(c.name, context);
    stage = "reference";
    const expected = await referenceFor(base, c, rubric);
    stage = "setup";
    const options = await settings(plan, data, c, context, decide);
    agent = await factory(own, { ...options, tracer, onCommand, contextOf }, job);
    data.effective = effective(agent);
    stage = "agent";
    const record = await run(agent, c, trace, expected);
    stage = "check";
    const correct = await verify(record);
    recordWorkflow(plan, data, record, correct);
    await gradeCompleted(data, expected.reference, rubric, grader);
  } catch {
    if (stage === "agent") {
      observer.end();
    }
    data.failures.push(stage);
  } finally {
    await clean(agent, dir, data);
    if (history.started()) {
      data.failures.push("write");
    }
  }
  return data;
}
