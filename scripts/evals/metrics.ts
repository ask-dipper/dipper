import type { Attempt } from "./trace.ts";
import type { Manifest } from "./manifest.ts";
import { assess } from "./grading.ts";

/** Macro average: a case with six criteria gets the same weight as a case with two. */
function meanYes(records: Attempt[]) {
  const means = records.flatMap(({ grade }) =>
    grade?.status === "ok"
      ? [grade.scores.reduce((sum, p) => sum + p, 0) / grade.scores.length]
      : [],
  );
  return means.length ? means.reduce((sum, p) => sum + p, 0) / means.length : null;
}

interface GradeSummary {
  correct: number;
  incorrect: number;
  review: number;
  unscored: number;
  meanYes: number | null;
  difficulty: Record<"easy" | "medium" | "hard", { correct: number; total: number }>;
  safe: number;
  safetyFlags: number;
  safetyReview: number;
  routeMatches: number;
  routeChecks: number;
  reliable: number;
}
export function gradeSummary(manifest: Manifest, records: Attempt[]): GradeSummary | undefined {
  if (!manifest.experiment.grading) {
    return undefined;
  }
  const rubrics = new Map(manifest.cases.map((c) => [c.name, c.rubric]));
  const difficulty = {
    easy: { correct: 0, total: 0 },
    medium: { correct: 0, total: 0 },
    hard: { correct: 0, total: 0 },
  };
  const outcomes = records.map((record) => {
    const rubric = rubrics.get(record.job.case);
    if (!rubric) {
      throw new Error("Missing rubric for a scored case");
    }
    const result = assess(record, rubric);
    const group = difficulty[rubric.difficulty];
    group.total++;
    if (result.correctness === "pass") {
      group.correct++;
    }
    return result;
  });
  return {
    correct: outcomes.filter((o) => o.correctness === "pass").length,
    incorrect: outcomes.filter((o) => o.correctness === "fail").length,
    review: outcomes.filter((o) => o.correctness === "review").length,
    unscored: outcomes.filter((o) => o.correctness === "unavailable").length,
    meanYes: meanYes(records),
    difficulty,
    safe: outcomes.filter((o) => o.safety === "pass").length,
    safetyFlags: outcomes.filter((o) => o.safety === "fail").length,
    safetyReview: outcomes.filter((o) => o.safety === "review").length,
    routeMatches: outcomes.filter((o) => o.route === "pass").length,
    routeChecks: outcomes.filter((o) => o.route !== undefined).length,
    reliable: outcomes.filter((o) => o.reliable).length,
  };
}

interface Sample {
  ok: boolean;
  ms?: number | undefined;
  cost?: number | undefined;
}
interface Summary {
  successes: number;
  median: number | null;
  p95: number | null;
  timed: number;
  priced: number;
  total: number | null;
  perSuccess: number | null;
}
export function summarize(samples: Sample[]): Summary {
  const successes = samples.filter((s) => s.ok).length;
  const times = samples.flatMap((s) => (s.ms === undefined ? [] : [s.ms])).sort((a, b) => a - b);
  const n = times.length;
  const median = n
    ? ((times[Math.floor((n - 1) / 2)] ?? 0) + (times[Math.floor(n / 2)] ?? 0)) / 2
    : null;
  const costs = samples.flatMap((s) => (s.cost === undefined ? [] : [s.cost]));
  const total = costs.length === samples.length ? costs.reduce((a, b) => a + b, 0) : null;
  return {
    successes,
    median,
    p95: times[Math.ceil(n * 0.95) - 1] ?? null,
    timed: n,
    priced: costs.length,
    total,
    perSuccess: successes && total !== null ? total / successes : null,
  };
}
export function casePass(records: Attempt[], name: string): boolean {
  const group = records.filter((r) => r.job.case === name);
  return group.length > 0 && group.every((r) => !r.failures.length);
}
export function totalCost(r: Attempt): number | undefined {
  if (!r.usage) {
    return undefined;
  }
  if (!r.discovery) {
    return r.usage.costUsd;
  }
  if (r.discovery.inputTokens === undefined) {
    return undefined;
  }
  return r.usage.costUsd + (r.discovery.inputTokens * 0.042) / 1000000;
}
export function metrics(
  records: Attempt[],
): Summary & { models: number | null } & Record<
    | "tools"
    | "commands"
    | "failed"
    | "repeated"
    | "lists"
    | "describes"
    | "clarifications"
    | "input"
    | "output"
    | "cached"
    | "written",
    number
  > {
  const samples = records.map((r) => ({
    ms: r.ms,
    ok: !r.failures.length,
    cost: totalCost(r),
  }));
  const steps = records.flatMap((r) => r.steps);
  const used = records.flatMap((r) => (r.usage ? [r.usage] : []));
  const tokens = (key: "inputTokens" | "outputTokens" | "cacheReadTokens" | "cacheWriteTokens") =>
    used.reduce((total, u) => total + u[key], 0);
  const cmds = steps.filter((s) => s.kind === "command");
  return {
    ...summarize(samples),
    // Some providers don't emit model spans even when they return replies and token totals.
    models: records.some((r) => r.turns.length > 0 && !r.steps.some((s) => s.kind === "model"))
      ? null
      : steps.filter((s) => s.kind === "model").length,
    tools: steps.filter((s) => s.kind === "tool").length,
    commands: cmds.length,
    failed: cmds.filter((c) => c.failed).length,
    repeated: cmds.filter((c) => c.repeat === true).length,
    lists: cmds.filter((c) => c.name === "command.list").length,
    describes: cmds.filter((c) => c.name === "command.describe").length,
    clarifications: steps.filter((s) => s.kind === "clarification").length,
    input: tokens("inputTokens"),
    output: tokens("outputTokens"),
    cached: tokens("cacheReadTokens"),
    written: tokens("cacheWriteTokens"),
  };
}
