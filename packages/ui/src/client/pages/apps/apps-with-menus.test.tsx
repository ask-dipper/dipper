// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { appSummary, fakeApi } from "../../../../test/client/fake-api.ts";
import { sampleSession } from "../../../../stories/sample.ts";
import { AppsWithMenus } from "./apps-with-menus.tsx";

const SALES = appSummary("sales", "Weekly sales");
const PINNED = [{ id: "sales", pinnedAt: "2026-11-06T14:00:00.000Z" }];

function commands() {
  let pins: typeof PINNED = [];
  return {
    session: async () => Promise.resolve(sampleSession()),
    calendar: async () =>
      Promise.resolve({ timezone: "America/New_York", weekStart: "monday" as const }),
    listApps: vi.fn(async () => Promise.resolve([SALES])),
    listPins: async () => Promise.resolve(pins),
    recentApps: async () => Promise.resolve([]),
    pinApp: vi.fn(async () => {
      pins = PINNED;
      return Promise.resolve(pins);
    }),
  };
}

test("a row's ⋯ menu pins the app in place, without loading the page again", async () => {
  const api = commands();
  render(<AppsWithMenus api={fakeApi(api)} />);
  const more = await screen.findByRole("button", { name: "More for Weekly sales" });
  fireEvent.pointerDown(more, { button: 0, ctrlKey: false });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Pin to Home" }));
  await waitFor(() => {
    expect(api.pinApp).toHaveBeenCalledWith("sales");
  });
  expect(await screen.findByLabelText("Pinned")).toBeDefined();
  expect(api.listApps).toHaveBeenCalledTimes(1);
  fireEvent.pointerDown(await screen.findByRole("button", { name: "More for Weekly sales" }), {
    button: 0,
    ctrlKey: false,
  });
  expect(await screen.findByRole("menuitem", { name: "Unpin from Home" })).toBeDefined();
});
