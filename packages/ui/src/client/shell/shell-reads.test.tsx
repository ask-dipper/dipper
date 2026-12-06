// @vitest-environment happy-dom
// What the shell reads as it opens: each list once, shared by everything that shows it.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import type { Session } from "../api.ts";
import { fakeChatApi, NO_CHAT } from "../../../test/client/chat/fake-chat-api.ts";
import { fakeApi } from "../../../test/client/fake-api.ts";
import type { ChatApi } from "../chat/chat-api.ts";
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

const ROUTES: readonly Route[] = [{ path: "/", page: () => <main>Home page</main> }];

function show(chat: ChatApi) {
  window.history.replaceState(null, "", "/");
  const listApps = vi.fn(async () => Promise.resolve([]));
  render(<Shell session={SAM} api={fakeApi({ listApps })} routes={ROUTES} chat={chat} />);
  return listApps;
}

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

test("without the chat, the shell reads no apps", async () => {
  const listApps = show(NO_CHAT);
  await waitFor(() => {
    expect(screen.getByRole("main").textContent).toBe("Home page");
  });
  expect(listApps).not.toHaveBeenCalled();
});
