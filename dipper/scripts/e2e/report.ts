// What the check says when it ends: each path's steps with how each went, as lines for the
// terminal and as Markdown for a pull request.
import type { PathReport, StepReport } from "./steps.ts";

const MARK = { passed: "ok  ", failed: "FAIL", "not run": "--  " } as const;

/** One step as a line for the terminal, told as the step ends. */
export function stepLine({ name, outcome, said, seconds }: StepReport): string {
  const took = outcome === "not run" ? "" : ` (${String(seconds)}s)`;
  return `${MARK[outcome]} ${name}${took}\n     ${said}`;
}

/** Whether every path passed. A run with no paths proves nothing, so it doesn't pass. */
export const allPassed = (paths: readonly PathReport[]): boolean =>
  paths.length > 0 && paths.every(({ passed }) => passed);

function summaryLine({ path, passed, steps }: PathReport): string {
  const done = steps.filter(({ outcome }) => outcome === "passed").length;
  const failed = steps.find(({ outcome }) => outcome === "failed");
  const where = failed === undefined ? "" : `, stopped at "${failed.name}"`;
  return `${path}: ${passed ? "passed" : "FAILED"}, ${String(done)} of ${String(steps.length)} steps${where}`;
}

/** The last lines of the run: one for each path, and the verdict. */
export function summary(paths: readonly PathReport[]): string {
  const verdict = allPassed(paths) ? "End-to-end check passed." : "End-to-end check FAILED.";
  return [...paths.map(summaryLine), verdict].join("\n");
}

const cell = (text: string): string => text.replaceAll("|", "\\|").replaceAll("\n", " ");

/** The report as Markdown, for the pull request the check gates. */
export function markdown(paths: readonly PathReport[], at: Date): string {
  const tables = paths.map(({ path, passed, steps }) => {
    const rows = steps.map(
      ({ name, outcome, said, seconds }) =>
        `| ${cell(name)} | ${outcome} | ${String(seconds)}s | ${cell(said)} |`,
    );
    return [
      `## ${path}: ${passed ? "passed" : "failed"}`,
      "",
      "| Step | Outcome | Took | What it saw |",
      "| --- | --- | --- | --- |",
      ...rows,
    ].join("\n");
  });
  const verdict = allPassed(paths) ? "Passed" : "Failed";
  const parts = [`# End-to-end check: ${verdict}`, `Run at ${at.toISOString()}.`, ...tables];
  return `${parts.join("\n\n")}\n`;
}
