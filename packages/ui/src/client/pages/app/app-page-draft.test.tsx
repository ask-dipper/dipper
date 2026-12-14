// An app's page for an editor whose app has a draft: its heading, the draft drawn with its changed
// components marked, Review with its changes and conflicts, and Publish and Discard.
import type { DraftView, LiveApp } from "@dipper/core/browser";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { fakeTimers, restoreClock, currentClock } from "../../../../../../scripts/test/clock.ts";
import type { Api } from "../../api.ts";
import { PageChatProvider } from "../../page-chat.ts";
import { reportDraftChanged } from "../../data/change-signal.ts";
import { draftView, failing, liveApp } from "../../../../test/client/fake-api.ts";
import { AppPage } from "./app-page.tsx";
import {
  appPageApi,
  kpiAt,
  ONE_ROW_RESULT,
} from "../../../../test/client/pages/app-page-fixtures.ts";

const INFO = { version: 4, changes: 2, updatedAt: "2026-11-10T17:30:00.000Z", published: true };

const kpi = (id: string, title: string, x = 0) => kpiAt(id, title, { x, y: 0, w: 6, h: 8 });

const PUBLISHED: LiveApp = {
  ...liveApp(
    {
      id: "sales",
      title: "Weekly sales",
      datasets: { totals: { measures: ["orders.count"] } },
      layout: [kpi("a", "Orders")],
    },
    { edit: true },
  ),
  draft: INFO,
};

const { can: _can, draft: _draft, ...APP } = PUBLISHED;
const DRAFT_APP = {
  ...APP,
  inputs: { channel: { type: "select", options: ["web", "pos"] } },
  layout: [kpi("a", "Orders"), kpi("b", "New orders", 6)],
} satisfies DraftView["app"];

const DRAFT: DraftView = draftView(DRAFT_APP, {
  version: 4,
  updatedAt: INFO.updatedAt,
  changed: ["b"],
  changes: [
    { id: "c1", by: "omar@acme.com", at: "2026-11-10T16:00:00.000Z", summary: "add input channel" },
    { id: "c2", by: "maya@acme.com", at: INFO.updatedAt, summary: "add New orders" },
  ],
});

const pageApi = (commands: Partial<Api> = {}): Api =>
  appPageApi(PUBLISHED, { getDraft: async () => Promise.resolve(DRAFT), ...commands });

const banner = async () => screen.findByRole("complementary", { name: "Draft" });

async function review() {
  fireEvent.click(within(await banner()).getByRole("button", { name: "Review" }));
  return screen.findByRole("dialog");
}

beforeEach(() => {
  fakeTimers({ shouldAdvanceTime: true, toFake: ["Date"] });
  currentClock().setSystemTime(new Date("2026-11-10T18:00:00.000Z"));
  window.history.replaceState(null, "", "/apps/sales");
});
afterEach(() => {
  restoreClock();
});

