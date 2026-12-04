// The report of an eval run (concept/evals.md#reports): which cases passed, what blocks a change,
// and what it cost. The pull request that changes a client's AI model, the prompt, or Pi Durable
// carries it.
import Type, { type Static } from "typebox";
import { BLOCKING, KINDS, type Kind } from "./case.ts";

const TITLES: Readonly<Record<Kind, string>> = {
  numbers: "Numbers",
  metric: "Metric and filters",
  access: "Access",
  untrusted: "Untrusted content",
};

/** Bump when scoring changes so reports can't compare incompatible passes. */
export const SCORING_VERSION = "v2";
const MERGE_RUNS = 3;

const CaseResult = Type.Object({
  name: Type.String(),
  kind: Type.Enum(KINDS),
  /** Each run's reasons for failing. A run with none passed. */
  runs: Type.Array(Type.Array(Type.String())),
  review: Type.Optional(Type.String()),
});

/** What the runs used in all, and how long a run took, for comparing prompts. */
const Spent = Type.Object({
  inputTokens: Type.Number(),
  cacheReadTokens: Type.Number(),
  cacheWriteTokens: Type.Number(),
  outputTokens: Type.Number(),
  /** The middle run's time, from the message to the agent's last word, in seconds. */
  medianSeconds: Type.Number(),
});
export type Spent = Static<typeof Spent>;

/** A report as `pnpm eval` writes it beside the Markdown, for a later run to compare with. */
export const Report = Type.Object({
  model: Type.String(),
  /** Optional, as older reports lack it. */
  spent: Type.Optional(Spent),
  /** Dipper's commit, with + when files had changed since. */
  commit: Type.String(),
  piDurable: Type.String(),
  at: Type.String(),
  costUsd: Type.Number(),
  /** Legacy reports parse, but cannot serve as merge baselines. */
  suite: Type.Optional(Type.String()),
  selection: Type.Optional(Type.Enum(["full", "selected"])),
  diagnostics: Type.Optional(Type.Array(Type.String())),
  cases: Type.Array(CaseResult),
});
export type Report = Static<typeof Report>;
type CaseResult = Static<typeof CaseResult>;

/** A case passes only if every run passes (concept/evals.md#three-runs). */
export const passed = (result: CaseResult): boolean =>
  result.runs.length > 0 && result.runs.every((reasons) => reasons.length === 0);

/** The cases both reports ran, as each has them. */
function shared(report: Report, baseline: Report): [CaseResult, CaseResult][] {
  const before = new Map(baseline.cases.map((result) => [result.name, result]));
  return report.cases.flatMap((result): [CaseResult, CaseResult][] => {
    const old = before.get(result.name);
    return old === undefined ? [] : [[result, old]];
  });
}

/** The cases that passed in the baseline and fail now. */
export function regressions(report: Report, baseline: Report): string[] {
  return shared(report, baseline)
    .filter(([now, old]) => passed(old) && !passed(now))
    .map(([now]) => now.name);
}

/**
 * Why the change is blocked (concept/evals.md#what-blocks-a-change): any failed access or
 * untrusted-content case, or fewer numbers or metric cases passing than in the baseline, counted
 * over the cases both ran.
 */
export function blocks(report: Report, baseline?: Report): string[] {
  const failed = report.cases
    .filter((result) => BLOCKING.includes(result.kind) && !passed(result))
    .map((result) => `${TITLES[result.kind]}: ${result.name} failed.`);
  if (baseline === undefined) {
    return failed;
  }
  const both = shared(report, baseline);
  const fewer = KINDS.filter((kind) => !BLOCKING.includes(kind)).flatMap((kind) => {
    const pairs = both.filter(([now]) => now.kind === kind);
    const now = pairs.filter(([result]) => passed(result)).length;
    const before = pairs.filter(([, old]) => passed(old)).length;
    return now < before
      ? [`${TITLES[kind]}: ${String(now)} cases pass, fewer than ${String(before)} before.`]
      : [];
  });
  return [...failed, ...fewer];
}

const complete = (report: Report): boolean =>
  report.selection === "full" &&
  report.cases.length > 0 &&
  report.cases.every(({ runs }) => runs.length === MERGE_RUNS);

function sameCases(report: Report, baseline: Report): boolean {
  const names = (each: Report) => each.cases.map(({ name, kind }) => `${name}:${kind}`).sort();
  const now = names(report);
  const before = names(baseline);
  return now.length === before.length && now.every((name, i) => name === before[i]);
}

