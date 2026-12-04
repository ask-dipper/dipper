// @vitest-environment happy-dom
import type { MetricList } from "@dipper/core/browser";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import type { Api } from "../../api.ts";
import { PageChatProvider, type PageChat } from "../../page-chat.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { failing, fakeApi } from "../../../../test/client/fake-api.ts";
import { ACME_METRICS, ACME_TERMS } from "../../../../stories/sample-metrics.ts";
import { MetricsPage } from "./metrics.tsx";

function acme(commands: Partial<Api> = {}): Api {
  return fakeApi({
    listMetrics: async () => Promise.resolve(ACME_METRICS),
    listTerms: async () => Promise.resolve(ACME_TERMS),
    ...commands,
  });
}

const list = async () => within(await screen.findByRole("region", { name: "Metric list" }));
const rowTitles = async () =>
  (await list()).getAllByRole("button").map((row) => row.querySelector("strong")?.textContent);
const detail = async (title: string) => screen.findByRole("region", { name: title });
const terms = () => screen.getByRole("region", { name: "Not tracked yet" });

beforeEach(() => {
  window.history.replaceState(null, "", "/metrics");
  document.title = "Dipper";
});

test("lists every metric with its icon, title, and description, in the model's order", async () => {
  render(<MetricsPage api={acme()} />);
  expect(await rowTitles()).toEqual([
    "Net revenue",
    "Gross revenue",
    "Returns",
    "Orders",
    "New customers",
    "Repeat rate",
  ]);
  const row = (await list()).getByRole("button", { name: /Orders/ });
  expect(row.textContent).toContain("Orders placed, not counting test or cancelled orders.");
  expect(row.querySelector("svg")).not.toBeNull();
});

test("shows a target under its metric, not as a row of its own", async () => {
  render(<MetricsPage api={acme()} />);
  expect(await rowTitles()).not.toContain("Revenue target");
  const shown = await detail("Net revenue");
  expect(within(shown).getByText("Revenue target")).toBeDefined();
  expect(shown.textContent).toContain("The monthly revenue target by channel");
});

test("shows every field of the picked metric", async () => {
  render(<MetricsPage api={acme()} />);
  const shown = await detail("Net revenue");
  const text = shown.textContent;
  expect(shown.querySelector("svg")).not.toBeNull();
  expect(text).toContain("Order revenue after discounts, refunds, and returns");
  for (const alias of ["revenue", "sales", "net sales"]) {
    expect(within(shown).getByText(alias)).toBeDefined();
  }
  expect(text).toContain("Higher is better");
  for (const dimension of ["Sales channel", "Product", "Discount code", "Order date"]) {
    expect(within(shown).getAllByText(dimension).length).toBeGreaterThan(0);
  }
  expect(text).toContain("Wholesale orders count on the day they're invoiced");
});

test("links each app that uses the metric to its page", async () => {
  render(<MetricsPage api={acme()} />);
  const shown = await detail("Net revenue");
  const link = within(shown).getByRole("link", { name: "Weekly sales" });
  expect(link.getAttribute("href")).toBe("/apps/weekly-sales");
  expect(within(shown).getByRole("link", { name: "Daily pulse" })).toBeDefined();
  fireEvent.click(link);
  expect(window.location.pathname).toBe("/apps/weekly-sales");
});

test("shows a picked metric and puts it in the address", async () => {
  render(<MetricsPage api={acme()} />);
  fireEvent.click((await list()).getByRole("button", { name: /Returns/ }));
  const shown = await detail("Returns");
  expect(shown.textContent).toContain("Lower is better");
  expect(shown.textContent).toContain("Loop Returns sends returns a day late");
  expect(window.location.hash).toBe("#sales.returns");
  expect((await list()).getByRole("button", { name: /Returns/ }).getAttribute("aria-current")).toBe(
    "true",
  );
});

test("leaves out the direction of a metric without one, and says no app uses it", async () => {
  render(<MetricsPage api={acme()} />);
  fireEvent.click((await list()).getByRole("button", { name: /Repeat rate/ }));
  const shown = await detail("Repeat rate");
  expect(shown.textContent).not.toMatch(/is better/);
  expect(shown.textContent).toContain("No app uses it yet.");
  expect(shown.querySelector("svg")).not.toBeNull();
});

