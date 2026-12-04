// @vitest-environment happy-dom
// The full-page states: a link the person can't open, and a link to an archived app.
import type { LiveApp } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { failing, fakeApi, liveApp, never, THEME } from "../../../test/client/fake-api.ts";
import { AppPage } from "../pages/app/app-page.tsx";
import { ArchivedPage } from "./archived.tsx";

beforeEach(() => {
  document.title = "Dipper";
});

const app = liveApp({ id: "margins", title: "Margins by channel", layout: [] });
const rest = {
  theme: async () => Promise.resolve(THEME),
  calendar: async () => Promise.resolve({ weekStart: "monday" as const, timezone: "UTC" }),
  runDataset: never,
  options: never,
  listPins: async () => Promise.resolve([]),
};

/** The app's title in its page's heading. */
const titleOf = async (container: HTMLElement) =>
  waitFor(() => {
    const title = container.querySelector("h1");
    expect(title).not.toBeNull();
    return title?.textContent;
  });

describe("an app's page", () => {
  it("names the app in the tab once it has loaded", async () => {
    const api = fakeApi({ ...rest, getApp: async () => Promise.resolve(app) });
    const { unmount, container } = render(<AppPage id="margins" api={api} />);
    expect(document.title).toBe("Dipper");
    await expect(titleOf(container)).resolves.toBe("Margins by channel");
    await waitFor(() => {
      expect(document.title).toBe("Margins by channel · Dipper");
    });
    unmount();
    expect(document.title).toBe("Dipper");
  });

  it("shows the bird dipping, with a warm line, while the app opens", async () => {
    const api = fakeApi({ ...rest, getApp: never });
    render(<AppPage id="margins" api={api} />);
    const line = await screen.findByText("Dipping into the numbers…");
    const status = line.closest("[role='status']");
    expect(status?.textContent).toBe("Dipping into the numbers…");
    // The bird is the working one, which dips and sends out a ripple.
    expect(status?.querySelector("[data-bird-eye]")).not.toBeNull();
    expect(status?.querySelector(".animate-bird-work")).not.toBeNull();
  });

  it("shows the unavailable page, without the app's name or why, for an app the person can't open", async () => {
    const getApp = failing("There is no app margins.", "not_found");
    const { container } = render(<AppPage id="margins" api={fakeApi({ ...rest, getApp })} />);
    const heading = await screen.findByText("This page isn’t available");
    // The bird sits above the words.
    expect(heading.parentElement?.querySelector("[data-bird-eye]")).not.toBeNull();
    expect(container.textContent).not.toMatch(/margins/i);
    await waitFor(() => {
      expect(document.title).toBe("Not available · Dipper");
    });
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("shows any other failure as an error with Retry, which loads the app again", async () => {
    const getApp = vi
      .fn<() => Promise<LiveApp>>()
      .mockImplementationOnce(failing("Can't reach Cube.", "upstream"))
      .mockResolvedValue(app);
    const { container } = render(<AppPage id="margins" api={fakeApi({ ...rest, getApp })} />);
    expect((await screen.findByRole("alert")).textContent).toContain("Can't reach Cube.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await expect(titleOf(container)).resolves.toBe("Margins by channel");
  });
});

describe("ArchivedPage", () => {
  const archived = { by: "maya@acme.com", at: "2026-11-03T15:04:05Z" };

  it("offers a viewer only the way back to Apps", () => {
    render(
      <ArchivedPage
        clock={{ now: new Date("2026-11-04"), timezone: "America/New_York" }}
        {...archived}
        canRestore={false}
        onRestore={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Restore" })).toBeNull();
    expect(screen.getByRole("link", { name: "Back to Apps" }).getAttribute("href")).toBe("/apps");
  });
});
