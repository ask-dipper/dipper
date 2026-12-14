// The app page's heading with its menu, its filter bar, and its archived state.
import type { ArchivedApp, LiveApp } from "@dipper/core/browser";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { fakeTimers, restoreClock, currentClock } from "../../../../../../scripts/test/clock.ts";
import { spyOnGetter, stubGlobal } from "../../../../../../scripts/test/stubs.ts";
import type { Api, DatasetAnswer } from "../../api.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { pinIds, usePins, type PinsApi } from "../../data/pins.ts";
import { appSummary, failing, liveApp, never, THEME } from "../../../../test/client/fake-api.ts";
import { TopBarSlotProvider } from "../../shell/slot.tsx";
import { AppPage } from "./app-page.tsx";
import { AppView } from "../../app-view/app-view.tsx";
import { appPageApi, ONE_ROW_RESULT } from "../../../../test/client/pages/app-page-fixtures.ts";

const EDITOR = { edit: true, setVisibility: true, archive: true };

const SALES: LiveApp = liveApp(
  {
    id: "sales",
    title: "Weekly sales",
    inputs: { channel: { type: "select", label: "Channel", options: ["web", "pos"] } },
    datasets: { totals: { measures: ["orders.count"] }, weekly: { measures: ["orders.count"] } },
    layout: [
      {
        id: "a",
        type: "kpi",
        at: { x: 0, y: 0, w: 6, h: 8 },
        dataset: "totals",
        field: "orders.count",
      },
      {
        id: "b",
        type: "kpi",
        at: { x: 6, y: 0, w: 6, h: 8 },
        dataset: "weekly",
        field: "orders.count",
      },
    ],
  },
  EDITOR,
);

const ARCHIVED: ArchivedApp = {
  id: "sales",
  title: "Weekly sales",
  archived: { by: "maya@acme.com", at: "2026-11-03T15:04:05Z" },
  can: { ...SALES.can, edit: false, setVisibility: false, archive: false, restore: true },
};

const at = (asOf?: string | null): DatasetAnswer =>
  asOf === undefined ? ONE_ROW_RESULT : { ...ONE_ROW_RESULT, asOf };

function pageApi(commands: Partial<Api> = {}): Api {
  return appPageApi(SALES, {
    runDataset: async () => Promise.resolve(at("2026-11-10T11:00:00.000Z")),
    options: never,
    ...commands,
  });
}

/** The page inside a top bar's slot, as the shell draws it, which an app's page leaves empty. */
function show(api: Api) {
  const slot = document.createElement("div");
  slot.setAttribute("data-testid", "slot");
  document.body.append(slot);
  const page = render(
    <TopBarSlotProvider value={slot}>
      <AppPage id="sales" api={api} />
    </TopBarSlotProvider>,
  );
  return { ...page, slot };
}

/** What search and Home read: the pins shared by everything given the same api. */
function SharedPins({ api }: { readonly api: PinsApi }) {
  return <output data-testid="shared-pins">{pinIds(usePins(api)).pinned.join(",")}</output>;
}

async function openMenu() {
  fireEvent.keyDown(await screen.findByRole("button", { name: /^Settings for/ }), {
    key: "Enter",
  });
  return screen.findByRole("menu");
}

beforeEach(() => {
  fakeTimers({ shouldAdvanceTime: true, toFake: ["Date"] });
  currentClock().setSystemTime(new Date("2026-11-10T18:00:00.000Z"));
  window.history.replaceState(null, "", "/apps/sales");
  document.title = "Dipper";
});
afterEach(() => {
  restoreClock();
  // React must unmount before the body empties, or it removes nodes that are gone.
  cleanup();
  document.body.innerHTML = "";
});

/** The app's heading on its page. */
const heading = async (name: string) => screen.findByRole("heading", { name });

