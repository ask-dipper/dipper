// "Add to app" under an answer (concept/chat.md#answers): editors only, it asks which app or a new
// one, and the draft opens with the new component highlighted.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { spyOnGetter } from "../../../../../scripts/test/stubs.ts";
import { partsOf } from "./add-to-app.tsx";
import { AnswerCard } from "./answer-card.tsx";
import { AnswerToolsProvider, PLAIN_LOOK, type AddToApp } from "./answer-tools.ts";
import { pointWhenDrawn } from "./point.tsx";
import type { ShownAnswer } from "@dipper/agent/browser";

const REVENUE = "sales.net_revenue";
const CHANNEL = "sales.sales_channel";

const answer: ShownAnswer = {
  line: "Net revenue by channel.",
  app: {
    id: "answer",
    title: "Net revenue by channel.",
    inputs: { channel: { type: "select", options: ["Online store"] } },
    datasets: { answer: { limit: 500, measures: [REVENUE], dimensions: [CHANNEL] } },
    layout: {
      fill: {
        type: "bar",
        id: "answer",
        dataset: "answer",
        title: "By channel",
        x: CHANNEL,
        y: [REVENUE],
      },
    },
  },
  result: {
    columns: [
      { name: CHANNEL, title: "Sales channel", type: "string" },
      { name: REVENUE, title: "Net revenue", type: "number", aggType: "sum" },
    ],
    current: {
      dates: null,
      rows: [{ [CHANNEL]: "Online store", [REVENUE]: 41_200 }],
      truncated: false,
    },
    comparison: null,
    note: null,
  },
  asOf: "2026-11-08T04:30:00.000Z",
};

const APPS = [
  { id: "weekly-sales", title: "Weekly sales" },
  { id: "returns", title: "Returns" },
];

function card(addToApp: AddToApp | undefined, shown: ShownAnswer = answer): void {
  render(
    <AnswerToolsProvider value={{ look: { state: "loaded", value: PLAIN_LOOK }, addToApp }}>
      <AnswerCard answer={shown} callId="a1" />
    </AnswerToolsProvider>,
  );
}

const MORE = "More for this answer";

/** Opens the answer's "..." menu. */
async function openMenu(): Promise<void> {
  fireEvent.keyDown(screen.getByRole("button", { name: MORE }), { key: "Enter" });
  await screen.findByRole("menu");
}

/** Picks Add to app from the answer's menu. */
async function pickAddToApp(): Promise<void> {
  await openMenu();
  fireEvent.click(screen.getByRole("menuitem", { name: "Add to app…" }));
}

const added = async (): Promise<void> => Promise.resolve();

const tools = (add: AddToApp["add"] = added): AddToApp => ({
  apps: async () => Promise.resolve(APPS),
  add,
});

beforeEach(() => {
  spyOnGetter(HTMLElement.prototype, "clientHeight").mockReturnValue(600);
  spyOnGetter(HTMLElement.prototype, "clientWidth").mockReturnValue(800);
});

afterEach(() => {
  vi.useRealTimers();
  // React must unmount before the body empties, or it removes nodes that are gone.
  cleanup();
  document.body.innerHTML = "";
});

describe("Add to app", () => {
  it("asks which app, and adds the answer to the one picked", async () => {
    const add = vi.fn(added);
    card(tools(add));
    await pickAddToApp();
    fireEvent.click(await screen.findByRole("button", { name: "Returns" }));
    expect(add).toHaveBeenCalledExactlyOnceWith({ app: "returns" }, answer);
    await waitFor(() => {
      expect(screen.queryByRole("list", { name: "Apps" })).toBeNull();
    });
  });

  it("does not create a second app while the first is pending", async () => {
    const add = vi.fn(async () => new Promise<void>(() => undefined));
    card(tools(add));
    await pickAddToApp();
    const title = await screen.findByRole("textbox", { name: "New app's title" });
    fireEvent.change(title, { target: { value: "Daily report" } });
    const form = title.closest("form");
    if (form === null) {
      throw new Error("Missing new app form.");
    }
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(add).toHaveBeenCalledExactlyOnceWith({ title: "Daily report" }, answer);
  });

  it("will not add again if the picker is reopened while a request is pending", async () => {
    const add = vi.fn(async () => new Promise<void>(() => undefined));
    card(tools(add));
    await pickAddToApp();
    fireEvent.click(await screen.findByRole("button", { name: "Returns" }));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("list", { name: "Apps" })).toBeNull();
    });
    await pickAddToApp();
    const app = await screen.findByRole<HTMLButtonElement>("button", { name: "Returns" });
    expect(app.disabled).toBe(true);
    fireEvent.click(app);
    expect(add).toHaveBeenCalledOnce();
  });

  it("adds to a new app with the title typed", async () => {
    const add = vi.fn(added);
    card(tools(add));
    await pickAddToApp();
    const title = await screen.findByRole("textbox", { name: "New app's title" });
    expect(screen.getByRole("button", { name: "Create" }).hasAttribute("disabled")).toBe(true);
    fireEvent.change(title, { target: { value: " Channel review " } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(add).toHaveBeenCalledExactlyOnceWith({ title: "Channel review" }, answer);
  });

  it("says why adding failed, and stays open", async () => {
    card(tools(async () => Promise.reject(new Error("no"))));
    await pickAddToApp();
    fireEvent.click(await screen.findByRole("button", { name: "Weekly sales" }));
    expect((await screen.findByRole("alert")).textContent).not.toBe("");
    expect(screen.getByRole("button", { name: "Weekly sales" })).toBeTruthy();
  });

  it("is left out for a viewer, and for a verified answer", async () => {
    card(undefined);
    await openMenu();
    expect(screen.queryByRole("menuitem", { name: "Add to app…" })).toBeNull();
    cleanup();
    card(tools(), { ...answer, source: { app: "weekly-sales", title: "Weekly sales" } });
    await openMenu();
    expect(screen.queryByRole("menuitem", { name: "Add to app…" })).toBeNull();
  });
});

it("copies the answer's inputs, dataset, and component without its place", () => {
  expect(partsOf(answer)).toEqual({
    inputs: { channel: { type: "select", options: ["Online store"] } },
    dataset: { limit: 500, measures: [REVENUE], dimensions: [CHANNEL] },
    component: { type: "bar", title: "By channel", x: CHANNEL, y: [REVENUE] },
  });
});

it("stops waiting to highlight a component after the chat leaves", () => {
  vi.useFakeTimers();
  const owner = new AbortController();
  const scrolled = vi.spyOn(Element.prototype, "scrollIntoView").mockReturnValue();
  pointWhenDrawn("net_revenue", owner.signal);
  owner.abort();
  document.body.innerHTML =
    '<main><div data-app="returns"><div data-component="net_revenue"></div></div></main>';
  vi.advanceTimersByTime(100);
  expect(scrolled).not.toHaveBeenCalled();
});

it("highlights the new component once the draft has drawn it", () => {
  vi.useFakeTimers();
  const scrolled = vi.spyOn(Element.prototype, "scrollIntoView").mockReturnValue();
  pointWhenDrawn("net_revenue");
  vi.advanceTimersByTime(300);
  expect(scrolled).not.toHaveBeenCalled();
  document.body.innerHTML =
    '<main><div data-app="returns"><div data-component="net_revenue"></div></div></main>';
  vi.advanceTimersByTime(100);
  expect(scrolled).toHaveBeenCalledOnce();
  expect(document.querySelector("[data-component]")?.hasAttribute("data-pointed")).toBe(true);
});
