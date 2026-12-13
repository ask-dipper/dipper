import type { PinnedApp, RecentApp } from "@dipper/core/browser";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "bun:test";
import { fakeTimers, restoreClock, currentClock } from "../../../../../../scripts/test/clock.ts";
import { ApiError, type Api } from "../../api.ts";
import { typeIn } from "../../../../test/client/chat/ask-box-fixtures.ts";
import { PageChatProvider, type PageChat } from "../../page-chat.ts";
import {
  appSummary,
  failing,
  fakeApi,
  hubSummary,
  never,
} from "../../../../test/client/fake-api.ts";
import { HomePage } from "./home.tsx";
import { nameOf } from "../../data/person.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { greeting } from "./home-words.ts";
import { ChatCatalogProvider, EMPTY_CATALOG } from "../../chat/chat-catalog.ts";
import { loadAskBox } from "../../chat/ask-box-lazy.tsx";

// The ask box draws at once when its editor has loaded, as it has after the first one shows.
beforeAll(loadAskBox);

afterEach(() => {
  document.title = "";
});

/** 11:30 PM on Monday in New York, where tests run, and 1:30 PM on Tuesday in Tokyo. */
const NOW = new Date("2026-11-10T04:30:00.000Z");

const APPS = [
  appSummary("daily-pulse", "Daily pulse", { description: "Yesterday at a glance" }),
  appSummary("returns", "Returns"),
  appSummary("margin", "Contribution margin", { visibility: "restricted", groups: ["finance"] }),
  appSummary("weekly-sales", "Weekly sales"),
];

const pin = (id: string): PinnedApp => ({ id, pinnedAt: "2026-11-01T12:00:00.000Z" });
const opened = (id: string, openedAt: string): RecentApp => ({ id, openedAt });

const UPSTREAM = "Pins are kept in the stack's database, and this Dipper has none set.";

function homeApi(commands: Partial<Api> = {}): Api {
  return fakeApi({
    listApps: async () => Promise.resolve(APPS),
    calendar: async () => Promise.resolve({ weekStart: "monday", timezone: "Asia/Tokyo" }),
    listPins: async () => Promise.resolve([pin("weekly-sales"), pin("daily-pulse")]),
    recentApps: async () =>
      Promise.resolve([
        opened("returns", "2026-11-10T04:28:00.000Z"),
        opened("daily-pulse", "2026-11-09T22:00:00.000Z"),
        opened("weekly-sales", "2026-11-03T09:00:00.000Z"),
      ]),
    ...commands,
  });
}

const section = (name: string): HTMLElement => screen.getByRole("region", { name });
const links = (name: string): string[] =>
  within(section(name))
    .queryAllByRole("link")
    .map((link) => link.getAttribute("href") ?? "");

test("reads pins and recent apps once on first load and again on return and after writes", async () => {
  const listPins = vi.fn(async () => Promise.resolve([pin("weekly-sales")]));
  const recentApps = vi.fn(async () => Promise.resolve([]));
  const api = homeApi({ listPins, recentApps });
  const first = render(<HomePage api={api} now={NOW} />);
  await screen.findByRole("link", { name: /Weekly sales/ });
  expect(listPins).toHaveBeenCalledOnce();
  expect(recentApps).toHaveBeenCalledOnce();
  first.unmount();
  render(<HomePage api={api} now={NOW} />);
  await waitFor(() => {
    expect(listPins).toHaveBeenCalledTimes(2);
  });
  act(reportWrote);
  await waitFor(() => {
    expect(listPins).toHaveBeenCalledTimes(3);
    expect(recentApps).toHaveBeenCalledTimes(3);
  });
});

test("greets by the time of day and shows the date, in the client's time zone", async () => {
  render(<HomePage api={homeApi()} now={NOW} />);
  expect(await screen.findByRole("heading", { level: 1, name: "Good afternoon" })).toBeDefined();
  expect(screen.getByText("Tuesday, November 10")).toBeDefined();
  expect(document.title).toBe("Home · Dipper");
  expect(screen.getByRole("main").closest("[data-sky]")?.getAttribute("data-sky")).toBe("dusk");
});

