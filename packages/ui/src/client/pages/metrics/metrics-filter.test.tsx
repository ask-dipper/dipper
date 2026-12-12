import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "bun:test";
import type { Api } from "../../api.ts";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import { navigate } from "../../navigation/router.tsx";
import { ACME_METRICS, ACME_TERMS } from "../../../../stories/sample-metrics.ts";
import { MetricsPage } from "./metrics.tsx";

const api: Api = fakeApi({
  listMetrics: async () => Promise.resolve(ACME_METRICS),
  listTerms: async () => Promise.resolve(ACME_TERMS),
});

const list = async () => within(await screen.findByRole("region", { name: "Metric list" }));
const rowTitles = async () =>
  (await list()).getAllByRole("button").map((row) => row.querySelector("strong")?.textContent);
const termTitles = () =>
  within(screen.getByRole("region", { name: "Not tracked yet" }))
    .getAllByRole("listitem")
    .map((term) => term.querySelector("strong")?.textContent);
const search = () => screen.getByRole("searchbox", { name: "Search metrics" });

function type(query: string) {
  fireEvent.change(search(), { target: { value: query } });
}

function open(address: string) {
  window.history.replaceState(null, "", address);
  return render(<MetricsPage api={api} />);
}

let scrolled: Element[] = [];
beforeEach(() => {
  scrolled = [];
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
    scrolled.push(this);
  });
});

test("opening a metric leaves unrelated rows alone", async () => {
  const describeGross = vi.fn(() => "Revenue before discounts.");
  const metrics = ACME_METRICS.metrics.map((metric) =>
    metric.name === "sales.gross_revenue"
      ? {
          ...metric,
          get description() {
            return describeGross();
          },
        }
      : metric,
  );
  window.history.replaceState(null, "", "/metrics");
  render(
    <MetricsPage
      api={fakeApi({
        listMetrics: async () => Promise.resolve({ ...ACME_METRICS, metrics }),
        listTerms: async () => Promise.resolve(ACME_TERMS),
      })}
    />,
  );
  const rows = await list();
  expect(describeGross).toHaveBeenCalled();
  describeGross.mockClear();
  fireEvent.click(rows.getByRole("button", { name: /^Returns/ }));
  expect(await screen.findByRole("region", { name: "Returns" })).toBeDefined();
  expect(describeGross).not.toHaveBeenCalled();
});

test("finds metrics by title, by alias, and with one typo", async () => {
  open("/metrics");
  await list();
  type("gross");
  expect(await rowTitles()).toEqual(["Gross revenue"]);
  expect((await list()).queryByRole("heading")).toBeNull();
  type("retention");
  expect(await rowTitles()).toEqual(["Repeat rate"]);
  type("retuns");
  expect((await rowTitles())[0]).toBe("Returns");
  expect(await screen.findByRole("region", { name: "Returns" })).toBeDefined();
});

test("finds metrics by the words of their description", async () => {
  open("/metrics");
  await list();
  type("before shipping");
  expect(await rowTitles()).toEqual(["Net revenue"]);
});

test("filters the terms with the metrics", async () => {
  open("/metrics");
  await screen.findByText("Wholesale account");
  type("stockist");
  expect(termTitles()).toEqual(["Wholesale account"]);
});

