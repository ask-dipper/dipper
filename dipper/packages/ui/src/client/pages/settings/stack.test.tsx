import type { StackInfo, ToolkitRelease } from "@dipper/core/browser";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { StackSection } from "./stack.tsx";

const release = (version: string, more: Partial<ToolkitRelease> = {}): ToolkitRelease => ({
  version,
  breaking: false,
  needsSteps: false,
  notes: "- A change. Upgrade step: none.",
  ...more,
});
const PLAIN = release("2.2.0");
const STEPS = release("2.3.0", {
  needsSteps: true,
  notes: "- Adds a new setting. Upgrade step: set `NEW_FLAG=1`.",
});
const BREAKING = release("2.4.0", {
  breaking: true,
  needsSteps: true,
  notes: "- Breaking: renames `foo` to `bar`. Upgrade step: update scripts calling `foo`.",
});

it.each([
  [[PLAIN], "2.2.0 available", "Update available — restart only", false],
  [[PLAIN, STEPS], "2.3.0 available · Needs steps", "Update available — steps required", true],
  [[PLAIN, STEPS, BREAKING], "2.4.0 available · Breaking", "Breaking update available", true],
])("shows update status and warnings clearly: %#", async (newer, chip, heading, isWarning) => {
  const connectors = { pinned: "2.1.0", latest: newer.at(-1)?.version ?? "", newer };
  const api = {
    getStack: async (): Promise<StackInfo> =>
      Promise.resolve({
        dipper: { running: "0.14.0", latest: "0.14.0", newer: [] },
        connectors,
        source: "github",
        checkedAt: "2026-12-28T15:00:00.000Z",
      }),
  };
  render(<StackSection api={api} />);
  const summary = await screen.findByText(chip);
  expect(summary.className.includes("text-warning")).toBe(isWarning);
  expect(screen.getByText(heading)).toBeTruthy();
  expect(screen.queryByText("Before you update") !== null).toBe(isWarning);
});

it("shows Dipper updates, pending restarts, and lets users re-check", async () => {
  const calls: boolean[] = [];
  const api = {
    getStack: async (refresh = false): Promise<StackInfo> => {
      calls.push(refresh);
      return Promise.resolve({
        dipper: {
          running: "0.13.0",
          pinned: "0.14.0",
          latest: "0.14.0",
          newer: [
            release("0.14.0", {
              breaking: true,
              needsSteps: true,
              notes:
                "- Breaking: changes `stack.get`. Upgrade step: read `dipper.running`.\n- Faster loads. Upgrade step: none.",
            }),
          ],
        },
        source: "local",
      });
    },
  };
  render(<StackSection api={api} />);
  expect(await screen.findByText("0.14.0 available · Breaking")).toBeTruthy();
  expect(screen.getByText("Pinned to 0.14.0 · Restart pending")).toBeTruthy();
  expect(screen.getByText("From local release notes")).toBeTruthy();
  expect(screen.getByText("Missing Dipper changes")).toBeTruthy();
  expect(screen.getAllByText("read `dipper.running`.").length).toBeGreaterThan(0);

  fireEvent.click(screen.getByRole("button", { name: "Check for updates" }));
  await screen.findByText("0.14.0 available · Breaking");
  expect(calls).toEqual([false, true]);
});
