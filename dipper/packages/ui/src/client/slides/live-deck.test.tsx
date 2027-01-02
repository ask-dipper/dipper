// A deck's page while each change saves live: what it sends, says and shows, and how someone
// else's change reaches it (concept/slides.md#saving).
import type { App, LiveApp, SavedDeck, SeenDeck, Slides } from "@dipper/core/browser";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "bun:test";
import { CALENDAR, draftView, fakeApi, liveApp, THEME } from "../../../test/client/fake-api.ts";
import { ApiError, type Api } from "../api.ts";
import { AppPage } from "../pages/app/app-page.tsx";
import { UnreachableError } from "../response.ts";

type DeckSlide = Slides["slides"][number];
const slide = (id: string, notes = "", more: Partial<DeckSlide> = {}): DeckSlide => ({
  id,
  title: `Title ${id}`,
  notes,
  elements: [
    { id: `${id}_say`, kind: "text", at: { x: 0, y: 0, w: 900, h: 80 }, content: `Words ${id}` },
  ],
  ...more,
});
const deckOf = (...slides: DeckSlide[]): App => ({
  id: "review",
  title: "Review",
  owner: "li@acme.com",
  layout: [],
  slides: { version: 1, slides },
});

const COMMENTS = { threads: [], unread: [], editable: [], deletable: [], canComment: true };
const CAN = { edit: true };

/** The deck the server holds. A test changes it as someone else would. */
let saved: App;
let revision: number;
const change = (...slides: DeckSlide[]) => {
  saved = deckOf(...slides);
  revision += 1;
};
const server = (can: Partial<LiveApp["can"]> = CAN) => ({
  getApp: async () => Promise.resolve(liveApp(saved, can)),
  theme: async () => Promise.resolve(THEME),
  calendar: async () => Promise.resolve(CALENDAR),
  listPins: async () => Promise.resolve([]),
  listSlideComments: async () => Promise.resolve(COMMENTS),
  getSlideBrand: async () => Promise.resolve({ version: 1 as const, themes: [], layouts: [] }),
  hereOnSlide: vi.fn<Api["hereOnSlide"]>(async (_app, { seen }) => {
    const now: SeenDeck = { revision: String(revision), app: liveApp(saved, can) };
    return Promise.resolve({
      ...COMMENTS,
      people: [],
      ...(seen === now.revision ? {} : { deck: now }),
    });
  }),
});
const answer = (): SavedDeck => ({
  id: "review",
  live: true,
  app: saved,
  can: liveApp(saved, CAN).can,
  message: "Changed",
  changed: [],
  path: "/apps/review",
});
/** A server that keeps the first slide's notes, as app.edit would. */
const savesNotes = () =>
  vi.fn<Api["editDeck"]>(async (_app, ops) => {
    const [first, ...rest] = saved.slides?.slides ?? [];
    const [op] = ops;
    if (first !== undefined && op?.op === "slide.update") {
      change({ ...first, notes: String(op.set["notes"]) }, ...rest);
    }
    return Promise.resolve(answer());
  });

const open = async (api: Parameters<typeof fakeApi>[0]) => {
  render(<AppPage id="review" api={fakeApi(api)} />);
  await screen.findByRole("button", { name: "View" });
};
const hear = async () => {
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
    await new Promise((done) => setTimeout(done, 0));
  });
};
const openNotes = () => {
  fireEvent.click(screen.getByRole("button", { name: "View" }));
  fireEvent.click(screen.getByRole("button", { name: /notes/iu }));
};
const notes = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Speaker notes" });
const type = (value: string) => {
  fireEvent.change(notes(), { target: { value } });
};
const says = async (words: string) => {
  await waitFor(() => {
    expect(screen.getByText(words).getAttribute("role")).toBe("status");
  });
};

