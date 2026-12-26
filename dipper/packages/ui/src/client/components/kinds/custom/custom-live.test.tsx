// A custom component's card as its filters and data change: what the frame gets, and when.
import { afterEach, beforeEach, expect, it, spyOn } from "bun:test";
import { ROW_LIMIT } from "@dipper/core/browser";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import {
  asker,
  closePage,
  component,
  draw,
  frame,
  last,
  LOADED,
  openPage,
  result,
  setActive,
} from "../../../../../test/client/custom-card.tsx";
import { ApiError } from "../../../api.ts";
import { navigate } from "../../../navigation/location.tsx";
import { LOADING } from "../../../data/load.ts";

beforeEach(openPage);
afterEach(closePage);

/** A card whose frame has the keyboard, just after a press in it. */
async function pressed(first: Parameters<typeof draw>[0] = {}) {
  const page = draw(first);
  const card = await frame();
  card.say({ type: "dipper:hello" });
  card.element.tabIndex = 0;
  card.element.focus();
  setActive(true);
  const props = () => card.sent.filter(({ type }) => type === "dipper:props");
  return { ...page, ...card, props, set: asker(card) };
}

const go = (search: string): void => {
  act(() => {
    navigate(`/${search}`);
  });
};
const channel = () => new URLSearchParams(window.location.search).get("channel");
const pause = async (): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 450);
    });
  });
};

it("waits for hello, then sends a new chart palette without repeating the data", async () => {
  const { show } = draw();
  const { element, sent, say } = await frame();
  fireEvent.load(element);
  const first = { "--chart-1": "#345678" };
  show({ chart: first });
  expect(sent).toEqual([]);
  say({ type: "dipper:hello" });
  expect(last(sent, "dipper:theme")).toMatchObject({ vars: first });
  const next = { "--chart-1": "#654321" };
  const count = sent.length;
  show({ chart: next });
  expect(sent.slice(count)).toEqual([
    { type: "dipper:theme", dark: false, accent: null, vars: next },
  ]);
});

it("sends new inputs at once while the data loads, then only the data that changed", async () => {
  const { show, props } = await pressed();
  go("?region=East");
  show({ totals: LOADING });
  expect(props().slice(1)).toEqual([
    { type: "dipper:props", seq: 2, inputs: { region: "East", channel: "Web" } },
    { type: "dipper:props", seq: 3, loading: true },
  ]);
  const rows = [{ "orders.count": 4 }];
  show({
    totals: { state: "loaded", value: { ...result, current: { ...result.current, rows } } },
  });
  expect(props()).toHaveLength(4);
  expect(props()[3]).toMatchObject({ seq: 4, loading: false, data: { rows } });
  expect(props()[3]).not.toHaveProperty("inputs");
});

it("sends nothing for a filter the card doesn't read, or the same results again", async () => {
  const { show, props } = await pressed();
  go("?region=&note=A");
  show({ totals: { state: "loaded", value: structuredClone(result) } });
  expect(props()).toHaveLength(1);
});

it("makes a burst of changes one step back, and shows each to the code at once", async () => {
  const { set, changes, sent } = await pressed();
  const before = window.history.length;
  expect(await set("channel", "Store")).toBeUndefined();
  expect(channel()).toBe("Store");
  expect(await set("channel", null)).toBeUndefined();
  expect(await set("channel", "Web")).toBeUndefined();
  expect(await set("channel", null)).toBeUndefined();
  expect(last(sent, "dipper:props")).toMatchObject({ inputs: { region: null, channel: null } });
  expect(channel()).toBe("Store");
  await pause();
  expect(channel()).toBe("");
  expect(changes).toEqual([
    ["channel", "Store"],
    ["channel", null, { replace: true }],
  ]);
  expect(window.history.length).toBe(before + 1);
});

it("takes two inputs set by one press at once, as one step back", async () => {
  const { set, changes } = await pressed({ card: { ...component, sets: ["channel", "region"] } });
  const before = window.history.length;
  await set("channel", "Store");
  await set("region", "East");
  expect(window.location.search).toBe("?channel=Store&region=East");
  await pause();
  expect(changes).toEqual([
    ["channel", "Store"],
    ["region", "East", { replace: true }],
  ]);
  expect(window.history.length).toBe(before + 1);
});

it("leaves alone a filter the person changes on the page right after", async () => {
  const { set } = await pressed();
  await set("channel", "Store");
  go("?region=&channel=Web");
  await pause();
  expect(channel()).toBe("Web");
});

