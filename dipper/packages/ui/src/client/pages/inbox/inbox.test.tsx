import { expect, it } from "bun:test";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { InboxItem, InboxMark, InboxSend } from "@dipper/core/browser";
import { useState } from "react";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import { ApiError, type Api } from "../../api.ts";
import { InboxPage } from "./inbox.tsx";

const me = "maya@acme.com",
  sam = "sam@acme.com",
  dev = "dev@acme.com";
const now = "2026-12-21T18:45:00.000Z";
function one(): InboxItem {
  return {
    id: "one",
    updatedAt: now,
    starter: sam,
    subject: "Orders since Saturday",
    source: "message",
    participants: [me, sam],
    version: 2,
    unread: true,
    done: false,
    needsAnswer: false,
    messages: [{ id: "t1", author: sam, at: now, text: "Can @maya check the missing orders?" }],
  };
}

function setup(overrides: Partial<Api> = {}) {
  const calls: InboxMark[] = [];
  const sent: InboxSend[] = [];
  let item = one();
  const api = fakeApi({
    calendar: async () => Promise.resolve({ timezone: "America/New_York", weekStart: "monday" }),
    inboxPeople: async () =>
      Promise.resolve({
        people: [me, sam, dev].map((email) => ({
          email,
          handle: `@${email.split("@")[0] ?? ""}`,
        })),
        groups: [],
      }),
    inboxList: async () =>
      Promise.resolve({
        items: [{ ...item, preview: item.messages[0]?.text ?? "" }],
        unread: Number(item.unread),
      }),
    inboxGet: async () => Promise.resolve(item),
    inboxMark: async (patch) => {
      calls.push(patch);
      item = { ...item, ...patch };
      return Promise.resolve(item);
    },
    inboxSend: async (input) => {
      sent.push(input);
      return Promise.resolve(item);
    },
    ...overrides,
  });
  function Harness() {
    const [open, setOpen] = useState<string | undefined>("one");
    return <InboxPage api={api} me={me} open={open} onOpen={setOpen} />;
  }
  render(<Harness />);
  return { calls, sent };
}

it("marks the open message read, moves it to Done and undoes without affecting a newer version", async () => {
  const { calls } = setup();
  await waitFor(() => {
    expect(calls).toEqual([{ id: "one", version: 2, unread: false }]);
  });
  expect(screen.getByText("@maya").tagName).toBe("SPAN");
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  await waitFor(() => {
    expect(calls.at(-1)).toMatchObject({ id: "one", version: 2, done: false });
  });
  expect(await screen.findByRole("heading", { name: "Orders since Saturday" })).toBeDefined();
});

