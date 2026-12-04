// @vitest-environment happy-dom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import type { Api } from "../../api.ts";
import { appSummary, fakeApi, hubSummary, CALENDAR } from "../../../../test/client/fake-api.ts";
import { AppsPage, type Viewer } from "./apps.tsx";

const NOW = new Date("2026-11-06T15:00:00.000Z");
const SAM: Viewer = { email: "sam@acme.com", editor: false };

const hub = hubSummary;

const GROWTH = hub("growth", "Growth", {
  description: "Sales and ads, week by week.",
  apps: ["weekly-sales", "ad-spend"],
});

const loaded =
  <T,>(value: T) =>
  async (): Promise<T> =>
    Promise.resolve(value);

function pageApi(commands: Partial<Api> = {}): Api {
  return fakeApi({
    listApps: loaded([
      appSummary("ad-spend", "Ad spend"),
      appSummary("daily-pulse", "Daily pulse"),
      appSummary("weekly-sales", "Weekly sales"),
    ]),
    listHubs: loaded([GROWTH]),
    calendar: loaded(CALENDAR),
    listPins: loaded([]),
    recentApps: loaded([]),
    listArchivedApps: loaded([]),
    ...commands,
  });
}

const titles = (): string[] =>
  screen.queryAllByRole("listitem").flatMap((row) => {
    const name = row.querySelector("[data-title]")?.textContent;
    return name === undefined ? [] : [name];
  });

const rail = (): HTMLElement => screen.getByRole("navigation", { name: "App lists" });

async function show(api: Api, person: Viewer = SAM): Promise<void> {
  render(<AppsPage api={api} now={NOW} person={person} />);
  await screen.findByRole("link", { name: /All apps/ });
  await act(async () => Promise.resolve());
}

beforeEach(() => {
  window.history.replaceState(null, "", "/apps");
});

test("lists the hubs in the rail, with how many apps each holds", async () => {
  await show(pageApi());
  expect(screen.getByText("Hubs")).toBeDefined();
  expect(within(rail()).getByRole("link", { name: /Growth/ }).textContent).toBe("Growth2");
  expect(within(rail()).getByRole("link", { name: /All apps/ }).textContent).toBe("All apps4");
  expect(within(rail()).queryByRole("link", { name: /Not in a hub/ })).toBeNull();
});

const rowOf = (title: string): HTMLElement => {
  const row = screen.getAllByRole("listitem").find((item) => {
    return item.querySelector("[data-title]")?.textContent === title;
  });
  if (row === undefined) {
    throw new Error(`No row named ${title}`);
  }
  return row;
};

test("lists the hubs among the apps, A to Z, in no sections", async () => {
  await show(pageApi());
  expect(titles()).toEqual(["Ad spend", "Daily pulse", "Growth", "Weekly sales"]);
  expect(screen.getByRole("heading", { name: /All apps/ }).textContent).toBe("All apps 4");
  expect(screen.queryByRole("region", { name: "Growth" })).toBeNull();
  expect(screen.queryByRole("button", { name: /Growth/ })).toBeNull();
  expect(screen.queryByText("Not in a hub")).toBeNull();
});

test("marks a hub's row as a hub, with its color, its apps, and a link that opens it", async () => {
  const growth = { ...GROWTH, icon: "megaphone" as const, color: "plum" as const };
  await show(pageApi({ listHubs: loaded([growth]) }));
  const row = rowOf("Growth");
  expect(row.getAttribute("data-kind")).toBe("hub");
  expect(row.querySelector("[data-color]")?.getAttribute("data-color")).toBe("plum");
  expect(within(row).getByText("Hub")).toBeDefined();
  expect(within(row).getByText("2 apps")).toBeDefined();
  expect(within(row).getByText("Sales and ads, week by week.")).toBeDefined();
  expect(within(row).getByRole("link").getAttribute("href")).toBe("/hubs/growth");
  expect(within(rowOf("Ad spend")).queryByText("Hub")).toBeNull();
});

test("leaves an app's hubs off its row, and keeps the app in the hub", async () => {
  await show(pageApi());
  expect(rowOf("Ad spend").textContent).not.toContain("Growth");
  expect(within(rowOf("Growth")).getByText("2 apps")).toBeDefined();
});

test("searches the hubs with the apps", async () => {
  await show(pageApi());
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "grow" } });
  expect(titles()).toEqual(["Growth"]);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "week" } });
  expect(titles()).toEqual(["Growth", "Weekly sales"]);
});

test("lists a pinned hub under Pinned, with its pin", async () => {
  const listPins = loaded([
    { id: "growth", kind: "hub" as const, pinnedAt: "2026-11-06T14:00:00.000Z" },
    { id: "ad-spend", pinnedAt: "2026-11-06T13:00:00.000Z" },
  ]);
  window.history.replaceState(null, "", "/apps?filter=pinned");
  await show(pageApi({ listPins }));
  expect(titles()).toEqual(["Ad spend", "Growth"]);
  expect(within(rowOf("Growth")).getByRole("img", { name: "Pinned" })).toBeDefined();
});

test("opens a hub row's ⋯ menu with the hub's items, and an app row's with the app's", async () => {
  render(
    <AppsPage
      api={pageApi()}
      now={NOW}
      person={SAM}
      menu={(app) => <p>App items for {app.id}</p>}
      hubMenu={(found) => <p>Hub items for {found.id}</p>}
    />,
  );
  const more = await screen.findByRole("button", { name: "More for Growth" });
  fireEvent.pointerDown(more, { button: 0, ctrlKey: false });
  expect(await screen.findByText("Hub items for growth")).toBeDefined();
  expect(screen.getByRole("button", { name: "More for Ad spend", hidden: true })).toBeDefined();
});

test("shows every app and hub for an old link to the apps in no hub", async () => {
  window.history.replaceState(null, "", "/apps?show=none");
  await show(pageApi());
  expect(titles()).toEqual(["Ad spend", "Daily pulse", "Growth", "Weekly sales"]);
});

test("shows a hub's apps in tab order, with Open hub", async () => {
  await show(pageApi());
  fireEvent.click(within(rail()).getByRole("link", { name: /Growth/ }));
  expect(window.location.search).toBe("?hub=growth");
  expect(await screen.findByText("Sales and ads, week by week.")).toBeDefined();
  expect(titles()).toEqual(["Weekly sales", "Ad spend"]);
  expect(screen.getByRole("link", { name: "Open hub" }).getAttribute("href")).toBe("/hubs/growth");
  expect(screen.queryByRole("searchbox")).toBeNull();
});

test("leaves the hubs out of the rail when there are none", async () => {
  await show(pageApi({ listHubs: loaded([]) }));
  expect(screen.queryByText("Hubs")).toBeNull();
  expect(titles()).toEqual(["Ad spend", "Daily pulse", "Weekly sales"]);
});
