import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "bun:test";
import { eventually } from "../../../../../scripts/test/eventually.ts";
import { spyOnGetter } from "../../../../../scripts/test/stubs.ts";
import { typeIn } from "../../../test/client/chat/ask-box-fixtures.ts";
import { fakeChat, show } from "../../../test/client/chat/panel-fixtures.tsx";

beforeEach(() => {
  spyOnGetter(window.navigator, "userAgent").mockReturnValue("Macintosh");
});

const toggle = (): void => {
  fireEvent.keyDown(window, { key: "j", metaKey: true });
};

/** The panel, whether or not a reader can reach it. */
const panel = (): HTMLElement | null => document.querySelector('aside[aria-label="Ask Dipper"]');

/** The popup’s animation wrapper. */
function wrapper(): HTMLElement {
  const parent = panel()?.parentElement;
  if (parent === null || parent === undefined) {
    throw new Error("The panel isn't on the page.");
  }
  return parent;
}

async function openChat(): Promise<void> {
  show(fakeChat());
  await screen.findByRole("button", { name: "Ask" });
  toggle();
  expect(wrapper().style.getPropertyValue("--chat-opacity")).toBe("0");
  await eventually(() => {
    expect(wrapper().style.getPropertyValue("--chat-opacity")).toBe("1");
  });
}

describe("the chat popup", () => {
  it("becomes unreachable as soon as it starts to fade out", async () => {
    await openChat();
    expect(screen.getByRole("complementary", { name: "Ask Dipper" })).toBeTruthy();
    toggle();
    expect(wrapper().inert).toBe(true);
    expect(screen.queryByRole("complementary", { name: "Ask Dipper" })).toBeNull();
    await eventually(() => {
      expect(panel()).toBeNull();
    });
  });

  it("keeps the unsent question when reopened while closing", async () => {
    await openChat();
    const box = () => screen.getByRole("textbox", { name: "Ask a question…" });
    typeIn(box(), "And last week?");
    toggle();
    toggle();
    expect(wrapper().inert).toBe(false);
    expect(box().textContent).toBe("And last week?");
  });
});