test.each([
  ["04:59", "dusk"],
  ["05:00", "morning"],
  ["11:59", "morning"],
  ["12:00", "noon"],
  ["16:59", "noon"],
  ["17:00", "dusk"],
])("at %s in the viewer's zone the daytime sky is %s", async (time, sky) => {
  render(<HomePage api={homeApi()} now={new Date(`2026-11-10T${time}:00-05:00`)} />);
  const heading = await screen.findByRole("heading", { level: 1 });
  expect(heading.closest("[data-sky]")?.getAttribute("data-sky")).toBe(sky);
});

test("updates the sky while Home stays open, independently of the workspace greeting", async () => {
  fakeTimers();
  try {
    currentClock().setSystemTime(new Date("2026-11-10T11:59:00-05:00"));
    render(<HomePage api={homeApi()} />);
    await act(async () => {
      await currentClock().tickAsync(0);
    });
    const page = screen.getByRole("heading", { name: "Good evening" }).closest("[data-sky]");
    expect(page?.getAttribute("data-sky")).toBe("morning");
    await act(async () => {
      await currentClock().tickAsync(60_000);
    });
    expect(page?.getAttribute("data-sky")).toBe("noon");
  } finally {
    restoreClock();
  }
});

test("greets by first name when Dipper knows it", async () => {
  render(<HomePage api={homeApi()} now={NOW} name="Sam Rivera" />);
  expect(
    await screen.findByRole("heading", { level: 1, name: "Good afternoon, Sam" }),
  ).toBeDefined();
});

test("greets by the signed-in name, or else by the email's first word", () => {
  expect(nameOf("Sam Rivera", "sam@acme.com")).toBe("Sam Rivera");
  expect(nameOf(undefined, "maya.chen@acme.com")).toBe("Maya");
  expect(nameOf(undefined, "support@dipper.dev")).toBe("Support");
  expect(nameOf(undefined, null)).toBeUndefined();
});

test("the greeting follows the hour", () => {
  const at = (time: string): string => greeting(new Date(`2026-11-10T${time}-05:00`), undefined);
  expect([at("04:59"), at("05:00"), at("11:59"), at("12:00"), at("16:59"), at("17:00")]).toEqual([
    "Good evening",
    "Good morning",
    "Good morning",
    "Good afternoon",
    "Good afternoon",
    "Good evening",
  ]);
});

test("shows the pins in pin order, and the recent apps most recent first with when", async () => {
  render(<HomePage api={homeApi()} now={NOW} />);
  await screen.findByRole("link", { name: /Returns/ });
  expect(links("Pinned apps")).toEqual(["/apps/weekly-sales", "/apps/daily-pulse"]);
  // A pinned app opened lately shows in both, as in the prototype.
  expect(links("Recently opened")).toEqual([
    "/apps/returns",
    "/apps/daily-pulse",
    "/apps/weekly-sales",
  ]);
  const recent = within(section("Recently opened"));
  expect(recent.getByRole("link", { name: /Returns/ }).textContent).toContain("2 minutes ago");
  // A week or more ago, the day itself: November 3 in Tokyo.
  expect(recent.getByRole("link", { name: /Weekly sales/ }).textContent).toContain("Nov 3");
});

test("hides pins and recent apps the person can't open", async () => {
  const api = homeApi({
    listPins: async () => Promise.resolve([pin("gone"), pin("returns")]),
    recentApps: async () => Promise.resolve([opened("gone", "2026-11-10T04:00:00.000Z")]),
  });
  render(<HomePage api={api} now={NOW} />);
  await screen.findByRole("link", { name: /Returns/ });
  expect(links("Pinned apps")).toEqual(["/apps/returns"]);
  expect(links("Recently opened")).toEqual([]);
  expect(within(section("Recently opened")).getByText(/Apps you open show up here/)).toBeDefined();
});

test("a new person sees how to pin, with a link to every app they can open", async () => {
  const api = homeApi({
    listPins: async () => Promise.resolve([]),
    recentApps: async () => Promise.resolve([]),
  });
  render(<HomePage api={api} now={NOW} />);
  const note = await screen.findByRole("note");
  expect(note.textContent).toBe(
    "No pinned apps yet. Open an app's ⋯ menu and choose Pin to Home to keep it here.Browse all apps",
  );
  expect(links("Pinned apps")).toEqual(["/apps"]);
  expect(screen.queryByRole("region", { name: "Workspace apps" })).toBeNull();
});

