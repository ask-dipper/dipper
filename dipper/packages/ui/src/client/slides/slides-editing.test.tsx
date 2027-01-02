// Hand edits on a deck's page: what the mouse and keys do to the slide, and what is saved.
import type { App, Slide, SlideElement, Slides, WorkspaceSlideLibrary } from "@dipper/core/browser";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "bun:test";
import { CALENDAR, DRAFT_ACTIONS, fakeApi, THEME } from "../../../test/client/fake-api.ts";
import type { DraftActions } from "../drafts/use-draft.ts";
import { LiveSlidesPage } from "./live-slides-page.tsx";

afterEach(cleanup);

const text = (id: string, at: SlideElement["at"]): SlideElement => ({
  id,
  kind: "text",
  role: "title",
  at,
  content: `Words of ${id}`,
});
const BOX = { x: 200, y: 300, w: 400, h: 200 };
const ONE: Slide = { id: "s1", elements: [text("a", BOX)] };
const NO_BRAND: WorkspaceSlideLibrary = { version: 1, themes: [], layouts: [] };

function openDeck(
  slides: readonly Slide[],
  calls: Parameters<typeof fakeApi>[0] = {},
  look: Pick<Slides, "theme"> = {},
) {
  const edit = vi.fn<DraftActions["edit"]>(async () => Promise.resolve());
  const app: App & { readonly slides: Slides } = {
    id: "review",
    title: "Review",
    owner: "li@acme.com",
    layout: [],
    slides: { version: 1, slides: [...slides], ...look },
  };
  const { container } = render(
    <>
      <div contentEditable suppressContentEditableWarning data-testid="chat" />
      <LiveSlidesPage
        theme={THEME}
        {...CALENDAR}
        title="Review"
        app={app}
        draft={{ view: undefined, show: () => undefined, actions: { ...DRAFT_ACTIONS, edit } }}
        editable
        api={fakeApi({
          listSlideComments: async () => Promise.reject(new Error("Not read.")),
          hereOnSlide: async () => Promise.reject(new Error("Not read.")),
          getSlideBrand: async () => Promise.resolve(NO_BRAND),
          ...calls,
        })}
      />
    </>,
  );
  const saved = () => edit.mock.calls.flatMap(([ops]) => ops);
  return { container, edit, saved };
}

/** The element on the canvas, which comes after its small copy in the filmstrip. */
function onCanvas(id: string): HTMLElement {
  const words = screen.getAllByText(`Words of ${id}`).at(-1);
  if (words === undefined) {
    throw new Error(`The slide has no ${id}.`);
  }
  return words;
}

function press(target: Element): void {
  fireEvent.mouseDown(target);
  fireEvent.mouseUp(target);
}

const bar = () => screen.queryByRole("button", { name: "Delete element" });

it("gives a card's numbers the deck's number font", () => {
  const card: SlideElement = {
    id: "kpi",
    kind: "component",
    at: BOX,
    component: { type: "kpi", dataset: "orders", field: "orders.count", title: "Orders placed" },
  };
  openDeck([{ id: "s1", elements: [card] }], {}, { theme: { numberFont: "Source Sans 3" } });
  const shown = screen.getAllByText("Orders placed").at(-1)?.closest<HTMLElement>("[style]");
  const fonts = shown?.parentElement?.closest<HTMLElement>(".bg-card")?.style;
  expect(fonts?.getPropertyValue("--theme-font-numbers")).toBe('"Source Sans 3"');
});

it("keeps text open for editing when a click moves the caret", () => {
  openDeck([ONE]);
  press(onCanvas("a"));
  fireEvent.doubleClick(onCanvas("a"));
  press(screen.getByRole("textbox", { name: "Edit a" }));
  expect(screen.queryByRole("textbox", { name: "Edit a" })).not.toBeNull();
});

it("keeps the selected element while the person presses Backspace in the chat", () => {
  openDeck([ONE]);
  press(onCanvas("a"));
  fireEvent.keyDown(screen.getByTestId("chat"), { key: "Backspace" });
  expect(bar()).not.toBeNull();
  fireEvent.keyDown(document.body, { key: "Backspace" });
  expect(bar()).toBeNull();
});

it("deletes nothing while the slide grid hides the selected element", async () => {
  const { edit } = openDeck([ONE]);
  press(onCanvas("a"));
  fireEvent.click(screen.getByRole("button", { name: "View" }));
  fireEvent.click(screen.getByRole("button", { name: "Slide grid" }));
  fireEvent.keyDown(document.body, { key: "Delete" });
  await new Promise((done) => setTimeout(done, 400));
  expect(edit).not.toHaveBeenCalled();
});

