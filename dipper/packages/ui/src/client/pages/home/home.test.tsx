import { arrange, initialLayout, type HomeDesktop } from "@dipper/core/browser";
import { act, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { expect, it } from "bun:test";
import {
  DESK_CHAT,
  DESK_NOW,
  desktopApi,
  sampleLayout,
} from "../../../../stories/sample-desktop.ts";
import { personalSteps, setupSteps } from "../../../../stories/sample-steps.ts";
import { ApiError, type Api } from "../../api.ts";
import { PageChatProvider, type PageChat } from "../../page-chat.ts";
import { HomePage } from "./home.tsx";

function show(api: Api, chat?: PageChat) {
  const page = <HomePage api={api} now={DESK_NOW} />;
  return render(chat ? <PageChatProvider value={chat}>{page}</PageChatProvider> : page);
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const stored = async (api: Api) => (await api.getHomeLayout()).layout.items;

it("orders conversations, reads only unread previews and keeps the chosen one as a shortcut", async () => {
  const api = desktopApi();
  const opened: string[] = [];
  const rows = (DESK_CHAT.conversations ?? []).toReversed();
  show(api, {
    ...DESK_CHAT,
    conversations: [
      ...rows,
      {
        ...rows[0],
        id: "latest",
        title: "Current",
        createdAt: DESK_NOW.toISOString(),
        updatedAt: DESK_NOW.toISOString(),
        unread: false,
        preview: "Already read",
      },
    ],
    open: (id) => {
      opened.push(id);
    },
  });
  await screen.findByText(/Mostly trail socks/);
  const list = within(screen.getByRole("group", { name: "Conversations widget" }));
  expect(list.getAllByRole("listitem")[0]?.textContent).toContain("Current");
  expect(screen.queryByText("Already read")).toBeNull();
  expect(list.getByText("Still running")).toBeDefined();
  fireEvent.click(button(/Keep Why did returns go up/));
  await waitFor(async () => {
    expect((await stored(api)).find((row) => row.kind === "chat")).toMatchObject({
      kind: "chat",
      target: "c1",
    });
  });
  fireEvent.click(button(/Why did returns go up.*conversation/i));
  expect(opened).toEqual(["c1"]);
});

it("offers the actual comparison to chat and leaves the metric link usable without it", async () => {
  const requests: string[] = [];
  const api = desktopApi();
  const { unmount } = show(api, {
    ...DESK_CHAT,
    ask: ({ text }) => {
      requests.push(text);
    },
  });
  const title = await screen.findByRole("link", { name: "Net revenue" });
  expect(title.getAttribute("href")).toContain("sales.net_revenue");
  const tile = within(screen.getByRole("group", { name: "Net revenue widget" }));
  fireEvent.click(tile.getByRole("button", { name: "Why?" }));
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatch(/^Why did Net revenue change over .+ compared with .+\?$/);
  unmount();
  show(api);
  await screen.findByRole("link", { name: "Net revenue" });
  expect(screen.queryByRole("button", { name: "Why?" })).toBeNull();
  expect(screen.queryByText("Conversations")).toBeNull();
  expect(screen.queryByRole("group", { name: "Ask Dipper widget" })).toBeNull();
  expect(screen.queryByText("Recent apps")).toBeNull();
});

it("starts each step in the chat or on its page, and names who does the ones the person can't", async () => {
  const requests: string[] = [];
  const chat: PageChat = {
    ...DESK_CHAT,
    ask: ({ text }) => {
      requests.push(text);
    },
  };
  const { unmount } = show(desktopApi({ steps: personalSteps("pin") }), chat);
  const mine = within(await screen.findByRole("region", { name: "Get to know Dipper" }));
  expect(mine.getByText("1 of 5")).toBeDefined();
  expect(mine.queryByRole("link", { name: "Browse apps" })).toBeNull();
  fireEvent.click(mine.getByRole("button", { name: "Ask it" }));
  expect(requests).toEqual(["Anything unusual this week?"]);
  unmount();
  show(desktopApi({ steps: setupSteps("chat") }));
  const setup = within(await screen.findByRole("region", { name: "Set up Dipper" }));
  expect(setup.getAllByText("Ask dev@acme.com")).toHaveLength(2);
  expect(setup.getByRole("link", { name: "Invite people" }).getAttribute("href")).toBe(
    "/settings/people",
  );
  fireEvent.click(setup.getByRole("button", { name: "Set team Home" }));
  await screen.findByRole("dialog", { name: "Set the team’s starting Home?" });
});

it("shows the steps without the news, and only the next step where a tile is one row high", async () => {
  const { unmount } = show(desktopApi({ steps: personalSteps() }), DESK_CHAT);
  await screen.findByRole("region", { name: "Get to know Dipper" });
  expect(screen.queryByText("New in Dipper")).toBeNull();
  unmount();
  const layout = sampleLayout();
  const items = layout.items.map((item) => (item.kind === "tips" ? { ...item, h: 1 } : item));
  show(desktopApi({ layout: { ...layout, items }, steps: personalSteps("ask") }), DESK_CHAT);
  await screen.findByText("Keep an app on Home");
  expect(screen.queryByText("Hear when a number moves")).toBeNull();
});

it("says the widget can go once every step is done", async () => {
  show(desktopApi());
  await screen.findByText("You can delete this widget.");
  expect(screen.queryByText("New in Dipper")).toBeNull();
});

it("takes an app's date filter for Dates and puts back the default", async () => {
  const api = desktopApi();
  show(api);
  fireEvent.click(await screen.findByRole("button", { name: "Dates Last 7 completed days" }));
  expect(button("Use default").hasAttribute("disabled")).toBe(true);
  expect(button("Save").hasAttribute("disabled")).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: "Include today" }));
  screen.getByText("Oct 31 – Nov 6, 2026");
  fireEvent.click(button("Save"));
  await screen.findByRole("button", { name: "Dates Last 7 days" });
  expect((await api.listHomeMetrics()).range).toMatchObject({ count: 7, includeToday: true });
  fireEvent.click(button("Dates Last 7 days"));
  fireEvent.click(button("Use default"));
  await screen.findByRole("button", { name: "Dates Last 7 completed days" });
});

