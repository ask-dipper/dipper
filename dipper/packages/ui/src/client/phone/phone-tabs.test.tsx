import type { PulseResult } from "@dipper/core/browser";
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import type { Session } from "../api.ts";
import { reportInboxChanged } from "../data/change-signal.ts";
import { PhoneChatTab } from "./phone-chat.tsx";
import { PhoneShell, type PhoneShellProps } from "./phone-shell.tsx";

afterEach(cleanup);

const SESSION: Session = {
  signedIn: true,
  current: "sam@acme.com",
  name: "Sam Rivera",
  role: "viewer",
  fluency: "plain",
  admin: false,
  picked: false,
  groups: [],
  admins: ["maya@acme.com"],
  methods: ["google"],
  people: [],
};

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

describe("PhoneChatTab", () => {
  it("shows the chat-unavailable notice naming workspace admins when chat is off", () => {
    const view = render(<PhoneChatTab session={SESSION} dock={undefined} />);
    expect(view.getByText(/Ask maya@acme\.com to turn AI chat on\./u)).toBeTruthy();
  });
});

describe("PhoneShell Inbox unread refresh", () => {
  it("re-fetches unread count when reportInboxChanged fires", async () => {
    let unread = 2;
    const api: PhoneShellProps["api"] = {
      calendar: async () => Promise.resolve({ timezone: "America/New_York", weekStart: "monday" }),
      inboxCount: async () => Promise.resolve(unread),
      signOut: async () => Promise.resolve(),
      pulseGet: async () => Promise.resolve(EMPTY_PULSE),
      pulseSet: async () => Promise.resolve(EMPTY_PULSE),
      runPulseMetric: async () => Promise.reject(new Error("unused")),
      listSkills: async () => Promise.resolve([]),
    };

    const view = render(<PhoneShell session={SESSION} api={api} pathname="/" />);
    await waitFor(() => {
      expect(view.getByText("2")).toBeTruthy();
    });

    unread = 1;
    reportInboxChanged();
    await waitFor(() => {
      expect(view.getByText("1")).toBeTruthy();
    });
  });
});
