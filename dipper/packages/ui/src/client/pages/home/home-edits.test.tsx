// Editing Home by drag, by keyboard and in a note, while saves are slow or fail.
import { arrange, type HomeEdit, type HomeLayout } from "@dipper/core/browser";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "bun:test";
import { DESK_NOW, desktopApi, sampleLayout } from "../../../../stories/sample-desktop.ts";
import { WEEKLY_SALES } from "../../../../stories/sample.ts";
import { ApiError, type Api } from "../../api.ts";
import { HomePage } from "./home.tsx";

const show = (api: Api) => render(<HomePage api={api} now={DESK_NOW} name="Maya" />);
const layoutWith = (...edits: Exclude<HomeEdit, { op: "reset" }>[]): HomeLayout =>
  edits.reduce(arrange, sampleLayout());
const placeOf = (element: HTMLElement) =>
  element.closest("[data-tile]")?.getAttribute("style") ?? "";

// happy-dom lays nothing out. A 1200 by 600 grid makes every cell 100 pixels square.
HTMLElement.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 1200, 600);
const elementFromPoint = document.elementFromPoint.bind(document);
afterEach(() => {
  document.elementFromPoint = elementFromPoint;
});

const PRIMARY = { pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0 };
const press = (element: Element, clientX: number, clientY: number) =>
  fireEvent.pointerDown(element, { ...PRIMARY, clientX, clientY });
function drop(element: Element, clientX: number, clientY: number): void {
  fireEvent.pointerMove(element, { ...PRIMARY, clientX, clientY });
  fireEvent.pointerUp(element, { ...PRIMARY, clientX, clientY });
}

const tick = async () => new Promise((resolve) => setTimeout(resolve, 0));

/** Saves wait for `release`. */
function slow() {
  const base = desktopApi();
  const versions: number[] = [];
  const waiting: (() => void)[] = [];
  const api = desktopApi(
    {},
    {
      getHomeLayout: base.getHomeLayout,
      editHomeLayout: async (previous, changes) => {
        versions.push(previous.version);
        await new Promise<void>((resolve) => waiting.push(resolve));
        return base.editHomeLayout(previous, changes);
      },
    },
  );
  const release = async (): Promise<void> =>
    act(async () => {
      await tick();
      waiting.shift()?.();
      await tick();
    });
  return { api, versions, release };
}

/** Every save fails until `mend`. */
function broken(layout: HomeLayout) {
  const base = desktopApi({ layout });
  const sent: HomeEdit[][] = [];
  let down = true;
  const api = desktopApi(
    {},
    {
      getHomeLayout: base.getHomeLayout,
      editHomeLayout: async (previous, changes) => {
        sent.push(changes);
        if (down) {
          throw new ApiError("Couldn’t reach Dipper.");
        }
        return base.editHomeLayout(previous, changes);
      },
    },
  );
  return {
    api,
    sent,
    mend: () => {
      down = false;
    },
  };
}

it("saves a drag that started before the last save finished", async () => {
  const { api, versions, release } = slow();
  show(api);
  const first = await screen.findByRole("button", { name: "Weekly sales app" });
  const second = screen.getByRole("button", { name: /^Returns app/ });
  fireEvent.keyDown(first, { key: "ArrowRight", altKey: true });
  press(second, 50, 250);
  await release();
  drop(second, 350, 250);
  await release();
  expect(versions).toEqual([0, 1]);
  expect(placeOf(first)).toContain("left: 8.33");
  expect(placeOf(second)).toContain("left: 25%");
});

it("keeps the pointer for the pressed item, so a widget’s frame can’t take it", async () => {
  show(desktopApi());
  const shortcut = await screen.findByRole("button", { name: "Weekly sales app" });
  press(shortcut, 50, 50);
  expect(shortcut.hasPointerCapture(1)).toBe(true);
});

