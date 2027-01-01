import type { HistoryItem } from "@dipper/agent/browser";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it } from "bun:test";
import { sampleChatController } from "../../../test/client/chat/sample-chat.ts";
import { fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import { fakeApi } from "../../../test/client/fake-api.ts";
import { reportPageOpened } from "../data/change-signal.ts";
import type { ChatController } from "./chat-controller.ts";
import { ChatPanel, InboxConversation } from "./panel.tsx";
import { EMPTY_VIEW } from "./state.ts";

const none = (): void => undefined;

const HISTORY: HistoryItem[] = [
  { type: "person", text: "Build a margin app" },
  { type: "tool", callId: "a", tool: "app.custom.edit" },
  {
    type: "tool_result",
    callId: "a",
    ok: true,
    customPreview: {
      app: "margin-lab",
      title: "Margin Lab",
      version: 2,
      published: false,
      path: "/apps/margin-lab",
    },
  },
];

const CHAT: ChatController = sampleChatController({
  current: "c1",
  view: { ...EMPTY_VIEW, conversation: "c1", history: HISTORY },
  retry: () => undefined,
});

const SANDBOX = fakeApi({
  bundleCustomApp: async () =>
    Promise.resolve({
      id: "margin-lab",
      draft: true,
      runtime: "v1",
      hash: "h2",
      scriptHash: "sha256-test",
      html: "<!doctype html><html><body></body></html>",
    }),
});

it("restores the popup when the agent opens the current page again", () => {
  render(<ChatPanel api={fakeChatApi()} chat={CHAT} onClose={none} sandboxApi={SANDBOX} />);
  const expand = () => screen.getByRole("button", { name: "Expand chat" });
  fireEvent.click(expand());
  expect(screen.queryByRole("separator", { name: "Chat width" })).toBeNull();
  act(reportPageOpened);
  expect(expand()).toBeTruthy();
});

it.each(["dock", "full page"])(
  "keeps the draft, its images, and the scroll when a preview opens and closes in the %s",
  async (size) => {
    const { container } = render(
      <ChatPanel api={fakeChatApi()} chat={CHAT} onClose={none} sandboxApi={SANDBOX} />,
    );
    const box = await screen.findByRole("textbox");
    if (size === "full page") {
      fireEvent.click(screen.getByRole("button", { name: "Expand chat" }));
    }
    const paragraph = document.createElement("p");
    paragraph.textContent = "half a thought";
    box.replaceChildren(paragraph);
    const input = container.querySelector('input[type="file"]');
    if (input === null) {
      throw new Error("The ask box has no file input.");
    }
    fireEvent.change(input, {
      target: { files: [new File(["a,b\n1,2"], "costs.csv", { type: "text/csv" })] },
    });
    await screen.findByText("costs.csv");
    const scroller = container.querySelector(".overscroll-contain");
    const kept = async (): Promise<void> => {
      expect(screen.getByRole("textbox")).toBe(box);
      await waitFor(() => {
        expect(document.activeElement === box).toBe(true);
      });
      expect(box.textContent).toBe("half a thought");
      expect(screen.getByText("costs.csv")).toBeDefined();
      expect(container.querySelector(".overscroll-contain")).toBe(scroller);
    };

    const opener = screen.getByRole("button", { name: "Open live preview" });
    opener.focus();
    fireEvent.click(opener);
    await screen.findByTitle("Margin Lab");
    await kept();
    const closer = screen.getByRole("button", { name: "Close live preview" });
    closer.focus();
    fireEvent.click(closer);
    expect(screen.queryByTitle("Margin Lab")).toBeNull();
    await kept();
  },
);

it("shows what a script found and every picture it brought back, and counts the cards left out", async () => {
  const history: HistoryItem[] = [
    { type: "person", text: "Which metrics are growing?" },
    { type: "tool", callId: "s", tool: "code.run" },
    {
      type: "tool_result",
      callId: "s",
      ok: true,
      analyses: ["Orders grew.", "Returns fell."].map((summary) => ({
        label: "Custom calculation" as const,
        function: "builtins.stats.trend",
        summary,
        warnings: [],
        values: {},
        tables: {},
        ms: 3,
      })),
      analysesLeftOut: 2,
      images: [
        { ref: "7.0", mimeType: "image/jpeg" },
        { ref: "7.1", mimeType: "image/jpeg" },
      ],
    },
    { type: "agent", text: "Orders are.", entryId: "8" },
  ];
  const chat = { ...CHAT, view: { ...CHAT.view, history } };
  const { container } = render(
    <ChatPanel api={fakeChatApi()} chat={chat} onClose={none} sandboxApi={SANDBOX} />,
  );
  const activity = await screen.findByRole("button", { name: /View activity/u });
  await act(async () => {
    fireEvent.click(activity);
    // Let the lazy import finish before looking for the rendered results.
    await import("./function-card.tsx");
  });
  expect(await screen.findByText("Orders grew.")).toBeDefined();
  expect(await screen.findByText("Returns fell.")).toBeDefined();
  expect(screen.getByText(/2 more results from the script aren’t shown/u)).toBeDefined();
  expect(container.querySelectorAll('img[src*="7."]')).toHaveLength(2);
});

it("says which keys open and close the panel, but not in Inbox, where they don't", async () => {
  const says = /opens and closes this panel/;
  const panel = render(<ChatPanel api={fakeChatApi()} chat={CHAT} onClose={none} />);
  expect(await screen.findByText(says)).toBeDefined();
  panel.unmount();
  render(<InboxConversation api={fakeChatApi()} chat={CHAT} off={undefined} onEscape={none} />);
  await screen.findByRole("textbox");
  expect(screen.queryByText(says)).toBeNull();
});

it.each(["panel", "Inbox"])(
  "keeps a dismissed plan in the right conversation in the %s",
  (place) => {
    const api = fakeChatApi();
    const history: HistoryItem[] = [
      { type: "person", text: "Compare the two months." },
      {
        type: "tool_result",
        callId: "plan-1",
        ok: true,
        plan: {
          title: "Compare monthly sales",
          steps: [
            { text: "Read the totals", status: "done" },
            { text: "Compare each region", status: "running" },
          ],
        },
      },
    ];
    const thread = (current: string) => {
      const chat = { ...CHAT, current, view: { ...EMPTY_VIEW, history, conversation: current } };
      return place === "panel" ? (
        <ChatPanel api={api} chat={chat} onClose={none} />
      ) : (
        <InboxConversation api={api} chat={chat} off={undefined} onEscape={none} />
      );
    };
    const toggle = { name: /Compare monthly sales/u, expanded: false };
    const { rerender } = render(thread("first"));
    fireEvent.click(screen.getByRole("button", toggle));
    fireEvent.click(screen.getByRole("button", { name: "Move plan to transcript" }));
    expect(screen.queryByRole("button", toggle)).toBeNull();
    expect(screen.getByRole("heading", { name: "Compare monthly sales" })).toBeDefined();
    rerender(thread("second"));
    expect(screen.getByRole("button", toggle)).toBeDefined();
    rerender(thread("first"));
    expect(screen.queryByRole("button", toggle)).toBeNull();
  },
);

it("only offers to retry a failed follow-up while the agent is still working", () => {
  const api = fakeChatApi();
  const sent: string[] = [];
  const thread = (unsent?: string) => {
    const view = {
      ...CHAT.view,
      problem: "Could not send the message.",
      running: true,
      unsent: unsent === undefined ? undefined : { text: unsent },
    };
    const chat = { ...CHAT, view, retry: () => sent.push(view.unsent?.text ?? "") };
    return <ChatPanel api={api} chat={chat} onClose={none} />;
  };
  const { rerender } = render(thread());
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  rerender(thread("What about March?"));
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(sent).toEqual(["What about March?"]);
});

it("opens a conversation from when Dipper saved preferences, without its receipt", async () => {
  // What was saved then is still in its history, and no longer has a card of its own.
  const saved = { memory: { action: "added", category: "store", revision: 1 } };
  const history: HistoryItem[] = [
    { type: "person", text: "I always look at the US store." },
    { type: "tool", callId: "m", tool: "memory.learn" },
    { type: "tool_result", callId: "m", ok: true, ...saved },
    { type: "agent", text: "Noted." },
  ];
  const chat = { ...CHAT, view: { ...CHAT.view, history } };
  render(<ChatPanel api={fakeChatApi()} chat={chat} onClose={none} sandboxApi={SANDBOX} />);
  expect(await screen.findByText("Noted.")).toBeDefined();
  expect(screen.queryByText(/Remembered for you/u)).toBeNull();
});