describe("the draft in the heading", () => {
  it("says how much the draft holds, and draws the draft with its changed component marked", async () => {
    const runDataset = vi.fn(async () => Promise.resolve(ONE_ROW_RESULT));
    const { container } = render(<AppPage id="sales" api={pageApi({ runDataset })} />);
    const text = (await banner()).textContent;
    expect(text).toContain("You’re looking at the draft. Viewers see the published app.");
    expect(text).toContain("2 changes, the last 30 minutes ago by maya@acme.com.");
    expect(await screen.findByDisplayValue("New orders")).toBeDefined();
    expect(runDataset).toHaveBeenCalledWith(
      "sales",
      "totals",
      expect.anything(),
      expect.objectContaining({ draft: true }),
    );
    const marked = container.querySelectorAll("[data-changed]");
    expect(marked).toHaveLength(1);
    expect(marked[0]?.getAttribute("data-component")).toBe("b");
    // The mark is the ring alone: nothing is added inside the card, so it lays out as published.
    expect(screen.queryByText("Changed in draft")).toBeNull();
    // An export would render the published app, so the draft has none.
    expect(screen.queryByRole("button", { name: /Export/ })).toBeNull();
  });

  it("marks the app Draft after its name, and Publish says how many changes it sends", async () => {
    render(<AppPage id="sales" api={pageApi()} />);
    const publish = within(await banner()).getByRole("button", { name: "Publish 2 changes" });
    expect(publish.getAttribute("data-variant")).toBe("default");
    const name = screen.getByRole("heading", { level: 1 });
    expect(name.parentElement?.parentElement?.textContent).toMatch(/Draft$/);
    // Publish is the page's one filled button, so Done is an outline beside it.
    const done = screen.getByRole("button", { name: "Done editing" });
    expect(done.getAttribute("data-variant")).toBe("outline");
  });

  it("shows the published app, with no Draft mark, to someone whose app has no draft", async () => {
    const { draft: _none, ...plain } = PUBLISHED;
    const runDataset = vi.fn<Api["runDataset"]>(async () => Promise.resolve(ONE_ROW_RESULT));
    const api = pageApi({ getApp: async () => Promise.resolve(plain), runDataset });
    render(<AppPage id="sales" api={api} />);
    expect(await screen.findByText("Orders")).toBeDefined();
    expect(screen.queryByRole("complementary", { name: "Draft" })).toBeNull();
    expect(
      runDataset.mock.calls.some(
        ([app, dataset, , options]) =>
          app === "sales" && dataset === "totals" && options?.draft !== true,
      ),
    ).toBe(true);
  });

  it("opens an app that was never published from its draft alone", async () => {
    const api = pageApi({
      getApp: failing("There is no app sales.", "not_found"),
      getDraft: async () => Promise.resolve({ ...DRAFT, published: false }),
    });
    render(<AppPage id="sales" api={api} />);
    expect((await banner()).textContent).toContain("This app isn’t published yet.");
    expect(await screen.findByDisplayValue("New orders")).toBeDefined();
  });

  it("keeps Publish off while a problem or a conflict is left, and says how many", async () => {
    const blocked: DraftView = {
      ...DRAFT,
      app: null,
      problems: ["Component b reads dataset weekly, which doesn't exist."],
    };
    render(
      <AppPage id="sales" api={pageApi({ getDraft: async () => Promise.resolve(blocked) })} />,
    );
    const shown = await banner();
    expect(shown.textContent).toContain("1 problem to fix.");
    expect(within(shown).getByRole("button", { name: "Publish 2 changes" })).toHaveProperty(
      "disabled",
      true,
    );
    // The draft doesn't check, so the page draws the published app.
    expect(await screen.findByDisplayValue("Orders")).toBeDefined();
    expect(screen.queryByDisplayValue("New orders")).toBeNull();
  });

  it("reads the draft again when the agent changes it", async () => {
    const getDraft = vi.fn(async () => Promise.resolve(DRAFT));
    render(<AppPage id="sales" api={pageApi({ getDraft })} />);
    await banner();
    getDraft.mockResolvedValue({ ...DRAFT, version: 5, changes: DRAFT.changes.slice(0, 1) });
    act(reportDraftChanged);
    await waitFor(async () => {
      expect((await banner()).textContent).toContain("1 change,");
    });
  });

  it("shows another editor's change while the page is open", async () => {
    fakeTimers({
      shouldAdvanceTime: true,
      toFake: ["Date", "setInterval", "clearInterval"],
    });
    const getDraft = vi.fn(async () => Promise.resolve(DRAFT));
    render(<AppPage id="sales" api={pageApi({ getDraft })} />);
    await banner();
    const added = { id: "c3", by: "lee@acme.com", at: INFO.updatedAt, summary: "add Returns" };
    getDraft.mockResolvedValue({ ...DRAFT, version: 5, changes: [...DRAFT.changes, added] });
    await act(async () => currentClock().tickAsync(10_000));
    await waitFor(async () => {
      expect((await banner()).textContent).toContain("3 changes,");
    });
  });

  it("keeps a newer draft when an older read comes back late", async () => {
    const undone = { ...DRAFT, version: 6, changes: DRAFT.changes.slice(1) };
    let answer: (view: DraftView) => void = () => undefined;
    const getDraft = vi.fn(async () => Promise.resolve(DRAFT));
    const undoChange = vi.fn(async () => Promise.resolve(undone));
    render(<AppPage id="sales" api={pageApi({ getDraft, undoChange })} />);
    await banner();
    getDraft.mockImplementation(
      async () =>
        new Promise<DraftView>((resolve) => {
          answer = resolve;
        }),
    );
    act(reportDraftChanged);
    const dialog = await review();
    fireEvent.click(within(dialog).getByRole("button", { name: "Undo: add input channel" }));
    await waitFor(() => {
      expect(within(dialog).queryByText("add input channel")).toBeNull();
    });
    act(() => {
      answer({ ...DRAFT, version: 5 });
    });
    await act(async () => Promise.resolve());
    expect(within(dialog).queryByText("add input channel")).toBeNull();
  });
});