beforeEach(() => {
  revision = 0;
  saved = deckOf(slide("s1", "Old"), slide("s2", "Old"), slide("s3", "Old"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});

it("saves an edit at once, says so, and has no draft to review or publish", async () => {
  const editDeck = savesNotes();
  await open({ ...server(), editDeck });
  for (const name of [/^review/iu, /publish/iu, /discard/iu]) {
    expect(screen.queryByRole("button", { name })).toBeNull();
  }
  expect(screen.queryByText("Draft")).toBeNull();
  openNotes();
  type("Mine");
  await says("Saving…");
  await says("Saved");
  expect(editDeck.mock.calls).toEqual([
    ["review", [{ op: "slide.update", id: "s1", set: { notes: "Mine" } }]],
  ]);
  expect(notes().value).toBe("Mine");
});

it("says why an edit wasn't saved, and shows the saved deck again", async () => {
  const editDeck = async () =>
    Promise.reject(new ApiError("The deck is locked.", { code: "forbidden" }));
  await open({ ...server(), editDeck });
  openNotes();
  type("Mine");
  await says("Couldn’t save");
  expect(screen.getByText("The deck is locked.")).toBeDefined();
  expect(notes().value).toBe("Old");
});

it("keeps an edit and tries again while the server can't be reached", async () => {
  let down = true;
  const keep = savesNotes();
  const editDeck = vi.fn<Api["editDeck"]>(async (app, ops) =>
    down ? Promise.reject(new UnreachableError("No network.")) : keep(app, ops),
  );
  await open({ ...server(), editDeck });
  openNotes();
  type("Mine");
  await screen.findByText("Couldn’t save. Trying again…");
  expect(notes().value).toBe("Mine");
  down = false;
  await waitFor(
    () => {
      expect(keep).toHaveBeenCalledTimes(1);
    },
    { timeout: 4500 },
  );
  await says("Saved");
  expect(notes().value).toBe("Mine");
});

it("shows someone else's change to a viewer, on the slide they were on", async () => {
  window.history.replaceState(null, "", "/apps/review?slide=s2");
  await open(server({ edit: false }));
  expect(screen.queryByText("Saved")).toBeNull();
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  openNotes();
  change(slide("new"), slide("s1"), slide("s2", "Theirs"), slide("s3"));
  await hear();
  expect(screen.getByText("Theirs")).toBeDefined();
});

it("asks for changes about every five seconds", async () => {
  const api = server({ edit: false });
  const every = vi.spyOn(globalThis, "setInterval");
  await open(api);
  const asks = every.mock.calls.filter(([, ms]) => ms === 5000).map(([fn]) => fn);
  every.mockRestore();
  const before = api.hereOnSlide.mock.calls.length;
  change(slide("s1", "", { title: "Theirs" }));
  await act(async () => {
    for (const ask of asks) {
      ask();
    }
    await new Promise((done) => setTimeout(done, 0));
  });
  expect(api.hereOnSlide.mock.calls.length).toBeGreaterThan(before);
  expect(api.hereOnSlide.mock.calls.at(-1)?.[1]).toMatchObject({ seen: "0" });
  expect(screen.getAllByText("Words s1").length).toBeGreaterThan(0);
  expect(screen.queryAllByText("Words s2")).toHaveLength(0);
});

it("keeps what is being typed when someone else's change arrives", async () => {
  await open({ ...server(), editDeck: savesNotes() });
  openNotes();
  type("Typing");
  change(slide("s1", "Old"), slide("s2", "Old", { hidden: true }), slide("s3", "Old"));
  await hear();
  expect(notes().value).toBe("Typing");
  await says("Saved");
  expect(notes().value).toBe("Typing");
  expect(screen.getAllByRole("button", { name: "Show slide" })).toHaveLength(1);
});

it("undoes the person's own change and leaves someone else's", async () => {
  const editDeck = savesNotes();
  await open({ ...server(), editDeck });
  const undo = () => screen.getByRole<HTMLButtonElement>("button", { name: "Undo" });
  expect(undo().disabled).toBe(true);
  openNotes();
  type("Mine");
  await says("Saved");
  change(slide("s1", "Mine", { hidden: true }), slide("s2"), slide("s3"));
  fireEvent.click(undo());
  await waitFor(() => {
    expect(notes().value).toBe("Old");
  });
  await says("Saved");
  expect(saved.slides?.slides[0]).toMatchObject({ notes: "Old", hidden: true });
  expect(undo().disabled).toBe(true);

  type("Mine again");
  await says("Saved");
  change(slide("s1", "Theirs"), slide("s2"), slide("s3"));
  const sent = editDeck.mock.calls.length;
  fireEvent.click(undo());
  await hear();
  await waitFor(() => {
    expect(notes().value).toBe("Theirs");
  });
  expect(editDeck).toHaveBeenCalledTimes(sent);
});

it("keeps a presentation on its slide as others add and delete slides", async () => {
  window.history.replaceState(null, "", "/apps/review?slide=s2");
  await open(server({ edit: false }));
  fireEvent.click(screen.getByRole("button", { name: "Present" }));
  const showing = () => screen.getByRole("dialog", { name: "Presentation mode" }).textContent;
  expect(showing()).toContain("Words s2");
  change(slide("new"), slide("s1"), slide("s2"), slide("s3"));
  await hear();
  expect(showing()).toContain("Words s2");
  expect(showing()).toContain("3 / 4");
  change(slide("new"), slide("s1"), slide("s3"));
  await hear();
  expect(showing()).toContain("Words s3");
});

it("saves what was just changed before it downloads the deck", async () => {
  const order: string[] = [];
  const keep = savesNotes();
  const editDeck: Api["editDeck"] = async (app, ops) => {
    order.push("save");
    return keep(app, ops);
  };
  const exportApp: Api["exportApp"] = async () => {
    order.push("export");
    return Promise.reject(new ApiError("No browser here."));
  };
  await open({ ...server(), editDeck, exportApp });
  openNotes();
  type("Mine");
  fireEvent.click(screen.getByRole("button", { name: "Share" }));
  fireEvent.click(await screen.findByRole("button", { name: /PDF/u }));
  await screen.findByText("No browser here.");
  expect(order).toEqual(["save", "export"]);
});

it("keeps Review and Publish for a draft from before decks saved live", async () => {
  const updatedAt = "2026-11-10T14:00:00.000Z";
  const draft = { version: 1, changes: 1, updatedAt, published: true };
  await open({
    ...server(),
    getApp: async () => Promise.resolve({ ...liveApp(saved, CAN), draft }),
    getDraft: async () => Promise.resolve(draftView(deckOf(slide("s1", "Waiting")))),
  });
  expect(screen.getByRole("button", { name: "Publish 1 change" })).toBeDefined();
  expect(screen.getByRole("button", { name: "Review" })).toBeDefined();
  expect(screen.queryByText("Saved")).toBeNull();
});
