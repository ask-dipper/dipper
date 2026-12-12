import { describe, expect, it } from "bun:test";
import { allPassed, markdown, stepLine, summary } from "./report.ts";
import type { PathReport } from "./steps.ts";

const passed: PathReport = {
  path: "Custom pipe",
  passed: true,
  steps: [{ name: "Draft", outcome: "passed", said: "Version 1.", seconds: 2 }],
};
const failed: PathReport = {
  path: "Library source",
  passed: false,
  steps: [
    { name: "Add", outcome: "failed", said: "No key | none\nset.", seconds: 1 },
    { name: "Load", outcome: "not run", said: "An earlier step failed.", seconds: 0 },
  ],
};

describe("the check's report", () => {
  it("writes a step as a line", () => {
    const lines = [...passed.steps, ...failed.steps].map(stepLine);
    expect(lines[0]).toBe("ok   Draft (2s)\n     Version 1.");
    expect(lines[2]).toContain("--   Load\n");
  });

  it("passes only when every path did, and never with no paths", () => {
    expect(allPassed([passed])).toBe(true);
    expect(allPassed([passed, failed])).toBe(false);
    expect(allPassed([])).toBe(false);
  });

  it("sums up each path and says where a failed one stopped", () => {
    expect(summary([passed, failed])).toBe(
      [
        "Custom pipe: passed, 1 of 1 steps",
        'Library source: FAILED, 0 of 2 steps, stopped at "Add"',
        "End-to-end check FAILED.",
      ].join("\n"),
    );
    expect(summary([passed])).toContain("End-to-end check passed.");
  });

  it("writes Markdown with a table for each path", () => {
    const text = markdown([passed, failed], new Date("2026-11-22T03:00:00Z"));
    expect(text).toContain("# End-to-end check: Failed");
    expect(text).toContain("Run at 2026-11-22T03:00:00.000Z.");
    expect(text).toContain("| Draft | passed | 2s | Version 1. |");
    expect(text).toContain("| Add | failed | 1s | No key \\| none set. |");
    expect(markdown([passed], new Date(0))).toContain("# End-to-end check: Passed");
  });
});
