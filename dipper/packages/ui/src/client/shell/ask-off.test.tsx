// The Ask button while there is no chat: why, who can change that, and the chat's shortcuts.
import type { ChatOffReason } from "@dipper/core/browser";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { sampleApi, sampleSession } from "../../../stories/sample.ts";
import { NO_CHAT, CHAT_TURNED_OFF, fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import type { Session } from "../api.ts";
import type { ChatApi } from "../chat/chat-api.ts";
import { adminsCan } from "../data/person.ts";
import { Shell } from "./shell.tsx";

const api = sampleApi({
  listApps: async () => Promise.resolve([]),
  listPins: async () => Promise.resolve([]),
  recentApps: async () => Promise.resolve([]),
});

const open = (chat: ChatApi, session: Partial<Session> = {}) =>
  render(<Shell session={sampleSession(session)} api={api} routes={[]} chat={chat} />);

it("tells a person that an admin turned chat off, and who can turn it on", async () => {
  open(CHAT_TURNED_OFF);
  fireEvent.click(await screen.findByRole("button", { name: "Ask" }));
  expect(await screen.findByText("An admin turned AI chat off.")).toBeTruthy();
  expect(screen.getByText("An admin can turn it on: maya@acme.com.")).toBeTruthy();
  expect(screen.queryByRole("link", { name: /AI/u })).toBeNull();
  expect(screen.getByRole("button", { name: /^Search/u })).toBeTruthy();
});

it("leads an admin to the settings, and closes on the way", async () => {
  open(NO_CHAT, { admin: true });
  fireEvent.click(await screen.findByRole("button", { name: "Ask" }));
  expect(await screen.findByText("AI chat isn’t set up yet.")).toBeTruthy();
  const link = screen.getByRole("link", { name: "Set up AI chat" });
  expect(link.getAttribute("href")).toBe("/settings/api");
  fireEvent.click(link);
  expect(screen.queryByText("AI chat isn’t set up yet.")).toBeNull();
});

it("answers the chat's shortcuts with the reason, in place of the browser's own", async () => {
  open(CHAT_TURNED_OFF);
  await screen.findByRole("button", { name: "Ask" });
  const press = (shiftKey: boolean) =>
    fireEvent.keyDown(window, { key: "j", ctrlKey: true, shiftKey });
  // False once the page took the key for itself.
  expect(press(false)).toBe(false);
  expect(await screen.findByText("An admin turned AI chat off.")).toBeTruthy();
  expect(press(true)).toBe(false);
  expect(screen.queryByText("An admin turned AI chat off.")).toBeNull();
});

it("doesn't open the reason over search", async () => {
  open(CHAT_TURNED_OFF);
  await screen.findByRole("button", { name: "Ask" });
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  await screen.findByRole("dialog");
  expect(fireEvent.keyDown(window, { key: "j", ctrlKey: true })).toBe(false);
  expect(screen.queryByText("An admin turned AI chat off.")).toBeNull();
});

it("keeps an open chat to read once chat goes off, and takes messages again after", async () => {
  let reason: ChatOffReason | undefined;
  open(
    fakeChatApi({
      status: async () =>
        Promise.resolve(
          reason === undefined
            ? { available: true, images: false }
            : { available: false, reason, images: false },
        ),
    }),
  );
  const focus = async (): Promise<void> =>
    act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
  fireEvent.click(await screen.findByRole("button", { name: "Ask", pressed: false }));
  expect(await screen.findByRole("textbox")).toBeTruthy();
  reason = "off";
  await focus();
  const note = "An admin turned AI chat off. It takes no new messages.";
  expect(await screen.findByText(note)).toBeTruthy();
  expect(screen.queryByText("Ask Dipper or search…")).toBeNull();
  expect(screen.getByRole("textbox")).toBeTruthy();
  reason = undefined;
  await focus();
  expect(screen.queryByText(note)).toBeNull();
  expect(screen.getByText("Ask Dipper or search…")).toBeTruthy();
  reason = "off";
  await focus();
  // Closed, it stays closed, and Ask says why.
  fireEvent.click(screen.getByRole("button", { name: "Ask", pressed: true }));
  expect(screen.queryByRole("textbox")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Ask" }));
  expect(await screen.findByText("An admin turned AI chat off.")).toBeTruthy();
  reason = undefined;
  await focus();
  expect(screen.queryByText("An admin turned AI chat off.")).toBeNull();
  expect(screen.getByRole("button", { name: "Ask", pressed: false })).toBeTruthy();
});

it.each([
  [[], "An admin can turn it on."],
  [["a@acme.com"], "An admin can turn it on: a@acme.com."],
  [["a@acme.com", "b@acme.com"], "An admin can turn it on: a@acme.com or b@acme.com."],
  [
    ["a@acme.com", "b@acme.com", "c@acme.com", "d@acme.com"],
    "An admin can turn it on: a@acme.com, b@acme.com, c@acme.com, or d@acme.com.",
  ],
  [
    ["a@acme.com", "b@acme.com", "c@acme.com", "d@acme.com", "e@acme.com"],
    "An admin can turn it on: a@acme.com, b@acme.com, c@acme.com, or 2 others.",
  ],
])("names the admins who can help: %j", (admins, says) => {
  expect(adminsCan("turn it on", admins)).toBe(says);
});