test("unpins an app, and says so when that fails", async () => {
  const unpinApp = vi
    .fn<Api["unpinApp"]>()
    .mockResolvedValueOnce([pin("daily-pulse")])
    .mockRejectedValueOnce(new Error("offline"));
  render(<HomePage api={homeApi({ unpinApp })} now={NOW} />);
  fireEvent.click(await screen.findByRole("button", { name: "Unpin Weekly sales" }));
  await waitFor(() => {
    expect(links("Pinned apps")).toEqual(["/apps/daily-pulse"]);
  });
  expect(unpinApp).toHaveBeenCalledWith("weekly-sales");

  fireEvent.click(screen.getByRole("button", { name: "Unpin Daily pulse" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Couldn’t unpin Daily pulse.");
  expect(links("Pinned apps")).toEqual(["/apps/daily-pulse"]);
});

test("unpins a card only once before Home updates", async () => {
  const unpinApp = vi.fn<Api["unpinApp"]>(async () => new Promise(() => undefined));
  render(<HomePage api={homeApi({ unpinApp })} now={NOW} />);
  const unpin = await screen.findByRole<HTMLButtonElement>("button", {
    name: "Unpin Weekly sales",
  });
  act(() => {
    fireEvent.click(unpin);
    fireEvent.click(unpin);
  });
  expect(unpinApp).toHaveBeenCalledOnce();
  expect(unpin.disabled).toBe(true);
});

test("without pins or recent apps behind the server, shows the apps the person can open", async () => {
  const api = homeApi({
    listPins: failing(UPSTREAM, "not_set_up"),
    recentApps: failing(UPSTREAM, "not_set_up"),
  });
  render(<HomePage api={api} now={NOW} />);
  await screen.findByRole("link", { name: /Returns/ });
  expect(links("Your apps")).toEqual([
    "/apps/daily-pulse",
    "/apps/returns",
    "/apps/margin",
    "/apps/weekly-sales",
  ]);
  expect(screen.queryByRole("region", { name: "Recently opened" })).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByText(/Pin to Home/)).toBeNull();
});

test("without the client's time zone, greets in the browser's", async () => {
  render(<HomePage api={homeApi({ calendar: failing("Cube didn't answer.") })} now={NOW} />);
  expect(await screen.findByRole("heading", { level: 1, name: "Good evening" })).toBeDefined();
  expect(screen.getByText("Monday, November 9")).toBeDefined();
});

test("waits for the client's time zone before saying when apps were opened", async () => {
  render(<HomePage api={homeApi({ calendar: never })} now={NOW} />);
  await screen.findByRole("region", { name: "Pinned apps" });
  expect(screen.queryByRole("region", { name: "Recently opened" })).toBeNull();
  expect(screen.queryByText(/ago|yesterday/)).toBeNull();
  expect(screen.getAllByRole("status", { name: "Loading" })).toHaveLength(2);
});

test("says so when the client's time zone doesn't load, and tries again", async () => {
  const calendar = vi
    .fn<Api["calendar"]>()
    .mockRejectedValueOnce(new ApiError("Cube didn't answer."))
    .mockResolvedValue({ weekStart: "monday", timezone: "Asia/Tokyo" });
  render(<HomePage api={homeApi({ calendar })} now={NOW} />);
  const alert = within(await screen.findByRole("region", { name: "Recently opened" })).getByRole(
    "alert",
  );
  expect(alert.textContent).toContain("Couldn’t load the client’s calendar.");
  expect(alert.textContent).toContain("Cube didn't answer.");
  expect(screen.queryByText(/ago|yesterday/)).toBeNull();
  fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("2 minutes ago")).toBeDefined();
});

test("says so when the apps don't load, and tries again", async () => {
  const listApps = vi
    .fn<Api["listApps"]>()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(APPS);
  render(<HomePage api={homeApi({ listApps })} now={NOW} />);
  expect((await screen.findByRole("alert")).textContent).toContain("Couldn’t load your apps.");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByRole("link", { name: /Returns/ })).toBeDefined();
});

const talk = (id: string, title: string, updatedAt: string) => ({
  id,
  title,
  createdAt: "2026-11-01T12:00:00.000Z",
  updatedAt,
  unread: false,
});

function pageChat(conversations: PageChat["conversations"]): PageChat {
  return { conversations, ask: vi.fn(), open: vi.fn() };
}

function showWithChat(chat: PageChat): void {
  render(
    <PageChatProvider value={chat}>
      <HomePage api={homeApi()} now={NOW} />
    </PageChatProvider>,
  );
}

