// A deck's page over its shared draft: what a hand edit and a comment send, and what shows after.
import type {
  App,
  DatasetResult,
  DraftView,
  SlideComments,
  SlideCommentThread,
  Slides,
  WorkspaceSlideLibrary,
} from "@dipper/core/browser";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "bun:test";
import type { ReactNode } from "react";
import {
  CALENDAR,
  DRAFT_ACTIONS,
  draftView,
  fakeApi,
  liveApp,
  THEME,
} from "../../../test/client/fake-api.ts";
import { ApiError } from "../api.ts";
import { useDraft, type DraftActions } from "../drafts/use-draft.ts";
import { AppPage } from "../pages/app/app-page.tsx";
import { LiveSlidesPage } from "./live-slides-page.tsx";

afterEach(cleanup);

const slide = (id: string, notes: string): Slides["slides"][number] => ({
  id,
  notes,
  elements: [
    {
      id: `${id}_words`,
      kind: "text",
      at: { x: 0, y: 0, w: 900, h: 80 },
      content: "Sold {{totals.orders.count}}",
    },
  ],
});
const app = (...slides: Slides["slides"]): App & { readonly slides: Slides } => ({
  id: "review",
  title: "Review",
  owner: "li@acme.com",
  datasets: { totals: { measures: ["orders.count"] } },
  layout: [],
  slides: { version: 1, slides },
});
const TOTALS: DatasetResult = {
  columns: [{ name: "orders.count", title: "Orders", type: "number", format: "currency" }],
  current: { dates: null, rows: [{ "orders.count": 1234 }], truncated: false },
  comparison: null,
  note: null,
};
/** What every deck's page reads besides its draft. */
const commentsOf = (threads: SlideCommentThread[], more: Partial<SlideComments> = {}) => ({
  threads,
  unread: [],
  editable: [],
  deletable: [],
  canComment: true,
  ...more,
});

const READS = {
  runDataset: async () => Promise.resolve(TOTALS),
  listSlideComments: async () => Promise.resolve(commentsOf([])),
  hereOnSlide: async () => Promise.resolve({ ...commentsOf([]), people: [] }),
  getSlideBrand: async () => Promise.resolve({ version: 1 as const, themes: [], layouts: [] }),
};

const SETTING = { theme: THEME, ...CALENDAR };

function Deck({ start, api }: { start: DraftView; api: ReturnType<typeof fakeApi> }): ReactNode {
  const draft = useDraft({ api, app: "review", start, editor: true, onEnd: () => undefined });
  const drawn = draft.view?.app;
  return drawn?.slides === undefined ? null : (
    <LiveSlidesPage
      {...SETTING}
      title="Review"
      heading={<p>{draft.actions.problem ?? "Saved"}</p>}
      app={{ ...drawn, slides: drawn.slides }}
      draft={draft}
      editable
      api={api}
    />
  );
}

const hide = () => {
  const [button] = screen.getAllByRole("button", { name: "Hide slide" });
  if (button === undefined) {
    throw new Error("No slide is shown.");
  }
  fireEvent.click(button);
};
const hidden = () => screen.queryAllByRole("button", { name: "Show slide" }).length;

it("sends only the person's own edit, on top of what someone else changed meanwhile", async () => {
  let now = draftView(app(slide("s1", "Old"), slide("s2", "Old")));
  const editApp = vi.fn(async () => {
    now = draftView(app({ ...slide("s1", "Old"), hidden: true }, slide("s2", "Theirs")), {
      version: 3,
    });
    return Promise.resolve(now);
  });
  const getDraft = vi.fn(async () => Promise.resolve(now));
  const api = fakeApi({ ...READS, editApp, getDraft });
  render(<Deck start={now} api={api} />);
  now = draftView(app(slide("s1", "Old"), slide("s2", "Theirs")), { version: 2 });
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
    await Promise.resolve();
  });
  hide();
  await waitFor(() => {
    expect(editApp).toHaveBeenCalledTimes(1);
  });
  expect(editApp).toHaveBeenCalledWith("review", [
    { op: "slide.update", id: "s1", set: { hidden: true } },
  ]);
  expect(hidden()).toBe(1);
});

