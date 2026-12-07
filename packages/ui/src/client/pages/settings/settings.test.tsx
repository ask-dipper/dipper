// @vitest-environment happy-dom
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { Session } from "../../api.ts";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import { MAYA, sampleSession } from "../../../../stories/sample.ts";
import { showHostMode } from "../../theme/mode.ts";
import { SettingsPage } from "./settings.tsx";

const SAM = sampleSession();
const PICKED = sampleSession({
  signedIn: false,
  picked: true,
  people: [
    { email: "maya@acme.com", role: "editor", admin: true },
    { email: "sam@acme.com", role: "viewer", admin: false },
  ],
});

const api = fakeApi({
  session: async () => Promise.resolve(SAM),
  listTokens: async () => Promise.resolve([]),
});

function show(section: string | undefined, session: Session = SAM) {
  return render(<SettingsPage section={section} session={session} api={api} />);
}

const list = () => screen.getByRole("navigation", { name: "Settings" });
const links = () =>
  within(list())
    .getAllByRole("link")
    .map((link) => link.textContent);

beforeEach(() => {
  window.history.replaceState(null, "", "/settings");
});
afterEach(() => {
  window.localStorage.clear();
  showHostMode("light");
});

test("lists Your account's pages that are built, and nothing of Workspace, for someone who isn't an admin", () => {
  show(undefined);
  expect(links()).toEqual(["Profile", "Appearance", "Tokens"]);
  expect(list().textContent).toContain("Your account");
  expect(list().textContent).not.toMatch(/Workspace|Notifications|Sign-in|routines|People|Groups/);
});

test("adds Workspace's All tokens for an admin", () => {
  show(undefined, MAYA);
  expect(links()).toEqual([
    "Profile",
    "Appearance",
    "Tokens",
    "People",
    "Groups and scopes",
    "All tokens",
    "All alerts",
    "Usage",
    "Stack",
  ]);
  expect(within(list()).getByRole("link", { name: "All tokens" }).getAttribute("href")).toBe(
    "/settings/all-tokens",
  );
});

test("offers an admin picked on this machine Usage, and no tokens, which need a sign-in", () => {
  show(undefined, { ...PICKED, current: "maya@acme.com", admin: true });
  expect(links()).toEqual([
    "Profile",
    "Appearance",
    "People",
    "Groups and scopes",
    "All alerts",
    "Usage",
    "Stack",
  ]);
});

test("offers no tokens to someone signed in who views as a picked person, whom the server refuses", () => {
  show(undefined, { ...PICKED, signedIn: true, current: "maya@acme.com", admin: true });
  expect(links()).toEqual([
    "Profile",
    "Appearance",
    "People",
    "Groups and scopes",
    "All alerts",
    "Usage",
    "Stack",
  ]);
});

test("offers Stack under Workspace to non-admin developers and Dipper's support account", () => {
  show(undefined, sampleSession({ role: "developer", admin: false }));
  expect(links()).toEqual(["Profile", "Appearance", "Tokens", "Stack"]);
  expect(list().textContent).toContain("Workspace");
});

test("offers Stack under Workspace to Dipper's support account even without the developer role", () => {
  show(undefined, sampleSession({ role: "viewer", admin: false, support: true }));
  expect(links()).toEqual(["Profile", "Appearance", "Tokens", "Stack"]);
});

test.each([
  [undefined, "Profile"],
  ["tokens", "Tokens"],
])("/settings/%s shows %s, marked in the list, with its tab title", async (section, title) => {
  show(section);
  expect(await screen.findByRole("heading", { level: 2, name: title })).toBeDefined();
  expect(within(list()).getByRole("link", { name: title }).getAttribute("aria-current")).toBe(
    "page",
  );
  expect(document.title).toBe(`${title} · Settings · Dipper`);
});

test.each([
  ["nowhere", SAM],
  ["all-tokens", SAM],
  ["stack", SAM],
  ["stack", sampleSession({ role: "editor", admin: false })],
])("/settings/%s shows that the page isn't here, inside Settings", (section, session) => {
  show(section, session);
  expect(screen.getByRole("heading", { name: "This page isn’t available" })).toBeDefined();
  expect(list()).toBeDefined();
  expect(within(list()).queryByRole("link", { current: "page" })).toBeNull();
  expect(document.title).toBe("Settings · Dipper");
});
