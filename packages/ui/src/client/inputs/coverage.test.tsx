import { App, inputsToSearch } from "@dipper/core/browser";
import { Value } from "typebox/value";
import fixture from "../../../../../fixtures/card-filters.json" with { type: "json" };
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { fakeApi, fakeDatasets, THEME } from "../../../test/client/fake-api.ts";
import { pickChoice } from "../../../test/client/pick-choice.ts";
import { sampleApi } from "../../../stories/sample.ts";
import { AppView } from "../app-view/app-view.tsx";

const app: App = {
  id: "sales",
  title: "Sales",
  inputs: {
    buyers: {
      label: "Buyers",
      type: "select",
      multiple: true,
      segments: true,
      options: ["orders.large", "orders.repeat"],
      default: ["orders.large"],
    },
    floor: { type: "number" },
  },
  datasets: {
    sales: { measures: ["orders.count"], segmentInputs: ["$buyers"] },
    cost: { measures: ["ads.cost"] },
    ratio: { source: "derived", sql: "SELECT * FROM sales CROSS JOIN cost" },
  },
  layout: [
    {
      id: "ratio",
      title: "Ratio",
      type: "table",
      dataset: "ratio",
      at: { x: 0, y: 0, w: 6, h: 6 },
    },
    { id: "cost", title: "Spend", type: "table", dataset: "cost", at: { x: 6, y: 0, w: 6, h: 6 } },
  ],
};
const props = {
  app,
  theme: THEME,
  weekStart: "monday",
  timezone: "America/New_York",
  api: fakeApi({}),
} as const;

