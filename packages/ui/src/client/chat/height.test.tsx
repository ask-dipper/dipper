// Chat floats over the page, including spreadsheets.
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
  expect(current()).toBe(660);
  fireEvent.pointerDown(height(), { pointerId: 1, clientY: 400 });
  fireEvent.pointerMove(height(), { pointerId: 1, clientY: 288 });
  expect(current()).toBe(772);
  expect(saved()).toBeNull();
  fireEvent.pointerUp(height(), { pointerId: 1, clientY: 288 });
  expect(saved()).toBe("772");
  expect(screen.getByRole("separator", { name: "Chat width" }).getAttribute("aria-valuenow")).toBe(
    "520",
  );
  toggle();
  toggle();
  expect(current()).toBe(772);
  expect(screen.getByText("Plan!B2:D2")).toBeTruthy();
});

it("supports arrow keys, canceled drags and returning to automatic sizing", async () => {
  await openBook();
  fireEvent.keyDown(height(), { key: "ArrowUp" });
  expect(current()).toBe(684);
  fireEvent.pointerDown(height(), { pointerId: 1, clientY: 300 });
  fireEvent.pointerMove(height(), { pointerId: 1, clientY: 190 });
  expect(current()).toBe(794);
  expect(fireEvent.keyDown(height(), { key: "Escape" })).toBe(false);
  expect(current()).toBe(684);
  expect(saved()).toBe("684");
  fireEvent.keyDown(height(), { key: "ArrowDown" });
  expect(current()).toBe(660);
  fireEvent.doubleClick(height());
  expect(current()).toBe(660);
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
  fireEvent.click(screen.getByRole("button", { name: "Restore chat popup" }));
  expect(current()).toBe(720);
});

it("opens over the page with move and resize controls outside spreadsheets too", async () => {
  show(fakeChat());
  await screen.findByRole("button", { name: "Ask" });
  toggle();
  expect(screen.getByRole("separator", { name: "Chat width" })).toBeTruthy();
  const panel = screen.getByRole("complementary", { name: "Ask Dipper" });
  expect(panel.classList.contains("fixed")).toBe(true);
  const grip = screen.getByRole("button", { name: "Move chat to the other side" });
  panel.getBoundingClientRect = () => new DOMRect(924, 100, 460, 660);
  fireEvent.click(grip);
  expect(panel.style.getPropertyValue("--chat-right")).toBe("924px");
  panel.getBoundingClientRect = () => new DOMRect(16, 100, 460, 660);
  fireEvent.click(grip);
  expect(panel.style.getPropertyValue("--chat-right")).toBe("16px");
  expect(current()).toBe(660);
});

it("returns to automatic warehouse preview sizing after a reset", () => {
  const panel = { current: document.createElement("aside") };
  const { result, rerender } = renderHook(({ preview }) => useHeight(panel, true, preview), {
    initialProps: { preview: false },
  });
  const size = () => result.current.handle.size;
  expect(size()).toBe(660);
  rerender({ preview: true });
  expect(size()).toBe(740);
  act(() => {
    result.current.handle.choose(680);
  });
  rerender({ preview: false });
  expect(size()).toBe(680);
  act(() => {
    result.current.handle.reset();
  });
  expect(size()).toBe(660);
  rerender({ preview: true });
  expect(size()).toBe(740);
});

it("stops at the top of the window after moving and restores the height on pointer cancellation", async () => {
  await openBook();
  const node = screen.getByRole("complementary", { name: "Ask Dipper" });
  node.getBoundingClientRect = () => new DOMRect(400, 98, 520, 660);
  fireEvent.lostPointerCapture(screen.getByTitle("Drag to move Ask Dipper"));
  expect(height().getAttribute("aria-valuemax")).toBe("748");
  fireEvent.pointerDown(height(), { pointerId: 1, clientY: 98 });
  fireEvent.pointerMove(height(), { pointerId: 1, clientY: -20 });
  expect(current()).toBe(748);
  expect(node.style.getPropertyValue("--chat-height")).toBe("748px");
  fireEvent.pointerCancel(height(), { pointerId: 1 });
  expect(node.style.getPropertyValue("--chat-height")).toBe("660px");
  expect(saved()).toBeNull();
});

it("keeps the selected cells inside the composer but out of the editable text", async () => {
  await openBook();
  const editor = await screen.findByRole("textbox", { name: "Ask a question…" });
  const chip = screen.getByRole("group", { name: "Selected cells" });
  expect(chip.textContent).toContain("Plan!B2:D2");
  expect(editor.closest(".shadow-card")?.contains(chip)).toBe(true);
  expect(editor.contains(chip)).toBe(false);
  expect(window.localStorage.getItem("dipper.chat-width")).toBeNull();
});

it("keeps the chosen dimensions and resets to the workbook defaults", async () => {
  window.localStorage.setItem("dipper.chat-width", "435");
  window.localStorage.setItem("dipper.chat-height", "540");
  await openBook();
  const width = screen.getByRole("separator", { name: "Chat width" });
  expect(width.getAttribute("aria-valuenow")).toBe("435");
  expect(current()).toBe(540);
  fireEvent.doubleClick(width);
  fireEvent.doubleClick(height());
  expect(width.getAttribute("aria-valuenow")).toBe("520");
  expect(current()).toBe(660);
});
