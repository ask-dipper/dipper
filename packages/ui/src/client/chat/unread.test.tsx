// The unread dot: on the top bar's chat button and in the Recent list until the reply is on screen.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "bun:test";
import { mocked } from "../../../../../scripts/test/stubs.ts";
import { DETAIL } from "../../../test/client/chat/fake-chat-api.ts";
import { fakeChat, show } from "../../../test/client/chat/panel-fixtures.tsx";
import { withoutShown } from "./unread.tsx";

const REPLIED = { ...DETAIL, id: "c9", title: "How did last week compare?", unread: true };

describe("the unread dot", () => {
  it("shows on the chat button while a reply waits, and not when none does", async () => {
    const chat = fakeChat();
    mocked(chat.api.list).mockResolvedValue([REPLIED]);
    show(chat);
    await screen.findByRole("button", { name: "Open How did last week compare?" });
    await waitFor(() => {
      expect(within(screen.getByRole("banner")).getByText("Unread reply")).toBeDefined();
    });
    expect(chat.api.read).not.toHaveBeenCalled();
    cleanup();
    const quiet = fakeChat();
    mocked(quiet.api.list).mockResolvedValue([{ ...REPLIED, unread: false }]);
    show(quiet);
    await screen.findByRole("button", { name: "Open How did last week compare?" });
    expect(screen.queryByText("Unread reply")).toBeNull();
  });

  it("marks the reply read once its conversation is on screen in the panel", async () => {
    const chat = fakeChat();
    mocked(chat.api.list).mockResolvedValue([REPLIED]);
    mocked(chat.api.get).mockResolvedValue(REPLIED);
    mocked(chat.api.read).mockImplementation(async () => {
      mocked(chat.api.list).mockResolvedValue([{ ...REPLIED, unread: false }]);
      return Promise.resolve();
    });
    show(chat);
    fireEvent.click(await screen.findByRole("button", { name: "Open How did last week compare?" }));
    await waitFor(() => {
      expect(chat.api.read).toHaveBeenCalledWith("c9");
    });
    // The one on screen never shows the dot, even before the server answers.
    const panel = screen.getByRole("complementary", { name: "Ask Dipper" });
    expect(within(panel).queryByText("Unread reply")).toBeNull();
    await waitFor(() => {
      expect(screen.queryByText("Unread reply")).toBeNull();
    });
    expect(chat.api.read).toHaveBeenCalledOnce();
  });

  it("counts the conversation on screen as read", () => {
    const other = { ...REPLIED, id: "c2" };
    expect(withoutShown([REPLIED, other], "c9")).toEqual([{ ...REPLIED, unread: false }, other]);
  });
});
