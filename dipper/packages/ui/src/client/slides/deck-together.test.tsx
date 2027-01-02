// People on a deck together (concept/slides.md#comments-and-collaboration): who else has it open, a
// comment opened from Inbox, and naming, changing and deleting.
import type { DeckVisitor, SlideComments, SlideCommentThread, Slides } from "@dipper/core/browser";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "bun:test";
import { CALENDAR, DRAFT_ACTIONS, fakeApi, THEME } from "../../../test/client/fake-api.ts";
import { LiveSlidesPage } from "./live-slides-page.tsx";

const LI = "li@acme.com";
const SAM = "sam@acme.com";
const at = "2026-12-30T15:00:00Z";
const words = (id: string) =>
  ({
    id,
    kind: "text",
    at: { x: 100, y: 100, w: 400, h: 80 },
    content: id,
    role: "title",
  }) as const;
const DECK: Slides = {
  version: 1,
  slides: [
    { id: "s1", title: "First", elements: [words("one")] },
    { id: "s2", title: "Second", elements: [words("two")] },
  ],
};
const THREAD: SlideCommentThread = {
  id: "c1",
  appId: "review",
  anchor: { kind: "element", slideId: "s2", elementId: "two" },
  status: "open",
  createdAt: at,
  messages: [
    { id: "m1", author: LI, role: "person", text: `Too long, @${SAM}?`, mentions: [SAM], at },
    { id: "m2", author: LI, role: "dipper", text: "Cut it.", changedElementIds: ["one"], at },
  ],
};
const ALL: SlideComments = {
  threads: [THREAD],
  unread: ["c1"],
  editable: ["m1"],
  deletable: ["m1", "m2"],
  canComment: true,
};

function open(comments: SlideComments, people: DeckVisitor[] = []) {
  const answer = async () => Promise.resolve(comments);
  const calls = {
    listSlideComments: vi.fn(answer),
    hereOnSlide: vi.fn(async () => Promise.resolve({ ...comments, people })),
    seeSlideComments: vi.fn(async () => Promise.resolve({ ...comments, unread: [] })),
    replyToSlideComment: vi.fn(answer),
    editSlideComment: vi.fn(answer),
    deleteSlideComment: vi.fn(answer),
    slidePeople: vi.fn(async () => Promise.resolve([LI, SAM])),
    getSlideBrand: async () => Promise.resolve({ version: 1 as const, themes: [], layouts: [] }),
  };
  render(
    <LiveSlidesPage
      theme={THEME}
      {...CALENDAR}
      title="Review"
      app={{ id: "review", title: "Review", layout: [], slides: DECK }}
      draft={{ view: undefined, show: () => undefined, actions: DRAFT_ACTIONS }}
      editable
      api={fakeApi(calls)}
    />,
  );
  return calls;
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

it("says where the person is, shows who else is here, and goes to the slide one is on", async () => {
  const calls = open({ ...ALL, threads: [], unread: [] }, [{ email: SAM, slide: "s2" }]);
  fireEvent.click(await screen.findByRole("button", { name: "Go to the slide Sam is on" }));
  await waitFor(() => {
    expect(calls.hereOnSlide).toHaveBeenLastCalledWith("review", { slide: "s2" });
  });
  expect(calls.hereOnSlide).toHaveBeenCalledWith("review", { slide: "s1" });
});

it("opens the comment an address names, marks it seen, and links to what Dipper changed", async () => {
  window.history.replaceState(null, "", "/apps/review?slide=s2&comment=c1");
  const calls = open(ALL);
  expect(await screen.findByText("@Sam")).toBeDefined();
  await waitFor(() => {
    expect(calls.seeSlideComments).toHaveBeenCalledWith("review", "c1");
  });
  fireEvent.click(screen.getByRole("button", { name: "Title" }));
  await waitFor(() => {
    expect(calls.hereOnSlide).toHaveBeenLastCalledWith("review", { slide: "s1", element: "one" });
  });
});

it("lists who can be named once an @ is typed, and puts the one picked in the words", async () => {
  window.history.replaceState(null, "", "/apps/review?comment=c1");
  const calls = open(ALL);
  const box = await screen.findByRole("textbox", { name: "Reply to comment" });
  fireEvent.change(box, { target: { value: "Ask @sa", selectionStart: 7 } });
  const names = await screen.findByRole("list", { name: "People to mention" });
  expect(within(names).getAllByRole("button")).toHaveLength(1);
  fireEvent.keyDown(box, { key: "Enter" });
  expect(box).toHaveProperty("value", `Ask @${SAM} `);
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => {
    expect(calls.replyToSlideComment).toHaveBeenCalledWith("review", "c1", `Ask @${SAM}`);
  });
});

it("gives someone who can only view no way to say anything", async () => {
  window.history.replaceState(null, "", "/apps/review?comment=c1");
  open({ ...ALL, editable: [], deletable: [], canComment: false });
  expect(await screen.findByText("Cut it.")).toBeDefined();
  expect(screen.queryByRole("textbox", { name: "Reply to comment" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Resolve thread" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Comment actions" })).toBeNull();
});
