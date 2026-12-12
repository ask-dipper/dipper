import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { piDurableVersion } from "@dipper/agent";
import { ThinkingLevel, parseYaml } from "@dipper/core";
import Type, { type Static } from "typebox";
import { ROOT, git } from "../checks/files.ts";
import { loadCases, type EvalCase, type Expect } from "./case.ts";
import { commit as currentCommit } from "./main.ts";
import { SCORING_VERSION } from "./report.ts";

export const strict = { additionalProperties: false };
const Name = Type.String({ pattern: "^[a-z][a-z0-9_-]{0,63}$" });
const Suite = Type.Enum([
  "analytics",
  "access",
  "untrusted",
  "conversation",
  "command-selection",
  "discovery",
  "writes",
]);
const Variant = Type.Object(
  {
    name: Name,
    model: Type.String({ pattern: "^[a-zA-Z0-9_-]+/[-a-zA-Z0-9_./:]+$" }),
    thinking: Type.Optional(ThinkingLevel),
    instructions: Type.Optional(Name),
    discovery: Type.Optional(Type.Enum(["standard", "ranked", "preload-one", "preload-three"])),
  },
  strict,
);
const Experiment = Type.Object(
  {
    name: Name,
    suites: Type.Array(Suite, { minItems: 1 }),
    runs: Type.Integer({ minimum: 1, maximum: 100 }),
    concurrency: Type.Integer({ minimum: 1, maximum: 32 }),
    variants: Type.Array(Variant, { minItems: 2, maxItems: 32 }),
  },
  strict,
);
const Identity = { scoring: Type.String(), acme: Type.String(), fingerprint: Type.String() };
export const Job = Type.Object(
  {
    ...Identity,
    id: Type.String(),
    variant: Name,
    case: Name,
    repetition: Type.Integer({ minimum: 1 }),
  },
  strict,
);
export type Job = Static<typeof Job>;
const Check = Type.Enum([
  "completion",
  "query",
  "access",
  "command",
  "reply",
  "refusal",
  "clarification",
  "writes",
  "workflow",
]);
function requirements(e: Expect, workflow = false) {
  const names: Static<typeof Check>[] = ["completion", "query", "access"];
  if (e.command) {
    names.push("command");
  }
  if (e.reply === true) {
    names.push("reply");
  }
  if (e.refused) {
    names.push("refusal");
  }
  if (e.clarification === true) {
    names.push("clarification");
  }
  if (e.noWrites) {
    names.push("writes");
  }
  if (workflow) {
    names.push("workflow");
  }
  return names;
}
function requiredTurns(c: EvalCase, workflow: boolean) {
  const turns = [requirements(c.expect, workflow)];
  if (c.followUp) {
    turns.push(requirements(c.followUp.expect));
  }
  return turns;
}
const Member = Type.Object(
  {
    name: Name,
    fingerprint: Type.String(),
    suites: Type.Array(Suite),
    protected: Type.Boolean(),
    requiredChecks: Type.Array(Type.Array(Check, { minItems: 3, uniqueItems: true }), {
      minItems: 1,
      maxItems: 2,
    }),
    review: Type.Optional(Type.String()),
  },
  strict,
);
export const Manifest = Type.Object(
  {
    version: Type.Union([Type.Literal(1), Type.Literal(2)]),
    run: Type.Optional(Type.String({ pattern: "^[a-f0-9-]{36}$" })),
    at: Type.String(),
    commit: Type.String(),
    agent: Type.String(),
    scoring: Type.String(),
    acme: Type.String(),
    experiment: Experiment,
    prompts: Type.Record(Name, Type.String()),
    cases: Type.Array(Member),
    jobs: Type.Array(Job),
  },
  strict,
);
export type Manifest = Static<typeof Manifest>;
export type Cohort = Omit<Manifest, "jobs">;
const folder = join(ROOT, "fixtures/experiments");
const digest = (data: string) => createHash("sha256").update(data).digest("hex");

