import { expect, it } from "bun:test";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { InboxItem, InboxMark, InboxSend, RoutineView } from "@dipper/core/browser";
import { useState } from "react";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import { ApiError, type Api } from "../../api.ts";
import { reportInboxChanged } from "../../data/change-signal.ts";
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

it("keeps the list beside a thread that moves to Done while it is open", async () => {
  let done = false;
  setup({
    inboxList: async () => {
      const rows = [
        { ...one(), done },
        { ...one(), id: "two", subject: "Refunds this week" },
      ];
      return Promise.resolve({ items: rows.map((row) => ({ ...row, preview: "" })), unread: 1 });
    },
  });
  const list = await screen.findByRole("region", { name: "Inbox" });
  await within(list).findByText("Orders since Saturday");
  done = true;
  act(reportInboxChanged);
  await waitFor(() => {
    expect(within(list).queryByText("Orders since Saturday")).toBeNull();
  });
  expect(within(list).getByText("Refunds this week")).toBeDefined();
  expect(screen.getByRole("heading", { name: "Orders since Saturday" })).toBeDefined();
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
  expect(screen.getByText("Approved by you · Failed")).toBeDefined();
  expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
});

it("asks whoever allowed a change that was cut off whether it ran, and shows what they say", async () => {
  const request = {
    ...{ to: me, state: "uncertain" as const, run: "r_approve", target: "checked" },
    description: "Start a load · Orders",
    result: "Approved. It may have run.",
    commands: [{ command: "load.start" as const, input: { load: "orders" } }],
  };
  const messages = [{ id: "approve", author: sam, at: now, text: "Review this", request }];
  let item: InboxItem = { ...one(), unread: false, messages };
  const settled: unknown[] = [];
  setup({
    inboxGet: async () => Promise.resolve(item),
    runSettle: async (run, happened) => {
      settled.push([run, happened]);
      const done = { ...request, state: "succeeded" as const, result: "Checked: it ran." };
      item = { ...item, messages: messages.map((each) => ({ ...each, request: done })) };
      return Promise.resolve({
        ...{ id: run, task: "command:in_order", person: me, state: "done" as const },
        ...{ stuck: false, createdAt: now, endedAt: now },
      });
    },
  });
  fireEvent.click(await screen.findByRole("button", { name: "It ran" }));
  await waitFor(() => {
    expect(settled).toEqual([["r_approve", true]]);
  });
  expect(await screen.findByText("Checked: it ran.")).toBeDefined();
  expect(screen.queryByRole("button", { name: "It ran" })).toBeNull();
});

