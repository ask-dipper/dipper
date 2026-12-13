import type { Attempt } from "./trace.ts";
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
): Summary &
  Record<
    | "models"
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
    models: steps.filter((s) => s.kind === "model").length,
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