test("shows area headings and their metrics when browsing all metrics", async () => {
  render(<MetricsPage api={acme()} />);
  const catalog = await list();
  expect(catalog.getAllByRole("heading").map((heading) => heading.textContent)).toEqual([
    "Sales",
    "Orders",
    "Customers",
  ]);
  const sales = within(catalog.getByRole("list", { name: "Sales" }));
  expect(
    sales.getAllByRole("button").map((row) => row.querySelector("strong")?.textContent),
  ).toEqual(["Net revenue", "Gross revenue", "Returns"]);
});

test("filters to one area without repeating its heading", async () => {
  render(<MetricsPage api={acme()} />);
  const areas = within(await screen.findByRole("group", { name: "Areas" }));
  expect(areas.getAllByRole("button").map((pill) => pill.textContent)).toEqual([
    "All",
    "Sales",
    "Orders",
    "Customers",
  ]);
  fireEvent.click(areas.getByRole("button", { name: "Customers" }));
  expect(await rowTitles()).toEqual(["New customers", "Repeat rate"]);
  expect((await list()).queryByRole("heading")).toBeNull();
  expect(areas.getByRole("button", { name: "Customers" }).getAttribute("aria-pressed")).toBe(
    "true",
  );
  expect(await detail("New customers")).toBeDefined();
});

test("lists the terms under Not tracked yet", async () => {
  render(<MetricsPage api={acme()} />);
  const section = within(await screen.findByRole("region", { name: "Not tracked yet" }));
  expect(await section.findByText("Wholesale account")).toBeDefined();
  expect(terms().textContent).toContain("A store that buys from Acme at wholesale prices.");
  expect(terms().textContent).toContain("Also called stockist, retailer, B2B account.");
  expect(section.getByText("Influencer")).toBeDefined();
});

test("says why the metrics failed and retries, and still lists the terms", async () => {
  const listMetrics = vi
    .fn<() => Promise<MetricList>>()
    .mockImplementationOnce(failing("Cube didn't answer within 2 minutes."))
    .mockResolvedValue(ACME_METRICS);
  render(<MetricsPage api={acme({ listMetrics })} />);
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Cube didn't answer within 2 minutes.");
  expect(await within(terms()).findByText("Wholesale account")).toBeDefined();
  fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
  expect(await detail("Net revenue")).toBeDefined();
  expect(listMetrics).toHaveBeenCalledTimes(2);
});

test("says why the terms failed, and still lists the metrics", async () => {
  render(<MetricsPage api={acme({ listTerms: failing("Can't read terms.yml.") })} />);
  const alert = await within(terms()).findByRole("alert");
  expect(alert.textContent).toContain("Can't read terms.yml.");
  expect(within(alert).getByRole("button", { name: "Retry" })).toBeDefined();
  expect(await detail("Net revenue")).toBeDefined();
});

test("says so when the person's groups can query no metrics", async () => {
  const none: MetricList = { metrics: [], can: ACME_METRICS.can };
  render(<MetricsPage api={acme({ listMetrics: async () => Promise.resolve(none) })} />);
  expect(await screen.findByText("No metrics here yet")).toBeDefined();
  expect(screen.queryByRole("region", { name: "Metric list" })).toBeNull();
  expect(await within(terms()).findByText("Influencer")).toBeDefined();
});

const MAY_EDIT: MetricList = {
  ...ACME_METRICS,
  can: { ...ACME_METRICS.can, editWording: true },
};

test("has no Edit wording button for a person who may not edit", async () => {
  render(<MetricsPage api={acme()} />);
  const shown = await detail("Net revenue");
  expect(within(shown).queryByRole("button", { name: "Edit wording" })).toBeNull();
});