/** Home with a map of made-up orders, whose measure is chosen from a menu. */
function mapDesk(): Api {
  const text = { name: "cbsa", title: "Metro", type: "string" } as const;
  const orders = { name: "orders", title: "Orders", type: "number" } as const;
  const residents = { name: "residents", title: "Population", type: "number" } as const;
  const rows = [
    { cbsa: "31080", orders: 30, residents: 100 },
    { cbsa: "35620", orders: 10, residents: 100 },
  ];
  const item = { id: "map", kind: "component", app: "weekly-sales", component: "metros" } as const;
  return desktopApi(
    { layout: { ...sampleLayout(), items: [{ ...item, x: 0, y: 0, w: 4, h: 3 }] } },
    {
      getHomeWidget: async () =>
        Promise.resolve({
          ...WEEKLY_SALES,
          datasets: { markets: { measures: ["orders", "residents"], dimensions: ["cbsa"] } },
          layout: {
            fill: {
              id: "metros",
              type: "map",
              dataset: "markets",
              metro: "cbsa",
              value: "orders",
              population: "residents",
            },
          },
        }),
      runDataset: async () =>
        Promise.resolve({
          columns: [text, orders, residents],
          current: { rows, dates: null, truncated: false },
          comparison: null,
          note: null,
        }),
    },
  );
}

it("leaves a press in a widget’s menu to the menu", async () => {
  show(mapDesk());
  const measure = await screen.findByRole("button", { name: "Orders relative to population" });
  fireEvent.keyDown(measure, { key: "Enter" });
  press(await screen.findByRole("menuitem", { name: "Orders by metro" }), 50, 50);
  expect(screen.getByRole("group", { hidden: true, name: /widget$/ }).hasPointerCapture(1)).toBe(
    false,
  );
});

it("changes nothing when an item is dropped on an open panel", async () => {
  const { api, sent } = broken(layoutWith({ op: "file", id: "pin-3", into: "pin-1" }));
  show(api);
  fireEvent.click(await screen.findByRole("button", { name: /^Add$/ }));
  const panel = await screen.findByRole("dialog", { name: "Add to Home" });
  const note = screen.getByRole("button", { name: /^Add Note/ });
  document.elementFromPoint = () => note;
  press(note, 300, 300);
  drop(note, 308, 300);
  expect(sent).toEqual([]);
  expect(panel.isConnected).toBe(true);
  document.elementFromPoint = () => null;
  press(note, 300, 300);
  drop(note, 750, 450);
  await waitFor(() => {
    expect(sent).toHaveLength(1);
  });
});

it("shows a note’s text again when its save fails, and saves it on the next try", async () => {
  const { api, sent, mend } = broken(
    layoutWith({ op: "add", item: { kind: "note", text: "", id: "memo" } }),
  );
  show(api);
  const note = await screen.findByRole("textbox", { name: "Note on Home" });
  fireEvent.change(note, { target: { value: "A long thought" } });
  fireEvent.blur(note);
  await screen.findByText("Couldn’t reach Dipper.");
  expect(screen.getByDisplayValue("A long thought")).toBeDefined();
  mend();
  fireEvent.blur(note);
  await waitFor(async () => {
    expect((await api.getHomeLayout()).layout.items.find(({ id }) => id === "memo")).toMatchObject({
      text: "A long thought",
    });
  });
  expect(sent).toHaveLength(2);
});

it("keeps the newest text when two saves of a note fail together", async () => {
  const { api } = broken(layoutWith({ op: "add", item: { kind: "note", text: "", id: "memo" } }));
  show(api);
  const note = await screen.findByRole("textbox", { name: "Note on Home" });
  for (const value of ["First", "First and second"]) {
    fireEvent.change(note, { target: { value } });
    fireEvent.blur(note);
  }
  await screen.findByText("Couldn’t reach Dipper.");
  expect(screen.getByDisplayValue("First and second")).toBeDefined();
});

it("moves a shortcut past a larger widget with the keyboard, and saves nothing at the edge", async () => {
  const layout: HomeLayout = {
    ...sampleLayout(),
    items: [
      { id: "pin", kind: "app", target: "weekly-sales", x: 3, y: 0, w: 1, h: 1 },
      { id: "memo", kind: "note", text: "", x: 4, y: 0, w: 2, h: 2 },
    ],
  };
  const { api, sent, mend } = broken(layout);
  mend();
  show(api);
  const shortcut = await screen.findByRole("button", { name: "Weekly sales app" });
  fireEvent.keyDown(shortcut, { key: "ArrowUp", altKey: true });
  expect(sent).toEqual([]);
  fireEvent.keyDown(shortcut, { key: "ArrowRight", altKey: true });
  await waitFor(() => {
    expect(sent).toHaveLength(1);
  });
  expect(placeOf(shortcut)).toContain("left: 50%");
  expect(placeOf(shortcut)).toContain("top: 0%");
});
