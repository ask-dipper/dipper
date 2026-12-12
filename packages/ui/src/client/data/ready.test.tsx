// @vitest-environment happy-dom
// The ready signal headless exports wait for (concept/apps.md#headless-rendering).
import type { App, DatasetResult } from "@dipper/core/browser";
import { act, render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../api.ts";
import { fakeApi, THEME, CALENDAR } from "../../../test/client/fake-api.ts";
import { AppView } from "../app-view/app-view.tsx";
import * as frames from "../components/frame.tsx";

const app: App = {
  id: "sales",
  title: "Sales",
  inputs: { channel: { type: "select", options: { dimension: "orders.channel" } } },
  datasets: { totals: { measures: ["orders.count"] }, margins: { measures: ["orders.margin"] } },
  layout: [
    {
      id: "orders",
      type: "kpi",
      at: { x: 0, y: 0, w: 6, h: 8 },
      dataset: "totals",
      field: "orders.count",
    },
    {
      id: "margin",
      type: "kpi",
      at: { x: 6, y: 0, w: 6, h: 8 },
      dataset: "margins",
      field: "orders.margin",
    },
  ],
};

const result: DatasetResult = {
  columns: [{ name: "orders.count", title: "Orders Count", type: "number" }],
  current: { dates: null, rows: [{ "orders.count": 3 }], truncated: false },
  comparison: null,
  note: null,
};

/** Draws the app with each dataset, and the channel options, waiting until the test settles it. */
function renderApp(target: App = app) {
  const totals = Promise.withResolvers<DatasetResult>();
  const margins = Promise.withResolvers<DatasetResult>();
  const options = Promise.withResolvers<{ options: string[] }>();
  const api = fakeApi({
    runDataset: async (_app, dataset) => (dataset === "totals" ? totals : margins).promise,
    options: async () => options.promise,
  });
  const { container } = render(<AppView app={target} theme={THEME} {...CALENDAR} api={api} />);
  // Components report they've drawn on an animation frame, so give them a moment. Not being
  // ready waits only that moment; being ready may take longer on a busy machine, such as CI's.
  const readyWithin = async (timeout: number): Promise<boolean> =>
    waitFor(
      () => {
        expect(container.querySelector("[data-ready]")).not.toBeNull();
      },
      { timeout },
    ).then(
      () => true,
      () => false,
    );
  const readySoon = async (): Promise<boolean> => readyWithin(300);
  const ready = async (): Promise<boolean> => readyWithin(5000);
  return { totals, margins, options, readySoon, ready };
}

describe("the ready signal", () => {
  it("draws a late tile without drawing its finished neighbor again", async () => {
    const draw = vi.spyOn(frames, "Frame");
    const { totals, margins, options, ready } = renderApp();
    await act(async () => {
      options.resolve({ options: ["Web"] });
      totals.resolve(result);
      await totals.promise;
    });
    expect(draw.mock.calls.some(([props]) => props.id === "orders")).toBe(true);
    draw.mockClear();
    margins.resolve(result);
    expect(await ready()).toBe(true);
    const drawn = draw.mock.calls.map(([props]) => props.id);
    expect(drawn).toContain("margin");
    expect(drawn).not.toContain("orders");
  });

  it("waits until every dataset has loaded or failed and every component has drawn", async () => {
    const page = renderApp();
    page.options.resolve({ options: ["online"] });
    page.totals.resolve(result);
    expect(await page.readySoon()).toBe(false);
    page.margins.reject(new ApiError("Cube didn't answer."));
    expect(await page.ready()).toBe(true);
  });

  it("waits for a select's options from Cube", async () => {
    const page = renderApp();
    page.totals.resolve(result);
    page.margins.resolve(result);
    expect(await page.readySoon()).toBe(false);
    page.options.resolve({ options: ["online"] });
    expect(await page.ready()).toBe(true);
  });

  it("is ready at once for an app with nothing to load", () => {
    const { container } = render(
      <AppView
        app={{ id: "empty", title: "Empty", layout: [] }}
        theme={THEME}
        {...CALENDAR}
        api={fakeApi({})}
      />,
    );
    expect(container.querySelector("[data-ready]")).not.toBeNull();
  });
});