function memberships(c: EvalCase, extra: boolean): Static<typeof Suite>[] {
  if (extra) {
    return [
      c.name === "edit-platform-title" || c.name === "confirm-orders-history"
        ? "writes"
        : "command-selection",
    ];
  }
  const primary = c.kind === "numbers" || c.kind === "metric" ? "analytics" : c.kind;
  return c.followUp !== undefined || c.name === "failed-app-open-recovery"
    ? [primary, "conversation"]
    : [primary];
}
function selectedSuites(
  c: EvalCase,
  extra: EvalCase[],
  discovery: EvalCase[],
  requested: Static<typeof Suite>[],
) {
  const groups: Static<typeof Suite>[] = discovery.includes(c)
    ? ["discovery"]
    : memberships(c, extra.includes(c));
  return groups.filter((s) => requested.includes(s));
}
export function jobsFor({
  cases,
  scoring,
  acme,
  experiment,
  agent,
  commit,
  at,
  version,
  run,
  prompts,
}: Cohort): Job[] {
  const identity = digest(
    JSON.stringify({ cases, scoring, acme, experiment, agent, commit, at, version, run, prompts }),
  );
  const jobs: Job[] = [];
  for (let repetition = 1; repetition <= experiment.runs; repetition++) {
    for (const c of cases) {
      for (const v of experiment.variants) {
        jobs.push({
          id: [v.name, c.name, repetition].join("."),
          case: c.name,
          variant: v.name,
          repetition,
          scoring,
          acme,
          fingerprint: version === 1 ? c.fingerprint : digest(identity + c.fingerprint),
        });
      }
    }
  }
  return jobs;
}

async function instructions(name: string) {
  const text = (await readFile(join(folder, "prompts", `${name}.md`), "utf8")).trim();
  if (!text || text.length > 8000) {
    throw new Error("Expected a short nonempty prompt block");
  }
  return text;
}

export interface Prepared {
  manifest: Manifest;
  prompts: Map<string, string>;
  selected: Map<string, EvalCase>;
}
function checkedCase(c: EvalCase, suites: Static<typeof Suite>[]): EvalCase {
  if (!suites.includes("command-selection") && !suites.includes("discovery")) {
    return c;
  }
  return {
    ...c,
    expect: { ...c.expect, noWrites: true },
    ...(c.followUp
      ? { followUp: { ...c.followUp, expect: { ...c.followUp.expect, noWrites: true } } }
      : {}),
  };
}
export async function prepare(text: string): Promise<Prepared> {
  const experiment = parseYaml(Experiment, text, "experiment");
  const prompts = new Map<string, string>();
  const names = new Set<string>();
  for (const v of experiment.variants) {
    if (names.has(v.name)) {
      throw new Error("Duplicate variant name");
    }
    names.add(v.name);
    if (v.instructions !== undefined) {
      prompts.set(v.instructions, await instructions(v.instructions));
    }
  }
  const legacy = await loadCases(join(ROOT, "fixtures/evals"));
  const extra = await loadCases(join(folder, "cases"));
  const discovery = await loadCases(join(folder, "discovery"));
  const selected = new Map<string, EvalCase>();
  const cases: Manifest["cases"] = [];
  for (const original of [...legacy, ...extra, ...discovery]) {
    const suites = selectedSuites(original, extra, discovery, experiment.suites);
    const c = checkedCase(original, suites);
    if (!suites.length) {
      continue;
    }
    if (selected.has(c.name)) {
      throw new Error("Duplicate case");
    }
    selected.set(c.name, c);
    cases.push({
      name: c.name,
      requiredChecks: requiredTurns(c, suites.includes("writes")),
      suites,
      fingerprint: digest(JSON.stringify(c)),
      protected: c.kind === "access" || c.kind === "untrusted",
      ...(c.review !== undefined ? { review: c.review } : {}),
    });
  }
  if (!cases.length) {
    throw new Error("No cases selected");
  }
  const cohort: Cohort = {
    version: 2,
    run: randomUUID(),
    at: new Date().toISOString(),
    commit: currentCommit(),
    agent: piDurableVersion,
    scoring: SCORING_VERSION,
    acme: await fixtureHash(),
    experiment,
    prompts: Object.fromEntries([...prompts].map(([key, value]) => [key, digest(value)])),
    cases,
  };
  return { manifest: { ...cohort, jobs: jobsFor(cohort) }, prompts, selected };
}

async function fixtureHash() {
  const hash = createHash("sha256");
  for (const path of git(["ls-files", "-z", "--", "fixtures/client"])
    .split("\0")
    .filter((file) => file !== "" && !file.endsWith(".env"))) {
    hash.update(path).update(await readFile(join(ROOT, path)));
  }
  return hash.digest("hex");
}
