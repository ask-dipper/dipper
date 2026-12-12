// @vitest-environment happy-dom
import type { AppSummary } from "@dipper/core/browser";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Api } from "../../api.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { appSummary, failing, fakeApi, CALENDAR } from "../../../../test/client/fake-api.ts";
import { AppsPage, type Viewer } from "./apps.tsx";

// Friday, November 6, 2026, at 9:30 in the morning in New York.
const NOW = new Date("2026-11-06T14:30:00.000Z");
const SAM: Viewer = { email: "sam@acme.com", editor: false };
const MAYA: Viewer = { email: "maya@acme.com", editor: true };
const EDIT = {
  edit: true,
  setVisibility: true,
  setOwner: false,
  lock: false,
  archive: true,
  restore: false,
};

const PULSE = appSummary("daily-pulse", "Daily pulse", {
  description: "Revenue, orders, and returns for the last 8 weeks.",
  updatedAt: "2026-11-02T14:00:00.000Z",
  updatedBy: "priya@acme.com",
});
const MARGIN = appSummary("margin", "Contribution margin", {
  description: "Margin after shipping, fees, and ad spend, by channel.",
  visibility: "restricted",
  groups: ["finance", "leadership"],
  owner: "maya@acme.com",
  updatedAt: "2026-11-06T12:30:00.000Z",
});
const AD_SPEND = appSummary("ad-spend", "Ad spend", {
  description: "Spend, clicks, and return on ad spend by platform.",
  updatedAt: "2026-10-28T15:00:00.000Z",
  updatedBy: "maya@acme.com",
});
const BFCM = appSummary("bfcm-2025", "BFCM 2025", {
  archived: { by: "priya@acme.com", at: "2026-01-06T15:00:00.000Z" },
  can: { ...EDIT, edit: false, setVisibility: false, archive: false, restore: true },
});

const loaded =
  <T,>(value: T) =>
  async (): Promise<T> =>
    Promise.resolve(value);

function pageApi(commands: Partial<Api> = {}): Api {
  return fakeApi({
    listApps: loaded([PULSE, MARGIN, AD_SPEND]),
    calendar: loaded(CALENDAR),
    listPins: loaded([{ id: "margin", pinnedAt: "2026-11-01T10:00:00.000Z" }]),
    recentApps: loaded([
      { id: "ad-spend", openedAt: "2026-11-06T13:00:00.000Z" },
      { id: "daily-pulse", openedAt: "2026-11-05T13:00:00.000Z" },
    ]),
    listArchivedApps: loaded([BFCM]),
    ...commands,
  });
}

interface Shown {
  readonly api?: Api;
  /** Who is viewing, or null for the page to ask the session. */
  readonly person?: Viewer | null;
  readonly menu?: (app: AppSummary) => ReactNode;
}

function show({ api = pageApi(), person = SAM, menu }: Shown = {}): void {
  render(
    <AppsPage
      api={api}
      now={NOW}
      {...(person === null ? {} : { person })}
      {...(menu === undefined ? {} : { menu })}
    />,
  );
}

/**
 * Waits for the apps to be listed and for the page to start following the address. The list can
 * show a moment before that, and a click or a keystroke in between would not reach the screen.
 */
async function listed(): Promise<void> {
  await screen.findByText("Daily pulse");
  await act(async () => Promise.resolve());
}

/** The titles of the rows on screen, in order. */
const titles = (): string[] =>
  screen.queryAllByRole("listitem").flatMap((row) => {
    const name = row.querySelector("[data-title]")?.textContent;
    return name === undefined ? [] : [name];
  });

const row = (title: string): HTMLElement => {
  const found = screen
    .getAllByRole("listitem")
    .find((item) => item.querySelector("[data-title]")?.textContent === title);
  if (found === undefined) {
    throw new Error(`No row for ${title}.`);
  }
  return found;
};

const pill = (name: RegExp): HTMLElement => screen.getByRole("button", { name });

beforeEach(() => {
  window.history.replaceState(null, "", "/apps");
});

afterEach(() => {
  vi.useRealTimers();
});

test.each([
  ["2026-01-01T06:30:00Z", "Dec 31, 2025"],
  ["2026-01-01", "Jan 1"],
])("shows the Los Angeles archive day for %s", async (at, day) => {
  const api = pageApi({
    listArchivedApps: loaded([{ ...BFCM, archived: { by: "maya", at } }]),
    calendar: loaded({ weekStart: "monday", timezone: "America/Los_Angeles" }),
  });
  show({ api, person: MAYA });
  fireEvent.click(await screen.findByRole("link", { name: /Archived/ }));
  expect(await screen.findByText(`Archived by maya on ${day}`)).toBeDefined();
});

