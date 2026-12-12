// /new in the chat panel opens a new conversation and keeps the one before it.
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it } from "bun:test";
import { spyOnGetter } from "../../../../../scripts/test/stubs.ts";
import { typeIn } from "../../../test/client/chat/ask-box-fixtures.ts";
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

it("starts a new conversation on /new, and sends nothing to the one open", async () => {
  const chat = fakeChat();
  await ask(chat, "What was net revenue last week?");
  chat.open();
  await waitFor(() => {
    expect(chat.sent).toHaveLength(1);
  });
  const box = screen.getByRole("textbox");
  typeIn(box, "/new");
  fireEvent.keyDown(box, { key: "Enter" });
  await waitFor(() => {
    expect(screen.queryByText("What was net revenue last week?")).toBeNull();
  });
  expect(screen.getByRole("textbox", { name: "Ask a question…" })).toBeTruthy();
  expect(chat.sent).toHaveLength(1);
  expect(chat.api.remove).not.toHaveBeenCalled();
  // The next message opens a conversation of its own.
  typeIn(screen.getByRole("textbox"), "And returns?");
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
  await waitFor(() => {
    expect(chat.api.create).toHaveBeenCalledTimes(2);
  });
});
