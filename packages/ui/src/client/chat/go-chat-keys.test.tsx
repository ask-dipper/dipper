// G then J opens the chat, G then J then N starts a new conversation in it, G then J then E
// expands it to a full page or docks it, G then J then C closes it, and G then R reopens the person's last conversation.
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it } from "bun:test";
import { spyOnGetter, mocked } from "../../../../../scripts/test/stubs.ts";
import { reduceMotion } from "../../../test/client/components/reduced-motion.ts";
import { DETAIL } from "../../../test/client/chat/fake-chat-api.ts";
import { apply, ask, fakeChat, show } from "../../../test/client/chat/panel-fixtures.tsx";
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

const press = (...keys: string[]) => {
  for (const key of keys) {
    fireEvent.keyDown(document.body, { key });
  }
};

async function closed(): Promise<void> {
  fireEvent.keyDown(window, { key: "j", metaKey: true });
  await waitFor(() => {
    expect(screen.queryByRole("textbox")).toBeNull();
  });
}

it("G then J opens the chat on the conversation it had", async () => {
  const chat = fakeChat();
  await ask(chat, QUESTION);
  await closed();
  press("g", "j");
  await waitFor(() => {
    expect(screen.getByRole("textbox")).toBeTruthy();
  });
  expect(screen.getByText(QUESTION)).toBeTruthy();
});

it("does not intercept N or E typed in the ask box after the chat opens", async () => {
  const chat = fakeChat();
  await ask(chat, QUESTION);
  await closed();
  press("g", "j");
  const box = await screen.findByRole("textbox");
  box.focus();
  expect(fireEvent.keyDown(box, { key: "n" })).toBe(true);
  expect(fireEvent.keyDown(box, { key: "e" })).toBe(true);
  expect(screen.getByText(QUESTION)).toBeTruthy();
  expect(fillsPage()).toBe(false);
});

it("G then J then N still starts a new conversation outside the ask box", async () => {
  const chat = fakeChat();
  await ask(chat, QUESTION);
  await closed();
  press("g", "j");
  await screen.findByRole("textbox");
  press("n");
  await waitFor(() => {
    expect(screen.queryByText(QUESTION)).toBeNull();
  });
  expect(screen.getByRole("textbox").textContent).toBe("");
});

const fillsPage = (): boolean =>
  screen.getByRole("complementary", { name: "Ask Dipper" }).className.includes("fixed");

it("G then J then E expands the closed chat to a full page, and docks it the next time", async () => {
  reduceMotion();
  const chat = fakeChat();
  await ask(chat, QUESTION);
  await closed();
  press("g", "j");
  await screen.findByRole("textbox");
  press("e");
  await waitFor(() => {
    expect(fillsPage()).toBe(true);
  });
  expect(screen.getByText(QUESTION)).toBeTruthy();
  press("g", "j", "e");
  await waitFor(() => {
    expect(fillsPage()).toBe(false);
  });
  expect(screen.getByRole("textbox").textContent).toBe("");
});

it("G then J then C closes the open chat", async () => {
  const chat = fakeChat();
  await ask(chat, QUESTION);
  press("g", "j", "c");
  await waitFor(() => {
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

it("G then R reopens the last conversation", async () => {
  const chat = fakeChat();
  const earlier = { ...DETAIL, id: "c9", title: "Returns by channel" };
  mocked(chat.api.list).mockResolvedValue([earlier, { ...DETAIL, id: "c8" }]);
  show(chat);
  await screen.findByRole("button", { name: "Open Returns by channel" });
  press("g", "r");
  expect(screen.getByRole("complementary", { name: "Ask Dipper" })).toBeDefined();
  await waitFor(() => {
    expect(chat.api.watch).toHaveBeenCalledWith("c9", expect.anything());
  });
});

it("the shortcuts list names the chat's G keys", async () => {
  show(fakeChat());
  await screen.findByRole("button", { name: "Ask" });
  fireEvent.keyDown(document.body, { key: "?", shiftKey: true });
  const list = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
  expect(list.textContent).toContain("Open the chat on a new conversationGJN");
  expect(list.textContent).toContain("Expand the chat to a full page, or dock itGJE");
  expect(list.textContent).toContain("Close the chatGJC");
  expect(list.textContent).toContain("Reopen your last conversationGR");
});