test("lists every app A to Z, with its description and who changed it last", async () => {
  show();
  expect(await screen.findByText("Daily pulse")).toBeDefined();
  expect(document.title).toBe("Apps · Dipper");
  expect(titles()).toEqual(["Ad spend", "Contribution margin", "Daily pulse"]);
  const pulse = row("Daily pulse");
  expect(pulse.textContent).toContain("Revenue, orders, and returns for the last 8 weeks.");
  expect(pulse.textContent).toContain("Updated 4 days ago by priya@acme.com");
  expect(within(pulse).getByRole("link").getAttribute("href")).toBe("/apps/daily-pulse");
  expect(row("Contribution margin").textContent).toContain("Updated 2 hours ago");
  expect(row("Ad spend").textContent).toContain("Updated Oct 28 by maya@acme.com");
});

test("makes the whole row its link, with only the menu above it", async () => {
  show({ person: MAYA, menu: () => <span>Archive</span> });
  await listed();
  const pulse = row("Daily pulse");
  const link = within(pulse).getByRole("link");
  expect(link.textContent).toBe("Daily pulseRevenue, orders, and returns for the last 8 weeks.");
  expect(pulse.className).toContain("relative");
  expect(link.className).toContain("after:absolute after:inset-0");
  expect(link.className).not.toContain("relative");
  const more = within(pulse).getByRole("button", { name: "More for Daily pulse" });
  expect(more.className).toContain("relative z-1");
});

test("leaves who sees an app off its row, restricted or not", async () => {
  show();
  await screen.findByText("Contribution margin");
  const margin = row("Contribution margin");
  expect(margin.textContent).not.toMatch(/Restricted|finance|leadership|Only/);
  expect(margin.querySelector("[title^='Restricted']")).toBeNull();
  expect(row("Daily pulse").textContent).not.toContain("Everyone");
});

test("gives a viewer All, Pinned, and Recently opened, and no archive", async () => {
  show();
  await listed();
  expect(pill(/^All/).getAttribute("aria-pressed")).toBe("true");
  expect(screen.queryByRole("button", { name: /^Mine/ })).toBeNull();
  expect(screen.queryByRole("link", { name: /Archived/ })).toBeNull();
  expect(screen.getByRole("link", { name: /All apps/ }).getAttribute("aria-current")).toBe("page");
});

test("lists the pinned apps under Pinned, with the filter in the address", async () => {
  show();
  await listed();
  await waitFor(() => {
    expect(pill(/^Pinned/).textContent).toBe("Pinned1");
  });
  fireEvent.click(pill(/^Pinned/));
  expect(titles()).toEqual(["Contribution margin"]);
  expect(window.location.search).toBe("?filter=pinned");
  expect(within(row("Contribution margin")).getByLabelText("Pinned")).toBeDefined();
});

test("keeps the menus of rows that still match while typing", async () => {
  const menu = vi.fn((app: AppSummary) => <span>{app.title}</span>);
  show({ menu });
  await listed();
  const box = screen.getByRole("searchbox", { name: "Search apps and hubs" });
  menu.mockClear();
  fireEvent.change(box, { target: { value: "daily" } });
  fireEvent.change(box, { target: { value: "daily pulse" } });
  expect(titles()).toEqual(["Daily pulse"]);
  expect(menu).not.toHaveBeenCalled();
  fireEvent.change(box, { target: { value: "clicks" } });
  expect(titles()).toEqual(["Ad spend"]);
  expect(menu).toHaveBeenCalledWith(AD_SPEND);
});

test("filters while typing but writes only the final search to the address", async () => {
  show();
  await listed();
  vi.useFakeTimers();
  const replace = vi.spyOn(window.history, "replaceState");
  const length = window.history.length;
  const box = screen.getByRole("searchbox", { name: "Search apps and hubs" });
  fireEvent.change(box, { target: { value: "clicks" } });
  expect(titles()).toEqual(["Ad spend"]);
  fireEvent.change(box, { target: { value: "cohorts" } });
  expect(titles()).toEqual([]);
  const none = screen.getByText("No apps or hubs match “cohorts”.");
  expect(none.parentElement?.querySelector("[data-bird-eye]")).not.toBeNull();
  expect(replace).not.toHaveBeenCalled();
  act(() => {
    vi.runOnlyPendingTimers();
  });
  expect(window.location.search).toBe("?q=cohorts");
  expect(replace).toHaveBeenCalledOnce();
  expect(window.history.length).toBe(length);
  fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
  expect(titles()).toHaveLength(3);
});

