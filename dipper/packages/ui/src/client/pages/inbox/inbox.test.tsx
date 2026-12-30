import { expect, it } from "bun:test";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { InboxItem, InboxMark } from "@dipper/core/browser";
import { useState } from "react";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import { ApiError, type Api } from "../../api.ts";
import { reportInboxChanged } from "../../data/change-signal.ts";
import { InboxPage } from "./inbox.tsx";

const me = "maya@acme.com",
  sam = "sam@acme.com";
const now = "2026-12-21T18:45:00.000Z";
function one(): InboxItem {
  return {
    id: "one",
    updatedAt: now,
    starter: sam,
    subject: "Orders since Saturday",
    source: "approval",
    version: 2,
    unread: true,
    done: false,
    needsAnswer: false,
    messages: [{ id: "t1", author: sam, at: now, text: "Approval requested" }],
  };
}

function setup(overrides: Partial<Api> = {}) {
  const calls: InboxMark[] = [];
  let item = one();
  const api = fakeApi({
    calendar: async () => Promise.resolve({ timezone: "America/New_York", weekStart: "monday" }),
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
    ...overrides,
  });
  function Harness() {
    const [open, setOpen] = useState<string | undefined>("one");
    return <InboxPage api={api} me={me} open={open} onOpen={setOpen} />;
  }
  render(<Harness />);
  return { calls };
}

it("marks the open item read, moves it to Done and undoes without affecting a newer version", async () => {
  const { calls } = setup();
  await waitFor(() => {
    expect(calls).toEqual([{ id: "one", version: 2, unread: false }]);
  });
  expect(screen.queryByRole("button", { name: "New message" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  await waitFor(() => {
    expect(calls.at(-1)).toMatchObject({ id: "one", version: 2, done: false });
  });
  expect(await screen.findByRole("heading", { name: "Orders since Saturday" })).toBeDefined();
});

it("moves an item to Done before the server answers, and puts it back when it is refused", async () => {
  let refuse = (): void => undefined;
  setup({
    inboxList: async () =>
      Promise.resolve({ items: [{ ...one(), unread: false, preview: "" }], unread: 0 }),
    inboxGet: async () => Promise.resolve({ ...one(), unread: false }),
    inboxMark: async () =>
      new Promise((_resolve, reject) => {
        refuse = () => {
          reject(new ApiError("Your session ended."));
        };
      }),
  });
  const list = await screen.findByRole("region", { name: "Inbox" });
  fireEvent.click(await screen.findByRole("button", { name: "Done" }));
  expect(within(list).queryByText("Orders since Saturday")).toBeNull();
  expect(screen.getByText("Moved to Done")).toBeDefined();
  await waitFor(() => {
    refuse();
    expect(within(list).getByText("Orders since Saturday")).toBeDefined();
  });
  expect(screen.getByText("Your session ended.")).toBeDefined();
  expect(screen.queryByText("Moved to Done")).toBeNull();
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
    expect(calls).toEqual([{ id: "one", version: 2, decision: "allow" }]);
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
        ...{ stuck: false, createdAt: now, updatedAt: now, endedAt: now },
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

it("lets an admin stop stuck work from the notice, and says when nothing is left to do", async () => {
  const work = { run: "r_stuck", needs: "stuck" as const };
  const notice = { ...one(), source: "work" as const, unread: false };
  let item: InboxItem = { ...notice, work };
  const stopped: string[] = [];
  setup({
    inboxGet: async () => Promise.resolve(item),
    workStop: async (id) => {
      stopped.push(id);
      item = notice;
      const run = { id, task: "command:in_order", person: sam, state: "stopped" as const };
      return Promise.resolve({
        run: { ...run, stuck: false, createdAt: now, updatedAt: now, endedAt: now },
      });
    },
  });
  fireEvent.click(await screen.findByRole("button", { name: "Stop it" }));
  expect(await screen.findByText("This no longer needs anyone.")).toBeDefined();
  expect(stopped).toEqual(["r_stuck"]);
  expect(screen.queryByRole("button", { name: "Stop it" })).toBeNull();
});

it("shows a developer what data is missing, with the button that works out how to add it", async () => {
  const [message] = one().messages;
  const offer = { label: "Work out how to add it", ask: "Read it in my Inbox." };
  const messages = message ? [{ ...message, text: "Asked for 4 times.", offer }] : [];
  const item = { ...one(), source: "gap" as const, unread: false, messages };
  setup({
    inboxList: async () =>
      Promise.resolve({ items: [{ ...item, preview: "Asked for 4 times." }], unread: 0 }),
    inboxGet: async () => Promise.resolve(item),
  });
  expect(await screen.findByText("Missing data")).toBeDefined();
  // The list and the open item load apart, so the first match can come before the second.
  await waitFor(() => {
    expect(screen.getAllByText("Asked for 4 times.")).toHaveLength(2);
  });
});

it("shows news with the button that tries it, but none that only opens Inbox", async () => {
  const picture = { name: "templates", alt: "Three templates." };
  const news = (page: string): Partial<Api> => {
    const [message] = one().messages;
    const messages = message
      ? [{ ...message, text: "Pick one.", offer: { label: "Try it", page }, picture }]
      : [];
    const item = { ...one(), source: "news" as const, unread: false, messages };
    return {
      inboxList: async () =>
        Promise.resolve({ items: [{ ...item, preview: "Pick one." }], unread: 0 }),
      inboxGet: async () => Promise.resolve(item),
    };
  };
  setup(news("/new"));
  expect((await screen.findByRole("link", { name: "Try it" })).getAttribute("href")).toBe("/new");
  expect(screen.getByText("New in Dipper")).toBeDefined();
  const shown = screen.getByRole("img", { name: "Three templates." });
  expect(shown.getAttribute("src")).toBe("/news/templates-light.webp");
  // The file went with its entry, so the words stand alone.
  fireEvent.error(shown);
  expect(screen.queryByRole("img", { name: "Three templates." })).toBeNull();
  expect(screen.getByRole("link", { name: "Try it" })).toBeDefined();
  cleanup();
  setup(news("/inbox"));
  await waitFor(() => {
    expect(screen.getAllByText("Pick one.")).toHaveLength(2);
  });
  expect(screen.queryByRole("link", { name: "Try it" })).toBeNull();
});

it("opens a row on primary mouse press even if the list reorders before release", async () => {
  let needsAnswer = true;
  const first: InboxItem = { ...one(), id: "one", subject: "Monday orders", unread: false };
  const second: InboxItem = {
    ...one(),
    id: "two",
    subject: "Pin to Home",
    unread: false,
    needsAnswer: false,
  };
  setup({
    inboxList: async () =>
      Promise.resolve({
        items: [
          { ...first, needsAnswer, preview: "Waiting" },
          { ...second, preview: "Pinned to Home." },
        ],
        unread: 0,
      }),
    inboxGet: async (id) => Promise.resolve(id === "two" ? second : { ...first, needsAnswer }),
  });

  const row = await screen.findByRole("button", { name: /Pin to Home/ });
  // Press with primary mouse button, then reorder the list before mouseup (so no click fires).
  fireEvent.pointerDown(row, { pointerType: "mouse", button: 0 });
  needsAnswer = false;
  act(reportInboxChanged);

  expect(await screen.findByRole("heading", { name: "Pin to Home" })).toBeDefined();
});
