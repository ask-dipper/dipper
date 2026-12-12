// The Recent conversations menu in the chat header keeps a bounded height with a scrollable list
// so the bottom actions stay visible when there are many conversations.
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "bun:test";
import { spyOnGetter } from "../../../../../scripts/test/stubs.ts";
import { apply, ask, fakeChat, SAM } from "../../../test/client/chat/panel-fixtures.tsx";
import { loadAskBox } from "./ask-box-lazy.tsx";

// The ask box draws at once when its editor has loaded, as it has after the first one shows.
beforeAll(loadAskBox);

beforeEach(() => {
  spyOnGetter(window.navigator, "userAgent").mockReturnValue("Macintosh");
});

afterEach(() => {
  apply.mockReset();
  vi.restoreAllMocks();
});

describe("Recent conversations menu", () => {
  it("caps the menu height, scrolls the conversation list inside it, and keeps bottom actions outside the scroll area", async () => {
    const many = Array.from({ length: 25 }, (_, index) => ({
      id: `c${String(index + 1)}`,
      title: `Conversation ${String(index + 1)}`,
      createdAt: "2026-12-06T18:00:00Z",
      updatedAt: "2026-12-06T18:00:00Z",
      unread: false,
    }));
    const chat = fakeChat(true, {
      list: async () => Promise.resolve(many),
    });
    await ask(chat, "Revenue?", undefined, { ...SAM, role: "developer" });
    chat.open();

    fireEvent.pointerDown(screen.getByRole("button", { name: "Recent" }), { button: 0 });
    const menu = await screen.findByRole("menu");
    const list = screen.getByRole("group", { name: "Your conversations" });
    const removeItem = screen.getByRole("menuitem", { name: "Remove from history…" });
    const copyIdItem = screen.getByRole("menuitem", { name: "Copy conversation ID" });

    expect(menu.className).toContain("flex-col");
    expect(menu.className).toContain("overflow-hidden");
    expect(menu.className).toContain(
      "max-h-[min(24rem,var(--radix-dropdown-menu-content-available-height))]",
    );
    expect(menu.className).not.toContain("overflow-y-auto");
    expect(menu.className).not.toContain("max-h-(--radix-dropdown-menu-content-available-height)");

    expect(list.className).toContain("min-h-0");
    expect(list.className).toContain("flex-1");
    expect(list.className).toContain("overflow-y-auto");
    expect(list.contains(screen.getByRole("menuitem", { name: "Conversation 25" }))).toBe(true);

    expect(list.contains(removeItem)).toBe(false);
    expect(list.contains(copyIdItem)).toBe(false);
    expect(menu.contains(removeItem)).toBe(true);
    expect(menu.contains(copyIdItem)).toBe(true);
  });
});