test("says when nothing matches, and clears the search", async () => {
  open("/metrics");
  await list();
  type("zzzzzz");
  const none = screen.getByText("No metrics match “zzzzzz”.");
  expect(none.parentElement?.querySelector("[data-bird-eye]")).not.toBeNull();
  expect(screen.queryByRole("region", { name: "Not tracked yet" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
  expect(search()).toHaveProperty("value", "");
  expect(await rowTitles()).toHaveLength(6);
});

test("opens on the metric the address names, highlighted and scrolled into view", async () => {
  open("/metrics#customers.repeat_rate");
  expect(await screen.findByRole("region", { name: "Repeat rate" })).toBeDefined();
  const row = (await list()).getByRole("button", { name: /Repeat rate/ });
  expect(row.getAttribute("aria-current")).toBe("true");
  expect(scrolled).toContain(row);
});

test("follows the address when search opens another metric", async () => {
  open("/metrics");
  await list();
  type("gross");
  act(() => {
    navigate(`/metrics#${encodeURIComponent("orders.count")}`);
  });
  expect(await screen.findByRole("region", { name: "Orders" })).toBeDefined();
  expect(search()).toHaveProperty("value", "");
  const row = (await list()).getByRole("button", { name: /Orders/ });
  expect(row.getAttribute("aria-current")).toBe("true");
  expect(scrolled).toContain(row);
});

test("updates the address without scrolling when someone picks a visible metric", async () => {
  open("/metrics");
  const row = (await list()).getByRole("button", { name: /Repeat rate/ });
  fireEvent.click(row);
  expect(window.location.hash).toBe("#customers.repeat_rate");
  expect(await screen.findByRole("region", { name: "Repeat rate" })).toBeDefined();
  expect(scrolled).not.toContain(row);
});

test("opens a target's metric when the address names the target", async () => {
  open("/metrics#budget.revenue_target");
  expect(await screen.findByRole("region", { name: "Net revenue" })).toBeDefined();
});

test("opens on the first metric when the address names none it lists", async () => {
  open("/metrics#sales.nothing");
  expect(await screen.findByRole("region", { name: "Net revenue" })).toBeDefined();
});

function apiWithUnlisted(): Api {
  const first = ACME_METRICS.metrics[0];
  if (first === undefined) {
    throw new Error("Expected at least one sample metric");
  }
  const unlistedMetric: (typeof ACME_METRICS.metrics)[number] = {
    ...first,
    name: "sales.net_revenue_l4w",
    title: "Net revenue L4W",
    unlisted: true,
  };
  return fakeApi({
    listMetrics: async () =>
      Promise.resolve({ ...ACME_METRICS, metrics: [...ACME_METRICS.metrics, unlistedMetric] }),
    listTerms: async () => Promise.resolve(ACME_TERMS),
  });
}

test("hides unlisted metrics by default and reveals them with the Show unlisted toggle", async () => {
  window.history.replaceState(null, "", "/metrics");
  render(<MetricsPage api={apiWithUnlisted()} />);
  expect(await rowTitles()).not.toContain("Net revenue L4W");
  const toggle = screen.getByRole("button", { name: "Show unlisted (1)" });
  expect(toggle.getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-pressed")).toBe("true");
  expect(await rowTitles()).toContain("Net revenue L4W");
});

test("opens an unlisted metric when navigated to directly by hash", async () => {
  window.history.replaceState(null, "", "/metrics#sales.net_revenue_l4w");
  render(<MetricsPage api={apiWithUnlisted()} />);
  const shown = await screen.findByRole("region", { name: "Net revenue L4W" });
  expect(within(shown).getByText("Unlisted")).toBeDefined();
});

/** Acme's metrics with a scorecard's net revenue: listed under the same title, or an unlisted copy. */
function apiWithScorecard(copy: boolean, editWording = true): Api {
  const first = ACME_METRICS.metrics[0];
  if (first === undefined) {
    throw new Error("Expected at least one sample metric");
  }
  const name = "blended_performance.net_revenue";
  const scorecard: (typeof ACME_METRICS.metrics)[number] = copy
    ? { ...first, name, unlisted: true, copyOf: first.name }
    : { ...first, name, sharesTitleWith: [first.name] };
  const source = copy ? first : { ...first, sharesTitleWith: [name] };
  return fakeApi({
    listMetrics: async () =>
      Promise.resolve({
        can: { ...ACME_METRICS.can, editWording },
        metrics: [source, ...ACME_METRICS.metrics.slice(1), scorecard],
      }),
    listTerms: async () => Promise.resolve(ACME_TERMS),
  });
}

test("says which area each metric is from", async () => {
  window.history.replaceState(null, "", "/metrics");
  render(<MetricsPage api={api} />);
  const shown = await screen.findByRole("region", { name: "Net revenue" });
  expect(within(shown).getByText("From").nextElementSibling?.textContent).toBe("Sales");
});

test("tells two metrics with one title apart by area, and tells a developer how to settle it", async () => {
  window.history.replaceState(null, "", "/metrics");
  render(<MetricsPage api={apiWithScorecard(false)} />);
  const rows = (await list()).getAllByRole("button", { name: /Net revenue/ });
  expect(rows.map((row) => row.querySelector("strong")?.nextElementSibling?.textContent)).toEqual([
    "Sales",
    "Blended performance",
  ]);
  const shown = await screen.findByRole("region", { name: "Net revenue" });
  expect(within(shown).getByRole("note").textContent).toContain(
    "A metric in Blended performance is also titled “Net revenue”.",
  );
});

test("leaves the note out for someone who can't edit wording", async () => {
  window.history.replaceState(null, "", "/metrics");
  render(<MetricsPage api={apiWithScorecard(false, false)} />);
  const shown = await screen.findByRole("region", { name: "Net revenue" });
  expect(within(shown).queryByRole("note")).toBeNull();
});

test("says which metric an unlisted copy holds", async () => {
  window.history.replaceState(null, "", "/metrics#blended_performance.net_revenue");
  render(<MetricsPage api={apiWithScorecard(true)} />);
  const shown = await screen.findByRole("region", { name: "Net revenue" });
  expect(within(shown).getByText("Copy of").nextElementSibling?.textContent).toContain(
    "Net revenue, from Sales",
  );
  expect(within(shown).queryByRole("note")).toBeNull();
});