test("says the conversations didn't load, with Retry", () => {
  const retry = vi.fn();
  const failed = { message: "Can't reach Dipper's server.", retry };
  showWithChat({ ...pageChat(undefined), failed });
  const alert = within(section("Recent conversations")).getByRole("alert");
  expect(alert.textContent).toContain("Couldn’t load your conversations.");
  expect(alert.textContent).toContain("Can't reach Dipper's server.");
  fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
  expect(retry).toHaveBeenCalledOnce();
});

test("without the chat, Home has no ask box and no conversations", async () => {
  render(<HomePage api={homeApi()} now={NOW} />);
  await screen.findByRole("region", { name: "Recently opened" });
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("region", { name: "Recent conversations" })).toBeNull();
});

test("the ask box sends the question to the chat", () => {
  const chat = pageChat([]);
  showWithChat(chat);
  const box = screen.getByRole("textbox", { name: /^Ask about sales/ });
  typeIn(box, "  Which products drive returns? ");
  fireEvent.keyDown(box, { key: "Enter" });
  expect(chat.ask).toHaveBeenCalledWith({
    text: "Which products drive returns?",
    typed: "Which products drive returns?",
  });
});

test("Home's @ menu uses the apps and hubs already read for its cards", async () => {
  const listApps = vi.fn(async () => Promise.resolve(APPS));
  const listHubs = vi.fn(async () => Promise.resolve([hubSummary("sales", "Sales")]));
  render(
    <PageChatProvider value={pageChat([])}>
      <HomePage api={homeApi({ listApps, listHubs })} now={NOW} />
    </PageChatProvider>,
  );
  await screen.findByRole("region", { name: "Recently opened" });
  typeIn(screen.getByRole("textbox", { name: /^Ask about sales/ }), "Open @sales");
  const menu = within(screen.getByRole("listbox", { name: "Things to mention" }));
  expect(menu.getByRole("option", { name: /Weekly sales/ })).toBeDefined();
  expect(menu.getByRole("option", { name: /Sales.*Hub/ })).toBeDefined();
  expect(listApps).toHaveBeenCalledOnce();
  expect(listHubs).toHaveBeenCalledOnce();
});

test("Home looks up readable notes only while using @, and rechecks each time it opens", async () => {
  const mentions = vi.fn(async () =>
    Promise.resolve({ notes: [{ id: "first", title: "Accounting dates" }] }),
  );
  render(
    <ChatCatalogProvider value={{ ...EMPTY_CATALOG, mentions }}>
      <PageChatProvider value={pageChat([])}>
        <HomePage api={homeApi()} now={NOW} />
      </PageChatProvider>
    </ChatCatalogProvider>,
  );
  const box = screen.getByRole("textbox", { name: /^Ask about sales/ });
  typeIn(box, "Check ");
  expect(mentions).not.toHaveBeenCalled();
  typeIn(box, "Check @account");
  expect(
    await screen.findByRole("option", { name: /Accounting dates.*Context note/u }),
  ).toBeDefined();
  typeIn(box, "Check");
  mentions.mockResolvedValueOnce({ notes: [{ id: "next", title: "Accounting rules" }] });
  typeIn(box, "Check @account");
  expect(screen.queryByRole("option", { name: /Accounting dates/u })).toBeNull();
  expect(await screen.findByRole("option", { name: /Accounting rules/u })).toBeDefined();
  expect(mentions).toHaveBeenCalledTimes(2);
});

test("lists the five conversations changed last, newest first, and opens one in the chat", async () => {
  const chat = pageChat([
    talk("c1", "Returns by product", "2026-11-09T04:30:00.000Z"),
    talk("c2", "How did last week compare?", "2026-11-10T04:28:00.000Z"),
    talk("c3", "", "2026-11-10T04:29:00.000Z"),
    talk("c4", "Wholesale margin", "2026-11-08T04:30:00.000Z"),
    talk("c5", "Orders yesterday", "2026-11-07T04:30:00.000Z"),
    talk("c6", "Top channels", "2026-11-06T04:30:00.000Z"),
    talk("c7", "Oldest question", "2026-10-01T04:30:00.000Z"),
  ]);
  showWithChat(chat);
  const rows = within(
    await screen.findByRole("region", { name: "Recent conversations" }),
  ).getAllByRole("button");
  expect(rows.map((row) => row.textContent)).toEqual([
    "How did last week compare?2 minutes ago",
    "Returns by productyesterday",
    "Wholesale margin2 days ago",
    "Orders yesterday3 days ago",
    "Top channels4 days ago",
  ]);
  fireEvent.click(rows[1] ?? document.body);
  expect(chat.open).toHaveBeenCalledWith("c1");
});