test("an admin or a developer edits a metric's title, description, aliases, and icon", async () => {
  const setMetricWording = vi.fn<Api["setMetricWording"]>(async (wording) =>
    Promise.resolve({
      ...wording,
      aliases: [...wording.aliases],
      file: "model/cubes/sales.yml",
      warnings: [],
    }),
  );
  const listMetrics = vi.fn(async () => Promise.resolve(MAY_EDIT));
  render(<MetricsPage api={acme({ listMetrics, setMetricWording })} />);
  fireEvent.click(
    within(await detail("Net revenue")).getByRole("button", { name: "Edit wording" }),
  );
  const dialog = within(await screen.findByRole("dialog", { name: "Edit wording of Net revenue" }));
  const save = dialog.getByRole<HTMLButtonElement>("button", { name: "Save" });
  // Nothing has changed yet.
  expect(save.disabled).toBe(true);
  fireEvent.change(dialog.getByLabelText("Description"), {
    target: { value: " What we kept from orders. " },
  });
  fireEvent.change(dialog.getByLabelText("Also called"), {
    target: { value: "revenue, takings ,, revenue" },
  });
  fireEvent.change(dialog.getByLabelText("Title"), { target: { value: " Net sales " } });
  fireEvent.click(dialog.getByRole("radio", { name: "Receipt" }));
  fireEvent.click(save);
  const shown = await detail("Net sales");
  expect(await within(shown).findByText("What we kept from orders.")).toBeDefined();
  expect(setMetricWording).toHaveBeenCalledWith({
    name: "sales.net_revenue",
    title: "Net sales",
    description: "What we kept from orders.",
    aliases: ["revenue", "takings"],
    icon: "receipt",
  });
  expect(shown.querySelector('[data-icon="receipt"], .lucide-receipt')).not.toBeNull();
  expect(await rowTitles()).toContain("Net sales");
  expect(within(shown).getByText("takings")).toBeDefined();
  expect(within(shown).queryByText("net sales")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("status").textContent).toBe("Saved.");
  act(reportWrote);
  expect(await detail("Net revenue")).toBeDefined();
  expect(await rowTitles()).not.toContain("Net sales");
});

test("a refused edit stays in the dialog, with why", async () => {
  const api = acme({
    listMetrics: async () => Promise.resolve(MAY_EDIT),
    setMetricWording: failing("The cube's file is laid out in a way Dipper can't edit safely."),
  });
  render(<MetricsPage api={api} />);
  fireEvent.click(
    within(await detail("Net revenue")).getByRole("button", { name: "Edit wording" }),
  );
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.change(dialog.getByLabelText("Description"), { target: { value: "New words." } });
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  expect((await dialog.findByRole("alert")).textContent).toContain("can't edit safely");
  // The page behind the open dialog is hidden from roles, and still shows the old words.
  const behind = screen.getByRole("region", { name: "Net revenue", hidden: true });
  expect(behind.textContent).toContain("Order revenue after discounts");
});

test("offers New metric to the people who may add one, and asks the agent for it", async () => {
  const ask = vi.fn<PageChat["ask"]>();
  const chat: PageChat = { conversations: [], ask, open: vi.fn<PageChat["open"]>() };
  const mayAdd: MetricList = { ...ACME_METRICS, can: { ...ACME_METRICS.can, addMetric: true } };
  render(
    <PageChatProvider value={chat}>
      <MetricsPage api={acme({ listMetrics: async () => Promise.resolve(mayAdd) })} />
    </PageChatProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "New metric" }));
  expect(ask).toHaveBeenCalledWith({ text: "Add a new metric. Ask me what it should count." });
});

test("offers New cube to the same people, and asks the agent for it", async () => {
  const ask = vi.fn<PageChat["ask"]>();
  const chat: PageChat = { conversations: [], ask, open: vi.fn<PageChat["open"]>() };
  const mayAdd: MetricList = { ...ACME_METRICS, can: { ...ACME_METRICS.can, addMetric: true } };
  render(
    <PageChatProvider value={chat}>
      <MetricsPage api={acme({ listMetrics: async () => Promise.resolve(mayAdd) })} />
    </PageChatProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "New cube" }));
  expect(ask).toHaveBeenCalledWith({
    text: "Add a new cube on a dbt mart. Ask me what data it is for and which groups should see it.",
  });
});

