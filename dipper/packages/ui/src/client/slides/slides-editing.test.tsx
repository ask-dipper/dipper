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
  look: Pick<Slides, "theme" | "themeId"> = {},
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
        draft={{ view: undefined, actions: { ...DRAFT_ACTIONS, edit } }}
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
  ["売上", ["layout_2", expect.stringMatching(/^layout_[0-9a-f]{8}$/u)]],
  ["2026 Scorecard", ["layout_2", "layout_2026_scorecard"]],
  ["Section", ["layout_2", "layout_section"]],
])("saves a layout named %s beside the others, never over one", async (name, ids) => {
  const library = { ...NO_BRAND, layouts: [layout("layout_2", "売上高")] };
  const saveSlideBrand = vi.fn(async (next: WorkspaceSlideLibrary) => Promise.resolve(next));
  openDeck([ONE], { getSlideBrand: async () => Promise.resolve(library), saveSlideBrand });
  fireEvent.click(screen.getByRole("button", { name: "Brand and layouts" }));
  fireEvent.click(screen.getByRole("button", { name: "Layouts" }));
  fireEvent.change(screen.getByLabelText("Name for slide 1"), { target: { value: name } });
  fireEvent.click(screen.getByRole("button", { name: "Save layouts" }));
  await waitFor(() => {
    expect(saveSlideBrand).toHaveBeenCalledTimes(1);
  });
  expect(saveSlideBrand.mock.calls[0]?.[0].layouts.map(({ id }) => id)).toEqual(ids);
});

/** The area around the slide, which holds the slide, the bars and the spare room beside them. */
function stage(container: HTMLElement): Element {
  const found = container.querySelector("main > div");
  if (found === null) {
    throw new Error("No stage.");
  }
  return found;
}

it("lets go of the selected element on a press beside it, on the slide or around it", () => {
  const { container } = openDeck([ONE]);
  const canvas = onCanvas("a").closest(".aspect-video");
  const around = stage(container);
  for (const spare of [canvas, around, around.firstElementChild, around.lastElementChild]) {
    press(onCanvas("a"));
    expect(bar()).not.toBeNull();
    press(spare ?? container);
    expect(bar()).toBeNull();
  }
});

it("ends typing on a press around the slide, keeps the words, and selects without reopening", async () => {
  const { container, saved } = openDeck([ONE]);
  press(onCanvas("a"));
  fireEvent.doubleClick(onCanvas("a"));
  fireEvent.change(screen.getByRole("textbox", { name: "Edit a" }), {
    target: { value: "Words of a, typed" },
  });
  press(stage(container));
  expect(screen.queryByRole("textbox", { name: "Edit a" })).toBeNull();
  press(onCanvas("a, typed"));
  expect(bar()).not.toBeNull();
  expect(screen.queryByRole("textbox", { name: "Edit a" })).toBeNull();
  await waitFor(() => {
    expect(saved()).toMatchObject([{ id: "a", set: { content: "Words of a, typed" } }]);
  });
});

it("selects a large shape behind the words, and keeps it through a drag let go outside", () => {
  const back: SlideElement = {
    id: "back",
    kind: "shape",
    shape: "rect",
    label: "Words of back",
    at: { x: 0, y: 0, w: 1600, h: 900, z: 0 },
  };
  const { container } = openDeck([{ id: "s1", elements: [back, text("a", BOX)] }]);
  press(onCanvas("back"));
  expect(bar()).not.toBeNull();
  fireEvent.mouseDown(onCanvas("a"), { clientX: 10, clientY: 10 });
  fireEvent.mouseMove(window, { clientX: 900, clientY: 10 });
  fireEvent.mouseUp(stage(container));
  expect(bar()).not.toBeNull();
});

it("keeps the selection on a press in the bars, a font menu, the notes and the brand panel", async () => {
  openDeck([ONE]);
  fireEvent.click(screen.getByRole("button", { name: "View" }));
  fireEvent.click(screen.getByRole("button", { name: "Speaker notes" }));
  fireEvent.click(screen.getByRole("button", { name: /^Brand/u }));
  press(onCanvas("a"));
  const bars = [
    screen.getByRole("button", { name: "Bold" }),
    screen.getByRole("button", { name: "Add text" }),
    screen.getByRole("textbox", { name: "Speaker notes" }),
    screen.getByText("This deck's colors"),
  ];
  for (const each of bars) {
    press(each);
    expect(bar()).not.toBeNull();
  }
  const font = screen.getAllByRole("button", { name: /font/iu })[0];
  fireEvent.click(font ?? document.body);
  const menu = await screen.findByRole("dialog");
  press(menu.querySelector("button, input") ?? menu);
  expect(bar()).not.toBeNull();
});

