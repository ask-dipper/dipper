// @vitest-environment happy-dom
// The chat panel grows to a full page from where it is docked, and docks the same way (expand.ts).
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { reduceMotion } from "../../../test/client/components/reduced-motion.ts";
import { navigate } from "../navigation/location.tsx";
import { askPanel } from "./panel-size.ts";
import { ask, fakeChat, show } from "../../../test/client/chat/panel-fixtures.tsx";

beforeEach(() => {
  vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue("Macintosh");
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

const fillsPage = (): boolean => panel().className.includes("fixed");

describe("the chat panel's expand", () => {
  it("fills the page from where it was docked, uncovered from its docked edge leftward", async () => {
    await docked();
    press("Expand chat");
    expect(fillsPage()).toBe(true);
    expect(panel().style.clipPath).toBe("inset(0px 0px 0px 700px)");
    await waitFor(() => {
      expect(panel().style.clipPath).toBe(WHOLE);
    });
  });

  it("docks the same way: it stays a full page while it is covered again, then docks", async () => {
    await docked();
    press("Expand chat");
    await waitFor(() => {
      expect(panel().style.clipPath).toBe(WHOLE);
    });
    press("Dock chat");
    expect(fillsPage()).toBe(true);
    await waitFor(() => {
      expect(fillsPage()).toBe(false);
    });
    expect(panel().style.clipPath).toBe("");
  });

  it("holds the page under it still while it fills the page, and lets it scroll once docked", async () => {
    reduceMotion();
    await docked();
    const still = (): boolean => document.documentElement.hasAttribute("data-chat-page");
    expect(still()).toBe(false);
    press("Expand chat");
    expect(still()).toBe(true);
    press("Dock chat");
    expect(still()).toBe(false);
  });

  it("fills the page and docks at once with reduced motion on", async () => {
    reduceMotion();
    await docked();
    press("Expand chat");
    expect(fillsPage()).toBe(true);
    expect(panel().style.clipPath).toBe("");
    press("Dock chat");
    expect(fillsPage()).toBe(false);
  });

  it("leaves to the right when closed as a full page, out of reach while it goes", async () => {
    await docked();
    press("Expand chat");
    await waitFor(() => {
      expect(panel().style.clipPath).toBe(WHOLE);
    });
    fireEvent.keyDown(window, { key: "j", metaKey: true });
    expect(panel()).not.toBeNull();
    expect(panel().closest("[inert]")).not.toBeNull();
    await waitFor(() => {
      expect(document.querySelector('aside[aria-label="Ask Dipper"]')).toBeNull();
    });
  });
  it("opens as a full page when one was asked for before it opened, as New app does", async () => {
    reduceMotion();
    show(fakeChat());
    await screen.findByRole("button", { name: "Ask" });
    act(() => {
      askPanel("full");
    });
    fireEvent.keyDown(window, { key: "j", metaKey: true });
    expect(fillsPage()).toBe(true);
    press("Dock chat");
    expect(fillsPage()).toBe(false);
  });

  it("fills the page when asked while it is docked", async () => {
    reduceMotion();
    await docked();
    act(() => {
      askPanel("full");
    });
    expect(fillsPage()).toBe(true);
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

  it("is a full page in a window too narrow to dock in, with no way to dock", async () => {
    vi.stubGlobal("innerWidth", 500);
    try {
      show(fakeChat());
      await screen.findByRole("button", { name: "Ask" });
      fireEvent.keyDown(window, { key: "j", metaKey: true });
      expect(fillsPage()).toBe(true);
      expect(panel().style.width).toBe("");
      expect(panel().style.clipPath).toBe("");
      expect(screen.queryByRole("button", { name: "Dock chat" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Expand chat" })).toBeNull();
      expect(screen.queryByRole("separator", { name: "Chat width" })).toBeNull();
      expect(screen.getByRole("button", { name: "Close chat" })).toBeTruthy();

      // Widened, it docks, and can expand again.
      vi.stubGlobal("innerWidth", 1280);
      act(() => {
        window.dispatchEvent(new Event("resize"));
      });
      expect(fillsPage()).toBe(false);
      expect(screen.getByRole("button", { name: "Expand chat" })).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