describe("Review", () => {
  it("lists each change with who made it, newest first, and undoes one", async () => {
    const undone = { ...DRAFT, version: 5, changes: DRAFT.changes.slice(1) };
    const undoChange = vi.fn(async () => Promise.resolve(undone));
    render(<AppPage id="sales" api={pageApi({ undoChange })} />);
    const dialog = await review();
    const rows = within(within(dialog).getByRole("region", { name: "Changes" })).getAllByRole(
      "listitem",
    );
    expect(rows.map((row) => row.textContent)).toEqual([
      "add New ordersmaya@acme.com · 30 minutes agoUndo",
      "add input channelomar@acme.com · 2 hours agoUndo",
    ]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Undo: add input channel" }));
    await waitFor(() => {
      expect(within(dialog).queryByText("add input channel")).toBeNull();
    });
    expect(undoChange).toHaveBeenCalledWith("sales", "c1");
  });

  it("offers the agent the problems that stop a publish", async () => {
    const ask = vi.fn<(message: { text: string }) => void>();
    const problems = ["Component b reads dataset weekly, which doesn't exist."];
    const api = pageApi({ getDraft: async () => Promise.resolve({ ...DRAFT, problems }) });
    render(
      <PageChatProvider value={{ conversations: [], ask, open: vi.fn() }}>
        <AppPage id="sales" api={api} />
      </PageChatProvider>,
    );
    const dialog = await review();
    expect(within(dialog).getByRole("button", { name: "Publish" })).toHaveProperty(
      "disabled",
      true,
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Ask the agent to fix them" }));
    expect(ask.mock.calls[0]?.[0].text).toContain(problems[0] ?? "");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("publishes the whole draft, then shows the published app and any warning", async () => {
    const getApp = vi.fn(async () => Promise.resolve(PUBLISHED));
    const publishDraft = vi.fn(async () => {
      const { draft: _gone, ...published } = PUBLISHED;
      getApp.mockResolvedValue(published);
      return Promise.resolve({
        app: {
          ...published,
          visibility: "workspace" as const,
          groups: [],
          locked: false,
          components: [],
          createdAt: INFO.updatedAt,
          updatedAt: INFO.updatedAt,
        },
        message: "Update Weekly sales",
        warning: "The commit is saved here, but pushing it failed.",
      });
    });
    render(<AppPage id="sales" api={pageApi({ getApp, publishDraft })} />);
    const dialog = await review();
    // Only the warning's lifetime needs a fake clock. Let the dialog open on real timers.
    const clock = fakeTimers({
      toFake: ["setTimeout", "clearTimeout"],
      shouldClearNativeTimers: true,
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish" }));
    await act(async () => clock.tickAsync(0));
    const said = "Published. The commit is saved here, but pushing it failed.";
    const warning = screen.getByText(said);
    expect(warning.closest('[role="status"]')).not.toBeNull();
    expect(publishDraft).toHaveBeenCalledWith("sales", 4);
    expect(screen.queryByRole("complementary", { name: "Draft" })).toBeNull();
    // It goes away by itself.
    await act(async () => clock.tickAsync(8000));
    expect(screen.queryByText(said)).toBeNull();
  });

  it("discards the draft only once the person says so again", async () => {
    const discardDraft = vi.fn(async () => Promise.resolve());
    render(<AppPage id="sales" api={pageApi({ discardDraft })} />);
    const dialog = await review();
    fireEvent.click(within(dialog).getByRole("button", { name: "Discard draft…" }));
    expect(discardDraft).not.toHaveBeenCalled();
    expect(dialog.textContent).toContain("Drop all 2 changes?");
    fireEvent.click(within(dialog).getByRole("button", { name: "Discard" }));
    await waitFor(() => {
      expect(discardDraft).toHaveBeenCalledWith("sales", 4);
    });
  });

  it("shows why a publish was refused", async () => {
    const publishDraft = failing("Weekly sales is locked. Only its owner and admins publish it.");
    render(<AppPage id="sales" api={pageApi({ publishDraft })} />);
    const dialog = await review();
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish" }));
    expect((await within(dialog).findByRole("alert")).textContent).toContain("is locked");
  });

  it("shows the draft as it is now when it changed since the person looked", async () => {
    const getDraft = vi.fn(async () => Promise.resolve(DRAFT));
    const publishDraft = failing("The draft of sales changed since you read it.", "conflict");
    render(<AppPage id="sales" api={pageApi({ getDraft, publishDraft })} />);
    const dialog = await review();
    expect(dialog.textContent).toContain("add New orders");
    getDraft.mockResolvedValue({ ...DRAFT, version: 5, changes: DRAFT.changes.slice(0, 1) });
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish" }));
    expect((await within(dialog).findByRole("alert")).textContent).toContain(
      "The draft changed since you looked. Check it, then publish again.",
    );
    expect(dialog.textContent).not.toContain("add New orders");
  });
});
