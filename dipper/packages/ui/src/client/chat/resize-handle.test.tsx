import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import { sampleChatController } from "../../../test/client/chat/sample-chat.ts";
import { ChatPanel } from "./panel.tsx";

function setup() {
  render(<ChatPanel api={fakeChatApi()} chat={sampleChatController()} onClose={() => undefined} />);
  return screen.getByRole("separator", { name: "Chat width" });
}

it("offers only width resizing and keeps the move grip", () => {
  const handle = setup();
  expect(screen.queryByRole("separator", { name: "Chat height" })).toBeNull();
  expect(screen.queryByTitle(/resize width and height/)).toBeNull();
  expect(screen.getByRole("button", { name: "Move chat to the other side" })).toBeTruthy();
  fireEvent.keyDown(handle, { key: "ArrowLeft" });
  expect(handle.getAttribute("aria-valuenow")).toBe("484");
  fireEvent.doubleClick(handle);
  expect(handle.getAttribute("aria-valuenow")).toBe("460");
});

it("commits a drag at the width limit and leaves it unchanged on a click", () => {
  const handle = setup();
  fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 500 });
  fireEvent.pointerMove(handle, { pointerId: 1, clientX: 900 });
  fireEvent.pointerUp(handle, { pointerId: 1 });
  fireEvent.pointerDown(handle, { pointerId: 2, button: 0, clientX: 900 });
  fireEvent.pointerUp(handle, { pointerId: 2 });
  expect(handle.getAttribute("aria-valuenow")).toBe("320");
  fireEvent.doubleClick(handle);
});

it("previews width during a drag and reverts on Escape", () => {
  const handle = setup();
  fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 500 });
  fireEvent.pointerMove(handle, { pointerId: 1, clientX: 440 });
  expect(handle.getAttribute("aria-valuenow")).toBe("520");
  fireEvent.keyDown(handle, { key: "Escape" });
  fireEvent.pointerUp(handle, { pointerId: 1 });
  expect(handle.getAttribute("aria-valuenow")).toBe("460");
});

it("leaves Alt with an arrow to the browser, which goes back with it", () => {
  const handle = setup();
  expect(fireEvent.keyDown(handle, { key: "ArrowLeft", altKey: true })).toBe(true);
  expect(handle.getAttribute("aria-valuenow")).toBe("460");
});