it("lets people without a database open apps without offering to save changes", async () => {
  const api = desktopApi({ canSave: false, layout: initialLayout([], []) });
  show(api);
  await screen.findByRole("button", { name: "Weekly sales app" });
  expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
  expect(screen.queryByRole("button", { name: /^Dates / })).toBeNull();
  expect(screen.queryByRole("button", { name: /Options for/ })).toBeNull();
});

it("keeps typed text separate from the saved note and asks before removing a note with text", async () => {
  const layout = arrange(sampleLayout(), {
    op: "add",
    item: { kind: "note", text: "Keep", id: "memo" },
  });
  const api = desktopApi({ layout });
  show(api);
  const note = await screen.findByRole("textbox", { name: "Home note" });
  fireEvent.change(note, { target: { value: "Discard" } });
  fireEvent.keyDown(note, { key: "Escape" });
  fireEvent.blur(note);
  expect((await stored(api)).find((row) => row.id === "memo")).toMatchObject({ text: "Keep" });
  fireEvent.change(note, { target: { value: "Remember" } });
  fireEvent.blur(note);
  await waitFor(async () => {
    expect((await stored(api)).find((row) => row.id === "memo")).toMatchObject({
      text: "Remember",
    });
  });
  const box = screen.getByRole("group", { name: "Home note widget" });
  fireEvent.keyDown(box, { key: "Delete" });
  await screen.findByText("Delete this Home note?");
  fireEvent.click(button("Cancel"));
  expect(screen.getByDisplayValue("Remember")).toBeDefined();
  fireEvent.keyDown(box, { key: "Delete" });
  fireEvent.click(button("Remove from Home"));
  await waitFor(() => {
    expect(screen.queryByDisplayValue("Remember")).toBeNull();
  });
});

it("rolls back only pending changes when a queued save fails and the refresh is offline", async () => {
  const base = desktopApi();
  const versions: number[] = [];
  let reads = 0;
  const first = Promise.withResolvers<undefined>();
  const api = desktopApi(
    {},
    {
      getHomeLayout: async (): Promise<HomeDesktop> => {
        reads += 1;
        if (reads > 1) {
          throw new ApiError("Offline");
        }
        return base.getHomeLayout();
      },
      editHomeLayout: async (previous, changes) => {
        versions.push(previous.version);
        await first.promise;
        if (previous.version !== 0) {
          throw new ApiError("Home changed elsewhere");
        }
        return base.editHomeLayout(previous, changes);
      },
    },
  );
  show(api);
  const shortcut = await screen.findByRole("button", { name: "Weekly sales app" });
  const icon = shortcut.closest("[data-tile]");
  expect(icon?.getAttribute("style")).toContain("left: 0%");
  for (let i = 0; i < 3; i += 1) {
    fireEvent.keyDown(shortcut, { key: "ArrowRight", altKey: true });
  }
  await act(async () => {
    first.resolve(undefined);
    await first.promise;
  });
  await screen.findByText("Home changed elsewhere");
  expect(versions).toEqual([0, 1]);
  expect(reads).toBe(2);
  expect(icon?.getAttribute("style")).toContain("left: 8.33");
});

