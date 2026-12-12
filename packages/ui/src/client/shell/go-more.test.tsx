// G then B goes back to the last app opened, and G then ↑ or ↓ goes to the page's top or bottom.
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "bun:test";
import { spyOnGetter } from "../../../../../scripts/test/stubs.ts";
import type { Session } from "../api.ts";
import { NO_CHAT } from "../../../test/client/chat/fake-chat-api.ts";
import { fakeApi } from "../../../test/client/fake-api.ts";
import { navigate, type Route } from "../navigation/router.tsx";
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
  { path: "/", page: () => <main>Home page</main>, current: "home" },
  { path: "/apps/:id", page: ({ id }) => <main>App {id}</main> },
  { path: "/hubs/:hub/:app", page: ({ app }) => <main>Hub app {app}</main> },
];

function show(path: string, recent: readonly string[] = []) {
  window.history.replaceState(null, "", path);
  const api = fakeApi({
    recentApps: async () =>
      Promise.resolve(recent.map((id) => ({ id, title: id, openedAt: "2026-11-20T12:00:00Z" }))),
  });
  return render(<Shell session={SAM} api={api} routes={ROUTES} chat={NO_CHAT} />);
}

const press = (...keys: string[]) => {
  for (const key of ["g", ...keys]) {
    fireEvent.keyDown(document.body, { key });
  }
};
const page = () => screen.getByRole("main").textContent;
const go = (path: string) => {
  act(() => {
    navigate(path);
  });
};

test("G then B goes back to the app page left last, on its own or on a hub's tab", () => {
  show("/apps/returns");
  go("/");
  go("/hubs/sales/weekly");
  go("/apps/margin");
  press("b");
  expect(page()).toBe("Hub app weekly");
  press("b");
  expect(page()).toBe("App margin");
});

test("with no app left in this tab, G then B opens the last app opened that isn't on screen", async () => {
  show("/apps/returns", ["returns", "margin"]);
  await screen.findByText("App returns");
  await act(async () => Promise.resolve());
  press("b");
  expect(page()).toBe("App margin");
});

test("G then ↑ or ↓ goes to the top or the bottom of the page", () => {
  const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
  spyOnGetter(document.documentElement, "scrollHeight").mockReturnValue(4000);
  show("/");
  press("ArrowDown");
  expect(scrollTo).toHaveBeenLastCalledWith({ top: 4000, behavior: "smooth" });
  press("ArrowUp");
  expect(scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: "smooth" });
});

test("G then ↑ or ↓ scrolls without animation when the computer requests reduced motion", () => {
  const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
  const query = window.matchMedia("(prefers-reduced-motion: reduce)");
  spyOnGetter(query, "matches").mockReturnValue(true);
  vi.spyOn(window, "matchMedia").mockReturnValue(query);
  spyOnGetter(document.documentElement, "scrollHeight").mockReturnValue(4000);
  show("/");
  press("ArrowDown");
  expect(scrollTo).toHaveBeenLastCalledWith({ top: 4000, behavior: "instant" });
  press("ArrowUp");
  expect(scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: "instant" });
});

test("the shortcuts list names the new G keys, and leaves out the chat's without a chat", async () => {
  show("/");
  fireEvent.keyDown(document.body, { key: "?", shiftKey: true });
  const list = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
  const row = (does: string) => within(list).getByText(does).closest("div")?.textContent;
  expect(row("Go back to the last app you opened")).toBe("Go back to the last app you openedGB");
  expect(row("Go to the bottom of the page")).toBe("Go to the bottom of the pageG↓");
  expect(within(list).queryByText("Open the chat")).toBeNull();
});