it("a reply names everyone, an outside mention needs an explicit history confirmation", async () => {
  const { sent } = setup();
  const field = await screen.findByRole("textbox", { name: "Reply" });
  fireEvent.change(field, { target: { value: "Thanks @sam" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => {
    expect(sent).toMatchObject([{ id: "one", to: [sam], text: "Thanks @sam" }]);
  });
  await waitFor(() => {
    expect(field).toHaveProperty("value", "");
  });
  fireEvent.change(field, { target: { value: "Please check @dev" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(await screen.findByText(/everything already said/i)).toBeDefined();
  expect(sent).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByDisplayValue("Please check @dev")).toBeDefined();
});

it("presents only the named person's pending request for approval and shows its failure to both people", async () => {
  const request = {
    to: me,
    state: "pending" as const,
    description: "Pin to Home",
    target: "checked",
    commands: [{ command: "pin.add" as const, input: { app: "sales" } }],
  };
  const message = { id: "approve", author: sam, at: now, text: "Review this", request };
  const item = { ...one(), unread: false, needsAnswer: true, messages: [message] };
  const calls: unknown[] = [];
  setup({
    inboxGet: async () => Promise.resolve(item),
    inboxAnswer: async (input) => {
      calls.push(input);
      return Promise.resolve({
        ...item,
        needsAnswer: false,
        version: 3,
        messages: [
          {
            ...message,
            request: { ...request, state: "failed", result: "Approved, but pin.add failed." },
          },
        ],
      });
    },
  });
  fireEvent.click(await screen.findByRole("button", { name: "Allow" }));
  await waitFor(() => {
    expect(calls).toEqual([{ id: "one", message: "approve", version: 2, decision: "allow" }]);
  });
  expect(await screen.findByText("Approved, but pin.add failed.")).toBeDefined();
  expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
});

it("a stale history confirmation lets you review the new messages without sending or losing your reply", async () => {
  let current = { ...one(), unread: false };
  const { sent } = setup({
    inboxGet: async () => Promise.resolve(current),
    inboxAdd: async () => {
      current = {
        ...current,
        version: 3,
        messages: [
          ...current.messages,
          { id: "new", at: now, author: sam, text: "One more detail." },
        ],
      };
      return Promise.reject(
        new ApiError("The thread changed. Read it again with inbox.get.", { code: "conflict" }),
      );
    },
  });
  const field = await screen.findByRole("textbox", { name: "Reply" });
  fireEvent.change(field, { target: { value: "Look @dev" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  fireEvent.click(await screen.findByRole("button", { name: "Add to thread" }));
  fireEvent.click(await screen.findByRole("button", { name: "Review thread" }));
  expect(await screen.findByText("One more detail.")).toBeDefined();
  expect(screen.getByDisplayValue("Look @dev")).toBeDefined();
  expect(sent).toHaveLength(0);
});

it("a stale reply keeps the draft and requires confirmation before including a new participant", async () => {
  const attempts: InboxSend[] = [];
  let current = { ...one(), unread: false };
  setup({
    inboxGet: async () => Promise.resolve(current),
    inboxSend: async (input) => {
      attempts.push(input);
      if (attempts.length > 1) {
        return Promise.resolve(current);
      }
      current = { ...current, version: 3, participants: [me, sam, dev] };
      throw new ApiError("Read again with inbox.get.", { code: "conflict" });
    },
  });
  const draft = "Please review this before Friday.";
  const field = await screen.findByRole("textbox", { name: "Reply" });
  fireEvent.change(field, { target: { value: draft } });
  const send = screen.getByRole("button", { name: "Send" });
  fireEvent.click(send);
  const include = await screen.findByRole("button", { name: "Include new recipients" });
  expect(screen.getByText(/dev@acme.com joined while/)).toBeDefined();
  expect(screen.getByDisplayValue(draft)).toBeDefined();
  expect(screen.queryByText(/inbox\.get/)).toBeNull();
  expect(send.hasAttribute("disabled")).toBe(true);
  fireEvent.keyDown(field, { key: "Enter", metaKey: true });
  expect(attempts).toMatchObject([{ id: "one", to: [sam], text: draft }]);
  fireEvent.click(include);
  fireEvent.click(send);
  await waitFor(() => {
    expect(attempts[1]).toMatchObject({ id: "one", to: [sam, dev], text: draft });
  });
});

it("shows a paperclip and Send, recognises a direct ask, and lets the sender opt out", async () => {
  const { sent } = setup();
  const field = await screen.findByRole("textbox", { name: "Reply" });
  const text = "@sam can you look into this?";
  expect(screen.getByRole("button", { name: "Attach file" })).toBeDefined();
  expect(
    screen.queryByRole("button", { name: /Attach chart|Attach link|Request approval/ }),
  ).toBeNull();
  fireEvent.change(field, { target: { value: text } });
  expect(screen.getByText("Request for @sam")).toBeDefined();
  expect(sent).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Send as a regular message" }));
  fireEvent.change(field, { target: { value: `${text} Thanks!` } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => {
    expect(sent).toEqual([{ id: "one", to: [sam], text: `${text} Thanks!` }]);
  });
  await waitFor(() => {
    expect(field).toHaveProperty("value", "");
  });
  fireEvent.change(field, { target: { value: text } });
  fireEvent.keyDown(field, { key: "Enter", metaKey: true });
  await waitFor(() => {
    expect(sent.at(-1)).toEqual({
      id: "one",
      to: [sam],
      text,
      request: { to: sam, investigation: text },
    });
  });
});

it("re-evaluates a draft before sending, and a request never skips history confirmation", async () => {
  const { sent } = setup();
  const field = await screen.findByRole("textbox", { name: "Reply" });
  fireEvent.change(field, { target: { value: "@sam can you look into this?" } });
  fireEvent.change(field, { target: { value: "@sam thanks for your help" } });
  expect(screen.queryByText("Request for @sam")).toBeNull();
  fireEvent.change(field, { target: { value: "@dev can you look into this?" } });
  expect(screen.getByText("Request for @dev")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(await screen.findByText(/everything already said/i)).toBeDefined();
  expect(sent).toEqual([]);
});

it("a new message can start with @dev and one recipient confirmation, without choosing a checkbox", async () => {
  const { sent } = setup();
  fireEvent.click(await screen.findByRole("button", { name: "New message" }));
  const field = await screen.findByRole("textbox", { name: "Message" });
  const text = "@dev can you look into this?";
  fireEvent.change(field, { target: { value: text } });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(sent).toEqual([]);
  expect(await screen.findByText("Send to dev@acme.com?")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(field).toHaveProperty("value", text);
  fireEvent.keyDown(field, { key: "Enter" });
  fireEvent.click(screen.getByRole("button", { name: "Confirm and send" }));
  await waitFor(() => {
    expect(sent).toEqual([{ to: [dev], text, request: { to: dev, investigation: text } }]);
  });
});