test("marks a conversation with a reply the person hasn't read", async () => {
  showWithChat(
    pageChat([
      { ...talk("c1", "Returns by product", "2026-11-09T04:30:00.000Z"), unread: true },
      talk("c2", "Wholesale margin", "2026-11-08T04:30:00.000Z"),
    ]),
  );
  const [unread, read] = within(
    await screen.findByRole("region", { name: "Recent conversations" }),
  ).getAllByRole("button");
  expect(unread?.textContent).toContain("Unread reply");
  expect(read?.textContent).not.toContain("Unread reply");
});

test("marks a conversation where Dipper waits on a run", async () => {
  showWithChat(
    pageChat([
      { ...talk("c1", "Load the orders", "2026-11-09T04:30:00.000Z"), waiting: true },
      talk("c2", "Wholesale margin", "2026-11-08T04:30:00.000Z"),
    ]),
  );
  const [waits, other] = within(
    await screen.findByRole("region", { name: "Recent conversations" }),
  ).getAllByRole("button");
  expect(waits?.textContent).toContain("Waiting on a run");
  expect(other?.textContent).not.toContain("Waiting on a run");
});

test("says where conversations will show when there are none, and waits while they load", async () => {
  showWithChat(pageChat([]));
  expect(
    within(await screen.findByRole("region", { name: "Recent conversations" })).getByText(
      /^Questions you ask Dipper/,
    ),
  ).toBeDefined();
  cleanup();
  showWithChat(pageChat(undefined));
  expect(screen.queryByRole("region", { name: "Recent conversations" })).toBeNull();
});

test("shows a pinned hub among the pins, opening the hub, and unpins it", async () => {
  const hubPin: PinnedApp = { id: "sales", kind: "hub", pinnedAt: "2026-11-01T12:00:00.000Z" };
  const unpinHub = vi.fn(async () => Promise.resolve([pin("returns")]));
  const api = homeApi({
    listPins: async () => Promise.resolve([hubPin, pin("returns")]),
    listHubs: async () => Promise.resolve([hubSummary("sales", "Sales")]),
    unpinHub,
  });
  render(<HomePage api={api} now={NOW} />);
  await waitFor(() => {
    expect(links("Pinned apps")).toEqual(["/hubs/sales", "/apps/returns"]);
  });
  fireEvent.click(screen.getByRole("button", { name: "Unpin Sales" }));
  await waitFor(() => {
    expect(links("Pinned apps")).toEqual(["/apps/returns"]);
  });
  expect(unpinHub).toHaveBeenCalledWith("sales");
});

test("pins and recent apps wear their own icon and color, and a plain one without", async () => {
  const api = homeApi({
    listApps: async () =>
      Promise.resolve([
        appSummary("returns", "Returns", { icon: "repeat", color: "honey" }),
        appSummary("daily-pulse", "Daily pulse"),
      ]),
    listPins: async () =>
      Promise.resolve([
        { id: "sales", kind: "hub", pinnedAt: "2026-11-01T12:00:00.000Z" },
        pin("returns"),
        pin("daily-pulse"),
      ]),
    listHubs: async () =>
      Promise.resolve([hubSummary("sales", "Sales", { icon: "shopping-cart", color: "sky" })]),
  });
  render(<HomePage api={api} now={NOW} />);
  await waitFor(() => {
    expect(links("Pinned apps")).toHaveLength(3);
  });
  const look = (name: string, link: RegExp): (string | null | undefined)[] => {
    const tile = within(section(name)).getByRole("link", { name: link }).querySelector("span");
    return [tile?.getAttribute("data-color"), tile?.querySelector("svg")?.getAttribute("class")];
  };
  expect(look("Pinned apps", /Sales/)).toEqual<unknown>([
    "sky",
    expect.stringContaining("shopping-cart"),
  ]);
  expect(look("Pinned apps", /Returns/)).toEqual<unknown>([
    "honey",
    expect.stringContaining("repeat"),
  ]);
  expect(look("Pinned apps", /Daily pulse/)).toEqual<unknown>([
    null,
    expect.stringContaining("layout-dashboard"),
  ]);
  expect(look("Recently opened", /Returns/)).toEqual<unknown>([
    "honey",
    expect.stringContaining("repeat"),
  ]);
});
