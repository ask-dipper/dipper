// The chat panel grows to a full page from where it is docked, and docks the same way (expand.ts).
import { act, fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "bun:test";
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

/** Opens the panel, docked with its left edge 700 pixels from the page's. */
async function docked(): Promise<void> {
  show(fakeChat());
  await screen.findByRole("button", { name: "Ask" });
  fireEvent.keyDown(window, { key: "j", metaKey: true });
  vi.spyOn(panel(), "getBoundingClientRect").mockReturnValue(new DOMRect(700, 56, 400, 600));
}

/** The panel with none of it covered. */
const WHOLE = "inset(0px 0px 0px 0px)";

const fillsPage = (): boolean =>
  within(panel()).queryByRole("separator", { name: "Chat width" }) === null;

describe("the chat panel's expand", () => {
  it("expands from the docked edge and stays full page until it docks again", async () => {
    await docked();
    press("Expand chat");
    expect(fillsPage()).toBe(true);
    expect(panel().style.clipPath).toBe("inset(0px 0px 0px 700px)");
    await eventually(() => {
      expect(panel().style.clipPath).toBe(WHOLE);
    });
    press("Dock chat");
    expect(fillsPage()).toBe(true);
    await within(panel()).findByRole("separator", { name: "Chat width" });
    expect(panel().style.clipPath).toBe("");
  });

  it("holds the page still when expanded and docks immediately with reduced motion", async () => {
    reduceMotion();
    await docked();
    const still = (): boolean => document.documentElement.hasAttribute("data-chat-page");
    expect(still()).toBe(false);
    press("Expand chat");
    expect(fillsPage()).toBe(true);
    expect(still()).toBe(true);
    expect(panel().style.clipPath).toBe("");
    press("Dock chat");
    expect(fillsPage()).toBe(false);
    expect(still()).toBe(false);
  });

  it("leaves to the right when closed as a full page, out of reach while it goes", async () => {
    await docked();
    press("Expand chat");
    await eventually(() => {
      expect(panel().style.clipPath).toBe(WHOLE);
    });
    fireEvent.keyDown(window, { key: "j", metaKey: true });
    expect(panel().closest("[inert]")).not.toBeNull();
    await eventually(() => {
      expect(document.querySelector('aside[aria-label="Ask Dipper"]')).toBeNull();
    });
  });

  it("docks when the agent opens a page, such as a new app's draft, so the page is in view", async () => {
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

  it("docks when the person goes to another page, so the page is in view", async () => {
    reduceMotion();
    await docked();
    press("Expand chat");
    expect(fillsPage()).toBe(true);
    act(() => {
      navigate("/data");
    });
    expect(fillsPage()).toBe(false);
  });

  it("stays a full page when only the query or the hash changes", async () => {
    reduceMotion();
    await docked();
    press("Expand chat");
    act(() => {
      navigate(`${window.location.pathname}?tab=two#here`);
    });
    expect(fillsPage()).toBe(true);
  });

  it("uses the whole page at 639 pixels and docks as soon as the window reaches 640", async () => {
    stubGlobal("innerWidth", 639);
    try {
      show(fakeChat());
      await screen.findByRole("button", { name: "Ask" });
      fireEvent.keyDown(window, { key: "j", metaKey: true });
      expect(fillsPage()).toBe(true);
      expect(panel().style.width).toBe("");
      expect(panel().style.clipPath).toBe("");
      expect(screen.queryByRole("button", { name: "Dock chat" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Expand chat" })).toBeNull();
      expect(screen.getByRole("button", { name: "Close chat" })).toBeTruthy();

      // Widened, it docks, and can expand again.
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
