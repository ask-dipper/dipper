// @vitest-environment happy-dom
import type { UsageStatus } from "@dipper/core/browser";
import { render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import { MAYA } from "../../../../stories/sample.ts";
import { SettingsPage } from "./settings.tsx";

const STATUS: UsageStatus = {
  month: "2026-11",
  spentUsd: 62.5,
  fairUseUsd: 50,
  ceilingUsd: 150,
  percentOfCeiling: 41.7,
  overageUsd: 12.5,
  people: [
    { person: "sam@acme.com", costUsd: 40.25, runs: 31 },
    { person: "maya@acme.com", costUsd: 22.25, runs: 12 },
  ],
};

function show(status: UsageStatus) {
  const api = fakeApi({ usageStatus: async () => Promise.resolve(status) });
  return render(<SettingsPage section="usage" session={MAYA} api={api} />);
}

test("shows an admin the month's AI spend against fair use and the ceiling, and each person's share", async () => {
  show(STATUS);
  expect(await screen.findByRole("heading", { level: 2, name: "Usage" })).toBeDefined();
  // The heading shows while the month still loads.
  const month = await screen.findByRole("region", { name: "November 2026" });
  expect(within(month).getByText("$62.50")).toBeDefined();
  expect(within(month).getByText("$50.00")).toBeDefined();
  expect(within(month).getByText("$150.00")).toBeDefined();
  expect(within(month).getByText("41.7% of the ceiling")).toBeDefined();
  expect(within(month).getByText("$12.50")).toBeDefined();
  const people = screen.getByRole("region", { name: "By person" });
  const rows = within(people)
    .getAllByRole("row")
    .map((row) => row.textContent);
  expect(rows).toEqual(["PersonAnswersAI cost", "sam@acme.com31$40.25", "maya@acme.com12$22.25"]);
});

test("says when the config sets no caps", async () => {
  show({ ...STATUS, fairUseUsd: null, ceilingUsd: null, percentOfCeiling: null, overageUsd: 0 });
  const month = await screen.findByRole("region", { name: "November 2026" });
  expect(within(month).getAllByText("Not set")).toHaveLength(2);
});