it("shows and toggles the weight a title is drawn in", async () => {
  const { saved } = openDeck([ONE]);
  press(onCanvas("a"));
  const bold = () => screen.getByRole("button", { name: "Bold" });
  expect(bold().getAttribute("aria-pressed")).toBe("true");
  expect(onCanvas("a").closest<HTMLElement>("[style*=font-weight]")?.style.fontWeight).toBe("700");
  fireEvent.click(bold());
  expect(bold().getAttribute("aria-pressed")).toBe("false");
  expect(onCanvas("a").closest<HTMLElement>("[style*=font-weight]")?.style.fontWeight).toBe("400");
  await waitFor(() => {
    expect(saved()).toMatchObject([{ set: { bold: false } }]);
  });
});

it("draws the footer and slide numbers in the theme's size and color", () => {
  openDeck([ONE], {}, { theme: { footer: "Acme", footerSize: 20, footerColor: "#123456" } });
  const style = screen.getAllByText("Acme").at(-1)?.parentElement?.style;
  expect([style?.fontSize, style?.color]).toEqual(["20px", "#123456"]);
});

const SHARED: WorkspaceSlideLibrary = {
  version: 1,
  themes: [
    {
      id: "night",
      name: "Night",
      theme: {},
      layouts: [
        {
          id: "title",
          label: "Night cover",
          description: "",
          overrides: "title",
          elements: [
            text("cover", BOX),
            {
              id: "chart",
              kind: "component",
              at: BOX,
              component: { type: "bar", title: "Trend", dataset: "sales", x: "a.b", y: ["a.c"] },
            },
          ],
        },
      ],
    },
  ],
  layouts: [
    {
      id: "title",
      label: "A shared cover with a name too long for one line of the menu",
      description: "",
      overrides: "title",
      elements: [text("shared", BOX)],
    },
  ],
};

it("draws each layout in Add slide without reading data, and adds the one picked", async () => {
  const runDataset = vi.fn(async () => Promise.reject(new Error("No reads.")));
  const look = { theme: { ink: "#123456" }, themeId: "night" };
  const { saved } = openDeck(
    [ONE],
    { getSlideBrand: async () => Promise.resolve(SHARED), runDataset },
    look,
  );
  await waitFor(() => {
    fireEvent.click(screen.getByRole("button", { name: "Add slide" }));
    expect(screen.getByRole("region", { name: "Night" })).toBeDefined();
  });
  const night = within(screen.getByRole("region", { name: "Night" }));
  // The real elements, in the deck's own look, with a quiet card for the chart.
  expect(night.getByText("Words of cover").style.color).toBe("#123456");
  expect(night.getByText("Trend")).toBeDefined();
  const company = within(screen.getByRole("region", { name: "Company layouts" }));
  const name = "A shared cover with a name too long for one line of the menu";
  expect(company.getByText(name).className).not.toContain("truncate");
  const dipper = within(screen.getByRole("region", { name: "Dipper layouts" }));
  expect(dipper.getAllByRole("button")).toHaveLength(9);
  fireEvent.click(company.getByRole("button", { name }));
  expect(onCanvas("shared")).toBeDefined();
  await waitFor(() => {
    expect(saved()).toMatchObject([
      { op: "slide.add", slide: { layout: "title", elements: [{ content: "Words of shared" }] } },
    ]);
  });
  expect(runDataset).not.toHaveBeenCalled();
});

it("gives what two people add at once ids of their own", async () => {
  const ids: string[] = [];
  for (let people = 0; people < 2; people += 1) {
    const { saved } = openDeck([ONE]);
    fireEvent.click(screen.getByRole("button", { name: "Duplicate slide" }));
    fireEvent.click(screen.getByRole("button", { name: "Add text" }));
    await waitFor(() => {
      expect(saved()).toHaveLength(1);
    });
    for (const [, id] of JSON.stringify(saved()).matchAll(/"id":"([^"]+)"/gu)) {
      if (id !== undefined && id !== "a") {
        ids.push(id);
      }
    }
    cleanup();
  }
  expect(ids).toHaveLength(4);
  expect(new Set(ids).size).toBe(4);
  for (const id of ids) {
    expect(id).toMatch(/^[a-z][a-z0-9_-]{0,23}$/u);
  }
});
