// What the Data health page says when the server can't list loads.
import { expect, it } from "bun:test";
import { render, screen } from "@testing-library/react";
import { sampleApi } from "../../../../stories/sample.ts";
import { failing } from "../../../../test/client/fake-api.ts";
import { DataHealthPage } from "./data-health.tsx";

it.each([
  "Loads aren't set up here. Set DIPPER_DAGSTER_URL.",
  "This workspace runs Pipelines toolkit 7.2.0, and Dipper's source and load commands need 7.3.0 or later.",
])("shows the server's own reason that loads aren't listed: %s", async (reason) => {
  render(<DataHealthPage api={sampleApi({ listLoads: failing(reason, "not_set_up") })} />);
  expect(await screen.findByText(reason)).not.toBeNull();
});