test("follows Back instead of writing a pending search over the restored address", async () => {
  show();
  await listed();
  vi.useFakeTimers();
  const box = screen.getByRole<HTMLInputElement>("searchbox");
  fireEvent.change(box, { target: { value: "clicks" } });
  act(() => {
    window.history.replaceState(null, "", "/apps?filter=recent&q=pulse");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  act(() => {
    vi.runOnlyPendingTimers();
  });
  expect(box.value).toBe("pulse");
  expect(window.location.search).toBe("?filter=recent&q=pulse");
});

test("opens the view the address asks for, and follows Back", async () => {
  window.history.replaceState(null, "", "/apps?filter=recent&q=pulse");
  show();
  await listed();
  expect(pill(/^Recently opened/).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole<HTMLInputElement>("searchbox").value).toBe("pulse");
  expect(titles()).toEqual(["Daily pulse"]);
  fireEvent.click(pill(/^All/));
  expect(window.location.search).toBe("?q=pulse");
  act(() => {
    window.history.replaceState(null, "", "/apps?filter=recent&q=pulse");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(pill(/^Recently opened/).getAttribute("aria-pressed")).toBe("true");
});

test("says how to pin when nothing is pinned, and when nothing was opened", async () => {
  show({ api: pageApi({ listPins: loaded([]), recentApps: loaded([]) }) });
  await listed();
  fireEvent.click(pill(/^Pinned/));
  expect(screen.getByText("Nothing pinned yet.")).toBeDefined();
  expect(document.body.textContent).toContain("Pin an app from the ⋯ menu on its page");
  fireEvent.click(pill(/^Recently opened/));
  expect(screen.getByText("You haven’t opened any apps lately.")).toBeDefined();
});

test("says why Pinned can't show, and tries again, when pins don't load", async () => {
  const listPins = vi
    .fn<Api["listPins"]>()
    .mockRejectedValueOnce(new Error("down"))
    .mockResolvedValue([]);
  show({ api: pageApi({ listPins }) });
  await listed();
  expect(pill(/^Pinned/).textContent).toBe("Pinned");
  fireEvent.click(pill(/^Pinned/));
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Nothing pinned yet.")).toBeDefined();
  expect(listPins).toHaveBeenCalledTimes(2);
});

test("welcomes a workspace with no apps yet", async () => {
  show({ api: pageApi({ listApps: loaded([]) }) });
  expect(await screen.findByText("No apps yet.")).toBeDefined();
});

test("says why the apps didn't load, and loads them again with Retry", async () => {
  const listApps = vi
    .fn<Api["listApps"]>()
    .mockImplementationOnce(failing("Can't reach Dipper's server."))
    .mockResolvedValue([PULSE]);
  show({ api: pageApi({ listApps }) });
  expect((await screen.findByRole("alert")).textContent).toContain("Can't reach Dipper's server.");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Daily pulse")).toBeDefined();
});

test("gives an editor the archive, where Restore brings an app back", async () => {
  const { archived: _archived, ...live } = BFCM;
  const restoreApp = vi.fn(loaded({ ...live, can: EDIT }));
  show({ api: pageApi({ restoreApp, listApps: loaded([PULSE]) }), person: MAYA });
  const archive = await screen.findByRole("link", { name: /Archived/ });
  await waitFor(() => {
    expect(archive.textContent).toBe("Archived1");
  });
  fireEvent.click(archive);
  expect(window.location.search).toBe("?show=archived");
  expect(await screen.findByText("BFCM 2025")).toBeDefined();
  expect(row("BFCM 2025").textContent).toContain("Archived by priya@acme.com on Jan 6");
  expect(screen.queryByRole("searchbox")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Restore BFCM 2025" }));
  expect(await screen.findByText("Nothing is archived.")).toBeDefined();
  expect(restoreApp).toHaveBeenCalledWith("bfcm-2025");
  expect(screen.getByRole("status").textContent).toContain("Restored BFCM 2025.");
  expect(archive.textContent).toBe("Archived0");
  fireEvent.click(screen.getByRole("link", { name: /All apps/ }));
  expect(titles()).toEqual(["BFCM 2025", "Daily pulse"]);
});

test("restores an app from the archive only once before the row updates", async () => {
  const restoreApp = vi.fn<Api["restoreApp"]>(async () => new Promise(() => undefined));
  window.history.replaceState(null, "", "/apps?show=archived");
  show({ api: pageApi({ restoreApp }), person: MAYA });
  const restore = await screen.findByRole("button", { name: "Restore BFCM 2025" });
  act(() => {
    fireEvent.click(restore);
    fireEvent.click(restore);
  });
  expect(restoreApp).toHaveBeenCalledOnce();
});

test("keeps Restore disabled if the archive is reopened during a restore", async () => {
  const restoreApp = vi.fn<Api["restoreApp"]>(async () => new Promise(() => undefined));
  window.history.replaceState(null, "", "/apps?show=archived");
  show({ api: pageApi({ restoreApp }), person: MAYA });
  fireEvent.click(await screen.findByRole("button", { name: "Restore BFCM 2025" }));
  fireEvent.click(screen.getByRole("link", { name: /All apps/ }));
  fireEvent.click(screen.getByRole("link", { name: /Archived/ }));
  const restore = await screen.findByRole<HTMLButtonElement>("button", {
    name: "Restore BFCM 2025",
  });
  expect(restore.disabled).toBe(true);
  fireEvent.click(restore);
  expect(restoreApp).toHaveBeenCalledOnce();
});

test("shows a restored app in the archive if a later server read says it was archived again", async () => {
  const { archived: _archived, ...live } = BFCM;
  const listArchivedApps = vi.fn(loaded([BFCM]));
  const restoreApp = vi.fn(loaded({ ...live, can: EDIT }));
  window.history.replaceState(null, "", "/apps?show=archived");
  show({ api: pageApi({ restoreApp, listArchivedApps }), person: MAYA });
  fireEvent.click(await screen.findByRole("button", { name: "Restore BFCM 2025" }));
  await screen.findByText("Nothing is archived.");
  listArchivedApps.mockResolvedValue([
    { ...BFCM, archived: { at: "2026-11-21T14:00:00.000Z", by: "maya@acme.com" } },
  ]);
  act(reportWrote);
  expect(await screen.findByRole("button", { name: "Restore BFCM 2025" })).toBeDefined();
  expect(row("BFCM 2025").textContent).toContain("Archived by maya@acme.com");
});

test("says why an app wasn't restored, in its row", async () => {
  window.history.replaceState(null, "", "/apps?show=archived");
  const restoreApp = failing("Sign in to change apps. The picker only reads.", "forbidden");
  show({ api: pageApi({ restoreApp }), person: MAYA });
  fireEvent.click(await screen.findByRole("button", { name: "Restore BFCM 2025" }));
  expect((await within(row("BFCM 2025")).findByRole("alert")).textContent).toBe(
    "Sign in to change apps. The picker only reads.",
  );
  expect(titles()).toEqual(["BFCM 2025"]);
});

test("offers no Restore for an archived app the editor can't change", async () => {
  window.history.replaceState(null, "", "/apps?show=archived");
  const locked = { ...BFCM, can: { ...BFCM.can, restore: false } };
  show({ api: pageApi({ listArchivedApps: loaded([locked]) }), person: MAYA });
  expect(await screen.findByText("BFCM 2025")).toBeDefined();
  expect(screen.queryByRole("button", { name: /Restore/ })).toBeNull();
});

test("reads who is viewing from the session when the page isn't told", async () => {
  const session = loaded({
    current: "maya@acme.com",
    signedIn: true,
    picked: false,
    admin: true,
    role: "editor" as const,
    groups: ["everyone"],
    admins: ["maya@acme.com"],
    people: [],
    methods: [],
  });
  show({ api: pageApi({ session }), person: null });
  expect(await screen.findByRole("link", { name: /Archived/ })).toBeDefined();
  expect(pill(/^Mine/)).toBeDefined();
});

test("shows the agent's change to an app without a reload", async () => {
  const renamed = { ...PULSE, title: "Morning pulse" };
  const listApps = vi
    .fn<Api["listApps"]>()
    .mockResolvedValueOnce([PULSE, MARGIN])
    .mockResolvedValue([renamed, MARGIN]);
  show({ api: pageApi({ listApps }) });
  await listed();
  act(reportWrote);
  expect(await screen.findByText("Morning pulse")).toBeTruthy();
  expect(screen.queryByText("Daily pulse")).toBeNull();
});
