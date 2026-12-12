// Copy conversation ID in the chat's Recent menu, for the people who would hand it to support.
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "bun:test";
import { spyOnGetter } from "../../../../../scripts/test/stubs.ts";
import type { Session } from "../api.ts";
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

/** Asks a question as the person, then opens the Recent menu on that conversation. */
async function openRecent(person: Partial<Session>): Promise<void> {
  const chat = fakeChat();
  await ask(chat, "Revenue?", undefined, { ...SAM, ...person });
  chat.open();
  fireEvent.pointerDown(screen.getByRole("button", { name: "Recent" }), { button: 0 });
  await screen.findByRole("menuitem", { name: "Remove from history…" });
}

const copyId = (): HTMLElement | null =>
  screen.queryByRole("menuitem", { name: "Copy conversation ID" });

describe("Copy conversation ID", () => {
  it.each<[string, Partial<Session>]>([
    ["a developer", { role: "developer" }],
    ["an admin", { admin: true }],
    ["the support account", { support: true }],
  ])("copies the open conversation's ID for %s", async (_who, person) => {
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    await openRecent(person);
    const item = copyId();
    expect(item).not.toBeNull();
    fireEvent.click(item ?? document.body);
    expect(await screen.findByText("Conversation ID copied")).toBeTruthy();
    expect(writeText).toHaveBeenCalledExactlyOnceWith("c1");
  });

  it.each<[string, Partial<Session>]>([
    ["a viewer", { role: "viewer" }],
    ["an editor", { role: "editor" }],
  ])("isn't offered to %s", async (_who, person) => {
    await openRecent(person);
    expect(copyId()).toBeNull();
  });

  it("says when the browser won't copy", async () => {
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
    await openRecent({ role: "developer" });
    fireEvent.click(copyId() ?? document.body);
    expect(await screen.findByText("Couldn’t copy the conversation ID.")).toBeTruthy();
  });
});
