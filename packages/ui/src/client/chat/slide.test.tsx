// The chat panel slides in from the right and back out (slide.tsx), in the shell.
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

/** The strip of the page the panel slides in. */
function strip(): HTMLElement {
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
  expect(strip().style.width).toBe("0px");
  await eventually(() => {
    expect(strip().style.width).toBe("auto");
  });
}

describe("the chat panel's slide", () => {
  it("slides in and becomes unreachable as soon as it starts to slide out", async () => {
    await openChat();
    expect(screen.getByRole("complementary", { name: "Ask Dipper" })).toBeTruthy();
    toggle();
    expect(strip().inert).toBe(true);
    expect(screen.queryByRole("complementary", { name: "Ask Dipper" })).toBeNull();
    await eventually(() => {
      expect(panel()).toBeNull();
    });
  });

  it("keeps the unsent question when reopened mid-slide", async () => {
    await openChat();
    const box = () => screen.getByRole("textbox", { name: "Ask a question…" });
    typeIn(box(), "And last week?");
    toggle();
    toggle();
    expect(strip().inert).toBe(false);
    expect(box().textContent).toBe("And last week?");
  });
});