it("shows who asked Dipper for help without suggesting a command was approved", async () => {
  const text = "@sam can you look into this?";
  const request = {
    to: sam,
    state: "succeeded" as const,
    investigation: text,
    target: "investigation",
    description: "Start a private investigation",
    result: "Approved. A private investigation has started.",
  };
  const messages = [{ id: "request", author: me, at: now, text, request }];
  setup({ inboxGet: async () => Promise.resolve({ ...one(), unread: false, messages }) });
  expect(await screen.findByText("@sam asked Dipper privately")).toBeDefined();
  expect(screen.queryByText(/Approved/i)).toBeNull();
  expect(screen.queryByRole("button", { name: "Open private chat" })).toBeNull();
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
  expect(screen.queryByText(/Only you will receive/)).toBeNull();
  fireEvent.change(field, { target: { value: "Remember to check sales" } });
  expect(screen.getByText(/Only you will receive/)).toBeDefined();
  fireEvent.change(field, { target: { value: text } });
  expect(screen.queryByText(/Only you will receive/)).toBeNull();
  expect(screen.getByText("You’ll confirm before sending to dev@acme.com.")).toBeDefined();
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

it("in a full directory only suggestions and chosen people appear, even for a late exact match", async () => {
  const people = [
    ...Array.from({ length: 60 }, (_, i) => ({
      handle: `@devon${String(i)}`,
      email: `devon${String(i)}@acme.com`,
    })),
    { handle: "@sam-lee", email: "sam.lee@acme.com" },
    { handle: "@maya", email: me },
    { handle: "@dev", email: dev },
  ];
  const { sent } = setup({ inboxPeople: async () => Promise.resolve({ people, groups: [] }) });
  fireEvent.click(await screen.findByRole("button", { name: "New message" }));
  const to = await screen.findByRole("combobox", { name: "To" });
  const field = screen.getByRole("textbox", { name: "Message" });
  const send = screen.getByRole("button", { name: "Send" });
  expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  expect(screen.queryAllByRole("option")).toHaveLength(0);
  fireEvent.change(field, { target: { value: "Here’s my update." } });
  fireEvent.change(to, { target: { value: "@" } });
  fireEvent.keyDown(to, { key: "Enter" });
  expect(screen.queryByRole("button", { name: /Remove @/ })).toBeNull();
  fireEvent.change(to, { target: { value: "DEV" } });
  expect(send.hasAttribute("disabled")).toBe(true);
  const options = await screen.findAllByRole("option");
  expect(options.length).toBeLessThanOrEqual(6);
  expect(options[0]?.textContent).toContain(dev);
  fireEvent.keyDown(to, { key: "Enter" });
  expect(screen.getByRole("button", { name: "Remove @dev" })).toBeDefined();
  for (const value of ["dev@acme.com", "@dev", "DEV"]) {
    fireEvent.change(to, { target: { value } });
    expect(await screen.findByText("@dev is already selected.")).toBeDefined();
    expect(screen.queryByRole("option")).toBeNull();
    fireEvent.keyDown(to, { key: "Enter" });
    expect(screen.queryByRole("button", { name: /Remove @devon/ })).toBeNull();
  }
  fireEvent.change(to, { target: { value: "maya" } });
  expect(screen.queryByRole("option")).toBeNull();
  fireEvent.change(to, { target: { value: "sam lee" } });
  fireEvent.click(await screen.findByRole("option", { name: /sam.lee@acme.com/ }));
  for (const value of ["Sam Lee", "sam.lee"]) {
    fireEvent.change(to, { target: { value } });
    expect(screen.getByText("@sam-lee is already selected.")).toBeDefined();
    fireEvent.keyDown(to, { key: "Tab" });
  }
  fireEvent.keyDown(to, { key: "Escape" });
  fireEvent.keyDown(to, { key: "Backspace" });
  expect(screen.queryByRole("button", { name: "Remove @sam-lee" })).toBeNull();
  fireEvent.change(to, { target: { value: "@devon59" } });
  fireEvent.keyDown(to, { key: "Enter" });
  fireEvent.click(screen.getByRole("button", { name: "Remove @devon59" }));
  expect(sent).toHaveLength(0);
  fireEvent.click(send);
  await waitFor(() => {
    expect(sent).toEqual([{ to: [dev], text: "Here’s my update." }]);
  });
});

it("typing @dev in the message finds Dev even after many near matches", async () => {
  const people = [
    ...Array.from({ length: 55 }, (_, i) => ({
      handle: `@developer${String(i)}`,
      email: `developer${String(i)}@acme.com`,
    })),
    { handle: "@dev", email: dev },
    { handle: "@dev-reed", email: "dev.reed@acme.com" },
  ];
  setup({ inboxPeople: async () => Promise.resolve({ people, groups: [] }) });
  fireEvent.click(await screen.findByRole("button", { name: "New message" }));
  const field = await screen.findByRole("textbox", { name: "Message" });
  fireEvent.change(field, { target: { value: "@dev", selectionStart: 4, selectionEnd: 4 } });
  const match = await screen.findByRole("option", { name: /^@dev\s/ });
  expect(match.getAttribute("aria-selected")).toBe("true");
  fireEvent.keyDown(field, { key: "Tab" });
  expect(field).toHaveProperty("value", "@dev ");
  const note = "Thanks @dev.";
  fireEvent.change(field, {
    target: { value: note, selectionStart: note.length, selectionEnd: note.length },
  });
  expect(screen.queryByRole("option")).toBeNull();
  fireEvent.keyDown(field, { key: "Enter" });
  expect(await screen.findByText("Send to dev@acme.com?")).toBeDefined();
  expect(field).toHaveProperty("value", note);
});

it("a dotted or mistyped name cannot quietly deliver to a shorter handle or to the existing audience", async () => {
  const { sent } = setup();
  const field = await screen.findByRole("textbox", { name: "Reply" });
  const send = screen.getByRole("button", { name: "Send" });
  for (const handle of ["@dev.reed", "@deev"]) {
    fireEvent.change(field, { target: { value: `${handle} can you look into this?` } });
    expect(screen.getByText(new RegExp(`No match for ${handle}`))).toBeDefined();
    expect(screen.queryByText(/Request for/)).toBeNull();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(sent).toHaveLength(0);
    expect(screen.queryByText(/everything already said/)).toBeNull();
  }
  fireEvent.click(screen.getByRole("button", { name: "Keep as text" }));
  fireEvent.click(send);
  await waitFor(() => {
    expect(sent).toEqual([{ id: "one", to: [sam], text: "@deev can you look into this?" }]);
  });
});

it("keeps the audience of a long thread searchable without changing the reply", async () => {
  const others = Array.from({ length: 46 }, (_, i) => `coworker.${String(i)}@acme.com`);
  const participants = [me, "devon@acme.com", sam, ...others, dev];
  const item = { ...one(), participants, unread: false };
  const { sent } = setup({ inboxGet: async () => Promise.resolve(item) });
  const reply = await screen.findByRole("textbox", { name: "Reply" });
  fireEvent.change(reply, { target: { value: "This will reach the whole team." } });
  fireEvent.click(screen.getByRole("button", { name: "50 people" }));
  const search = await screen.findByRole("searchbox", { name: "Search participants" });
  fireEvent.change(search, { target: { value: "coworker 45" } });
  expect(screen.getByText("coworker.45@acme.com")).toBeDefined();
  expect(screen.queryByText("coworker.44@acme.com")).toBeNull();
  fireEvent.change(search, { target: { value: "@dev" } });
  const list = within(screen.getByRole("dialog", { name: "People in this thread" }));
  expect(list.getAllByRole("listitem")[0]?.textContent).toBe(dev);
  expect(screen.queryByText("coworker.45@acme.com")).toBeNull();
  expect(reply).toHaveProperty("value", "This will reach the whole team.");
  expect(sent).toEqual([]);
});

it("a pasted group must resolve in full and includes each coworker only once", async () => {
  const { sent } = setup();
  fireEvent.click(await screen.findByRole("button", { name: "New message" }));
  const to = await screen.findByRole("combobox", { name: "To" });
  const field = screen.getByRole("textbox", { name: "Message" });
  const send = screen.getByRole("button", { name: "Send" });
  const paste = (text: string) => fireEvent.paste(to, { clipboardData: { getData: () => text } });
  fireEvent.change(field, { target: { value: "Latest sales" } });
  paste("sam@acme.com, @deev");
  expect(await screen.findByText(/No one added.*@deev/)).toBeDefined();
  expect(screen.queryByRole("button", { name: "Remove @sam" })).toBeNull();
  expect(send.hasAttribute("disabled")).toBe(true);
  fireEvent.keyDown(to, { key: "Escape" });
  paste("Sam <sam@acme.com>, DEV@acme.com; @sam\n@maya");
  expect(await screen.findByRole("button", { name: "Remove @sam" })).toBeDefined();
  expect(screen.getByRole("button", { name: "Remove @dev" })).toBeDefined();
  expect(screen.queryByRole("button", { name: "Remove @maya" })).toBeNull();
  expect(sent).toHaveLength(0);
  fireEvent.click(send);
  await waitFor(() => {
    expect(sent).toEqual([{ to: [sam, dev], text: "Latest sales" }]);
  });
});

it("a typed full name cannot resolve to a different, shorter handle", async () => {
  const people = [
    { handle: "@dev", email: dev },
    { handle: "@dev-reed", email: "dev.reed@acme.com" },
    { handle: "@maya", email: me },
  ];
  const { sent } = setup({ inboxPeople: async () => Promise.resolve({ people, groups: [] }) });
  fireEvent.click(await screen.findByRole("button", { name: "New message" }));
  const field = await screen.findByRole("textbox", { name: "Message" });
  const text = "See https://example.test/@dev. @Dev Reed can you look into this?";
  fireEvent.change(field, { target: { value: text } });
  expect(screen.queryByText(/confirm before sending to dev@acme/)).toBeNull();
  expect(screen.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(true);
  fireEvent.keyDown(field, { key: "Enter" });
  expect(sent).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "Use @dev-reed" }));
  const corrected = text.replace("@Dev Reed", "@dev-reed");
  expect(field).toHaveProperty("value", corrected);
  expect(screen.getByText("Request for @dev-reed")).toBeDefined();
  fireEvent.keyDown(field, { key: "Enter" });
  expect(await screen.findByText("Send to dev.reed@acme.com?")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Confirm and send" }));
  await waitFor(() => {
    expect(sent).toEqual([
      {
        text: corrected,
        to: ["dev.reed@acme.com"],
        request: { to: "dev.reed@acme.com", investigation: corrected },
      },
    ]);
  });
});

it("preserves separate Inbox drafts and recipient review while switching threads, and clears a sent draft", async () => {
  const { sent } = setup();
  const compose = async () => {
    fireEvent.click(await screen.findByRole("button", { name: "New message" }));
    return screen.findByRole("textbox", { name: "Message" });
  };
  const previous = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Back to inbox" }));
    fireEvent.click(await screen.findByRole("button", { name: /Orders since Saturday/ }));
    return screen.findByRole("textbox", { name: "Reply" });
  };
  const enter = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
  const reply = await screen.findByRole("textbox", { name: "Reply" });
  enter(reply, "Draft for Sam");
  const message = await compose();
  enter(screen.getByLabelText("Subject"), "Weekend orders");
  const to = screen.getByRole("combobox", { name: "To" });
  enter(to, "dev");
  fireEvent.keyDown(to, { key: "Enter" });
  const text = "@dev can you look into this?";
  enter(message, text);
  fireEvent.click(screen.getByRole("button", { name: "Send as a regular message" }));
  enter(to, "unresolved");
  expect(await previous()).toHaveProperty("value", "Draft for Sam");
  expect(await compose()).toHaveProperty("value", text);
  expect(screen.getByLabelText("Subject")).toHaveProperty("value", "Weekend orders");
  expect(screen.getByRole("button", { name: "Remove @dev" })).toBeDefined();
  expect(screen.queryByText("Request for @dev")).toBeNull();
  const search = screen.getByRole("combobox", { name: "To" });
  expect(search).toHaveProperty("value", "unresolved");
  expect(screen.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(true);
  fireEvent.keyDown(search, { key: "Escape" });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => {
    expect(sent).toEqual([{ to: [dev], text, subject: "Weekend orders" }]);
  });
  expect(await screen.findByRole("textbox", { name: "Reply" })).toHaveProperty(
    "value",
    "Draft for Sam",
  );
  expect(await compose()).toHaveProperty("value", "");
  expect(screen.getByLabelText("Subject")).toHaveProperty("value", "");
  expect(screen.queryByRole("button", { name: "Remove @dev" })).toBeNull();
});