it("leaves the page as Back left it, though a drag's last step was still held", async () => {
  const { set } = await pressed();
  await set("channel", "Store");
  await set("channel", null);
  go("?region=&channel=Web");
  await pause();
  expect(channel()).toBe("Web");
});

it("takes a dataset away from the code when the card no longer reads it", async () => {
  const first = { goals: LOADED, card: { ...component, also: ["goals"] } };
  const { show, props } = await pressed(first);
  expect(props()[0]).toMatchObject({ datasets: { goals: { truncated: false } } });
  show({ card: component });
  expect(props()[1]).toMatchObject({ datasets: { goals: undefined } });
  expect(props()[1]).toHaveProperty("datasets");
});

it("takes a value the input already has without changing anything", async () => {
  const { set, changes } = await pressed();
  expect(await set("channel", "Web")).toBeUndefined();
  await pause();
  expect(changes).toEqual([]);
});

it("takes changes all through a long drag, and only shortly after it", async () => {
  const { set, say } = await pressed();
  const now = performance.now.bind(performance);
  let later = 0;
  const clock = spyOn(performance, "now").mockImplementation(() => now() + later);
  say({ type: "dipper:press", held: true });
  await act(async () => Promise.resolve());
  // The browser forgets the press after 5 seconds, even while the button is down.
  setActive(false);
  later = 20_000;
  expect(await set("channel", "Store")).toBeUndefined();
  say({ type: "dipper:press", held: false });
  later = 24_000;
  expect(await set("channel", "Web")).toBeUndefined();
  later = 26_000;
  // The frame's word alone starts nothing.
  say({ type: "dipper:press", held: true });
  expect(await set("channel", "Store")).toContain("only after the person clicks or types");
  clock.mockRestore();
});

it("repeats a press and Escape in the frame on the page, so open menus close", async () => {
  const { say, element } = await pressed();
  const heard: string[] = [];
  const hear = (event: Event): void => {
    heard.push(event instanceof KeyboardEvent ? event.key : event.type);
  };
  document.addEventListener("pointerdown", hear);
  document.addEventListener("mousedown", hear);
  document.addEventListener("click", hear);
  document.addEventListener("keydown", hear);
  say({ type: "dipper:press", held: true });
  await waitFor(() => {
    expect(heard).toEqual(["pointerdown", "mousedown", "click"]);
  });
  say({ type: "dipper:escape" });
  expect(heard).toEqual(["pointerdown", "mousedown", "click", "Escape"]);
  element.blur();
  say({ type: "dipper:escape" });
  expect(heard).toHaveLength(4);
  document.removeEventListener("pointerdown", hear);
  document.removeEventListener("mousedown", hear);
  document.removeEventListener("click", hear);
  document.removeEventListener("keydown", hear);
});

it("asks to reload the page when the app has moved on from the data it holds", async () => {
  const asked: unknown[] = [];
  draw({
    bundleComponent: async (_app, _component, more) => {
      asked.push(more?.reads);
      return Promise.reject(
        new ApiError("Reload the page to see the new version.", { code: "conflict" }),
      );
    },
  });
  expect(await screen.findByRole("button", { name: "Reload" })).toBeTruthy();
  expect(screen.getByText("This app was updated.")).toBeTruthy();
  expect(asked[0]).toContain("orders.count");
});

it("compiles the code again when a failed card is retried", async () => {
  let compiled = 0;
  draw({
    bundleComponent: async () => {
      compiled += 1;
      return Promise.resolve({ hash: "h1", frameUrl: "about:blank", options: {} });
    },
  });
  const { say } = await frame();
  say({ type: "dipper:error", message: "x is undefined" });
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await screen.findByTitle("Order ring");
  expect(compiled).toBe(2);
});

it("starts failed code again once newer results arrive, not while they load", async () => {
  const { show } = draw();
  const { say } = await frame();
  say({ type: "dipper:error", message: "x is undefined" });
  show({ totals: LOADING });
  go("?region=East");
  await act(async () => Promise.resolve());
  expect(screen.queryByTitle("Order ring")).toBeNull();
  show({ totals: LOADED });
  expect(await screen.findByTitle("Order ring")).toBeTruthy();
});

it("says when another dataset the card reads was cut", async () => {
  const cut = { ...result, current: { ...result.current, truncated: true } };
  draw({
    totals: LOADED,
    goals: { state: "loaded", value: cut },
    card: { ...component, also: ["goals"] },
  });
  const rows = ROW_LIMIT.toLocaleString("en-US");
  expect(await screen.findByText(`Showing the first ${rows} rows of goals.`)).toBeTruthy();
});
