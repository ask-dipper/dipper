// While Dipper waits on a run the agent started, the chat ends on a line that says so, and Recent
// marks the conversation (concept/chat.md#a-followed-run).
import type { OneRun } from "@dipper/core/browser";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "bun:test";
import { spyOnGetter, mocked } from "../../../../../scripts/test/stubs.ts";
import { loadMarkdown } from "./messages.tsx";
import type { ConversationDetail } from "@dipper/agent/browser";
import { DETAIL } from "../../../test/client/chat/fake-chat-api.ts";
import { apply, fakeChat, show, type FakeChat } from "../../../test/client/chat/panel-fixtures.tsx";

beforeEach(() => {
  spyOnGetter(window.navigator, "userAgent").mockReturnValue("Macintosh");
});

afterEach(() => {
  apply.mockReset();
  vi.restoreAllMocks();
});

beforeAll(loadMarkdown);

const TITLE = "Load the shop's orders";

const WAITING: ConversationDetail = {
  ...DETAIL,
  id: "c9",
  title: TITLE,
  waiting: true,
  following: [{ kind: "run", id: "run-1" }],
  history: [
    { type: "person", text: "Load the shop's orders." },
    { type: "agent", text: "Started the load. I'll pick up when it ends." },
  ],
};

const { waiting: _waiting, following: _following, ...SUMMARY } = WAITING;

const ENDED: ConversationDetail = {
  ...SUMMARY,
  history: [...WAITING.history, { type: "dipper", text: "Run of Shopify orders failed." }],
};

const run = (status: OneRun["status"]): OneRun => ({
  id: "run-1",
  job: "shopify_orders",
  status,
  queuedAt: "2026-11-18T14:00:00.000Z",
});

interface Opened {
  readonly chat: FakeChat;
  readonly reads: { detail: ConversationDetail; run: OneRun };
}

/** Opens the conversation that waits on a run, from the page's list of conversations. */
async function openWaiting(): Promise<Opened> {
  const reads = { detail: WAITING, run: run("queued") };
  const chat = fakeChat(true, {
    get: vi.fn(async () => Promise.resolve(reads.detail)),
    getRun: vi.fn(async () => Promise.resolve(reads.run)),
  });
  mocked(chat.api.list).mockResolvedValue([WAITING, { ...DETAIL, id: "c8", title: "Revenue" }]);
  show(chat);
  fireEvent.click(await screen.findByRole("button", { name: `Open ${TITLE}` }));
  await waitFor(() => {
    expect(chat.api.watch).toHaveBeenCalledWith("c9", expect.anything());
  });
  chat.open();
  return { chat, reads };
}

const panel = (): HTMLElement => screen.getByRole("complementary", { name: "Ask Dipper" });
const waitingLine = (): HTMLElement | null =>
  within(panel()).queryByText("Dipper picks up when it ends.", { exact: false });

describe("the line while Dipper waits on a run", () => {
  it("ends the chat, with the only bird in it", async () => {
    await openWaiting();
    expect(await within(panel()).findByText("Waiting its turn")).toBeTruthy();
    expect(waitingLine()).not.toBeNull();
    expect(panel().querySelectorAll("[data-bird-eye]")).toHaveLength(1);
  });

  it("gives way to Dipper's line once the run ends", async () => {
    const { chat, reads } = await openWaiting();
    await within(panel()).findByText("Waiting its turn");
    reads.detail = ENDED;
    chat.play({ type: "dipper", text: "Run of Shopify orders failed." });
    await waitFor(() => {
      expect(waitingLine()).toBeNull();
    });
    expect(within(panel()).getAllByText("Run of Shopify orders failed.")).toHaveLength(1);
  });

  it("goes once the run reads as ended, even when the conversation still lists it", async () => {
    const { chat, reads } = await openWaiting();
    await within(panel()).findByText("Waiting its turn");
    // Dipper's line came before the server stopped following the run.
    chat.play({ type: "dipper", text: "Run of Shopify orders failed." });
    const before = mocked(chat.api.get).mock.calls.length;
    reads.run = run("failed");
    await waitFor(
      () => {
        expect(waitingLine()).toBeNull();
      },
      { timeout: 7000 },
    );
    await waitFor(() => {
      expect(mocked(chat.api.get).mock.calls.length).toBeGreaterThan(before);
    });
  });

  it("gives way to the working line while the agent works", async () => {
    const { chat } = await openWaiting();
    await within(panel()).findByText("Waiting its turn");
    chat.play({ type: "run_start" });
    await waitFor(() => {
      expect(waitingLine()).toBeNull();
    });
    expect(within(panel()).getByText("Thinking…")).toBeTruthy();
  });
});

describe("the mark in Recent", () => {
  it("shows beside a conversation that waits on a run, and not beside others", async () => {
    await openWaiting();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Recent" }), { button: 0 });
    const waits = await screen.findByRole("menuitem", { name: new RegExp(TITLE, "u") });
    expect(within(waits).getByText("Waiting on a run")).toBeTruthy();
    const other = screen.getByRole("menuitem", { name: /Revenue/u });
    expect(within(other).queryByText("Waiting on a run")).toBeNull();
  });
});
