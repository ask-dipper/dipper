// The popup and full-page view share one conversation.
import { act, fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "bun:test";
import { eventually } from "../../../../../scripts/test/eventually.ts";
import { spyOnGetter, stubGlobal, restoreStubs } from "../../../../../scripts/test/stubs.ts";
import { reduceMotion } from "../../../test/client/components/reduced-motion.ts";
import { navigate } from "../navigation/location.tsx";
import { ask, fakeChat, show } from "../../../test/client/chat/panel-fixtures.tsx";

beforeEach(() => {
  spyOnGetter(window.navigator, "userAgent").mockReturnValue("Macintosh");
});

function panel(): HTMLElement {
  const found = document.querySelector<HTMLElement>('aside[aria-label="Ask Dipper"]');
  if (found === null) {
    throw new Error("The panel isn't on the page.");
  }
  return found;
}

const press = (name: string): void => {
  fireEvent.click(screen.getByRole("button", { name }));
};

async function openPopup(): Promise<void> {
  show(fakeChat());
  await screen.findByRole("button", { name: "Ask" });
  fireEvent.keyDown(window, { key: "j", metaKey: true });
}

const fillsPage = (): boolean =>
  within(panel()).queryByRole("separator", { name: "Chat width" }) === null;

describe("the chat panel's expand", () => {
  it("restores the same popup after expanding without clipping it to the old screen edge", async () => {
    await openPopup();
    const popup = panel();
    popup.style.setProperty("--chat-right", "380px");
    press("Expand chat");
    expect(fillsPage()).toBe(true);
    expect(panel().style.clipPath).toBe("");
    press("Restore chat popup");
    expect(fillsPage()).toBe(false);
    expect(panel()).toBe(popup);
    expect(panel().style.getPropertyValue("--chat-right")).toBe("380px");
    expect(panel().style.clipPath).toBe("");
  });

  it("holds the page still when expanded and restores the popup immediately with reduced motion", async () => {
    reduceMotion();
    await openPopup();
    const still = (): boolean => document.documentElement.hasAttribute("data-chat-page");
    expect(still()).toBe(false);
    press("Expand chat");
    expect(fillsPage()).toBe(true);
    expect(still()).toBe(true);
    expect(panel().style.clipPath).toBe("");
    press("Restore chat popup");
    expect(fillsPage()).toBe(false);
    expect(still()).toBe(false);
  });

  it("is unreachable while closing from a full page", async () => {
    await openPopup();
    press("Expand chat");
    expect(fillsPage()).toBe(true);
    fireEvent.keyDown(window, { key: "j", metaKey: true });
    expect(panel().closest("[inert]")).not.toBeNull();
    await eventually(() => {
      expect(document.querySelector('aside[aria-label="Ask Dipper"]')).toBeNull();
    });
  });

  it("restores the popup when the agent opens a page, such as a new app's draft, so the page is in view", async () => {
    reduceMotion();
    const chat = fakeChat();
    await ask(chat, "Make an app about returns");
    chat.open();
    press("Expand chat");
    expect(fillsPage()).toBe(true);
    chat.play({ type: "open", title: "Returns", path: "/apps/returns", app: "returns" });
    expect(fillsPage()).toBe(false);
    expect(window.location.pathname).toBe("/apps/returns");
  });

  it("restores the popup when the person goes to another page, so the page is in view", async () => {
    reduceMotion();
    await openPopup();
    press("Expand chat");
    expect(fillsPage()).toBe(true);
    act(() => {
      navigate("/data");
    });
    expect(fillsPage()).toBe(false);
  });

  it("stays a full page when only the query or the hash changes", async () => {
    reduceMotion();
    await openPopup();
    press("Expand chat");
    act(() => {
      navigate(`${window.location.pathname}?tab=two#here`);
    });
    expect(fillsPage()).toBe(true);
  });

  it("uses the whole page at 639 pixels and floats as soon as the window reaches 640", async () => {
    stubGlobal("innerWidth", 639);
    try {
      show(fakeChat());
      await screen.findByRole("button", { name: "Ask" });
      fireEvent.keyDown(window, { key: "j", metaKey: true });
      expect(fillsPage()).toBe(true);
      expect(panel().style.width).toBe("");
      expect(panel().style.clipPath).toBe("");
      expect(screen.queryByRole("button", { name: "Restore chat popup" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Expand chat" })).toBeNull();
      expect(screen.getByRole("button", { name: "Close chat" })).toBeTruthy();

      // Widened, it floats, and can expand again.
      stubGlobal("innerWidth", 640);
      act(() => {
        window.dispatchEvent(new Event("resize"));
      });
      expect(fillsPage()).toBe(false);
      expect(screen.getByRole("button", { name: "Expand chat" })).toBeTruthy();
    } finally {
      restoreStubs();
    }
  });
});
