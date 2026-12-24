import { arrange, initialLayout, type HomeDesktop } from "@dipper/core/browser";
import { act, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { expect, it } from "bun:test";
import {
  DESK_CHAT,
  DESK_NOW,
  desktopApi,
  sampleLayout,
} from "../../../../stories/sample-desktop.ts";
import { ApiError, type Api } from "../../api.ts";
import { PageChatProvider, type PageChat } from "../../page-chat.ts";
import { HomePage } from "./home.tsx";

function show(api: Api, chat?: PageChat) {
  const page = <HomePage api={api} now={DESK_NOW} name="Maya" />;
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
  const list = within(screen.getByRole("list"));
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

it("hides a single tip or the remaining first list and keeps release notes behind What’s new", async () => {
  const api = desktopApi({ gettingStarted: true });
  show(api, { ...DESK_CHAT, conversations: [] });
  await screen.findByText("Get to know Dipper, 0 of 4 done");
  expect(screen.queryByText("Make Home your own")).toBeNull();
  fireEvent.click(button("Hide this tip"));
  await screen.findByText("Get to know Dipper, 0 of 3 done");
  fireEvent.click(button("Hide list"));
  await screen.findByText("Did you know?");
  expect((await api.listHomeOffers()).startHidden).toBe(true);
  expect(screen.queryByText(/Ask a question about your data/)).toBeNull();
  fireEvent.click(button("What’s new"));
  const news = await screen.findByRole("dialog", { name: "What’s new" });
  expect(within(news).getByText("Make Home your own")).toBeDefined();
});

it("lets people without a database open apps without offering to save changes", async () => {
  const api = desktopApi({ canSave: false, layout: initialLayout([], []) });
  show(api);
  await screen.findByRole("button", { name: "Weekly sales app" });
  expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
  expect(screen.queryByRole("button", { name: /Choose metrics/ })).toBeNull();
  expect(screen.queryByRole("button", { name: /Options for/ })).toBeNull();
  expect(screen.queryByText("Hide this tip")).toBeNull();
});

it("keeps typed text separate from the saved note and asks before removing a note with text", async () => {
  const layout = arrange(sampleLayout(), {
    op: "add",
    item: { kind: "note", text: "Keep", id: "memo" },
  });
  const api = desktopApi({ layout });
  show(api);
  const note = await screen.findByRole("textbox", { name: "Note on Home" });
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
  const box = screen.getByRole("group", { name: "Note widget" });
  fireEvent.keyDown(box, { key: "Delete" });
  await screen.findByText("Delete this note?");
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

it("previews real suggestions on an empty first visit and adds only the ones selected", async () => {
  const api = desktopApi({ layout: initialLayout([], []), source: "default" });
  show(api);
  const bird = await screen.findByRole("button", { name: "Ask the bird what changed" });
  fireEvent.click(bird);
  fireEvent.click(await screen.findByRole("button", { name: "Start me off" }));
  const choices = within(await screen.findByRole("dialog", { name: "Start me off" }));
  const excluded = await choices.findByRole("checkbox", { name: /Weekly sales/ });
  fireEvent.click(excluded);
  expect((await api.getHomeLayout()).version).toBe(0);
  fireEvent.click(choices.getByRole("button", { name: "Add selected" }));
  await waitFor(async () => {
    expect((await api.getHomeLayout()).version).toBe(1);
  });
  const items = await stored(api);
  expect(items.some((item) => item.kind === "app" && item.target === "weekly-sales")).toBe(false);
  expect(items.some((item) => item.kind === "app")).toBe(true);
  expect(items.some((item) => item.kind === "number")).toBe(true);
  expect(items.some((item) => item.kind === "recents")).toBe(false);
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
      x: 4,
      y: 4,
      w: 4,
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
    x: 4,
    y: 4,
    w: 4,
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