it("loads the widget controls and resets one channel to Home’s choice", async () => {
  const layout = arrange(
    { ...sampleLayout(), filters: { channel: "pos" } },
    {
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
    },
  );
  const api = desktopApi({ layout });
  show(api);
  const open = await screen.findByRole("button", { name: "Filters for Net revenue over time" });
  expect((await api.getHomeLayout()).bindings[0]?.values["channel"]).toBe("web");
  fireEvent.click(open);
  const dialog = within(await screen.findByRole("dialog", { name: "Widget filters" }));
  fireEvent.click(await dialog.findByRole("button", { name: "Reset Channel" }));
  await waitFor(async () => {
    const saved = await api.getHomeLayout();
    expect(saved.layout.filters).toEqual({ channel: "pos" });
    expect(saved.bindings[0]?.values["channel"]).toBe("pos");
    expect(dialog.queryByRole("button", { name: "Reset Channel" })).toBeNull();
  });
});

it("opens the app page’s own filter on a widget, with its operators", async () => {
  const layout = arrange(sampleLayout(), {
    op: "add",
    item: { id: "trend", kind: "component", app: "weekly-sales", component: "rev_trend" },
    x: 1,
    y: 0,
    w: 3,
    h: 2,
  });
  const api = desktopApi({ layout });
  show(api);
  fireEvent.click(await screen.findByRole("button", { name: "Filters for Net revenue over time" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Widget filters" }));
  fireEvent.click(await dialog.findByRole("button", { name: "Channel, All" }));
  const filter = within(await screen.findByRole("dialog", { name: "Channel filter" }));
  expect(filter.getByRole("combobox", { name: "Filter operator" })).toBeDefined();
  // The app's default isn't what a widget goes back to: that is Home's choice.
  expect(filter.queryByRole("button", { name: "Reset to default" })).toBeNull();
  fireEvent.click(await filter.findByRole("radio", { name: "web" }));
  expect((await api.getHomeLayout()).bindings[0]?.values["channel"]).toBeUndefined();
  fireEvent.click(filter.getByRole("button", { name: "Apply" }));
  await waitFor(async () => {
    expect((await api.getHomeLayout()).bindings[0]?.values["channel"]).toBe("web");
  });
});

it("lists active long-running work on Home and continues it in chat", async () => {
  const requests: string[] = [];
  const chat: PageChat = {
    ...DESK_CHAT,
    ask: ({ text }) => {
      requests.push(text);
    },
  };
  const work = [
    {
      id: "r_motion",
      task: "skill:rebuild-a-tool",
      title: "Rebuild Motion",
      person: "maya@acme.com",
      state: "waiting" as const,
      stuck: false,
      createdAt: "2026-11-05T14:00:00Z",
      updatedAt: "2026-11-06T18:45:00Z",
      endedAt: null,
      summary: "Custom app v1 drafted; next step is adding the cohort filter.",
      stepsDone: 3,
      stepsTotal: 6,
    },
    {
      id: "r_klaviyo",
      task: "skill:build-a-pipeline",
      title: "Connect Klaviyo",
      person: "maya@acme.com",
      state: "waiting" as const,
      stuck: true,
      createdAt: "2026-11-04T14:00:00Z",
      updatedAt: "2026-11-06T16:00:00Z",
      endedAt: null,
    },
    // Unnamed system runs stay out of Home's in-progress list.
    {
      id: "r_internal",
      task: "command:app.publish",
      person: "maya@acme.com",
      state: "waiting" as const,
      stuck: false,
      createdAt: "2026-11-06T19:00:00Z",
      updatedAt: "2026-11-06T19:00:00Z",
      endedAt: null,
    },
  ];
  const layout = arrange(arrange(sampleLayout(), { op: "remove", id: "chats" }), {
    op: "add",
    item: { id: "work", kind: "work" },
    x: 4,
    y: 4,
    w: 4,
    h: 2,
  });
  const api = desktopApi({ layout }, { listWork: async () => Promise.resolve({ work }) });
  const { unmount } = show(api, chat);

  // Home widget renders active runs and continues in chat.
  const widget = within(await screen.findByRole("group", { name: "In progress widget" }));
  expect(await widget.findByText("Rebuild Motion")).toBeDefined();
  expect(widget.getByText("3 of 6 steps")).toBeDefined();
  expect(widget.getByText(/cohort filter/)).toBeDefined();
  expect(widget.getByText("Needs attention")).toBeDefined();
  expect(widget.queryByText("command:app.publish")).toBeNull();

  // Bottom bar shows the count and opens the popover.
  const trigger = await screen.findByRole("button", { name: "2 in progress" });
  fireEvent.click(trigger);
  const popover = within(await screen.findByRole("dialog", { name: "In progress" }));
  fireEvent.click(popover.getByRole("button", { name: "Continue Rebuild Motion in chat" }));
  expect(requests).toHaveLength(1);
  expect(requests[0]).toContain("Rebuild Motion");
  expect(requests[0]).toContain("r_motion");

  // Without chat, runs still display without the Continue in chat button.
  unmount();
  show(api);
  const readOnly = within(await screen.findByRole("group", { name: "In progress widget" }));
  expect(await readOnly.findByText("Rebuild Motion")).toBeDefined();
  expect(readOnly.queryByRole("button", { name: /Continue/ })).toBeNull();
});
