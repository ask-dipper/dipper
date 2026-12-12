// The agent pointing at a component of the open app (concept/chat.md): a component tag in its
// answer scrolls the component into view and highlights it, as the answer arrives and on a click.
// The tag's words light up with it, and several tags take turns.
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "bun:test";
import { spyOnGetter } from "../../../../../scripts/test/stubs.ts";
import { typeIn } from "../../../test/client/chat/ask-box-fixtures.ts";
import { navigate } from "../navigation/router.tsx";
import { HOLD_MS, pointNow, stopPointing } from "./pointing.ts";
import { ask, fakeChat, TWO_CHARTS } from "../../../test/client/chat/panel-fixtures.tsx";
import { loadAskBox } from "./ask-box-lazy.tsx";

// The ask box draws at once when its editor has loaded, as it has after the first one shows.
beforeAll(loadAskBox);

const scrolled = vi.fn();

beforeEach(() => {
  spyOnGetter(window.navigator, "userAgent").mockReturnValue("Macintosh");
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function scroll(this: Element) {
    scrolled(this.getAttribute("data-component"));
  });
});

afterEach(() => {
  vi.useRealTimers();
  stopPointing();
  scrolled.mockReset();
});

const chart = (): Element | null => document.querySelector('main [data-component="by_week"]');

const pointed = (id: string): boolean =>
  document.querySelector(`main [data-component="${id}"]`)?.hasAttribute("data-pointed") ?? false;

/** Whether the tag's words in the answer are lit. */
const lit = (words: string): boolean =>
  screen.getByRole("button", { name: words }).hasAttribute("data-pointing");

const TWO =
  "[The weekly chart](component:by_week) dips, and [the channels](component:by_channel) differ.";

/** Lets the given time pass, with what the page draws for it. */
function pass(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

async function answering(): Promise<ReturnType<typeof fakeChat>> {
  const chat = fakeChat();
  await ask(chat, "Where did revenue dip?", TWO_CHARTS);
  chat.open();
  await waitFor(() => {
    expect(chat.sent).toHaveLength(1);
  });
  chat.play({ type: "run_start" });
  return chat;
}

describe("a component the agent refers to", () => {
  it("highlights the exact component when its ID contains a quote", () => {
    const id = 'sales"total';
    const page = document.body.appendChild(document.createElement("main"));
    page.dataset["app"] = "sales";
    const tile = page.appendChild(document.createElement("section"));
    tile.dataset["component"] = id;
    try {
      pointNow({ id });
      expect(scrolled).toHaveBeenCalledExactlyOnceWith(id);
      expect(tile.hasAttribute("data-pointed")).toBe(true);
    } finally {
      page.remove();
    }
  });

  it("is scrolled into view and highlighted once its tag has arrived", async () => {
    const chat = await answering();
    chat.play({ type: "text", delta: "Look at [the weekly chart](compo" });
    expect(scrolled).not.toHaveBeenCalled();
    chat.play({ type: "text", delta: "nent:by_week): it dips in week 3." });
    expect(scrolled).toHaveBeenCalledExactlyOnceWith("by_week");
    expect(chart()?.hasAttribute("data-pointed")).toBe(true);
    // More of the same answer doesn't scroll there again.
    chat.play({ type: "text", delta: " It recovers after." });
    expect(scrolled).toHaveBeenCalledOnce();
  });

  it("shows in the answer as its words, which point at it again on a click", async () => {
    const chat = await answering();
    chat.play({ type: "text", delta: "Look at [the weekly chart](component:by_week)." });
    scrolled.mockReset();
    fireEvent.click(await screen.findByRole("button", { name: "the weekly chart" }));
    expect(scrolled).toHaveBeenCalledExactlyOnceWith("by_week");
  });

  it("is left as plain words when the open app has no such component", async () => {
    const chat = await answering();
    chat.play({ type: "text", delta: "Look at [the funnel](component:funnel)." });
    expect(await screen.findByText(/Look at the funnel\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "the funnel" })).toBeNull();
    expect(scrolled).not.toHaveBeenCalled();
  });

  it("updates an existing answer and an open mention menu when the app changes", async () => {
    const chat = await answering();
    chat.play({
      type: "text",
      delta: "[weekly chart](component:by_week) and [returns chart](component:by_reason)",
    });
    await screen.findByRole("button", { name: "weekly chart" });
    typeIn(screen.getByRole("textbox"), "Ask @");
    expect(screen.getByRole("option", { name: /Revenue by week/ })).toBeDefined();
    act(() => {
      navigate("/apps/returns");
    });
    await screen.findByRole("button", { name: "returns chart" });
    expect(screen.queryByRole("button", { name: "weekly chart" })).toBeNull();
    expect(screen.getByRole("option", { name: /Returns by reason/ })).toBeDefined();
    expect(screen.queryByRole("option", { name: /Revenue by week/ })).toBeNull();
  });

  it("lights up its words in the answer for as long as it is highlighted", async () => {
    const chat = await answering();
    vi.useFakeTimers();
    chat.play({ type: "text", delta: "Look at [the weekly chart](component:by_week)." });
    expect(lit("the weekly chart")).toBe(true);
    pass(HOLD_MS - 1);
    expect(lit("the weekly chart")).toBe(true);
    expect(pointed("by_week")).toBe(true);
    pass(1);
    expect(lit("the weekly chart")).toBe(false);
    expect(pointed("by_week")).toBe(false);
  });
});

