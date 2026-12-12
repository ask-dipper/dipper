// Writing while the agent works (concept/chat.md#a-run-in-progress): the message waits at the
// bottom until the agent reads it, can be taken back until then, and then sits where it joined.
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "bun:test";
import { spyOnGetter, mocked } from "../../../../../scripts/test/stubs.ts";
import { ApiError } from "../api.ts";
import { typeIn } from "../../../test/client/chat/ask-box-fixtures.ts";
import { loadMarkdown } from "./messages.tsx";
import { DETAIL } from "../../../test/client/chat/fake-chat-api.ts";
import { apply, ask, fakeChat, type FakeChat } from "../../../test/client/chat/panel-fixtures.tsx";
import { loadAskBox } from "./ask-box-lazy.tsx";

// The ask box draws at once when its editor has loaded, as it has after the first one shows.
beforeAll(loadAskBox);

beforeEach(() => {
  spyOnGetter(window.navigator, "userAgent").mockReturnValue("Macintosh");
});

afterEach(() => {
  apply.mockReset();
});

beforeAll(loadMarkdown);

const NOTE = "Reads after this step";

/** The chat with the agent at work on the first question, and a second written meanwhile. */
async function writtenMidRun(): Promise<FakeChat> {
  const chat = fakeChat();
  await ask(chat, "Revenue by week?");
  chat.open();
  await waitFor(() => {
    expect(chat.sent).toHaveLength(1);
  });
  chat.play({ type: "run_start" });
  chat.play({ type: "text", delta: "Let me look." });
  const box = screen.getByRole("textbox");
  typeIn(box, "By month, not week.");
  expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
  fireEvent.keyDown(box, { key: "Enter" });
  await waitFor(() => {
    expect(chat.sent).toHaveLength(2);
  });
  return chat;
}

/** The words of the chat's rows, in the order they are drawn. */
const transcript = (): string =>
  screen.getByRole("complementary", { name: "Ask Dipper" }).textContent;

it("leaves earlier messages in view while a reply grows, then follows again at the bottom", async () => {
  const chat = await writtenMidRun();
  const scroller = screen.getByText("Let me look.").closest<HTMLDivElement>(".overflow-y-auto");
  if (scroller === null) {
    throw new Error("The transcript is not scrollable.");
  }
  spyOnGetter(scroller, "clientHeight").mockReturnValue(300);
  const height = spyOnGetter(scroller, "scrollHeight").mockReturnValue(900);
  const scrollTo = vi.spyOn(scroller, "scrollTo");
  scroller.scrollTop = 350;
  fireEvent.scroll(scroller);

  height.mockReturnValue(1000);
  chat.play({ type: "text", delta: " More results are coming." });
  expect(scrollTo).not.toHaveBeenCalled();
  expect(scroller.scrollTop).toBe(350);

  scroller.scrollTop = 700;
  fireEvent.scroll(scroller);
  height.mockReturnValue(1100);
  chat.play({ type: "text", delta: " Here they are." });
  expect(scrollTo).toHaveBeenLastCalledWith({ top: 1100 });
});

describe("a message written while the agent works", () => {
  it("waits below the reply in progress, faded, until the agent reads it", async () => {
    const chat = await writtenMidRun();
    const text = transcript();
    expect(text.indexOf("By month, not week.")).toBeGreaterThan(text.indexOf("Let me look."));
    expect(text.indexOf("By month, not week.")).toBeGreaterThan(text.indexOf("Thinking…"));
    expect(screen.getByText(NOTE)).toBeTruthy();
    chat.play({ type: "placed", requestId: chat.sent[1]?.requestId ?? "" });
    chat.play({ type: "text", delta: "By month, then." });
    expect(screen.queryByText(NOTE)).toBeNull();
    const after = transcript();
    expect(after.indexOf("Let me look.")).toBeLessThan(after.indexOf("By month, not week."));
    expect(after.indexOf("By month, not week.")).toBeLessThan(after.indexOf("By month, then."));
  });

  it("shows a saved follow-up once after reconnecting without its placement event", async () => {
    const chat = await writtenMidRun();
    const [first, followUp] = chat.sent;
    if (first === undefined || followUp === undefined) {
      throw new Error("Expected both messages to have been sent.");
    }
    mocked(chat.api.get).mockResolvedValueOnce({
      ...DETAIL,
      history: [
        { type: "person", text: first.text, requestId: first.requestId },
        { type: "agent", text: "Let me look." },
        { type: "person", text: followUp.text, requestId: followUp.requestId },
      ],
    });
    chat.drop(false);
    chat.open();
    await waitFor(() => {
      expect(screen.queryByText(NOTE)).toBeNull();
      expect(screen.getAllByText(followUp.text)).toHaveLength(1);
      expect(screen.getAllByText(first.text)).toHaveLength(1);
    });
  });

  it("is taken back with Remove, and goes once the server says so", async () => {
    const chat = await writtenMidRun();
    const requestId = chat.sent[1]?.requestId ?? "";
    const waiting = screen.getByText(NOTE).closest("div");
    fireEvent.click(within(waiting ?? document.body).getByRole("button", { name: "Remove" }));
    expect(chat.api.withdraw).toHaveBeenCalledWith("c1", requestId);
    chat.play({ type: "withdrawn", requestId });
    expect(screen.queryByText("By month, not week.")).toBeNull();
  });

  it("shows why it couldn't be taken back, but not when the agent already read it", async () => {
    const chat = await writtenMidRun();
    mocked(chat.api.withdraw)
      .mockRejectedValueOnce(
        new ApiError("Dipper has already read this message.", { code: "conflict" }),
      )
      .mockRejectedValueOnce(new ApiError("Can't reach Dipper's server."));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => {
      expect(chat.api.withdraw).toHaveBeenCalledOnce();
    });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Couldn't remove this message. Can't reach Dipper's server.",
    );
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
  });
});
