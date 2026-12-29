import type { PulseResult } from "@dipper/core/browser";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import type { Session } from "../api.ts";
import { phoneRouteOf } from "./phone-routes.ts";
import { PhoneShell, type PhoneShellProps } from "./phone-shell.tsx";

afterEach(cleanup);

const SESSION: Session = {
  signedIn: true,
  current: "maya@acme.com",
  name: "Maya Chen",
  role: "editor",
  fluency: "plain",
  admin: true,
  picked: false,
  groups: [],
  admins: [],
  methods: ["google"],
  people: [],
};

describe("phoneRouteOf", () => {
  it("maps root, inbox, and chat paths to phone tabs and others to handoff", () => {
    expect(phoneRouteOf("/")).toEqual({ kind: "tab", tab: "pulse" });
    expect(phoneRouteOf("/inbox")).toEqual({ kind: "tab", tab: "inbox" });
    expect(phoneRouteOf("/inbox/req-1")).toEqual({
      kind: "tab",
      tab: "inbox",
      itemId: "req-1",
    });
    expect(phoneRouteOf("/chat")).toEqual({ kind: "tab", tab: "chat" });
    expect(phoneRouteOf("/chat/c-1")).toEqual({
      kind: "tab",
      tab: "chat",
      conversationId: "c-1",
    });
    expect(phoneRouteOf("/apps/weekly-sales")).toEqual({
      kind: "handoff",
      pathname: "/apps/weekly-sales",
    });
    expect(phoneRouteOf("/chat/c-1/answers/a-1")).toEqual({
      kind: "handoff",
      pathname: "/chat/c-1/answers/a-1",
    });
    expect(phoneRouteOf("/inbox/a/b")).toEqual({
      kind: "handoff",
      pathname: "/inbox/a/b",
    });
    expect(phoneRouteOf("/inbox/%E0%A4%A")).toEqual({
      kind: "handoff",
      pathname: "/inbox/%E0%A4%A",
    });
  });
});

const EMPTY_PULSE: PulseResult = {
  mode: "sync_home",
  period: "7d",
  canChoose: true,
  dates: {
    current: { match: "in", periods: [{ first: "2026-12-21", last: "2026-12-27" }] },
    previous: null,
  },
  metrics: [],
};

function makeShellApi(unread: number): PhoneShellProps["api"] {
  return {
    calendar: async () => Promise.resolve({ timezone: "America/New_York", weekStart: "monday" }),
    inboxCount: async () => Promise.resolve(unread),
    signOut: async () => Promise.resolve(),
    pulseGet: async () => Promise.resolve(EMPTY_PULSE),
    pulseSet: async () => Promise.resolve(EMPTY_PULSE),
    runPulseMetric: async () => Promise.reject(new Error("unused")),
    listSkills: async () => Promise.resolve([]),
  };
}

describe("PhoneShell", () => {
  it("renders the three tabs with unread count and opens the Account sheet", async () => {
    const view = render(<PhoneShell session={SESSION} api={makeShellApi(3)} pathname="/" />);

    await waitFor(() => {
      expect(view.getByText("3")).toBeTruthy();
    });

    fireEvent.click(view.getByRole("button", { name: "Account menu" }));
    expect(view.getByRole("dialog", { name: "Account" })).toBeTruthy();
    expect(view.getByText("Maya Chen")).toBeTruthy();
    expect(view.getByRole("button", { name: "Sign out" })).toBeTruthy();

    fireEvent.click(view.getByRole("button", { name: "Close account menu" }));
    expect(view.queryByRole("dialog", { name: "Account" })).toBeNull();

    fireEvent.click(view.getByRole("button", { name: "Account menu" }));
    expect(view.getByRole("dialog", { name: "Account" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(view.queryByRole("dialog", { name: "Account" })).toBeNull();
  });

  it("keeps the keyboard in the Account sheet, then gives it back to the avatar", async () => {
    const view = render(<PhoneShell session={SESSION} api={makeShellApi(0)} pathname="/" />);
    const avatar = view.getByRole("button", { name: "Account menu" });
    avatar.focus();
    fireEvent.click(avatar);

    const sheet = view.getByRole("dialog", { name: "Account" });
    await waitFor(() => {
      expect(sheet.contains(document.activeElement)).toBe(true);
    });
    expect(view.queryByRole("navigation", { name: "Phone navigation" })).toBeNull();

    fireEvent.click(view.getByRole("button", { name: "Close account menu" }));
    await waitFor(() => {
      expect(document.activeElement).toBe(avatar);
    });
  });

  it("shows the BiggerScreen notice for desktop-only links", () => {
    const view = render(
      <PhoneShell session={SESSION} api={makeShellApi(0)} pathname="/apps/weekly-sales" />,
    );
    expect(view.getByText("Dipper works on bigger screens!")).toBeTruthy();
  });
});
