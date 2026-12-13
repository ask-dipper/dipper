// A workbook floats above the grid. Only that panel has a top edge to move.
import { act, fireEvent, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "bun:test";
import { stubGlobal } from "../../../../../scripts/test/stubs.ts";
import { useHeight } from "./height.ts";
import { apply, fakeChat, show } from "../../../test/client/chat/panel-fixtures.tsx";

const height = (): HTMLElement => screen.getByRole("separator", { name: "Chat height" });
const saved = (): string | null => window.localStorage.getItem("dipper.chat-height");
const current = (): number => Number(height().getAttribute("aria-valuenow"));
const toggle = (): boolean => fireEvent.click(screen.getByRole("button", { name: "Ask" }));

async function openBook(): Promise<void> {
  show(fakeChat(), {
    app: { id: "plan", title: "Plan" },
    inputs: {},
    apply,
    workbook: {
      selection: { sheetId: "plan", name: "Plan", range: "B2:D2", revision: 7 },
      refresh: () => undefined,
    },
  });
  await screen.findByRole("button", { name: "Ask" });
  toggle();
  await screen.findByText("Plan!B2:D2");
}

beforeEach(() => {
  window.localStorage.clear();
  stubGlobal("innerHeight", 1000);
  stubGlobal("innerWidth", 1400);
});

afterEach(() => {
  window.localStorage.clear();
});

it("grows upwards without changing the width and remembers the height only on release", async () => {
  await openBook();
  expect(height().getAttribute("aria-orientation")).toBe("horizontal");
  expect(current()).toBe(512);
  fireEvent.pointerDown(height(), { pointerId: 1, clientY: 400 });
  fireEvent.pointerMove(height(), { pointerId: 1, clientY: 288 });
  expect(current()).toBe(624);
  expect(saved()).toBeNull();
  fireEvent.pointerUp(height(), { pointerId: 1, clientY: 288 });
  expect(saved()).toBe("624");
  expect(screen.getByRole("separator", { name: "Chat width" }).getAttribute("aria-valuenow")).toBe(
    "400",
  );
  toggle();
  toggle();
  expect(current()).toBe(624);
  expect(screen.getByText("Plan!B2:D2")).toBeTruthy();
});

it("supports arrow keys, canceled drags and returning to automatic sizing", async () => {
  await openBook();
  fireEvent.keyDown(height(), { key: "ArrowUp" });
  expect(current()).toBe(536);
  fireEvent.pointerDown(height(), { pointerId: 1, clientY: 300 });
  fireEvent.pointerMove(height(), { pointerId: 1, clientY: 190 });
  expect(current()).toBe(646);
  expect(fireEvent.keyDown(height(), { key: "Escape" })).toBe(false);
  expect(current()).toBe(536);
  expect(saved()).toBe("536");
  fireEvent.keyDown(height(), { key: "ArrowDown" });
  expect(current()).toBe(512);
  fireEvent.doubleClick(height());
  expect(current()).toBe(512);
  expect(saved()).toBe("");
});

it("fits a smaller window without overwriting the chosen height and hides the edge in full screen", async () => {
  window.localStorage.setItem("dipper.chat-height", "720");
  await openBook();
  expect(current()).toBe(720);
  stubGlobal("innerHeight", 600);
  fireEvent(window, new Event("resize"));
  expect(current()).toBeLessThan(600);
  expect(saved()).toBe("720");
  stubGlobal("innerHeight", 1000);
  fireEvent(window, new Event("resize"));
  expect(current()).toBe(720);
  fireEvent.click(screen.getByRole("button", { name: "Expand chat" }));
  expect(screen.queryByRole("separator", { name: "Chat height" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Dock chat" }));
  expect(current()).toBe(720);
});

it("leaves ordinary docked chat alone", async () => {
  show(fakeChat());
  await screen.findByRole("button", { name: "Ask" });
  toggle();
  expect(screen.getByRole("separator", { name: "Chat width" })).toBeTruthy();
  expect(screen.queryByRole("separator", { name: "Chat height" })).toBeNull();
});

it("returns to automatic warehouse preview sizing after a reset", () => {
  const panel = { current: document.createElement("aside") };
  const { result, rerender } = renderHook(({ preview }) => useHeight(panel, true, preview), {
    initialProps: { preview: false },
  });
  const size = () => result.current.handle.size;
  expect(size()).toBe(512);
  rerender({ preview: true });
  expect(size()).toBe(656);
  act(() => {
    result.current.handle.choose(680);
  });
  rerender({ preview: false });
  expect(size()).toBe(680);
  act(() => {
    result.current.handle.reset();
  });
  expect(size()).toBe(512);
  rerender({ preview: true });
  expect(size()).toBe(656);
});

it("stops at the top of the window after moving and restores the height on pointer cancellation", async () => {
  await openBook();
  const node = screen.getByRole("complementary", { name: "Ask Dipper" });
  node.getBoundingClientRect = () => new DOMRect(400, 98, 400, 512);
  fireEvent.lostPointerCapture(screen.getByTitle("Drag to move Ask Dipper"));
  expect(height().getAttribute("aria-valuemax")).toBe("600");
  fireEvent.pointerDown(height(), { pointerId: 1, clientY: 98 });
  fireEvent.pointerMove(height(), { pointerId: 1, clientY: -20 });
  expect(current()).toBe(600);
  expect(node.style.getPropertyValue("--chat-height")).toBe("600px");
  fireEvent.pointerCancel(height(), { pointerId: 1 });
  expect(node.style.getPropertyValue("--chat-height")).toBe("512px");
  expect(saved()).toBeNull();
});
