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
    source: "routine",
    version: 2,
    unread: true,
    done: false,
    needsAnswer: false,
    messages: [{ id: "t1", author: sam, at: now, text: "Orders are in." }],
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

it("opens a row from the keyboard after a press whose click never came", async () => {
  const two: InboxItem = { ...one(), id: "two", subject: "Pin to Home", unread: false };
  const first: InboxItem = { ...one(), unread: false };
  setup({
    inboxList: async () =>
      Promise.resolve({
        items: [first, two].map((item) => ({ ...item, preview: "" })),
        unread: 0,
      }),
    inboxGet: async (id) => Promise.resolve(id === "two" ? two : first),
  });
  const heading = async (name: string) => screen.findByRole("heading", { name });
  const row = await screen.findByRole("button", { name: /Pin to Home/ });
  fireEvent.pointerDown(row, { pointerType: "mouse", button: 0 });
  await heading("Pin to Home");
  fireEvent.click(screen.getByRole("button", { name: /Orders since Saturday/ }));
  await heading("Orders since Saturday");
  // Enter on a button is a click with no pointer and a detail of 0.
  fireEvent.click(row, { detail: 0 });
  expect(await heading("Pin to Home")).toBeDefined();
});

it("still offers to undo the last move when an earlier one is refused", async () => {
  const items = ["one", "two", "three"].map((id): InboxItem => ({
    ...one(),
    id,
    subject: `Item ${id}`,
    unread: false,
  }));
  const settle: (() => void)[] = [];
  setup({
    inboxList: async () =>
      Promise.resolve({ items: items.map((item) => ({ ...item, preview: "" })), unread: 0 }),
    inboxGet: async (id) => {
      const item = items.find((each) => each.id === id);
      return item === undefined ? Promise.reject(new ApiError("Gone.")) : Promise.resolve(item);
    },
    inboxMark: async () =>
      new Promise((_resolve, reject) => {
        settle.push(() => {
          reject(new ApiError("Your session ended."));
        });
      }),
  });
  for (const [subject, next] of [
    ["Item one", "Item two"],
    ["Item two", "Item three"],
  ] as const) {
    await screen.findByRole("heading", { name: subject });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await screen.findByRole("heading", { name: next });
  }
  act(() => {
    settle[0]?.();
  });
  expect(await screen.findByText("Your session ended.")).toBeDefined();
  expect(screen.getByRole("button", { name: "Undo" })).toBeDefined();
});

it("still offers to undo an item's last move when its earlier one is refused", async () => {
  const item: InboxItem = { ...one(), unread: false };
  const settle: ((error?: ApiError) => void)[] = [];
  setup({
    inboxList: async () => Promise.resolve({ items: [{ ...item, preview: "" }], unread: 0 }),
    inboxGet: async () => Promise.resolve(item),
    inboxMark: async () =>
      new Promise((resolve, reject) => {
        settle.push((error) => {
          if (error === undefined) {
            resolve(item);
          } else {
            reject(error);
          }
        });
      }),
  });
  // Moved to Done, put back, then moved again while the first move still saves.
  fireEvent.click(await screen.findByRole("button", { name: "Done" }));
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  fireEvent.click(await screen.findByRole("button", { name: "Done" }));
  expect(await screen.findByRole("button", { name: "Undo" })).toBeDefined();
  act(() => {
    settle[0]?.(new ApiError("Your session ended."));
  });
  expect(await screen.findByText("Your session ended.")).toBeDefined();
  expect(screen.getByRole("button", { name: "Undo" })).toBeDefined();
});
