// The models with a refresh rule on Data health: who sees them, and what each needs.
import { expect, it, mock } from "bun:test";
import { render, screen, waitFor, within } from "@testing-library/react";
import { HEALTH_NOW } from "../../../../stories/sample-health.ts";
import { SAMPLE_STANDINGS } from "../../../../stories/sample-rule.ts";
import { sampleApi } from "../../../../stories/sample.ts";
import { DataHealthPage } from "./data-health.tsx";

const heading = { name: "Refresh rules" };

it("says which models wait, how old their data is, and what needs someone", async () => {
  const api = sampleApi({ listRefreshRules: async () => Promise.resolve(SAMPLE_STANDINGS) });
  render(<DataHealthPage api={api} runsLoads now={HEALTH_NOW} />);
  await screen.findByRole("heading", heading);

  const link = screen.getByRole("link", { name: "fct_attribution" });
  expect(link.getAttribute("href")).toBe("/data/models/fct_attribution");
  const rows = screen
    .getAllByRole("listitem")
    .filter((row) => within(row).queryByRole("link", { name: "fct_attribution" }) !== null);
  const row = within(rows[0] ?? document.body);
  expect(row.getByText("Waiting")).not.toBeNull();
  expect(row.getByText(/Its oldest data was loaded .*4:00 AM/i)).not.toBeNull();
  expect(row.getByText(/last run failed, so it waits until one succeeds/)).not.toBeNull();
});

it("shows nothing where no model has a rule, or to someone who may not set one", async () => {
  const listRefreshRules = mock(async () => Promise.resolve({ rules: [] }));
  const { unmount } = render(
    <DataHealthPage api={sampleApi({ listRefreshRules })} runsLoads now={HEALTH_NOW} />,
  );
  await waitFor(() => {
    expect(listRefreshRules).toHaveBeenCalled();
  });
  expect(screen.queryByRole("heading", heading)).toBeNull();
  unmount();

  const unread = mock(async () => Promise.resolve(SAMPLE_STANDINGS));
  render(<DataHealthPage api={sampleApi({ listRefreshRules: unread })} now={HEALTH_NOW} />);
  await screen.findByRole("heading", { name: "Loads" });
  expect(unread).not.toHaveBeenCalled();
});
