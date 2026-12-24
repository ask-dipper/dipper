// What the Data health page says when the server can't list loads. Every role opens the page, so
// only a developer reads the server's reason, which can name settings and paths on the server.
import { expect, it } from "bun:test";
import { render, screen } from "@testing-library/react";
import { sampleApi } from "../../../../stories/sample.ts";
import { failing } from "../../../../test/client/fake-api.ts";
import { DataHealthPage } from "./data-health.tsx";

const NO_DAGSTER = "Loads aren't set up here. Set DIPPER_DAGSTER_URL.";
const OLD_TOOLKIT = "This workspace runs Dipper Connectors 7.2.0, and Dipper needs 7.3.0 or later.";

it.each([
  ["a viewer", false],
  ["a developer", true],
])("tells %s in one plain line that there is no Dagster", async (_, runsLoads) => {
  const api = sampleApi({
    listLoads: failing(NO_DAGSTER, "not_set_up"),
    runHistory: failing("Runs aren't set up here. Set DIPPER_DAGSTER_URL.", "not_set_up"),
  });
  render(<DataHealthPage api={api} runsLoads={runsLoads} />);
  expect(await screen.findByText("Loads aren’t connected on this Dipper.")).not.toBeNull();
  expect(screen.queryByText(/DIPPER_DAGSTER_URL/u)).toBeNull();
});

it("gives a developer the server's reason when Dagster is there but the toolkit is too old", async () => {
  const api = sampleApi({ listLoads: failing(OLD_TOOLKIT, "not_set_up") });
  render(<DataHealthPage api={api} runsLoads />);
  expect(await screen.findByText(OLD_TOOLKIT)).not.toBeNull();
});

it("tells a viewer in plain words who can fix it, without the server's reason", async () => {
  const api = sampleApi({ listLoads: failing(OLD_TOOLKIT, "not_set_up") });
  render(<DataHealthPage api={api} />);
  expect(
    await screen.findByText(
      "Loads can’t be shown until whoever hosts this workspace updates its setup.",
    ),
  ).not.toBeNull();
  expect(screen.queryByText(OLD_TOOLKIT)).toBeNull();
});
