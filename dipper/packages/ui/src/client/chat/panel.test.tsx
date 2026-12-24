import type { HistoryItem } from "@dipper/agent/browser";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it } from "bun:test";
import { fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import { fakeApi } from "../../../test/client/fake-api.ts";
import type { ChatController } from "./chat-controller.ts";
import { ChatPanel } from "./panel.tsx";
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

const CHAT: ChatController = {
  conversations: [],
  current: "c1",
  view: { ...EMPTY_VIEW, conversation: "c1", history: HISTORY },
  send: none,
  answer: async () => Promise.resolve(),
  stop: none,
  withdraw: none,
  retry: none,
  select: none,
  startNew: none,
  remove: async () => Promise.resolve(),
  refresh: none,
  readAgain: none,
};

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
      analyses: ["Orders grew.", "Returns fell."].map((verdict) => ({
        label: "Analysis" as const,
        verdict,
        strength: { label: "Change", value: 3, p_value: null },
        confidence: { label: "Clear trend", value: null, p_value: 0.001 },
        method: { name: "Mann-Kendall", points: 8, settings: {}, notes: [] },
        warnings: [],
        table: { columns: [], rows: [], truncated: false },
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
  fireEvent.click(await screen.findByRole("button", { name: /View activity/u }));
  expect(await screen.findByText("Orders grew.")).toBeDefined();
  expect(await screen.findByText("Returns fell.")).toBeDefined();
  expect(screen.getByText(/2 more results from the script aren’t shown/u)).toBeDefined();
  expect(container.querySelectorAll('img[src*="7."]')).toHaveLength(2);
});
