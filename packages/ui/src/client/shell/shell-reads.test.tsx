// What the shell reads as it opens: each list once, shared by everything that shows it.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "bun:test";
import { ACME_METRICS } from "../../../stories/sample-metrics.ts";
import { api, type Session } from "../api.ts";
import { MetricTag } from "../chat/metric-tag.tsx";
import { fakeChatApi, NO_CHAT } from "../../../test/client/chat/fake-chat-api.ts";
import { fakeApi } from "../../../test/client/fake-api.ts";
import { chatApi, type ChatApi } from "../chat/chat-api.ts";
import type { Route } from "../navigation/router.tsx";
import { Shell } from "./shell.tsx";

const SAM: Session = {
  current: "sam@acme.com",
  people: [],
  signedIn: true,
  picked: false,
  methods: [],
  admin: false,
  role: "viewer",
  groups: ["everyone"],
  admins: [],
};

const ROUTES: readonly Route[] = [
  { path: "/", page: () => <main>Home page</main> },
  { path: "/apps/:id", page: () => <main>Sales</main> },
  ...["/context", "/context-health"].map((path) => ({
    path,
    page: () => <MetricTag member="sales.net_revenue">Net revenue</MetricTag>,
  })),
];

function show(chat: ChatApi, path = "/") {
  window.history.replaceState(null, "", path);
  const listApps = vi.fn(async () => Promise.resolve([]));
  render(<Shell session={SAM} api={fakeApi({ listApps })} routes={ROUTES} chat={chat} />);
  return listApps;
}

test("an app reads its metric cards immediately and waits for the ask box to read its menus", async () => {
  const base = fakeChatApi({});
  const metrics = vi.fn(async () => Promise.resolve([]));
  const skills = vi.fn(async () => Promise.resolve([]));
  const places = vi.fn(async () => Promise.resolve({ apps: [], hubs: [] }));
  show({ ...base, metrics, skills, places }, "/apps/sales");
  const ask = await screen.findByRole("button", { name: "Ask" });
  await waitFor(() => {
    expect(metrics).toHaveBeenCalledOnce();
  });
  expect(skills).not.toHaveBeenCalled();
  expect(places).not.toHaveBeenCalled();
  fireEvent.click(ask);
  await waitFor(() => {
    expect(skills).toHaveBeenCalledOnce();
    expect(places).toHaveBeenCalledOnce();
  });
  fireEvent.click(ask);
  fireEvent.click(ask);
  expect(skills).toHaveBeenCalledOnce();
  expect(places).toHaveBeenCalledOnce();
});

test("Home reads skills for its ask box but needs no extra app or hub list", async () => {
  const skills = vi.fn(async () => Promise.resolve([]));
  const places = vi.fn(async () => Promise.resolve({ apps: [], hubs: [] }));
  show(fakeChatApi({ skills, places }));
  await waitFor(() => {
    expect(skills).toHaveBeenCalledOnce();
  });
  expect(places).not.toHaveBeenCalled();
});

test("the chat's starters name the apps its @ menu read, without reading app.list again", async () => {
  const places = vi.fn(async () =>
    Promise.resolve({ apps: [{ id: "weekly-sales", title: "Weekly sales" }], hubs: [] }),
  );
  const listApps = show(fakeChatApi({ places }));
  fireEvent.click(await screen.findByRole("button", { name: "Ask" }));
  const starters = await screen.findByRole("group", { name: "Send a starter" });
  await waitFor(() => {
    expect(starters.textContent).toContain("Open Weekly sales and tell me how things are going");
  });
  expect(places).toHaveBeenCalledTimes(1);
  expect(listApps).not.toHaveBeenCalled();
});

test.each(["/context", "/context-health", "/context/?note=example", "/context-health/"])(
  "shows metric cards on %s without enabling chat",
  async (path) => {
    const metrics = vi.fn(async () => Promise.resolve(ACME_METRICS.metrics));
    const skills = vi.fn(NO_CHAT.skills);
    show({ ...NO_CHAT, metrics, skills }, path);
    expect(await screen.findByRole("button", { name: "Net revenue" })).toBeTruthy();
    expect(metrics).toHaveBeenCalledOnce();
    expect(skills).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Ask" })).toBeNull();
  },
);

test("returning to a note removes the metric card when access has changed", async () => {
  const metrics = vi.fn(async () => Promise.resolve(ACME_METRICS.metrics));
  show({ ...NO_CHAT, metrics }, "/context");
  expect(await screen.findByRole("button", { name: "Net revenue" })).toBeTruthy();
  metrics.mockResolvedValue([]);
  fireEvent.focus(window);
  await waitFor(() => {
    expect(screen.queryByRole("button", { name: "Net revenue" })).toBeNull();
  });
  expect(screen.getByText("Net revenue")).toBeTruthy();
});

test("an explicit note link can open a permitted unlisted metric", async () => {
  const unlisted: typeof ACME_METRICS.metrics = ACME_METRICS.metrics.map((metric) => ({
    ...metric,
    unlisted: true,
  }));
  vi.spyOn(api, "listMetrics").mockImplementation(async (options) =>
    Promise.resolve({
      ...ACME_METRICS,
      metrics: options?.include_unlisted === true ? unlisted : [],
    }),
  );
  show({ ...NO_CHAT, metrics: chatApi.metrics }, "/context");
  expect(await screen.findByRole("button", { name: "Net revenue" })).toBeTruthy();
});

test("without the chat, the shell reads no apps", async () => {
  const listApps = show(NO_CHAT);
  await waitFor(() => {
    expect(screen.getByRole("main").textContent).toBe("Home page");
  });
  expect(listApps).not.toHaveBeenCalled();
});

test("the chat waits for its first opening to read chart colors and the calendar", async () => {
  const look = vi.fn(fakeChatApi({}).look);
  show(fakeChatApi({ look }));
  const ask = await screen.findByRole("button", { name: "Ask" });
  expect(look).not.toHaveBeenCalled();
  fireEvent.click(ask);
  await waitFor(() => {
    expect(look).toHaveBeenCalledTimes(1);
  });
  fireEvent.click(ask);
  fireEvent.click(ask);
  expect(look).toHaveBeenCalledTimes(1);
});
