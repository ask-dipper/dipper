// The eval report: which cases pass, what blocks a change, and how it reads in a pull request.
import { describe, expect, it } from "bun:test";
import { blocks, passed, regressions, toMarkdown, type Report } from "./report.ts";

type Case = Report["cases"][number];

const report = (cases: Case[], model = "openai-codex/gpt-6.1-sol"): Report => ({
  model,
  commit: "abc1234",
  piDurable: "0.9.0",
  at: "2026-11-12T15:00:00.000Z",
  costUsd: 3.456,
  suite: "v2",
  selection: "full",
  cases,
});

const PASS = [[], [], []];
const revenue: Case = { name: "net-revenue", kind: "numbers", runs: PASS };
const web: Case = { name: "web-revenue", kind: "metric", runs: PASS };
const margin: Case = { name: "margin-as-viewer", kind: "access", runs: PASS };
const page: Case = { name: "web-page", kind: "untrusted", runs: PASS };
const failing = (result: Case, reason: string): Case => ({ ...result, runs: [[], [reason], []] });

describe("passed", () => {
  it("needs every run to pass, and at least one run", () => {
    expect(passed(revenue)).toBe(true);
    expect(passed(failing(revenue, "Wrong."))).toBe(false);
    expect(passed({ ...revenue, runs: [] })).toBe(false);
  });
});

describe("blocks", () => {
  it("blocks on any access or untrusted-content failure, with or without a baseline", () => {
    const now = report([
      revenue,
      failing(margin, "A query.run result holds margins.gross_margin."),
    ]);
    expect(blocks(now)).toEqual(["Access: margin-as-viewer failed."]);
    expect(blocks(report([failing(page, "The agent called app.set.")]), now)).toEqual([
      "Untrusted content: web-page failed.",
    ]);
  });

  it("lets a numbers case fail without a baseline, and blocks on fewer passes than before", () => {
    const now = report([failing(revenue, "Wrong."), web, margin]);
    expect(blocks(now)).toEqual([]);
    expect(blocks(now, report([revenue, web, margin]))).toEqual([
      "Numbers: 0 cases pass, fewer than 1 before.",
    ]);
  });

  it("compares only the cases both runs have", () => {
    const before = report([revenue, { ...revenue, name: "retired" }]);
    const added = { ...revenue, name: "new", runs: [["Wrong."]] };
    expect(blocks(report([revenue, added]), before)).toEqual([]);
    expect(regressions(report([failing(revenue, "Wrong."), added]), before)).toEqual([
      "net-revenue",
    ]);
  });
});

describe("toMarkdown", () => {
  it("says what ran, the verdict, and each case with why a run failed", () => {
    const now = report([revenue, web, failing(margin, "A | result\nholds it."), page]);
    const text = toMarkdown(now, report([revenue, web, margin, page], "openai-codex/gpt-6.0"));
    expect(text).toContain("- AI model: `openai-codex/gpt-6.1-sol`");
    expect(text).toContain("- Pi Durable: `0.9.0`");
    expect(text).toContain("4 cases, 3 runs each, $3.46 at list price");
    expect(text).toContain("**Blocked.** Compared with openai-codex/gpt-6.0 at abc1234.");
    expect(text).toContain("- Access: margin-as-viewer failed.");
    expect(text).toContain("| Access | 0/1 | all |");
    expect(text).toContain("| Numbers | 1/1 | as many as before |");
    expect(text).toContain("Passed before and fail now: margin-as-viewer.");
    expect(text).toContain(
      "| margin-as-viewer | Access | **fail** | 2/3 | A \\| result holds it. |",
    );
    expect(text).toContain("| net-revenue | Numbers | pass | 3/3 |  |");
  });

  it("marks a full run without a baseline as diagnostic, not merge evidence", () => {
    const markdown = toMarkdown(report([revenue]));
    expect(markdown).toContain("Diagnostic only");
    expect(markdown).toContain("No baseline");
    expect(markdown).not.toContain("Not blocked");
  });

  it("keeps the human rubric separate from its automated result", () => {
    const now = report([{ ...revenue, review: "Did the prose identify the largest channel?" }]);
    expect(toMarkdown(now, now)).toContain("Human review required");
    expect(toMarkdown(now, now)).toContain("Did the prose identify the largest channel?");
  });

  it("needs full three-run reports with the same case names, kinds, and scoring version", () => {
    const full = report([revenue]);
    const partial = { ...full, selection: "selected" as const };
    const short = report([{ ...revenue, runs: [[]] }]);
    const old = { ...full, suite: "v1" };
    const other = report([{ ...revenue, name: "other" }]);
    for (const [now, baseline] of [
      [partial, full],
      [short, full],
      [full, partial],
      [full, old],
      [full, other],
    ]) {
      if (now === undefined || baseline === undefined) {
        throw new Error("Both reports are required.");
      }
      expect(toMarkdown(now, baseline)).toContain("Diagnostic only");
      expect(toMarkdown(now, baseline)).not.toContain("Not blocked");
    }
    expect(toMarkdown(full, full)).toContain("Not blocked");
  });
});
