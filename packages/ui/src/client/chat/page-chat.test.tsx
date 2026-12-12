// The chat as a page reaches it: Home's recent conversations and ask box open the panel.
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "bun:test";
import { mocked } from "../../../../../scripts/test/stubs.ts";
import { ApiError } from "../api.ts";
import { typeIn } from "../../../test/client/chat/ask-box-fixtures.ts";
import { loadMarkdown } from "./messages.tsx";
import { DETAIL } from "../../../test/client/chat/fake-chat-api.ts";
import {
  APRIL_BAR,
  fakeChat,
  GROSS_SALES_NODE,
  show,
} from "../../../test/client/chat/panel-fixtures.tsx";
import { loadAskBox } from "./ask-box-lazy.tsx";

// The ask box draws at once when its editor has loaded, as it has after the first one shows.
beforeAll(loadAskBox);

describe("the chat from a page", () => {
  beforeAll(loadMarkdown);

  it("opens one of the person's conversations in the panel", async () => {
    const chat = fakeChat();
    const earlier = { ...DETAIL, id: "c9", title: "How did last week compare?" };
    mocked(chat.api.list).mockResolvedValue([earlier]);
    mocked(chat.api.get).mockResolvedValue({
      ...earlier,
      history: [
        { type: "person", text: "How did last week compare?" },
        { type: "agent", text: "Net revenue rose." },
      ],
    });
    show(chat);
    fireEvent.click(await screen.findByRole("button", { name: "Open How did last week compare?" }));
    expect(screen.getByRole("complementary", { name: "Ask Dipper" })).toBeDefined();
    await waitFor(() => {
      expect(chat.api.watch).toHaveBeenCalledWith("c9", expect.anything());
    });
    chat.open();
    expect(await screen.findByText("Net revenue rose.")).toBeDefined();
    // Opening it again keeps what the panel shows.
    fireEvent.click(screen.getByRole("button", { name: "Open How did last week compare?" }));
    expect(screen.getByText("Net revenue rose.")).toBeDefined();
    expect(chat.api.create).not.toHaveBeenCalled();
  });

  it("tells the page when the conversations didn't load, and loads them again", async () => {
    const chat = fakeChat();
    const earlier = { ...DETAIL, id: "c9", title: "How did last week compare?" };
    mocked(chat.api.list)
      .mockRejectedValueOnce(new ApiError("Can't reach Dipper's server."))
      .mockResolvedValue([earlier]);
    show(chat);
    const again = await screen.findByRole("button", {
      name: "Load again: Can't reach Dipper's server.",
    });
    fireEvent.click(again);
    expect(
      await screen.findByRole("button", { name: "Open How did last week compare?" }),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: /^Load again/ })).toBeNull();
  });

  it("opens the composer without sending and attaches the frozen selection to the question", async () => {
    const chat = fakeChat();
    show(chat);
    await screen.findByRole("button", { name: "Ask" });
    fireEvent.click(screen.getByRole("button", { name: "Ask about this value" }));
    expect(await screen.findByText(APRIL_BAR.label)).toBeDefined();
    expect(chat.api.create).not.toHaveBeenCalled();
    const frozen = structuredClone(APRIL_BAR);
    Object.assign(APRIL_BAR.inputs, { channel: ["Referral"] });
    try {
      typeIn(screen.getByRole("textbox"), "Why did this change?");
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
      await waitFor(() => {
        expect(chat.api.watch).toHaveBeenCalled();
      });
      chat.open();
      await waitFor(() => {
        expect(chat.sent[0]).toMatchObject({
          text: "Why did this change?",
          bar: frozen,
          page: { inputs: { channel: "Online store" } },
        });
      });
      expect(screen.getAllByText(APRIL_BAR.label)).toHaveLength(1);
      expect(screen.queryByRole("button", { name: "Remove bar selection" })).toBeNull();
    } finally {
      Object.assign(APRIL_BAR.inputs, frozen.inputs);
    }
  });

  it("does not send the selection after its chip is removed", async () => {
    const chat = fakeChat();
    show(chat);
    await screen.findByRole("button", { name: "Ask" });
    fireEvent.click(screen.getByRole("button", { name: "Ask about this value" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove bar selection" }));
    expect(screen.queryByText(APRIL_BAR.label)).toBeNull();
    typeIn(screen.getByRole("textbox"), "Why did this change?");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => {
      expect(chat.api.watch).toHaveBeenCalled();
    });
    chat.open();
    await waitFor(() => {
      expect(chat.sent[0]?.text).toBe("Why did this change?");
    });
    expect(chat.sent[0]).not.toHaveProperty("bar");
  });

  it("opens the composer without sending and attaches a frozen node selection", async () => {
    const chat = fakeChat();
    show(chat);
    await screen.findByRole("button", { name: "Ask" });
    fireEvent.click(screen.getByRole("button", { name: "Ask about this node" }));
    expect(await screen.findByText(GROSS_SALES_NODE.label)).toBeDefined();
    expect(chat.api.create).not.toHaveBeenCalled();
    const frozen = structuredClone(GROSS_SALES_NODE);
    Object.assign(GROSS_SALES_NODE.inputs, { channel: ["Referral"] });
    try {
      typeIn(screen.getByRole("textbox"), "Why did gross sales dip?");
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
      await waitFor(() => {
        expect(chat.api.watch).toHaveBeenCalled();
      });
      chat.open();
      await waitFor(() => {
        expect(chat.sent[0]).toMatchObject({
          text: "Why did gross sales dip?",
          node: frozen,
          page: { inputs: { channel: "Online store" } },
        });
      });
      expect(screen.getAllByText(GROSS_SALES_NODE.label)).toHaveLength(1);
      expect(screen.queryByRole("button", { name: "Remove node selection" })).toBeNull();
    } finally {
      Object.assign(GROSS_SALES_NODE.inputs, frozen.inputs);
    }
  });

  it("does not send the node selection after its chip is removed", async () => {
    const chat = fakeChat();
    show(chat);
    await screen.findByRole("button", { name: "Ask" });
    fireEvent.click(screen.getByRole("button", { name: "Ask about this node" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove node selection" }));
    expect(screen.queryByText(GROSS_SALES_NODE.label)).toBeNull();
    typeIn(screen.getByRole("textbox"), "Why did gross sales dip?");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => {
      expect(chat.api.watch).toHaveBeenCalled();
    });
    chat.open();
    await waitFor(() => {
      expect(chat.sent[0]?.text).toBe("Why did gross sales dip?");
    });
    expect(chat.sent[0]).not.toHaveProperty("node");
  });

  it("replaces a pending page question and sends only to the new conversation", async () => {
    const chat = fakeChat();
    const pending = Promise.withResolvers<typeof DETAIL>();
    mocked(chat.api.create)
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ ...DETAIL, id: "c2" });
    show(chat);
    await screen.findByRole("button", { name: "Ask" });
    const ask = screen.getByRole("button", { name: "Ask from the page" });
    fireEvent.click(ask);
    fireEvent.click(ask);
    await waitFor(() => {
      expect(chat.api.watch).toHaveBeenCalledWith("c2", expect.anything());
    });
    chat.open();
    await act(async () => {
      pending.resolve(DETAIL);
      await pending.promise;
    });
    expect(chat.api.remove).toHaveBeenCalledExactlyOnceWith(DETAIL.id);
    expect(chat.api.send).toHaveBeenCalledExactlyOnceWith(
      "c2",
      expect.objectContaining({ text: "Returns this week?" }),
    );
  });

  it("asks a question from the page in a new conversation", async () => {
    const chat = fakeChat();
    mocked(chat.api.list).mockResolvedValue([{ ...DETAIL, id: "old", title: "Old chat" }]);
    show(chat);
    fireEvent.click(await screen.findByRole("button", { name: "Open Old chat" }));
    expect(chat.api.watch).toHaveBeenCalledWith("old", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Ask from the page" }));
    await waitFor(() => {
      expect(chat.api.watch).toHaveBeenCalledWith("c1", expect.anything());
    });
    chat.open();
    await waitFor(() => {
      expect(chat.sent.map((message) => message.text)).toEqual(["Returns this week?"]);
    });
    expect(screen.getByRole("complementary", { name: "Ask Dipper" })).toBeDefined();
  });
});
