import type { ToolkitRelease } from "@dipper/core/browser";
import { render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { StackSection } from "./stack.tsx";

const release = (version: string, more: Partial<ToolkitRelease> = {}): ToolkitRelease => ({
  version,
  breaking: false,
  needsSteps: false,
  notes: "- A change.",
  ...more,
});
const PLAIN = release("2.2.0");
const STEPS = release("2.3.0", { needsSteps: true });
const BREAKING = release("2.4.0", { breaking: true, needsSteps: true });

it.each([
  [[PLAIN], "2.2.0 available", []],
  [[PLAIN, STEPS], "2.3.0 available · Needs steps", ["Needs steps"]],
  [[PLAIN, STEPS, BREAKING], "2.4.0 available · Breaking", ["Breaking", "Needs steps"]],
])("warns what an upgrade asks for: %#", async (newer, chip, marks) => {
  const connectors = { pinned: "2.1.0", latest: newer.at(-1)?.version ?? "", newer };
  const api = { getStack: async () => Promise.resolve({ dipper: "0.0.7", connectors }) };
  render(<StackSection api={api} />);
  const summary = await screen.findByText(chip);
  expect(summary.className.includes("text-warning")).toBe(marks.length > 0);
  const shown = screen.queryAllByText(/^(?:Breaking|Needs steps)$/u);
  expect(shown.map((mark) => mark.textContent)).toEqual(marks);
});
