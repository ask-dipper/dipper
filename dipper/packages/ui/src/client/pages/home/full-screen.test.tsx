// Full screen on a Home window opens the app's page with the window's filters and results.
import { arrange, placedComponents, type HomeLayout } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it } from "bun:test";
import type { ReactNode } from "react";
import { WEEKLY_SALES } from "../../../../stories/sample.ts";
import { DESK_NOW, desktopApi, sampleLayout } from "../../../../stories/sample-desktop.ts";
import { liveApp } from "../../../../test/client/fake-api.ts";
import type { Api } from "../../api.ts";
import { usePathname } from "../../navigation/router.tsx";
import { AppPage } from "../app/app-page.tsx";
import { HubPage } from "../hub/hub-page.tsx";
import { HomePage } from "./home.tsx";

type Read = Parameters<Api["runDataset"]>;

const app = liveApp({
  ...WEEKLY_SALES,
  layout: placedComponents(WEEKLY_SALES)
    .map(({ component }) => component)
    .filter(({ type }) => type === "kpi" || type === "line"),
});

function shortcuts(): HomeLayout {
  const home = sampleLayout();
  const items = home.items.filter((item) => item.kind === "app" || item.kind === "hub");
  return { ...home, items };
}

/** The window reads totals for its revenue card. A chart already on Home reads a different dataset. */
function recorded(layout: HomeLayout, hold: boolean) {
  const base = desktopApi({ layout }, { getApp: async () => Promise.resolve(app) });
  const reads: Read[] = [];
  const totals = Promise.withResolvers<undefined>();
  const waiting = Promise.withResolvers<undefined>();
  const api: Api = {
    ...base,
    runDataset: async (...read) => {
      const [, dataset] = read;
      reads.push(read);
      if (dataset === "totals") {
        totals.resolve(undefined);
      }
      if (hold) {
        await waiting.promise;
      }
      return base.runDataset(...read);
    },
  };
  function release(): void {
    waiting.resolve(undefined);
  }
  return { api, reads, started: totals.promise, release };
}

function Site({ api }: { readonly api: Api }): ReactNode {
  const [, kind, id = "", tab] = usePathname().split("/");
  if (kind === "apps") {
    return <AppPage id={id} api={api} />;
  }
  return kind === "hubs" ? (
    <HubPage hub={id} app={tab} api={api} />
  ) : (
    <HomePage api={api} now={DESK_NOW} />
  );
}

async function openWindow(title: string, { layout = shortcuts(), hold = false } = {}) {
  const { api, reads, started, release } = recorded(layout, hold);
  render(<Site api={api} />);
  const shortcut = await screen.findByTitle(title);
  fireEvent.click(shortcut);
  await started;
  expect(new Set(reads.map(([, dataset]) => dataset))).toEqual(
    new Set(["totals", "orders", "revenue_weekly"]),
  );
  expect(document.querySelector("[data-app]")).not.toBeNull();
  if (!hold) {
    await screen.findByText("$328,400");
  }
  return { reads, release };
}

async function fullScreen(path = "/apps/weekly-sales"): Promise<void> {
  fireEvent.click(screen.getByLabelText("Full screen", { selector: "button" }));
  await waitFor(() => {
    expect(window.location.pathname).toBe(path);
    expect(document.querySelector("main [data-app]")).not.toBeNull();
  });
}

// happy-dom lays nothing out, and Home opens a window only on a stage with some size.
Object.defineProperties(HTMLElement.prototype, {
  clientWidth: { configurable: true, get: () => 1200 },
  clientHeight: { configurable: true, get: () => 800 },
});
beforeEach(() => {
  window.history.replaceState(null, "", "/");
});
// Animations cut off by the page change reject in happy-dom.
const matchMedia = window.matchMedia.bind(window);
window.matchMedia = (query) => matchMedia(query.includes("prefers-reduced-motion") ? "all" : query);

it.each([
  ["Weekly sales", "/apps/weekly-sales"],
  ["Sales", "/hubs/sales/weekly-sales"],
])("runs no query again for %s", async (name, path) => {
  const { reads } = await openWindow(name);
  const before = reads.length;
  await fullScreen(path);
  expect(await screen.findByText("$328,400")).toBeDefined();
  expect(await screen.findByText("4,212")).toBeDefined();
  expect(reads.length).toBe(before);
});

it("keeps a renamed hub filter local across tabs, then opens the same filtered page", async () => {
  const { api, reads } = recorded(shortcuts(), false);
  const getHub: Api["getHub"] = async (id) => ({
    ...(await api.getHub(id)),
    filters: {
      source: { type: "select", label: "Source", options: ["web", "pos"] },
      region: { type: "select", label: "Region", options: ["East", "West"] },
    },
    tabs: ["weekly-sales", "daily-pulse"].map((name) => ({
      app: name,
      title: name,
      inputs: { source: "channel" },
      unbound: ["region"],
    })),
  });
  const getApp: Api["getApp"] = async (id) => Promise.resolve({ ...app, id });
  render(<Site api={{ ...api, getHub, getApp }} />);
  fireEvent.click(await screen.findByTitle("Sales"));
  const source = () => screen.getByRole("combobox", { name: "Source" });
  fireEvent.keyDown(await screen.findByRole("combobox", { name: "Source" }), { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: "web" }));
  await waitFor(() => {
    expect(source().textContent).toContain("web");
  });
  fireEvent.click(screen.getByRole("button", { name: "daily-pulse" }));
  await screen.findByText("$328,400");
  expect(window.location.search).toBe("");
  expect(reads.at(-1)?.[2]).toMatchObject({ channel: "web" });
  expect(screen.getByText("Region doesn’t apply to this tab.")).toBeTruthy();
  const before = reads.length;
  await fullScreen("/hubs/sales/daily-pulse");
  expect(window.location.search).toBe("?source=web");
  expect(screen.getByText("Region doesn’t apply to this tab.")).toBeTruthy();
  expect(source().textContent).toContain("web");
  expect(reads.length).toBe(before);
});

it("keeps a filter that isn’t the default, and its results", async () => {
  const layout = arrange(shortcuts(), {
    op: "add",
    item: {
      id: "trend",
      kind: "component",
      app: "weekly-sales",
      component: "rev_trend",
      inputs: { channel: "web" },
    },
    x: 1,
    y: 0,
    w: 3,
    h: 2,
  });
  const { reads } = await openWindow("Open Weekly sales with these filters", { layout });
  const before = reads.length;
  await fullScreen();
  await screen.findByText("$328,400");
  expect(new URLSearchParams(window.location.search).get("channel")).toBe("web");
  expect(reads.length).toBe(before);
  expect(reads.every(([, , inputs]) => inputs["channel"] === "web")).toBe(true);
});

it("lets reads still running finish on the page", async () => {
  const { reads, release } = await openWindow("Weekly sales", { hold: true });
  const before = reads.length;
  await fullScreen();
  expect(reads.length).toBe(before);
  expect(reads.some(([, , , options]) => options?.signal?.aborted === true)).toBe(false);
  expect(screen.queryByText("$328,400")).toBeNull();
  release();
  expect(await screen.findByText("$328,400")).toBeDefined();
  expect(await screen.findByText("4,212")).toBeDefined();
  expect(reads.length).toBe(before);
});

it("drops the results when the window just closes", async () => {
  const { reads } = await openWindow("Weekly sales", { hold: true });
  fireEvent.click(screen.getByLabelText("Close window", { selector: "button" }));
  await waitFor(() => {
    expect(reads.every(([, , , options]) => options?.signal?.aborted === true)).toBe(true);
  });
});