it("selects nothing on a slide picked from the grid, even one with an element of the same id", () => {
  openDeck([ONE, { id: "s2", title: "Copy", elements: [text("a", BOX)] }]);
  press(onCanvas("a"));
  fireEvent.click(screen.getByRole("button", { name: "View" }));
  fireEvent.click(screen.getByRole("button", { name: "Slide grid" }));
  fireEvent.click(screen.getByRole("button", { name: "2. Copy" }));
  expect(bar()).toBeNull();
});

it.each([
  ["cursor-ew-resize", "-left-1.5", 900, { x: 576, w: 24 }],
  ["cursor-ew-resize", "-left-1.5", -900, { x: 0, w: 600 }],
  ["cursor-ew-resize", "-right-1.5", 900, { x: 200, w: 1400 }],
])(
  "keeps the far edge where it is while a handle is pulled past the limit (%s %s %i)",
  async (cursor, side, by, expected) => {
    const { container, saved } = openDeck([ONE]);
    press(onCanvas("a"));
    const handle = [...container.querySelectorAll(`.${cursor}`)].find(({ classList }) =>
      classList.contains(side),
    );
    if (handle === undefined) {
      throw new Error("No handle.");
    }
    fireEvent.mouseDown(handle, { clientX: 1000, clientY: 0 });
    fireEvent.mouseMove(window, { clientX: 1000 + by, clientY: 0 });
    fireEvent.mouseUp(window);
    await waitFor(() => {
      expect(saved()).toHaveLength(1);
    });
    expect(saved()[0]).toMatchObject({ op: "slide.element.update", set: { at: expected } });
  },
);

it("keeps a thin line's height when it is moved", async () => {
  const line: SlideElement = { id: "a", kind: "shape", shape: "line", at: { ...BOX, h: 4 } };
  const { container, saved } = openDeck([{ id: "s1", elements: [line] }]);
  const shape = [...container.querySelectorAll(".cursor-move")].at(-1);
  if (shape === undefined) {
    throw new Error("No line.");
  }
  fireEvent.mouseDown(shape, { clientX: 0, clientY: 0 });
  fireEvent.mouseMove(window, { clientX: 20, clientY: 0 });
  fireEvent.mouseUp(window);
  await waitFor(() => {
    expect(saved()).toHaveLength(1);
  });
  expect(saved()[0]).toMatchObject({ set: { at: { x: 240, y: 300, w: 400, h: 4 } } });
});

it("closes an open menu on a press outside it", async () => {
  openDeck([ONE]);
  fireEvent.click(screen.getByRole("button", { name: "View" }));
  expect(screen.getByRole("button", { name: "Slide grid" })).toBeDefined();
  // The menu listens from the task after it opens.
  await new Promise((done) => setTimeout(done, 10));
  fireEvent.pointerDown(onCanvas("a"));
  fireEvent.click(onCanvas("a"));
  await waitFor(() => {
    expect(screen.queryByRole("button", { name: "Slide grid" })).toBeNull();
  });
});

it("gives two pictures picked one after the other ids of their own", async () => {
  const addSlideImage = vi.fn(async (_app: string, { name }: { readonly name: string }) =>
    Promise.resolve({ id: name, name, dataUrl: "data:image/png;base64,AAAA" }),
  );
  const { saved } = openDeck([ONE], { addSlideImage });
  const picker = screen.getByLabelText("Choose a picture");
  for (const name of ["one", "two"]) {
    fireEvent.change(picker, { target: { files: [new File(["png"], name)] } });
  }
  await waitFor(() => {
    expect(saved()).toHaveLength(2);
  });
  const ids = saved().map((op) => (op.op === "slide.element.add" ? op.element.id : op.op));
  expect(new Set(ids).size).toBe(2);
});

it("grows text from the size it shows", async () => {
  const { saved } = openDeck([ONE]);
  press(onCanvas("a"));
  fireEvent.click(screen.getByRole("button", { name: "Increase font size" }));
  await waitFor(() => {
    expect(saved()).toHaveLength(1);
  });
  // A title with no size of its own is 44.
  expect(saved()[0]).toMatchObject({ set: { fontSize: 46 } });
});

it("gives a text a font of its own, and the theme's again", async () => {
  const own: SlideElement = {
    id: "a",
    kind: "text",
    at: BOX,
    content: "Words of a",
    font: "Georgia",
  };
  const georgia: Slide = { id: "s1", elements: [own] };
  const { saved } = openDeck([georgia]);
  press(onCanvas("a"));
  fireEvent.click(screen.getByRole("button", { name: "Font" }));
  fireEvent.click(await screen.findByRole("button", { name: "Verdana" }));
  await waitFor(() => {
    expect(saved().at(-1)).toMatchObject({ set: { font: "Verdana" } });
  });
  fireEvent.click(screen.getByRole("button", { name: "Font" }));
  fireEvent.click(await screen.findByRole("button", { name: "Theme font" }));
  await waitFor(() => {
    expect(saved().at(-1)).toMatchObject({ set: { font: null } });
  });
});