describe("the heading", () => {
  it("names the app with its icon and menu on the page, and leaves the top bar empty", async () => {
    const look = { icon: "megaphone" as const, color: "plum" as const };
    const { slot } = show(pageApi({ getApp: async () => Promise.resolve({ ...SALES, ...look }) }));
    const title = await heading("Weekly sales");
    const row = title.parentElement;
    expect(row?.querySelector("[data-color]")?.getAttribute("data-color")).toBe("plum");
    expect(
      within(row ?? document.body).getByRole("button", { name: /^Settings for/ }),
    ).toBeDefined();
    // A PNG of the app keeps the title and leaves the menu out.
    expect(row?.querySelector("[data-export-hidden] button")).not.toBeNull();
    expect(slot.textContent).toBe("");
  });

  it("lets tall filters scroll away until the window has room to pin them again", async () => {
    show(pageApi());
    const asOf = await screen.findByText(/^As of/);
    const bar = asOf.closest<HTMLElement>("[data-pinned-bar]");
    if (bar === null) {
      throw new Error("Missing page filter bar");
    }
    spyOnGetter(bar, "offsetHeight").mockReturnValue(240);
    stubGlobal("innerHeight", 320);
    fireEvent(window, new Event("resize"));
    expect(bar.classList.contains("sticky")).toBe(false);
    stubGlobal("innerHeight", 800);
    fireEvent(window, new Event("resize"));
    expect(bar.classList.contains("sticky")).toBe(true);
  });

  it("pins the app in the store that search and Home read, so they show it at once", async () => {
    const pinned = [{ id: "sales", pinnedAt: "2026-11-10T18:00:00.000Z" }];
    const api = pageApi({ pinApp: async () => Promise.resolve(pinned) });
    show(api);
    render(<SharedPins api={api} />);
    fireEvent.click(within(await openMenu()).getByRole("menuitem", { name: "Pin to Home" }));
    await waitFor(() => {
      expect(screen.getByTestId("shared-pins").textContent).toBe("sales");
    });
    expect((await openMenu()).textContent).toContain("Unpin from Home");
  });

  it("renames the app in the heading and the tab without reloading it", async () => {
    const getApp = vi.fn(async () => Promise.resolve(SALES));
    const renamed = appSummary("sales", "Sales by week", { can: SALES.can });
    show(pageApi({ getApp, renameApp: async () => Promise.resolve(renamed) }));
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Title"), {
      target: { value: "Sales by week" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    expect(await heading("Sales by week")).toBeDefined();
    await waitFor(() => {
      expect(document.title).toBe("Sales by week · Dipper");
    });
    expect(getApp).toHaveBeenCalledTimes(1);
  });

  it("saves and removes the live description without reloading the app", async () => {
    const getApp = vi.fn(async () => Promise.resolve(SALES));
    const description = "Orders and net revenue by week.";
    const setAppDescription = vi.fn(async (_id: string, text: string | null) =>
      Promise.resolve(
        appSummary("sales", SALES.title, {
          can: SALES.can,
          ...(text === null ? {} : { description: text }),
        }),
      ),
    );
    show(pageApi({ getApp, setAppDescription }));
    for (const text of [description, ""]) {
      await openMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: "Edit description…" }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.change(within(dialog).getByLabelText("Description"), { target: { value: text } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).toBeNull();
      });
      expect(screen.queryByText(description)?.textContent).toBe(text || undefined);
    }
    expect(setAppDescription.mock.calls).toEqual([
      ["sales", description],
      ["sales", null],
    ]);
    expect(getApp).toHaveBeenCalledTimes(1);
  });

  it("shows the agent's rename of the open app, without opening it again", async () => {
    const getApp = vi.fn(async () => Promise.resolve(SALES));
    const renamed = appSummary("sales", "Sales by week", { can: SALES.can });
    const listApps = vi.fn(async () => Promise.resolve([renamed]));
    show(pageApi({ getApp, listApps }));
    expect(await heading("Weekly sales")).toBeDefined();
    expect(listApps).not.toHaveBeenCalled();
    act(reportWrote);
    expect(await heading("Sales by week")).toBeDefined();
    expect(getApp).toHaveBeenCalledTimes(1);
  });
});