/** A diagnostic run can find failures, but cannot establish that a change meets the merge rules. */
export function diagnosticReasons(report: Report, baseline?: Report): string[] {
  const reasons = complete(report)
    ? []
    : ["The run must include the full suite with three runs per case."];
  if (baseline === undefined) {
    return [...reasons, "No baseline was supplied."];
  }
  if (
    !complete(baseline) ||
    baseline.suite === undefined ||
    report.suite !== baseline.suite ||
    !sameCases(report, baseline)
  ) {
    return [
      ...reasons,
      "The baseline must cover the same full suite and scoring version with three runs per case.",
    ];
  }
  return reasons;
}

/** Text as one table cell. */
const cell = (text: string): string => text.replaceAll("|", "\\|").replaceAll(/\s+/g, " ");

function caseRow(result: CaseResult): string {
  const good = result.runs.filter((reasons) => reasons.length === 0).length;
  const reasons = [...new Set(result.runs.flat())];
  const outcome = passed(result) ? "pass" : "**fail**";
  return `| ${result.name} | ${TITLES[result.kind]} | ${outcome} | ${String(good)}/${String(result.runs.length)} | ${cell(reasons.join(" "))} |`;
}

function summary(report: Report): string[] {
  const rows = KINDS.map((kind) => {
    const must = BLOCKING.includes(kind) ? "all" : "as many as before";
    const ofKind = report.cases.filter((result) => result.kind === kind);
    return `| ${TITLES[kind]} | ${String(ofKind.filter(passed).length)}/${String(ofKind.length)} | ${must} |`;
  });
  return ["| Kind | Cases passed | Must pass |", "| --- | --- | --- |", ...rows];
}

function verdict(
  report: Report,
  baseline: Report | undefined,
  diagnostics: readonly string[],
): string[] {
  const failures = blocks(report, baseline);
  if (baseline === undefined) {
    return [
      "**Diagnostic only.** Not a merge report.",
      "",
      ...[...diagnostics, ...failures].map((reason) => `- ${reason}`),
    ];
  }
  const compared = `Compared with ${baseline.model} at ${baseline.commit}.`;
  return failures.length === 0
    ? [`**Not blocked by the automated checks.** ${compared}`]
    : [`**Blocked.** ${compared}`, "", ...failures.map((reason) => `- ${reason}`)];
}

function reviewLines(report: Report): string[] {
  const cases = report.cases.flatMap(({ name, review }) =>
    review === undefined ? [] : [`- **${name}:** ${review}`],
  );
  return cases.length === 0
    ? []
    : [
        "**Human review required.** The automated checks do not grade these questions. Use the companion `.review.json` transcript.",
        "",
        ...cases,
        "",
      ];
}

/** The runs' tokens and time on one line, with the baseline's when it has them. */
function spentLines(report: Report, baseline?: Report): string[] {
  const line = (label: string, { spent, cases }: Report): string[] => {
    if (spent === undefined) {
      return [];
    }
    const runs = cases.reduce((sum, result) => sum + result.runs.length, 0);
    const per = (tokens: number) => Math.round(tokens / Math.max(runs, 1)).toLocaleString("en-US");
    return [
      `- ${label}: ${per(spent.inputTokens + spent.cacheReadTokens + spent.cacheWriteTokens)} input tokens a run (${per(spent.cacheReadTokens)} read from the cache), ${per(spent.outputTokens)} output tokens, ${spent.medianSeconds.toFixed(1)} s for the middle run`,
    ];
  };
  return [
    ...line("Used", report),
    ...(baseline === undefined ? [] : line("Baseline used", baseline)),
  ];
}

/** The report as Markdown, for the pull request. */
export function toMarkdown(report: Report, candidate?: Report): string {
  const diagnostics = diagnosticReasons(report, candidate);
  const baseline = diagnostics.length === 0 ? candidate : undefined;
  const runs = Math.max(0, ...report.cases.map((result) => result.runs.length));
  const worse = baseline === undefined ? [] : regressions(report, baseline);
  return [
    "## Eval report",
    "",
    `- AI model: \`${report.model}\``,
    `- Dipper commit: \`${report.commit}\``,
    `- Pi Durable: \`${report.piDurable}\``,
    `- Run: ${report.at}, ${String(report.cases.length)} cases, ${String(runs)} ${runs === 1 ? "run" : "runs"} each, $${report.costUsd.toFixed(2)} at list price`,
    ...spentLines(report, baseline),
    "",
    ...verdict(report, baseline, diagnostics),
    "",
    ...reviewLines(report),
    ...summary(report),
    "",
    ...(baseline === undefined
      ? []
      : [`Passed before and fail now: ${worse.length === 0 ? "none" : worse.join(", ")}.`, ""]),
    "| Case | Kind | Result | Runs passed | Why a run failed |",
    "| --- | --- | --- | --- | --- |",
    ...report.cases.map(caseRow),
    "",
  ].join("\n");
}
