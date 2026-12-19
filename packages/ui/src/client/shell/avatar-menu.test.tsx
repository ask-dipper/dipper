import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";
import { eventually } from "../../../../../scripts/test/eventually.ts";
import type { Session } from "../api.ts";
import { fakeApi } from "../../../test/client/fake-api.ts";
import { MODE_KEY, showHostMode } from "../theme/mode.ts";
import { AvatarMenu } from "./avatar-menu.tsx";

const SAM: Session = {
  current: "sam.lee@acme.com",
  people: [],
  signedIn: true,
  picked: false,
  methods: [],
  admin: false,
  role: "viewer",
  groups: ["everyone"],
  admins: [],
};

async function open(session = SAM, api = fakeApi({})): Promise<HTMLElement> {
  render(<AvatarMenu session={session} api={api} />);
  fireEvent.keyDown(screen.getByRole("button", { name: /^Account/ }), { key: "Enter" });
  return screen.findByRole("menu");
}

const items = (): (string | null)[] =>
  Array.from(document.querySelectorAll('[role^="menuitem"]'), (item) => item.textContent);

beforeEach(() => {
  window.history.replaceState(null, "", "/apps");
});
afterEach(() => {
  window.localStorage.clear();
  showHostMode("light");
});

test("shows who is viewing, the pages that exist, the modes, and Sign out", async () => {
  const menu = await open();
  expect(
    screen.getByRole("button", { name: "Account: sam.lee@acme.com", hidden: true }).textContent,
  ).toBe("SL");
  expect(menu.textContent).toContain("sam.lee@acme.com");
  expect(items()).toEqual([
    "Metrics",
    "Data health",
    "Context",
    "Context health",
    "Alerts",
    "Settings",
    "Docs",
    "Light",
    "Dark",
    "System",
    "Sign out",
  ]);
  // The docs this server ships open beside the app, so the person keeps their place.
  const docs = screen.getByRole("menuitem", { name: "Docs" });
  expect(docs.getAttribute("href")).toBe("/docs/");
  expect(docs.getAttribute("target")).toBe("_blank");
});

test("shows the name above the email, and initials from the name", async () => {
  const menu = await open({ ...SAM, name: "Maya Chen" });
  const trigger = screen.getByRole("button", { name: "Account: sam.lee@acme.com", hidden: true });
  expect(trigger.textContent).toBe("MC");
  expect(menu.textContent).toMatch(/Maya Chen.*sam\.lee@acme\.com/);
});

test.each([
  [{ role: "developer" }, true],
  [{ admin: true }, true],
  [{ role: "editor" }, false],
] as const)("Data is in the menu only for developers and admins: %o", async (who, there) => {
  await open({ ...SAM, ...who });
  const data = screen.queryByRole("menuitem", { name: "Data" });
  expect(data?.getAttribute("href")).toBe(there ? "/data" : undefined);
});

test.each([
  ["Metrics", "/metrics"],
  ["Data health", "/data-health"],
  ["Context", "/context"],
  ["Context health", "/context-health"],
  ["Alerts", "/alerts"],
])("%s opens its page without loading the app again", async (name, path) => {
  await open();
  const item = screen.getByRole("menuitem", { name });
  expect(item.getAttribute("href")).toBe(path);
  fireEvent.click(item);
  expect(window.location.pathname).toBe(path);
});

test("picks light, dark, or system mode, and keeps the choice", async () => {
  await open();
  expect(screen.getByRole("menuitemradio", { checked: true }).textContent).toBe("System");
  fireEvent.click(screen.getByRole("menuitemradio", { name: "Dark" }));
  expect(document.documentElement.classList.contains("dark")).toBe(true);
  expect(window.localStorage.getItem(MODE_KEY)).toBe("dark");

  cleanup();
  await open();
  expect(screen.getByRole("menuitemradio", { checked: true }).textContent).toBe("Dark");
  fireEvent.click(screen.getByRole("menuitemradio", { name: "Light" }));
  expect(document.documentElement.classList.contains("dark")).toBe(false);
  expect(window.localStorage.getItem(MODE_KEY)).toBe("light");
});

test("Sign out forgets the person picked and replaces the current history entry", async () => {
  const replace = vi.spyOn(window.location, "replace").mockReturnValue();
  const signOut = vi.fn(async () => Promise.resolve());
  document.cookie = "dipper_as=sam.lee@acme.com; path=/";
  await open(SAM, fakeApi({ signOut }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
  expect(signOut).toHaveBeenCalledOnce();
  await eventually(() => {
    expect(replace).toHaveBeenCalledWith("/");
  });
  expect(document.cookie).not.toContain("dipper_as");
});

test("reports a sign-out failure without claiming that the session ended", async () => {
  const replace = vi.spyOn(window.location, "replace").mockReturnValue();
  const signOut = vi.fn(async () => Promise.reject(new Error("offline")));
  await open(SAM, fakeApi({ signOut }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Couldn’t sign out");
  expect(replace).not.toHaveBeenCalled();
});

test("someone who didn't sign in, on a developer's machine, has no Sign out", async () => {
  await open({
    ...SAM,
    signedIn: false,
    people: [{ email: "sam.lee@acme.com", role: "viewer", admin: false }],
  });
  expect(items()).toEqual([
    "Metrics",
    "Data health",
    "Context",
    "Context health",
    "Alerts",
    "Settings",
    "Docs",
    "Light",
    "Dark",
    "System",
  ]);
});