describe("several components the agent refers to", () => {
  it("take turns, each held with its words, in the order they were written", async () => {
    const chat = await answering();
    vi.useFakeTimers();
    chat.play({ type: "text", delta: TWO });
    expect(scrolled.mock.calls).toEqual([["by_week"]]);
    expect([pointed("by_week"), pointed("by_channel")]).toEqual([true, false]);
    expect([lit("The weekly chart"), lit("the channels")]).toEqual([true, false]);
    pass(HOLD_MS);
    expect(scrolled.mock.calls).toEqual([["by_week"], ["by_channel"]]);
    expect([pointed("by_week"), pointed("by_channel")]).toEqual([false, true]);
    expect([lit("The weekly chart"), lit("the channels")]).toEqual([false, true]);
    pass(HOLD_MS);
    expect([pointed("by_week"), pointed("by_channel")]).toEqual([false, false]);
    expect([lit("The weekly chart"), lit("the channels")]).toEqual([false, false]);
  });

  it("aren't cut short by the next one arriving", async () => {
    const chat = await answering();
    vi.useFakeTimers();
    chat.play({ type: "text", delta: "[The weekly chart](component:by_week) dips." });
    pass(1_000);
    chat.play({ type: "text", delta: " [The channels](component:by_channel) differ." });
    expect([pointed("by_week"), pointed("by_channel")]).toEqual([true, false]);
    pass(HOLD_MS - 1_000);
    expect([pointed("by_week"), pointed("by_channel")]).toEqual([false, true]);
  });

  it("give way to the one the person clicks", async () => {
    const chat = await answering();
    vi.useFakeTimers();
    chat.play({ type: "text", delta: `${TWO} Again, [the weeks](component:by_week).` });
    fireEvent.click(screen.getByRole("button", { name: "the channels" }));
    expect([pointed("by_week"), pointed("by_channel")]).toEqual([false, true]);
    expect([lit("The weekly chart"), lit("the channels")]).toEqual([false, true]);
    // The ones that waited their turn are dropped.
    pass(HOLD_MS);
    expect([pointed("by_week"), pointed("by_channel")]).toEqual([false, false]);
    expect(lit("the weeks")).toBe(false);
  });

  it("stop when the agent starts another reply", async () => {
    const chat = await answering();
    vi.useFakeTimers();
    chat.play({ type: "text", delta: TWO });
    chat.play({ type: "run_start" });
    expect([pointed("by_week"), pointed("by_channel")]).toEqual([false, false]);
    pass(HOLD_MS);
    expect(scrolled.mock.calls).toEqual([["by_week"]]);
  });

  it("light only their own words when an earlier answer of the reply has a tag too", async () => {
    const chat = await answering();
    vi.useFakeTimers();
    chat.play({ type: "text", delta: "First, [the weeks](component:by_week)." });
    chat.play({ type: "tool_start", callId: "a", tool: "query.run" });
    chat.play({ type: "tool_end", callId: "a", tool: "query.run", ok: true });
    chat.play({ type: "text", delta: "Then [the channels](component:by_channel)." });
    pass(HOLD_MS);
    expect([lit("the weeks"), lit("the channels")]).toEqual([false, true]);
  });
});
