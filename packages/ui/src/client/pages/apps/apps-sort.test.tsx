// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import { appSummary, fakeApi, hubSummary, CALENDAR } from "../../../../test/client/fake-api.ts";
import { AppsPage } from "./apps.tsx";

// Friday, November 6, 2026, at 9:30 in the morning in New York.
const NOW = new Date("2026-11-06T14:30:00.000Z");

const loaded =
  <T,>(value: T) =>
  async (): Promise<T> =>
    Promise.resolve(value);

const API = fakeApi({
  listApps: loaded([
    appSummary("ad-spend", "Ad spend", {
      createdAt: "2026-02-01T15:00:00.000Z",
      updatedAt: "2026-11-05T15:00:00.000Z",
    }),
    appSummary("daily-pulse", "Daily pulse", {
      createdAt: "2026-06-01T15:00:00.000Z",
      updatedAt: "2026-09-01T15:00:00.000Z",
    }),
  ]),
  listHubs: loaded([
    hubSummary("growth", "Growth", {
      createdAt: "2026-04-01T15:00:00.000Z",
      updatedAt: "2026-10-01T15:00:00.000Z",
    }),
  ]),
  calendar: loaded(CALENDAR),
  listPins: loaded([{ id: "daily-pulse", pinnedAt: "2026-11-01T10:00:00.000Z" }]),
  recentApps: loaded([
    { id: "daily-pulse", openedAt: "2026-11-06T13:00:00.000Z" },
    { id: "ad-spend", openedAt: "2026-11-05T13:00:00.000Z" },
  ]),
});

async function show(): Promise<void> {
  render(<AppsPage api={API} now={NOW} person={{ email: "sam@acme.com", editor: false }} />);
  await screen.findByText("Daily pulse");
  await act(async () => Promise.resolve());
}

const titles = (): string[] =>
  screen.queryAllByRole("listitem").flatMap((row) => {
    const name = row.querySelector("[data-title]")?.textContent;
    return name === undefined ? [] : [name];
  });

const sortButton = (): HTMLElement => screen.getByRole("button", { name: /^Sort: / });

/** Opens the sort's menu and picks the order with this name. */
async function pick(name: string): Promise<void> {
  fireEvent.pointerDown(sortButton(), { button: 0, ctrlKey: false });
  fireEvent.click(await screen.findByRole("menuitemradio", { name }));
}

beforeEach(() => {
  window.history.replaceState(null, "", "/apps");
});

test("names the order the list is in, A to Z until the person picks", async () => {
  await show();
  expect(sortButton().getAttribute("aria-label")).toBe("Sort: Name: A–Z");
  expect(titles()).toEqual(["Ad spend", "Daily pulse", "Growth"]);
  fireEvent.pointerDown(sortButton(), { button: 0, ctrlKey: false });
  const choices = await screen.findAllByRole("menuitemradio");
  expect(choices.map((choice) => choice.textContent)).toEqual([
    "Last updated: newest first",
    "Last updated: oldest first",
    "Created: newest first",
    "Created: oldest first",
    "Name: A–Z",
    "Name: Z–A",
  ]);
  const checked = choices.filter((choice) => choice.getAttribute("aria-checked") === "true");
  expect(checked.map((choice) => choice.textContent)).toEqual(["Name: A–Z"]);
});

test("sorts hubs and apps by the picked order, which the address keeps", async () => {
  await show();
  await pick("Created: newest first");
  expect(titles()).toEqual(["Daily pulse", "Growth", "Ad spend"]);
  expect(window.location.search).toBe("?sort=created-desc");
  expect(sortButton().getAttribute("aria-label")).toBe("Sort: Created: newest first");
  await pick("Last updated: oldest first");
  expect(titles()).toEqual(["Daily pulse", "Growth", "Ad spend"]);
  await pick("Last updated: newest first");
  expect(titles()).toEqual(["Ad spend", "Growth", "Daily pulse"]);
  await pick("Name: Z–A");
  expect(titles()).toEqual(["Growth", "Daily pulse", "Ad spend"]);
  await pick("Name: A–Z");
  expect(window.location.search).toBe("");
});

test("keeps the order through a search and a quick filter", async () => {
  await show();
  await pick("Name: Z–A");
  const box = screen.getByRole("searchbox", { name: "Search apps and hubs" });
  fireEvent.change(box, { target: { value: "d" } });
  expect(titles()).toEqual(["Daily pulse", "Ad spend"]);
  fireEvent.change(box, { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: /^Pinned/ }));
  expect(titles()).toEqual(["Daily pulse"]);
  expect(window.location.search).toBe("?filter=pinned&sort=title-desc");
});

test("sorts Recently opened by last opened until the person picks another order", async () => {
  await show();
  fireEvent.click(screen.getByRole("button", { name: /^Recently opened/ }));
  expect(titles()).toEqual(["Daily pulse", "Ad spend"]);
  expect(sortButton().getAttribute("aria-label")).toBe("Sort: Last opened: newest first");
  await pick("Name: A–Z");
  expect(titles()).toEqual(["Ad spend", "Daily pulse"]);
  expect(window.location.search).toBe("?filter=recent&sort=title-asc");
  await pick("Last opened: newest first");
  expect(window.location.search).toBe("?filter=recent");
});
