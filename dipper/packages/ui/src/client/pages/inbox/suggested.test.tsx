// A private suggestion in the Inbox: what it says, and that only the person's own answer counts.
import type { InboxAnswer, InboxItem } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import { ApiError } from "../../api.ts";
import { setUpRequest } from "../../data/repeated-work.ts";
import { PageChatProvider } from "../../page-chat.ts";
import { InboxPage } from "./inbox.tsx";

const AT = "2026-11-10T15:00:00.000Z";
const EVIDENCE = { count: 5, dates: ["2026-11-02", "2026-11-09"] };
type Suggestion = NonNullable<InboxItem["suggestion"]>;
const ROUTINE: Suggestion = {
  state: "open",
  pattern: {
    ...{ ...EVIDENCE, kind: "routine", title: "Returns check", commands: ["analysis.run"] },
    schedule: "Every Monday morning",
  },
};
const CHOICE: Suggestion = {
  state: "open",
  preference: { ...EVIDENCE, category: "split", value: "By channel" },
};

function show(
  suggestion: Suggestion,
  { chat = true, refused }: { chat?: boolean; refused?: Partial<InboxItem> } = {},
) {
  let item: InboxItem = {
    ...{ id: "s", source: "suggestion", subject: "A suggestion", starter: "maya@acme.com" },
    ...{ updatedAt: AT, version: 3, unread: false, done: false, needsAnswer: false, suggestion },
    messages: [
      { id: "s", at: AT, author: "Dipper", text: "This suggestion is no longer available." },
    ],
  };
  const answer = vi.fn(async (input: InboxAnswer) => {
    if (refused !== undefined) {
      item = { ...item, ...refused };
      throw new ApiError("No", { code: "conflict" });
    }
    item = { ...item, done: true, suggestion: { state: "declined" } };
    return Promise.resolve({ ...item, id: input.id });
  });
  const mark = vi.fn(async () => Promise.resolve(item));
  const ask = vi.fn();
  const api = fakeApi({
    calendar: async () => Promise.resolve({ timezone: "America/New_York", weekStart: "monday" }),
    inboxList: async () => Promise.resolve({ items: [{ ...item, preview: "" }], unread: 0 }),
    inboxGet: async () => Promise.resolve(item),
    ...{ inboxMark: mark, inboxAnswer: answer },
  });
  const page = <InboxPage api={api} me="maya@acme.com" open="s" onOpen={vi.fn()} />;
  render(
    chat ? (
      <PageChatProvider value={{ conversations: [], ask, open: vi.fn() }}>{page}</PageChatProvider>
    ) : (
      page
    ),
  );
  return { answer, ask };
}

it("shows what repeated, when and what is proposed, and answers nothing when it opens", async () => {
  const { answer, ask } = show(ROUTINE);
  expect(await screen.findByText(/5 times since Nov 2/u)).toBeDefined();
  expect(screen.getByText("Dipper can do this for you, every Monday morning.")).toBeDefined();
  expect(answer).not.toHaveBeenCalled();
  expect(ask).not.toHaveBeenCalled();
});

it("takes it up at the version shown, then asks in chat", async () => {
  const { answer, ask } = show(ROUTINE);
  fireEvent.click(await screen.findByRole("button", { name: "Set up a routine" }));
  await waitFor(() => {
    expect(ask).toHaveBeenCalledWith({
      text: setUpRequest({ kind: "routine", title: "Returns check" }),
    });
  });
  expect(answer).toHaveBeenCalledWith({ id: "s", version: 3, decision: "allow" });
});

it("turns it down without asking anything", async () => {
  const { answer, ask } = show(ROUTINE);
  fireEvent.click(await screen.findByRole("button", { name: "No thanks" }));
  await waitFor(() => {
    expect(answer).toHaveBeenCalledWith({ id: "s", version: 3, decision: "decline" });
  });
  expect(ask).not.toHaveBeenCalled();
});

it("shows one that changed as it is now, and asks nothing in chat", async () => {
  const { ask, answer } = show(ROUTINE, { refused: { suggestion: { state: "gone" } } });
  fireEvent.click(await screen.findByRole("button", { name: "Set up a routine" }));
  expect(await screen.findByText("This suggestion is no longer available.")).toBeDefined();
  expect(screen.queryByRole("button", { name: "Set up a routine" })).toBeNull();
  expect(answer).toHaveBeenCalledTimes(1);
  expect(ask).not.toHaveBeenCalled();
});

it("can't be taken up where there is no chat to set it up in", async () => {
  show(ROUTINE, { chat: false });
  expect(await screen.findByRole("button", { name: "No thanks" })).toBeDefined();
  expect(screen.queryByRole("button", { name: "Set up a routine" })).toBeNull();
});

it("keeps a preference in the person's own words", async () => {
  const { answer, ask } = show(CHOICE);
  const field = await screen.findByLabelText("What Dipper would remember");
  fireEvent.change(field, { target: { value: "  " } });
  expect(screen.getByRole("button", { name: "Use by default" })).toHaveProperty("disabled", true);
  fireEvent.change(field, { target: { value: "By channel, then store" } });
  fireEvent.click(screen.getByRole("button", { name: "Use by default" }));
  await waitFor(() => {
    expect(answer).toHaveBeenCalledWith({
      ...{ id: "s", version: 3, decision: "allow" },
      value: "By channel, then store",
    });
  });
  expect(ask).not.toHaveBeenCalled();
});

it("shows a changed preference before it can be kept", async () => {
  const preference = { ...EVIDENCE, category: "split", value: "By store" };
  show(CHOICE, { refused: { version: 4, suggestion: { state: "open", preference } } });
  fireEvent.click(await screen.findByRole("button", { name: "Use by default" }));
  expect(await screen.findByDisplayValue("By store")).toBeDefined();
  expect(screen.getByText(/This suggestion changed/u)).toBeDefined();
});
