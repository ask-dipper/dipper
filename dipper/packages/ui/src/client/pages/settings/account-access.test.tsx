import type { ConnectionInfo, SessionInfo } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { AccountAccessSection } from "./account-access.tsx";

const APP: ConnectionInfo = {
  id: "c1",
  app: "Claude",
  site: "claude.ai",
  owner: "sam@acme.com",
  scopes: ["read", "offline_access"],
  grantedAt: "2026-10-20T15:00:00.000Z",
  lastUsedAt: null,
};
const HERE: SessionInfo = {
  id: "s1",
  kind: "browser",
  device: "Chrome on macOS",
  write: true,
  owner: "sam@acme.com",
  signedInAt: "2026-10-20T15:00:00.000Z",
  lastUsedAt: "2026-10-21T15:00:00.000Z",
  expiresAt: "2026-10-28T15:00:00.000Z",
  current: true,
};

it("disconnects an app and signs out another device, but never this one", async () => {
  const revokeConnectedApp = vi.fn(async () => Promise.resolve());
  const revokeSession = vi.fn(async () => Promise.reject(new Error("The server is away.")));
  const api = {
    listConnectedApps: async () => Promise.resolve([APP]),
    listSessions: async () =>
      Promise.resolve([
        HERE,
        {
          ...HERE,
          id: "s2",
          kind: "cli" as const,
          device: "Dipper CLI on laptop",
          write: false,
          current: false,
        },
      ]),
    calendar: async () =>
      Promise.resolve({
        timezone: "America/New_York",
        weekStart: "monday" as const,
        dataStart: "2024-01-01",
      }),
    revokeConnectedApp,
    revokeSession,
  };
  render(<AccountAccessSection api={api} admin={false} />);

  expect(await screen.findByText("claude.ai")).toBeDefined();
  expect(screen.getByText(`${window.location.origin}/mcp`)).toBeDefined();
  expect(screen.getAllByText("Read only")).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "Disconnect Claude" }));
  fireEvent.click(screen.getByRole("button", { name: "Yes, disconnect" }));
  await screen.findByText("No apps are connected.");
  expect(revokeConnectedApp).toHaveBeenCalledWith("c1");

  expect(screen.getByText("This device")).toBeDefined();
  expect(screen.queryByRole("button", { name: "Sign out Chrome on macOS" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Sign out Dipper CLI on laptop" }));
  fireEvent.click(screen.getByRole("button", { name: "Yes, sign out" }));
  await waitFor(() => {
    expect(revokeSession).toHaveBeenCalledWith("s2");
  });
  expect((await screen.findByRole("alert")).textContent).toBe("Something went wrong.");
  expect(screen.getByText("Dipper CLI on laptop")).toBeDefined();
});