describe("archiving", () => {
  it("shows the archived page after archiving, and Restore opens the app again", async () => {
    const archived = appSummary("sales", "Weekly sales", {
      archived: ARCHIVED.archived,
      can: ARCHIVED.can,
    });
    const getApp = vi.fn(async () => Promise.resolve(SALES));
    const restoreApp = vi.fn(async () => Promise.resolve(appSummary("sales", "Weekly sales")));
    const archiveApp = async () => Promise.resolve(archived);
    show(pageApi({ getApp, archiveApp, restoreApp }));
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Archive…" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Archive" }));
    expect(await screen.findByRole("heading", { name: "This app was archived" })).toBeDefined();
    expect(screen.getByText(/archived it on/).textContent).toBe(
      "maya@acme.com archived it on Nov 3.",
    );
    expect(screen.queryByRole("heading", { name: "Weekly sales" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    expect(await heading("Weekly sales")).toBeDefined();
    expect(restoreApp).toHaveBeenCalledWith("sales");
    expect(getApp).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["2026-01-01T06:30:00Z", "Dec 31, 2025"],
    ["2026-01-01", "Jan 1"],
  ])("shows the client day for %s", async (instant, day) => {
    currentClock().setSystemTime(new Date("2026-01-02T12:00:00Z"));
    show(
      pageApi({
        calendar: async () =>
          Promise.resolve({ weekStart: "monday" as const, timezone: "America/Los_Angeles" }),
        getApp: async () =>
          Promise.resolve({ ...ARCHIVED, archived: { ...ARCHIVED.archived, at: instant } }),
      }),
    );
    expect((await screen.findByText(/archived it on/u)).textContent).toContain(`on ${day}.`);
  });
  it("shows a link to an archived app as archived, with Restore for an editor", async () => {
    const getApp = vi.fn<Api["getApp"]>().mockResolvedValueOnce(ARCHIVED).mockResolvedValue(SALES);
    const restoreApp = vi.fn(async () => Promise.resolve(appSummary("sales", "Weekly sales")));
    show(pageApi({ getApp, restoreApp }));
    fireEvent.click(await screen.findByRole("button", { name: "Restore" }));
    expect(await heading("Weekly sales")).toBeDefined();
  });

  it("restores the archived app only once while the request is pending", async () => {
    const restoreApp = vi.fn<Api["restoreApp"]>(async () => new Promise(() => undefined));
    show(pageApi({ getApp: async () => Promise.resolve(ARCHIVED), restoreApp }));
    const restore = await screen.findByRole<HTMLButtonElement>("button", { name: "Restore" });
    fireEvent.click(restore);
    fireEvent.click(restore);
    expect(restoreApp).toHaveBeenCalledOnce();
    expect(restore.disabled).toBe(true);
  });

  it("says why Restore failed", async () => {
    const message = "Sign in to Dipper to change anything.";
    show(
      pageApi({
        getApp: async () => Promise.resolve(ARCHIVED),
        restoreApp: failing(message, "forbidden"),
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Restore" }));
    expect((await screen.findByRole("alert")).textContent).toBe(message);
  });
});

describe("the filter bar", () => {
  function view(runDataset: Api["runDataset"], app: LiveApp = SALES) {
    return render(
      <AppView
        app={app}
        theme={THEME}
        weekStart="monday"
        timezone="America/New_York"
        api={pageApi({ runDataset })}
        onInputsChange={() => undefined}
      />,
    );
  }

  it("says how complete the data is, in the client's time zone", async () => {
    view(async () => Promise.resolve(at("2026-11-10T11:00:00.000Z")));
    const asOf = await screen.findByText(/^As of/);
    expect(asOf.textContent).toBe("As of 6:00 AM");
    // It opens the Data health page, which says how fresh each source is.
    expect(asOf.closest("a")?.getAttribute("href")).toBe("/data-health");
  });

  it("shows the title in a view in a chat, which has no top bar, and doesn't pin the bar", async () => {
    view(async () => Promise.resolve(at("2026-11-10T11:00:00.000Z")));
    expect(screen.getByRole("heading", { name: "Weekly sales" })).toBeDefined();
    expect((await screen.findByText(/^As of/)).closest("[data-pinned-bar]")).toBeNull();
  });
});