it("pins a comment when the box is let go outside the slide", () => {
  openDeck([ONE]);
  fireEvent.click(screen.getByRole("button", { name: "Comments" }));
  const layer = screen.getByLabelText("Pin comment on slide");
  fireEvent.mouseDown(layer, { clientX: 10, clientY: 10 });
  fireEvent.mouseMove(window, { clientX: 2000, clientY: 2000 });
  fireEvent.mouseUp(window);
  expect(screen.getByRole("textbox", { name: "New comment" })).toBeDefined();
});

it("comments on the element drawn on top where two overlap", () => {
  const under: SlideElement = { id: "under", kind: "shape", shape: "rect", at: BOX };
  openDeck([{ id: "s1", elements: [under, text("a", BOX)] }]);
  fireEvent.click(screen.getByRole("button", { name: "Comments" }));
  const at = { clientX: 150, clientY: 200 };
  fireEvent.mouseDown(screen.getByLabelText("Pin comment on slide"), at);
  fireEvent.mouseUp(screen.getByLabelText("Pin comment on slide"), at);
  expect(screen.getByText("Slide 1 · Title")).toBeDefined();
});

it("says a slide's link wasn't copied when the browser refuses", async () => {
  const before = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const writeText = async () => Promise.reject(new Error("Not allowed."));
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  openDeck([ONE]);
  fireEvent.click(screen.getByRole("button", { name: "Share" }));
  fireEvent.click(screen.getByRole("button", { name: "Copy slide link" }));
  expect(await screen.findByRole("button", { name: "Couldn't copy" })).toBeDefined();
  if (before !== undefined) {
    Object.defineProperty(navigator, "clipboard", before);
  }
});

it("leaves the presentation when the browser leaves full screen", () => {
  Object.defineProperty(document, "fullscreenElement", { value: null, configurable: true });
  openDeck([ONE]);
  fireEvent.click(screen.getByRole("button", { name: "Present" }));
  expect(screen.getByRole("dialog", { name: "Presentation mode" })).toBeDefined();
  fireEvent(document, new Event("fullscreenchange"));
  expect(screen.queryByRole("dialog", { name: "Presentation mode" })).toBeNull();
});

it("leaves the browser's own keys alone while presenting", () => {
  openDeck([ONE, { ...ONE, id: "s2" }]);
  fireEvent.click(screen.getByRole("button", { name: "Present" }));
  const presenting = screen.getByRole("dialog", { name: "Presentation mode" });
  expect(fireEvent.keyDown(presenting, { key: "ArrowRight", altKey: true })).toBe(true);
  expect(fireEvent.keyDown(presenting, { key: "g", ctrlKey: true })).toBe(true);
  expect(within(presenting).getByText("1 / 2")).toBeDefined();
  fireEvent.keyDown(presenting, { key: "ArrowRight" });
  expect(within(presenting).getByText("2 / 2")).toBeDefined();
});

const layout = (id: string, label: string): WorkspaceSlideLibrary["layouts"][number] => ({
  id,
  label,
  description: "",
  elements: [text("a", BOX)],
});

it.each([
  ["売上", ["layout_2", "layout_3"]],
  ["2026 Scorecard", ["layout_2", "layout_2026_scorecard"]],
  ["Section", ["layout_2", "layout_section"]],
])("saves a layout named %s beside the others, never over one", async (name, ids) => {
  const library = { ...NO_BRAND, layouts: [layout("layout_2", "売上高")] };
  const saveSlideBrand = vi.fn(async (next: WorkspaceSlideLibrary) => Promise.resolve(next));
  openDeck([ONE], { getSlideBrand: async () => Promise.resolve(library), saveSlideBrand });
  fireEvent.click(screen.getByRole("button", { name: "Brand and layouts" }));
  fireEvent.click(screen.getByRole("button", { name: "Layouts" }));
  const field = screen.getByPlaceholderText(/^Layout name/u);
  fireEvent.change(field, { target: { value: name } });
  fireEvent.click(screen.getByRole("button", { name: "Save company layout" }));
  await waitFor(() => {
    expect(saveSlideBrand).toHaveBeenCalledTimes(1);
  });
  expect(saveSlideBrand.mock.calls[0]?.[0].layouts.map(({ id }) => id)).toEqual(ids);
});
