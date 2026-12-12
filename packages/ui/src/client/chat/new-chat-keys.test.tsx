// ⌘⇧J (Ctrl Shift J off a Mac) starts a new conversation from any page, opening the panel if it
// is closed, with the keyboard in the ask box.
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it } from "bun:test";
import { spyOnGetter } from "../../../../../scripts/test/stubs.ts";
import { apply, ask, fakeChat } from "../../../test/client/chat/panel-fixtures.tsx";
import { loadAskBox } from "./ask-box-lazy.tsx";

// The ask box draws at once when its editor has loaded, as it has after the first one shows.
beforeAll(loadAskBox);

beforeEach(() => {
  spyOnGetter(window.navigator, "userAgent").mockReturnValue("Macintosh");
});

afterEach(() => {
  apply.mockReset();
});

const QUESTION = "What was net revenue last week?";

const newChat = (): void => {
  fireEvent.keyDown(window, { key: "J", metaKey: true, shiftKey: true });
};

/** Waits for an empty conversation with the keyboard in its ask box. */
async function readyForNew(): Promise<void> {
  await waitFor(() => {
    expect(screen.queryByText(QUESTION)).toBeNull();
  });
  const box = screen.getByRole("textbox", { name: "Ask a question…" });
  await waitFor(() => {
    expect(document.activeElement).toBe(box);
  });
}

it("opens the closed panel on a new conversation", async () => {
  const chat = fakeChat();
  await ask(chat, QUESTION);
  fireEvent.keyDown(window, { key: "j", metaKey: true });
  await waitFor(() => {
    expect(screen.queryByRole("textbox")).toBeNull();
  });
  newChat();
  await readyForNew();
  expect(screen.getByRole("button", { name: "Ask" }).getAttribute("aria-pressed")).toBe("true");
  expect(chat.api.remove).not.toHaveBeenCalled();
});

it("starts a new conversation in the open panel, from the page, and leaves it open", async () => {
  const chat = fakeChat();
  await ask(chat, QUESTION);
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
  expect(document.activeElement).not.toBe(screen.getByRole("textbox"));
  newChat();
  await readyForNew();
  newChat();
  expect(screen.getByRole("textbox", { name: "Ask a question…" })).toBeTruthy();
});
