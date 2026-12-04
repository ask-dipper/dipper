// @vitest-environment happy-dom
import type { AnalysisResult } from "@dipper/core/browser";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { AnalysisCard } from "./analysis.tsx";
import { ActivityLine } from "./messages.tsx";
import { rowsOf } from "./rows.ts";
import { chatReducer, EMPTY_VIEW } from "./state.ts";

const result: AnalysisResult = {
  label: "Analysis",
  verdict: "Net revenue averaged 1,149 higher, but the difference could be chance.",
  strength: { label: "Difference in averages", value: 1148.9125000000022, p_value: null },
  confidence: { label: "Could be chance", value: null, p_value: 0.3822843822843822 },
  method: {
    name: "Bootstrap mean difference and Mann-Whitney U",
    points: 16,
    settings: { resamples: 2000, baseline_points: 16 },
    notes: ["This treats each row as independent of the others."],
  },
  warnings: ["Unfinished periods were left out."],
  table: { columns: [], rows: [], truncated: false },
};

it("says the verdict and how sure it is, and keeps the method for whoever opens it", () => {
  render(<AnalysisCard result={result} />);
  const card = screen.getByRole("region", { name: "Analysis" });
  expect(screen.getByText("Analysis").title).toBe(result.method.name);
  expect(screen.getByText("Could be chance")).toBeTruthy();
  expect(screen.getByText(result.verdict)).toBeTruthy();
  expect(screen.getByText("Unfinished periods were left out.")).toBeTruthy();
  // Nothing a statistician would say shows until it is asked for.
  expect(card.textContent).not.toMatch(/p = |Mann-Whitney|1148|independent/);
  const how = screen.getByRole("button", { name: "How this was worked out" });
  expect(how.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(how);
  expect(how.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByText(`${result.method.name} · 16 observations`)).toBeTruthy();
  expect(screen.getByText("Difference in averages: 1,148.91 · p = 0.38")).toBeTruthy();
  expect(screen.getByText("This treats each row as independent of the others.")).toBeTruthy();
  expect(screen.getByText("Baseline points")).toBeTruthy();
  expect(screen.getByText("2,000")).toBeTruthy();
});

it("lists the unusual periods with what they were against what was expected", () => {
  const unusual: AnalysisResult = {
    ...result,
    verdict: "1 of 2 days was unusual for Orders.",
    strength: { label: "Share of periods that are unusual", value: 0.5, p_value: null },
    confidence: { label: "1 unusual", value: null, p_value: null },
    table: {
      columns: [
        { name: "period", title: "Period", type: "time" },
        { name: "value", title: "Value", type: "number" },
        { name: "lower", title: "Lower", type: "number" },
        { name: "upper", title: "Upper", type: "number" },
        { name: "unusual", title: "Unusual", type: "boolean" },
      ],
      rows: [
        { period: "2026-11-26T00:00:00.000", value: 540, lower: 520, upper: 610, unusual: false },
        { period: "2026-11-27T00:00:00.000", value: 812.4, lower: 520, upper: 610, unusual: true },
      ],
      truncated: false,
    },
    events: [
      {
        period: "2026-11-27T00:00:00.000",
        events: [
          {
            id: "bf",
            type: "promotion",
            title: "Black Friday sale",
            dates: { start: "2026-11-27" },
            added: { by: "sam@acme.com", at: "2026-11-01" },
          },
        ],
      },
    ],
  };
  render(<AnalysisCard result={unusual} />);
  const items = screen.getAllByRole("listitem").map((item) => item.textContent);
  expect(items).toEqual([
    "Nov 27, 2026: 812.4, against an expected 520 to 610 · Black Friday sale",
  ]);
});

it("leaves out how sure it is for a result saved before methods said so in plain words", () => {
  render(
    <AnalysisCard
      result={{
        ...result,
        confidence: { label: "uncertain", value: null, p_value: 0.4 },
        method: { name: "Old", points: 3, settings: {} },
      }}
    />,
  );
  expect(screen.queryByText("uncertain")).toBeNull();
});

it("keeps Analysis through live events and restored conversation history", () => {
  const started = chatReducer(EMPTY_VIEW, {
    type: "event",
    event: { type: "tool_start", tool: "stats.trend", callId: "a" },
  });
  const ended = chatReducer(started, {
    type: "event",
    event: { type: "tool_end", tool: "stats.trend", callId: "a", ok: true, analysis: result },
  });
  const step = { callId: "a", tool: "stats.trend", ok: true };
  expect(rowsOf(ended)).toContainEqual({ kind: "steps", steps: [step], analyses: [result] });
  const restored = rowsOf({
    ...EMPTY_VIEW,
    history: [
      { type: "tool", callId: "a", tool: "stats.trend" },
      { type: "tool_result", callId: "a", ok: true, analysis: result },
    ],
  });
  expect(restored).toEqual([{ kind: "steps", steps: [step], analyses: [result] }]);
});

it("keeps an analysis out of the conversation until its activity is opened", async () => {
  const steps = [{ callId: "a", tool: "stats.compare", ok: true }];
  render(<ActivityLine steps={steps} analyses={[result]} />);
  expect(screen.queryByRole("region", { name: "Analysis" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /View activity/ }));
  expect(await screen.findByRole("region", { name: "Analysis" })).toBeTruthy();
  expect(screen.getByText(result.verdict)).toBeTruthy();
});