it("sends an edit still waiting when the page closes", () => {
  const edit = vi.fn(async () => Promise.resolve());
  const view = draftView(app(slide("s1", "Old")));
  const { unmount } = render(
    <LiveSlidesPage
      {...SETTING}
      title="Review"
      app={app(slide("s1", "Old"))}
      draft={{ view, show: () => undefined, actions: { ...DRAFT_ACTIONS, edit } }}
      editable
      api={fakeApi(READS)}
    />,
  );
  hide();
  unmount();
  expect(edit).toHaveBeenCalledTimes(1);
});

it("keeps a reply that wasn't saved, and names who wrote each comment", async () => {
  const at = "2026-12-30T15:00:00Z";
  const thread: SlideCommentThread = {
    id: "c1",
    appId: "review",
    anchor: { kind: "element", slideId: "s1", elementId: "s1_words" },
    status: "open",
    createdAt: at,
    messages: [{ id: "m1", author: "omar@acme.com", role: "person", text: "Too long", at }],
  };
  const replyToSlideComment = vi.fn(async () => Promise.reject(new ApiError("Not saved.")));
  render(
    <LiveSlidesPage
      {...SETTING}
      title="Review"
      app={app(slide("s1", ""))}
      draft={{ view: undefined, show: () => undefined, actions: DRAFT_ACTIONS }}
      editable
      api={fakeApi({
        ...READS,
        listSlideComments: async () => Promise.resolve(commentsOf([thread])),
        hereOnSlide: async () => Promise.resolve({ ...commentsOf([thread]), people: [] }),
        replyToSlideComment,
      })}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Comments" }));
  expect(await screen.findByText("Omar")).toBeDefined();
  // A button, so the keyboard reaches it too.
  const opener = screen.getByRole("button", { name: "Slide 1: Too long" });
  expect(opener.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(opener);
  expect(opener.getAttribute("aria-expanded")).toBe("true");
  const reply = screen.getByRole("textbox", { name: "Reply to comment" });
  fireEvent.change(reply, { target: { value: "Agreed" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByText("Not saved.");
  expect(replyToSlideComment).toHaveBeenCalledWith("review", "c1", "Agreed");
  expect(reply).toHaveProperty("value", "Agreed");
});

it("draws a file's slides once their numbers are read", async () => {
  const rows = Promise.withResolvers<DatasetResult>();
  const runDataset = vi.fn(async () => rows.promise);
  const api = fakeApi({
    getApp: async () => Promise.resolve(liveApp(app(slide("s1", "")))),
    theme: async () => Promise.resolve(THEME),
    calendar: async () => Promise.resolve(CALENDAR),
    runDataset,
  });
  window.history.replaceState(null, "", "/apps/review?slidesExport=1");
  const { container } = render(<AppPage id="review" api={api} />);
  await waitFor(() => {
    expect(runDataset).toHaveBeenCalledTimes(1);
  });
  expect(container.querySelector("[data-ready]")).toBeNull();
  rows.resolve(TOTALS);
  await waitFor(() => {
    expect(container.querySelector("[data-ready]")?.textContent).toContain("Sold $1,234");
  });
  window.history.replaceState(null, "", "/");
});

it("publishes and undoes a deck from its own page", async () => {
  const deck = app(slide("s1", ""));
  const api = fakeApi({
    ...READS,
    getApp: async () => Promise.reject(new ApiError("No app.", { code: "not_found" })),
    getDraft: async () => Promise.resolve(draftView(deck)),
    theme: async () => Promise.resolve(THEME),
    calendar: async () => Promise.resolve(CALENDAR),
    listPins: async () => Promise.resolve([]),
    runDataset: async () => Promise.reject(new ApiError("Restricted.")),
  });
  render(<AppPage id="review" api={api} />);
  expect(await screen.findByRole("button", { name: "Publish 1 change" })).toBeDefined();
  expect(screen.getByRole("button", { name: "Undo" })).toBeDefined();
  expect(screen.getByRole("button", { name: "Hide slide" })).toBeDefined();
});

it("freezes the numbers with the filters the page shows, and sends no rows", async () => {
  const edit = vi.fn(async () => Promise.resolve());
  render(
    <LiveSlidesPage
      {...SETTING}
      title="Review"
      app={app(slide("s1", ""))}
      draft={{ view: undefined, show: () => undefined, actions: { ...DRAFT_ACTIONS, edit } }}
      editable
      api={fakeApi(READS)}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "View" }));
  fireEvent.click(screen.getByRole("button", { name: "Freeze numbers" }));
  await waitFor(() => {
    expect(edit).toHaveBeenCalledWith([{ op: "slide.freeze", inputs: {} }]);
  });
});

it("says a number is restricted in its place, and draws the rest of the deck", async () => {
  render(
    <LiveSlidesPage
      {...SETTING}
      title="Review"
      app={app(slide("s1", ""))}
      draft={{ view: undefined, show: () => undefined, actions: DRAFT_ACTIONS }}
      editable={false}
      api={fakeApi({
        ...READS,
        runDataset: async () =>
          Promise.reject(new ApiError("Ask for access.", { code: "restricted" })),
      })}
    />,
  );
  expect((await screen.findAllByText("Restricted")).length).toBeGreaterThan(0);
});

it("adds a picked picture to the slide by the id the server kept it under", async () => {
  const edit = vi.fn<DraftActions["edit"]>(async () => Promise.resolve());
  const addSlideImage = vi.fn(async () =>
    Promise.resolve({ id: "img-1", name: "logo.png", dataUrl: "data:image/png;base64,AAAA" }),
  );
  render(
    <LiveSlidesPage
      {...SETTING}
      title="Review"
      app={app(slide("s1", ""))}
      draft={{ view: undefined, show: () => undefined, actions: { ...DRAFT_ACTIONS, edit } }}
      editable
      api={fakeApi({ ...READS, addSlideImage })}
    />,
  );
  const file = new File(["png"], "logo.png", { type: "image/png" });
  fireEvent.change(screen.getByLabelText("Choose a picture"), { target: { files: [file] } });
  await waitFor(() => {
    expect(edit).toHaveBeenCalled();
  });
  expect([edit.mock.calls[0]?.[0]].flat()[0]).toMatchObject({
    op: "slide.element.add",
    slide: "s1",
    element: { kind: "image", asset: "img-1", alt: "logo.png" },
  });
});

/** Opens the brand studio and saves the deck's theme under this name. */
const saveTheme = (name: string) => {
  fireEvent.change(screen.getByPlaceholderText("Save as company theme..."), {
    target: { value: name },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
};
const theme = (id: string) => ({ id, name: id, theme: {} });
const brandPage = (api: Parameters<typeof fakeApi>[0]) => {
  render(
    <LiveSlidesPage
      {...SETTING}
      title="Review"
      app={app(slide("s1", ""))}
      draft={{ view: undefined, show: () => undefined, actions: DRAFT_ACTIONS }}
      editable
      api={fakeApi({ ...READS, ...api })}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /^Brand/ }));
};

it("saves company themes one after another, each over the newest library", async () => {
  let kept: WorkspaceSlideLibrary = { version: 1, themes: [], layouts: [] };
  const saveSlideBrand = vi.fn(async (library: WorkspaceSlideLibrary) => {
    await Promise.resolve();
    kept = library;
    return kept;
  });
  brandPage({ getSlideBrand: async () => Promise.resolve(kept), saveSlideBrand });
  // Someone else's, saved after this page read the library.
  kept = { ...kept, themes: [theme("theirs")] };
  saveTheme("First");
  saveTheme("Second");
  await waitFor(() => {
    expect(kept.themes.map(({ id }) => id)).toEqual(["theirs", "first", "second"]);
  });
  expect(await screen.findByText("theirs")).toBeDefined();
});

it("saves no theme while the company's own can't be read", async () => {
  const saveSlideBrand = vi.fn(async (library: WorkspaceSlideLibrary) => Promise.resolve(library));
  const getSlideBrand = async () => Promise.reject(new ApiError("Can't read the themes."));
  brandPage({ getSlideBrand, saveSlideBrand });
  saveTheme("First");
  await screen.findByText("Can't read the themes.");
  expect(saveSlideBrand).not.toHaveBeenCalled();
});

it("keeps the browser's own drag of a picture or selected words from taking over a move", () => {
  const view = draftView(app(slide("s1", "Old")));
  render(<Deck start={view} api={fakeApi(READS)} />);
  // The slide on the canvas comes after its small copy in the filmstrip.
  const words = screen.getAllByText(/^Sold/u).at(-1);
  if (words === undefined) {
    throw new Error("No slide is shown.");
  }
  // False says the page prevented it.
  expect(fireEvent.dragStart(words)).toBe(false);
});
