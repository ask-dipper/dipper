import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import type { Session } from "../api.ts";
import { phoneRouteOf } from "./phone-routes.ts";
import { PhoneShell } from "./phone-shell.tsx";

afterEach(cleanup);

const SESSION: Session = {
  signedIn: true,
  current: "maya@acme.com",
  name: "Maya Chen",
  role: "editor",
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

describe("PhoneShell", () => {
  it("renders the three tabs with unread count and opens the Account sheet", async () => {
    const api = {
      inboxCount: async () => Promise.resolve(3),
      signOut: async () => Promise.resolve(),
    };
    const view = render(<PhoneShell session={SESSION} api={api} pathname="/" />);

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
    fireEvent.keyDown(window, { key: "Escape" });
    expect(view.queryByRole("dialog", { name: "Account" })).toBeNull();
  });

  it("shows the BiggerScreen notice for desktop-only links", () => {
    const api = {
      inboxCount: async () => Promise.resolve(0),
      signOut: async () => Promise.resolve(),
    };
    const view = render(<PhoneShell session={SESSION} api={api} pathname="/apps/weekly-sales" />);
    expect(view.getByText("Dipper works on bigger screens!")).toBeTruthy();
  });
});