it("identifies a large conversation by its starter and size even when coworkers share a first name", async () => {
  const starter = "devon.hart@acme.com";
  const item = {
    ...one(),
    starter,
    participants: [me, starter, "devon.lee@acme.com", dev, sam],
    unread: false,
  };
  setup({
    inboxGet: async () => Promise.resolve(item),
    inboxList: async () =>
      Promise.resolve({ items: [{ ...item, preview: "Check orders" }], unread: 0 }),
  });
  const row = await screen.findByRole("button", { name: /Orders since Saturday/ });
  expect(row.textContent).toContain("Devon Hart · 5 people");
});

it("lists the routines that run a task, permits one that changes something, and runs one now", async () => {
  const did: string[] = [];
  const routine: RoutineView = {
    ...{ id: "weekly", owner: me, name: "Weekly trend", kind: "recurring", runAt: null },
    ...{ schedule: "0 9 * * 1", scheduleInWords: "Mondays at 9:00 AM", nextRunAt: null },
    ...{ delivery: "always", state: "active", pausedReason: null, lastRun: null, spendUsd: 0 },
    ...{ createdAt: now, updatedAt: now, prompt: null },
    task: { name: "function:workspace.weekly", input: {} },
  };
  const needs = "Pin app sales";
  const pins: RoutineView = {
    ...{ ...routine, id: "pins", name: "Pin sales", state: "paused", needs },
    pausedReason: `It needs your permission first: ${needs}.`,
    task: { name: "command:pin.add", input: { app: "sales" } },
  };
  setup({
    inboxPermissions: async () => Promise.resolve([]),
    listRoutines: async () => Promise.resolve([routine, pins]),
    permitTask: async ({ id }) => {
      did.push(`permit ${id}`);
      return Promise.resolve();
    },
    runRoutine: async (id) => {
      did.push(`run ${id}`);
      return Promise.resolve({ id, conversation: null, status: "finished" });
    },
  });
  fireEvent.click(await screen.findByRole("button", { name: "Inbox settings" }));
  expect(await screen.findByText("It needs your permission first: Pin app sales.")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Run now" }));
  await waitFor(() => {
    expect(did).toEqual(["run weekly"]);
  });
  fireEvent.click(screen.getByRole("button", { name: "Allow and turn on" }));
  await waitFor(() => {
    expect(did).toEqual(["run weekly", "permit pins"]);
  });
});
