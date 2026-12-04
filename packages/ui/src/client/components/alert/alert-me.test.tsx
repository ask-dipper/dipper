// @vitest-environment happy-dom
import type { App } from "@dipper/core/browser";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { ApiError, type AppApi } from "../../api.ts";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import { PageProvider } from "../../page.ts";
import { AlertMe } from "./alert-me.tsx";

const app: App = {
  id: "weekly-sales",
  title: "Weekly sales",
  datasets: { totals: { measures: ["sales.net_revenue"] } },
  layout: [],
};

function draw(api: AppApi, dataset: string | null = "totals") {
  const page = {
    app,
    api,
    inputs: { channel: "web" },
    slotMap: {},
    datasets: new Map(),
    weekStart: "monday" as const,
    timezone: "America/New_York",
  };
  render(
    <PageProvider value={page}>
      <AlertMe dataset={dataset ?? undefined} title="Net revenue" />
    </PageProvider>,
  );
}

const start = {
  query: { measures: ["sales.net_revenue"] },
  measures: [{ name: "sales.net_revenue", title: "Net revenue" }],
};

test("opens the form over the dataset with the page's input values", async () => {
  const alertFromDataset = vi.fn(async () => Promise.resolve(start));
  draw(fakeApi({ alertFromDataset }));
  expect(alertFromDataset).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Alert me" }));
  expect(await screen.findByLabelText("Threshold")).toBeDefined();
  expect(alertFromDataset).toHaveBeenCalledWith("weekly-sales", "totals", { channel: "web" });
  expect(screen.getByRole("dialog").textContent).toContain(
    "Net revenue for the dates and filters on the page now, as one number.",
  );
});

test("says why a dataset can't start an alert", async () => {
  const alertFromDataset = async () =>
    Promise.reject(new ApiError("An alert can't start from one yet."));
  draw(fakeApi({ alertFromDataset }));
  fireEvent.click(screen.getByRole("button", { name: "Alert me" }));
  expect((await screen.findByRole("alert")).textContent).toBe("An alert can't start from one yet.");
});

test("isn't offered on a component with no dataset, or where the page can't make alerts", () => {
  draw(fakeApi({}), null);
  expect(screen.queryByRole("button", { name: "Alert me" })).toBeNull();
  cleanup();
  const { runDataset, options } = fakeApi({});
  draw({ runDataset, options });
  expect(screen.queryByRole("button", { name: "Alert me" })).toBeNull();
});