test("has no New metric button for a person who may not add one", async () => {
  const chat: PageChat = {
    conversations: [],
    ask: vi.fn<PageChat["ask"]>(),
    open: vi.fn<PageChat["open"]>(),
  };
  render(
    <PageChatProvider value={chat}>
      <MetricsPage api={acme()} />
    </PageChatProvider>,
  );
  await detail("Net revenue");
  expect(screen.queryByRole("button", { name: "New metric" })).toBeNull();
});

test("an icon the person didn't pick isn't sent", async () => {
  const setMetricWording = vi.fn<Api["setMetricWording"]>(async (wording) =>
    Promise.resolve({
      ...wording,
      aliases: [...wording.aliases],
      file: "model/cubes/sales.yml",
      warnings: [],
    }),
  );
  render(
    <MetricsPage
      api={acme({ listMetrics: async () => Promise.resolve(MAY_EDIT), setMetricWording })}
    />,
  );
  fireEvent.click(
    within(await detail("Net revenue")).getByRole("button", { name: "Edit wording" }),
  );
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.change(dialog.getByLabelText("Title"), { target: { value: "Net sales" } });
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  await detail("Net sales");
  expect(setMetricWording.mock.calls[0]?.[0]).not.toHaveProperty("icon");
  expect(setMetricWording.mock.calls[0]?.[0]).not.toHaveProperty("unlisted");
});

test("marks a metric unlisted from Edit wording and hides it from the default list", async () => {
  const setMetricWording = vi.fn<Api["setMetricWording"]>(async (wording) =>
    Promise.resolve({
      ...wording,
      aliases: [...wording.aliases],
      file: "model/cubes/sales.yml",
      warnings: [],
    }),
  );
  render(
    <MetricsPage
      api={acme({ listMetrics: async () => Promise.resolve(MAY_EDIT), setMetricWording })}
    />,
  );
  fireEvent.click(
    within(await detail("Net revenue")).getByRole("button", { name: "Edit wording" }),
  );
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.click(dialog.getByLabelText("Unlisted"));
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  expect(await detail("Gross revenue")).toBeDefined();
  expect(setMetricWording).toHaveBeenCalledWith(
    expect.objectContaining({ name: "sales.net_revenue", unlisted: true }),
  );
  expect(await rowTitles()).not.toContain("Net revenue");
  expect(screen.getByRole("button", { name: "Show unlisted (1)" })).toBeDefined();
});

test("shows only compatible Split by dimensions for each metric on a multi-fact view", async () => {
  const multiFact: MetricList = {
    can: ACME_METRICS.can,
    metrics: [
      {
        name: "scorecard.net_revenue",
        icon: "circle-dollar-sign",
        title: "View Net revenue",
        aliases: [],
        targets: [],
        apps: [],
        splitBy: [{ name: "scorecard.day", title: "Date" }],
      },
      {
        name: "scorecard.mer",
        icon: "chart-line",
        title: "MER",
        aliases: [],
        targets: [],
        apps: [],
        splitBy: [{ name: "scorecard.day", title: "Date" }],
      },
      {
        name: "scorecard.total_ad_spend",
        icon: "dollar-sign",
        title: "Ad spend",
        aliases: [],
        targets: [],
        apps: [],
        splitBy: [
          { name: "scorecard.day", title: "Date" },
          { name: "scorecard.platform", title: "Ad platform" },
        ],
      },
    ],
  };
  render(<MetricsPage api={acme({ listMetrics: async () => Promise.resolve(multiFact) })} />);
  const merRow = (await list()).getByRole("button", { name: /MER/u });
  fireEvent.click(merRow);
  const merDetail = await detail("MER");
  expect(within(merDetail).getByText("Date")).toBeDefined();
  expect(within(merDetail).queryByText("Ad platform")).toBeNull();

  const spendRow = (await list()).getByRole("button", { name: /Ad spend/u });
  fireEvent.click(spendRow);
  const spendDetail = await detail("Ad spend");
  expect(within(spendDetail).getByText("Date")).toBeDefined();
  expect(within(spendDetail).getByText("Ad platform")).toBeDefined();
});
