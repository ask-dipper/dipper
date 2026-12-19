import { render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { fakeApi } from "../../../test/client/fake-api.ts";
import { AppsPage } from "../pages/apps/apps.tsx";

it("shows one centered working bird until the Apps library opens", async () => {
  const api = fakeApi({
    listApps: async () => Promise.resolve([]),
    calendar: async () => Promise.resolve({ weekStart: "monday", timezone: "America/New_York" }),
    listPins: async () => Promise.resolve([]),
    recentApps: async () => Promise.resolve([]),
  });
  render(<AppsPage api={api} person={{ email: "maya@acme.com", editor: false }} />);
  const status = screen.getByRole("status");
  expect(status.classList.contains("justify-center")).toBe(true);
  expect(status.classList.contains("items-center")).toBe(true);
  expect(status.querySelector("[data-bird-ripple]")).not.toBeNull();
  await screen.findByRole("heading", { name: "Apps" });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(status.isConnected).toBe(false);
});