it("sends the same atomic change as chat on the shared two-card sales fixture", async () => {
  const page = fixture.app;
  if (!Value.Check(App, page)) {
    throw new Error("Invalid shared app fixture");
  }
  const edit = vi.fn(async () => Promise.resolve());
  const filters = async () =>
    Promise.resolve({
      inputs: page.inputs,
      cubes: [],
      targets: ["orders", "other"].map((card) => ({
        card,
        input: "market",
        source: "totals",
        field: null,
        connected: false,
        fields: [{ name: "orders.country", title: "Country" }],
      })),
    });
  render(
    <AppView
      {...props}
      api={fakeApi({ filters })}
      app={page}
      edit={edit}
      onInputsChange={() => undefined}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Market, All" }));
  fireEvent.click(await screen.findByRole("radio", { name: "US" }));
  fireEvent.click(screen.getByLabelText("Filter settings"));
  fireEvent.click(screen.getByText("Use current selection"));
  fireEvent.click(screen.getByLabelText("Require a selection"));
  fireEvent.click(screen.getByLabelText("Filter settings"));
  await waitFor(() => {
    expect(screen.getByText("Choose cards").closest("button")?.disabled).toBe(false);
  });
  fireEvent.click(screen.getByText("Choose cards"));
  pickChoice(await screen.findByLabelText("Field for Orders (totals)"), "Country");
  fireEvent.click(screen.getByText("Done"));
  fireEvent.click(await screen.findByText("Apply"));
  expect(edit).toHaveBeenCalledWith(fixture.op);
});
it("shows matching coverage and reverse inspection on the command draft", async () => {
  const draft = {
    ...fixture.app,
    ...fixture.draft,
    layout: fixture.app.layout.map((card, i) => ({ ...card, ...fixture.draft.layout[i] })),
  };
  if (!Value.Check(App, draft)) {
    throw new Error("Invalid draft fixture");
  }
  const { container } = render(<AppView {...props} app={draft} />);
  fireEvent.click(screen.getByRole("button", { name: "Market, US" }));
  fireEvent.click(await screen.findByText("Applies to 1 of 2 cards"));
  await waitFor(() => {
    expect(
      container.querySelector('[data-component="orders"]')?.getAttribute("data-filtered"),
    ).toBe("true");
  });
  expect(container.querySelector('[data-component="other"]')?.getAttribute("data-filtered")).toBe(
    "false",
  );
  fireEvent.click(screen.getByText("Done"));
  fireEvent.click(await screen.findByText("Cancel"));
  fireEvent.click(await screen.findByRole("button", { name: "Filters for Orders" }));
  const header = await screen.findByText("Connected filters");
  expect(header.parentElement?.textContent).toContain("Market");
});
it("keeps all multiple selections between compatible operators and resets both operator and value", async () => {
  const report = vi.fn();
  const page: App = {
    ...app,
    inputs: {
      market: { type: "select", multiple: true, options: ["US", "CA"], default: ["US", "CA"] },
    },
  };
  render(<AppView {...props} app={page} onInputsChange={report} />);
  fireEvent.click(screen.getByRole("button", { name: "Market, US, CA" }));
  fireEvent.change(screen.getByLabelText("Filter operator"), { target: { value: "notEquals" } });
  expect(screen.getByRole("option", { name: "starts with" })).toHaveProperty("disabled", true);
  fireEvent.click(screen.getByText("Apply"));
  expect(report).toHaveBeenLastCalledWith({ market: { op: "notEquals", args: ["US", "CA"] } });
  const pill = await screen.findByRole("button", { name: "Market, is not US CA" });
  await waitFor(() => {
    expect(document.activeElement).toBe(pill);
  });
  fireEvent.click(pill);
  fireEvent.click(await screen.findByText("Reset to default"));
  expect(screen.getByLabelText("Filter operator")).toHaveProperty("value", "equals");
  expect(screen.getByLabelText("CA")).toHaveProperty("checked", true);
  fireEvent.click(screen.getByText("Apply"));
  expect(report).toHaveBeenLastCalledWith({});
});
it.each([false, true])(
  "keeps the saved comparison until explicitly overridden and restores it on reset (mixed=%s)",
  async (mixed) => {
    const report = vi.fn();
    const source = (operator: "gt" | "lt") => ({
      measures: ["orders.count"],
      filters: [{ member: "orders.size", operator, values: ["$minimum"] }],
    });
    const page: App = {
      ...app,
      inputs: { minimum: { type: "number", default: 10 } },
      datasets: { cost: source("gt"), ratio: source(mixed ? "lt" : "gt") },
    };
    render(<AppView {...props} app={page} onInputsChange={report} />);
    const saved = mixed ? "Use saved operators" : "greater than (saved)";
    const open = async () => {
      fireEvent.click(await screen.findByRole("button", { name: /^Minimum,/ }));
      return screen.getByLabelText("Filter operator");
    };
    await open();
    expect(screen.getByRole("option", { selected: true }).textContent).toBe(saved);
    fireEvent.change(screen.getByLabelText("Minimum"), { target: { value: "20" } });
    fireEvent.click(screen.getByText("Apply"));
    expect(report).toHaveBeenLastCalledWith({ minimum: 20 });
    fireEvent.change(await open(), { target: { value: "equals" } });
    fireEvent.click(screen.getByText("Apply"));
    expect(report).toHaveBeenLastCalledWith({ minimum: { op: "equals", args: [20] } });
    expect(await open()).toHaveProperty("value", "equals");
    fireEvent.click(screen.getByText("Reset to default"));
    expect(screen.getByRole("option", { selected: true }).textContent).toBe(saved);
    expect(screen.getByLabelText("Minimum")).toHaveProperty("value", "10");
    fireEvent.click(screen.getByText("Apply"));
    expect(report).toHaveBeenLastCalledWith({});
  },
);

it("applies empty text, saves it as a default and keeps Clear distinct", async () => {
  const report = vi.fn();
  const edit = vi.fn(async () => Promise.resolve());
  const page: App = {
    ...app,
    inputs: { market: { type: "select", options: { dimension: "orders.region" }, default: "US" } },
  };
  const api = fakeApi({ options: async () => Promise.resolve({ options: ["", "US"] }) });
  render(<AppView {...props} app={page} api={api} edit={edit} onInputsChange={report} />);
  fireEvent.click(screen.getByRole("button", { name: "Market, US" }));
  fireEvent.click(await screen.findByRole("radio", { name: "(empty text)" }));
  fireEvent.click(screen.getByLabelText("Filter settings"));
  fireEvent.click(screen.getByText("Use current selection"));
  fireEvent.click(screen.getByText("Apply"));
  expect(edit).toHaveBeenCalledWith({
    op: "input.configure",
    name: "market",
    set: { default: "" },
    connections: [],
  });
  expect(report).toHaveBeenLastCalledWith({ market: "" });
  fireEvent.click(await screen.findByRole("button", { name: "Market, (empty text)" }));
  expect(await screen.findByRole("radio", { name: "(empty text)" })).toHaveProperty(
    "checked",
    true,
  );
  fireEvent.click(screen.getByText("Clear"));
  fireEvent.click(screen.getByText("Apply"));
  expect(report).toHaveBeenLastCalledWith({ market: null });
});

it("requires a real option after changing a text pattern to static equality", async () => {
  const report = vi.fn();
  const edit = vi.fn(async () => Promise.resolve());
  const page: App = {
    ...app,
    inputs: { market: { type: "select", options: ["US", "CA"], default: "CA" } },
  };
  render(<AppView {...props} app={page} edit={edit} onInputsChange={report} />);
  fireEvent.click(screen.getByRole("button", { name: "Market, CA" }));
  const operator = screen.getByLabelText("Filter operator");
  fireEvent.change(operator, { target: { value: "contains" } });
  fireEvent.change(screen.getByLabelText("Market"), { target: { value: "U" } });
  fireEvent.change(operator, { target: { value: "equals" } });
  await screen.findByRole("radio", { name: "US" });
  expect(screen.queryByRole("radio", { name: "U" })).toBeNull();
  expect(screen.getByText("Apply")).toHaveProperty("disabled", true);
  fireEvent.click(screen.getByLabelText("Filter settings"));
  expect(screen.getByText("Use current selection")).toHaveProperty("disabled", true);
  fireEvent.click(screen.getByLabelText("Filter settings"));
  fireEvent.click(screen.getByRole("radio", { name: "US" }));
  fireEvent.click(screen.getByText("Apply"));
  expect(report).toHaveBeenLastCalledWith({ market: { op: "equals", args: ["US"] } });
  expect(edit).not.toHaveBeenCalled();
});

it("uses saved defaults and explains invalid optional numbers and dates in a shared link", () => {
  window.history.replaceState(null, "", "?amount=US&dates=US");
  const page: App = {
    ...app,
    inputs: {
      amount: { type: "number", default: 5 },
      dates: { type: "date_range", default: { operator: "in_current", unit: "month" } },
    },
  };
  render(<AppView {...props} app={page} />);
  expect(screen.getByText(/older filter choice/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Amount, 5" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Dates, Month to date" })).toBeTruthy();
});
it("explains why a saved numeric rule no longer applies to a SQL parameter", () => {
  const page: App = {
    ...app,
    inputs: { floor: { type: "number", default: 5 } },
    datasets: {
      ...app.datasets,
      ratio: { source: "derived", sql: "SELECT $floor AS floor FROM cost" },
    },
  };
  const url = inputsToSearch(page, { floor: { op: "gt", args: [3] } });
  window.history.replaceState(null, "", `?${url.toString()}`);
  render(<AppView {...props} app={page} />);
  expect(screen.getByText(/older filter choice/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Floor, 5" })).toBeTruthy();
});
it("shows a stale choice notice when an optional select changes", () => {
  window.history.replaceState(null, "", "?market=US");
  const page: App = {
    ...app,
    inputs: { market: { type: "select", multiple: true, options: ["US", "CA"], default: ["CA"] } },
  };
  render(<AppView {...props} app={page} />);
  expect(screen.getByText(/older filter choice/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Market, CA" })).toBeTruthy();
});
it("does not count an unrelated SQL parameter as an unfiltered source", async () => {
  const page: App = {
    ...app,
    datasets: {
      ...app.datasets,
      ratio: { source: "derived", sql: "select *, $floor as floor from sales" },
    },
  };
  render(<AppView {...props} app={page} />);
  fireEvent.click(await screen.findByRole("button", { name: "Filters for Ratio" }));
  await screen.findByText("Connected filters");
  expect(screen.queryByText("Only via sales")).toBeNull();
});
it("offers only compatible segments when adding a new filter in edit mode", async () => {
  const edit = vi.fn(async () => Promise.resolve());
  render(
    <AppView
      {...props}
      app={{
        ...app,
        inputs: {},
        datasets: { ...app.datasets, sales: { measures: ["orders.count"] } },
      }}
      api={sampleApi()}
      edit={edit}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Add segment filter" }));
  fireEvent.click(await screen.findByRole("checkbox", { name: "Returning customers" }));
  fireEvent.click(screen.getByRole("button", { name: "Add filter" }));
  expect(edit).toHaveBeenCalledWith({
    op: "input.add",
    name: "segments",
    input: {
      type: "select",
      label: "Orders segments",
      multiple: true,
      segments: true,
      options: ["orders.returning_customers"],
    },
  });
});

it("applies number rules and date controls", async () => {
  const report = vi.fn();
  const defined: App = {
    ...app,
    inputs: {
      amount: { type: "number", label: "Amount" },
      dates: {
        type: "date_range",
        label: "Dates",
        default: { operator: "in_current", unit: "month" },
      },
    },
  };
  render(<AppView {...props} app={defined} onInputsChange={report} />);
  fireEvent.click(screen.getByRole("button", { name: "Amount, All" }));
  fireEvent.change(screen.getByLabelText("Filter operator"), { target: { value: "between" } });
  fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "0" } });
  fireEvent.change(screen.getByLabelText("Upper bound"), { target: { value: "30" } });
  fireEvent.click(screen.getByText("Apply"));
  expect(report).toHaveBeenLastCalledWith({ amount: { op: "between", args: [0, 30] } });
  await waitFor(() => {
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Amount, between 0 30");
  });
  fireEvent.click(screen.getByRole("button", { name: /^Dates,/ }));
  const dates = within(await screen.findByRole("dialog", { name: "Dates filter" }));
  expect(dates.getAllByText("Dates")).toHaveLength(1);
  fireEvent.click(dates.getByText("Clear"));
  fireEvent.click(screen.getByText("Apply"));
  expect(report).toHaveBeenLastCalledWith({
    dates: null,
    amount: { op: "between", args: [0, 30] },
  });
});
it("opens the current filter's field choices when Edit is clicked during inspection", async () => {
  const edit = vi.fn(async () => Promise.resolve());
  const api = fakeApi({
    filters: async () =>
      Promise.resolve({
        inputs: app.inputs ?? {},
        cubes: [],
        targets: [
          {
            input: "buyers",
            card: "ratio",
            source: "sales",
            connected: true,
            field: "segments",
            fields: [{ name: "segments", title: "Match all" }],
          },
          {
            input: "buyers",
            card: "cost",
            source: "cost",
            connected: true,
            field: null,
            fields: [],
            reason: "This calculation needs the filter.",
          },
        ],
      }),
  });
  const page = <AppView {...props} canEdit api={api} />;
  const { rerender } = render(page);
  fireEvent.click(screen.getByRole("button", { name: "Buyers, Large" }));
  fireEvent.click(await screen.findByText("Applies to 1 of 2 cards"));
  await screen.findByRole("toolbar", { name: "Filter cards" });
  rerender(<AppView {...props} canEdit api={api} edit={edit} />);
  const field = await screen.findByRole("combobox", { name: "Field for Ratio (sales)" });
  expect(field.textContent).toBe("Match all");
  expect(screen.getByText("This calculation needs the filter.")).toBeTruthy();
  expect(screen.getAllByRole("combobox")).toHaveLength(1);
  fireEvent.keyDown(field, { key: "ArrowDown" });
  fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" });
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(field.isConnected).toBe(true);
  pickChoice(field, "Not filtered");
  expect(field.textContent).toBe("Not filtered");
  rerender(page);
  await waitFor(() => {
    expect(screen.queryByRole("combobox")).toBeNull();
  });
  expect(screen.getByText("1 of 2 cards")).toBeTruthy();
  expect(edit).not.toHaveBeenCalled();
});
it("lets viewers inspect both directions but not edit mappings", async () => {
  const api = fakeApi({
    runDataset: fakeDatasets({
      ratio: {
        columns: [{ name: "description", title: "Description", type: "string" }],
        current: { dates: null, rows: [{ description: "Large orders" }], truncated: false },
        comparison: null,
        note: null,
      },
      cost: "empty",
    }),
  });
  const { container } = render(<AppView {...props} api={api} />);
  const content = await screen.findByText("Large orders");
  fireEvent.click(screen.getByRole("button", { name: "Buyers, Large" }));
  expect(screen.queryByLabelText("Filter settings")).toBeNull();
  fireEvent.click(await screen.findByText("Applies to 1 of 2 cards"));
  await screen.findByRole("toolbar", { name: "Filter cards" });
  await waitFor(() => {
    expect(container.querySelector('[data-component="ratio"]')?.getAttribute("data-filtered")).toBe(
      "true",
    );
    expect(container.querySelector('[data-component="cost"]')?.getAttribute("data-filtered")).toBe(
      "false",
    );
  });
  expect(content.isConnected).toBe(true);
  expect(screen.getByText("Only via sales")).toBeTruthy();
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(screen.queryByText("All compatible")).toBeNull();
  fireEvent.click(screen.getByText("Done"));
  fireEvent.click(screen.getByText("Cancel"));
  fireEvent.click(screen.getByRole("button", { name: "Filters for Ratio" }));
  expect(await screen.findByText("Only via sales")).toBeTruthy();
});
it("clears a shared default and resets by removing the override", async () => {
  const report = vi.fn();
  render(<AppView {...props} onInputsChange={report} />);
  fireEvent.click(screen.getByRole("button", { name: "Buyers, Large" }));
  fireEvent.click(await screen.findByText("Clear"));
  fireEvent.click(screen.getByText("Apply"));
  expect(report).toHaveBeenLastCalledWith({ buyers: null });
  fireEvent.click(screen.getByRole("button", { name: "Buyers, All" }));
  fireEvent.click(await screen.findByText("Reset to default"));
  fireEvent.click(screen.getByText("Apply"));
  expect(report).toHaveBeenLastCalledWith({});
});
it("stages per-source edits with defaults, saving nothing on cancel and one combined edit on apply", async () => {
  const edit = vi.fn(async () => Promise.resolve());
  const api = {
    ...props.api,
    filters: async () =>
      Promise.resolve({
        inputs: app.inputs ?? {},
        cubes: [],
        targets: [
          {
            input: "buyers",
            card: "ratio",
            source: "sales",
            connected: true,
            field: "segments",
            fields: [{ name: "segments", title: "Match all" }],
          },
          {
            input: "buyers",
            card: "ratio",
            source: "cost",
            connected: false,
            field: null,
            fields: [],
          },
        ],
      }),
  };
  render(<AppView {...props} api={api} edit={edit} onInputsChange={() => undefined} />);
  fireEvent.click(screen.getByRole("button", { name: "Buyers, Large" }));
  fireEvent.click(await screen.findByRole("checkbox", { name: "Repeat" }));
  fireEvent.click(screen.getByLabelText("Filter settings"));
  fireEvent.click(screen.getByText("Use current selection"));
  fireEvent.click(screen.getByLabelText("Filter settings"));
  fireEvent.click(await screen.findByText("Choose cards"));
  fireEvent.click(await screen.findByText("None"));
  fireEvent.click(screen.getByText("Cancel"));
  expect(edit).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByText("Choose cards"));
  fireEvent.click(await screen.findByText("None"));
  fireEvent.click(screen.getByText("Done"));
  fireEvent.click(await screen.findByText("Apply"));
  expect(edit).toHaveBeenCalledTimes(1);
  expect(edit).toHaveBeenCalledWith({
    op: "input.configure",
    name: "buyers",
    set: { default: ["orders.large", "orders.repeat"] },
    connections: [{ card: "ratio", source: "sales", field: null }],
  });
});
