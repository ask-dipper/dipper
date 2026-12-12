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
    "Alerts",
    "Settings",
    "Light",
    "Dark",
    "System",
    "Sign out",
  ]);
});

test("shows the name above the email, and initials from the name", async () => {
  const menu = await open({ ...SAM, name: "Samuel Lee-Park" });
  const trigger = screen.getByRole("button", { name: "Account: sam.lee@acme.com", hidden: true });
  expect(trigger.textContent).toBe("SL");
  const header = menu.querySelector('[data-slot="dropdown-menu-label"]');
  expect(header?.textContent).toBe("Samuel Lee-Parksam.lee@acme.com");
  expect(header?.firstElementChild?.textContent).toBe("Samuel Lee-Park");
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
  expect(screen.getByRole("menuitemradio", { name: "System" }).getAttribute("aria-checked")).toBe(
    "true",
  );
  fireEvent.click(screen.getByRole("menuitemradio", { name: "Dark" }));
  expect(document.documentElement.classList.contains("dark")).toBe(true);
  expect(window.localStorage.getItem(MODE_KEY)).toBe("dark");

  cleanup();
  await open();
  expect(screen.getByRole("menuitemradio", { name: "Dark" }).getAttribute("aria-checked")).toBe(
    "true",
  );
  fireEvent.click(screen.getByRole("menuitemradio", { name: "Light" }));
  expect(document.documentElement.classList.contains("dark")).toBe(false);
  expect(window.localStorage.getItem(MODE_KEY)).toBe("light");
});

test("shows each mode with its icon first, as the pages have, and a check on the one picked", async () => {
  await open();
  for (const name of ["Light", "Dark", "System"]) {
    const item = screen.getByRole("menuitemradio", { name });
    expect(item.firstElementChild?.tagName).toBe("svg");
    // The check is the only other drawing, on the one picked.
    const picked = item.getAttribute("aria-checked") === "true";
    expect(item.querySelectorAll("svg")).toHaveLength(picked ? 2 : 1);
  }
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
    "Alerts",
    "Settings",
    "Light",
    "Dark",
    "System",
  ]);
});
