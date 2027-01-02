// What the Data health page says dbt checks left in the warehouse, and to whom.
import { expect, it } from "bun:test";
import { render, screen, within } from "@testing-library/react";
import { HEALTH_NOW, SAMPLE_CHECK_TABLES } from "../../../../stories/sample-health.ts";
import { sampleApi } from "../../../../stories/sample.ts";
import { failing } from "../../../../test/client/fake-api.ts";
import { DataHealthPage } from "./data-health.tsx";

const TITLE = "Test copies";

it("lists each check with its state, age, end and size, and the total", async () => {
  render(<DataHealthPage api={sampleApi()} runsLoads now={HEALTH_NOW} />);
  const card = within(await screen.findByRole("region", { name: TITLE }));
  const row = async (name: string) =>
    (await card.findByRole("rowheader", { name })).closest("tr")?.textContent;

  expect(await row("fct_refunds")).toContain("KeptFailed 3 days agoNov 24, 11:20 AM6.2 GB");
  expect(await row("dim_customers")).toContain("The next cleanup1.6 GB");
  expect(await row("production_check_project_2f9c")).toContain("Someone deletes it41 GB");
  expect(card.getByText(/^50 GB in all\. Checked/u)).not.toBeNull();
});

it("says expired tables wait for the setting where the workspace only reports", async () => {
  const listCheckTables = async () => Promise.resolve({ ...SAMPLE_CHECK_TABLES, deletes: false });
  render(<DataHealthPage api={sampleApi({ listCheckTables })} runsLoads now={HEALTH_NOW} />);
  expect(await screen.findByText("Someone turns cleanup on")).not.toBeNull();
});

it("says so when nothing has looked yet, and when nothing is left", async () => {
  const none = async () => Promise.resolve({ checks: [] });
  const { unmount } = render(
    <DataHealthPage api={sampleApi({ listCheckTables: none })} runsLoads now={HEALTH_NOW} />,
  );
  expect(await screen.findByText(/hasn’t looked for test copies yet/u)).not.toBeNull();
  unmount();
  const clean = async () => Promise.resolve({ asOf: HEALTH_NOW.toISOString(), checks: [] });
  render(<DataHealthPage api={sampleApi({ listCheckTables: clean })} runsLoads now={HEALTH_NOW} />);
  expect(await screen.findByText("No test copies are left.")).not.toBeNull();
});

it("shows no card to a viewer, or without Dagster", async () => {
  const { unmount } = render(<DataHealthPage api={sampleApi()} now={HEALTH_NOW} />);
  await screen.findByRole("region", { name: "Loads" });
  expect(screen.queryByRole("region", { name: TITLE })).toBeNull();
  unmount();
  const listCheckTables = failing("Set DIPPER_DAGSTER_URL.", "not_set_up");
  render(<DataHealthPage api={sampleApi({ listCheckTables })} runsLoads now={HEALTH_NOW} />);
  await screen.findAllByText(/Shopify/u);
  expect(screen.queryByRole("region", { name: TITLE })).toBeNull();
});
