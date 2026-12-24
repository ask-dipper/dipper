// What a developer can do on a Dagster that starts loads and allows nothing else
// (docs/dagster-conventions.md#a-start-only-connection), beside the same page on one that allows all.
import type { LoadList } from "@dipper/core/browser";
import { render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { sampleApi } from "../../../../stories/sample.ts";
import { ACME_LOADS, HEALTH_NOW, START_ONLY_LOADS } from "../../../../stories/sample-health.ts";
import { ACME_RUNS, getSampleRun, START_ONLY_RUNS } from "../../../../stories/sample-runs.ts";
import { DataHealthPage } from "./data-health.tsx";
import { RunDetails } from "./run-details.tsx";

const timezone = "America/New_York";
const HOW_OFTEN = { name: /^How often Shopify orders/u };

async function showLoads(loads: LoadList): Promise<void> {
  const api = sampleApi({
    calendar: async () => Promise.resolve({ weekStart: "monday", timezone }),
    listLoads: async () => Promise.resolve(loads),
  });
  render(<DataHealthPage api={api} runsLoads now={HEALTH_NOW} />);
  await screen.findByRole("button", { name: /^Run Shopify orders Keep up to date now/u });
}

it("offers Run now, and a schedule's control only where it can be changed", async () => {
  await showLoads(ACME_LOADS);
  expect(screen.queryAllByRole("button", HOW_OFTEN).length).toBeGreaterThan(0);
});

it("shows a schedule it can't change as plain words", async () => {
  await showLoads(START_ONLY_LOADS);
  expect(screen.queryAllByRole("button", HOW_OFTEN)).toHaveLength(0);
  expect(screen.getByText("Hourly")).toBeTruthy();
});

it("offers Cancel only on a run it can cancel", () => {
  const actions = {
    getRun: getSampleRun,
    cancelRun: async () => Promise.resolve(),
    changed: () => undefined,
  };
  const running = ({ runs }: typeof ACME_RUNS) => runs.filter(({ status }) => status === "running");
  const show = (from: typeof ACME_RUNS) =>
    running(from).map((run) => (
      <RunDetails
        key={run.id}
        title="Shopify sessions"
        run={run}
        clock={{ now: HEALTH_NOW, timezone }}
        actions={actions}
      />
    ));
  const { rerender } = render(show(ACME_RUNS));
  expect(screen.getByRole("button", { name: /Cancel/u })).toBeTruthy();
  rerender(show(START_ONLY_RUNS));
  expect(screen.queryByRole("button", { name: /Cancel/u })).toBeNull();
});

it("shows a failed location alongside a healthy load", async () => {
  const message = "Dipper Connectors failed to load imports: timed out.";
  await showLoads({ ...ACME_LOADS, failedLocations: [{ location: "imports", message }] });
  expect(screen.getByText(message)).toBeTruthy();
});
