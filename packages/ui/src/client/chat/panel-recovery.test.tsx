// How the chat panel recovers: a send that failed, a stream that closed, and charts that need to
// hear of an event the agent changed, and a / menu that needs to hear of a skill it published.
import { fireEvent, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "bun:test";
import { spyOnGetter, mocked } from "../../../../../scripts/test/stubs.ts";
import { ApiError } from "../api.ts";
import { useDraftChanges, useEventsChanges, useWrites } from "../data/change-signal.ts";
import { typeIn } from "../../../test/client/chat/ask-box-fixtures.ts";
import { apply, ask, fakeChat } from "../../../test/client/chat/panel-fixtures.tsx";
import { DETAIL } from "../../../test/client/chat/fake-chat-api.ts";
import type { HistoryItem } from "@dipper/agent/browser";
import { loadAskBox } from "./ask-box-lazy.tsx";

// The ask box draws at once when its editor has loaded, as it has after the first one shows.
beforeAll(loadAskBox);

beforeEach(() => {
  spyOnGetter(window.navigator, "userAgent").mockReturnValue("Macintosh");
});

afterEach(() => {
  apply.mockReset();
});

describe("the chat panel", () => {
  it("sends a message that failed again under the same ID, so it is never posted twice", async () => {
    const chat = fakeChat();
    mocked(chat.api.send)
      .mockRejectedValueOnce(new ApiError("Dipper didn't answer within 30 seconds."))
      .mockRejectedValueOnce(new ApiError("Dipper didn't answer within 30 seconds."));
    await ask(chat, "Revenue?");
    chat.open();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(chat.api.send).toHaveBeenCalledTimes(2);
    });
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(chat.sent).toHaveLength(1);
    });
    const sent = mocked(chat.api.send).mock.calls.map(([, message]) => message.requestId);
    expect(new Set(sent).size).toBe(1);
  });

  it("keeps an activity row open when a new row is inserted above it", async () => {
    const chat = fakeChat();
    const history: HistoryItem[] = [
      { type: "person", text: "What sold?" },
      { type: "tool", callId: "data", tool: "query.run" },
      { type: "tool_result", callId: "data", ok: true },
    ];
    mocked(chat.api.get).mockResolvedValue({ ...DETAIL, history });
    await ask(chat, "And recently?");
    chat.open();
    const name = "View activity · 1 step";
    const activity = await screen.findByRole("button", { name });
    fireEvent.click(activity);
    expect(activity.getAttribute("aria-expanded")).toBe("true");
    mocked(chat.api.get).mockResolvedValue({
      ...DETAIL,
      history: [{ type: "dipper", text: "The data is ready." }, ...history],
    });
    chat.play({ type: "run_end" });
    await screen.findByText("The data is ready.");
    expect(screen.getByRole("button", { name })).toBe(activity);
    expect(activity.getAttribute("aria-expanded")).toBe("true");
  });

  it("asks for the conversation when its stream closes for good, which shows why", async () => {
    const chat = fakeChat();
    await ask(chat, "Revenue?");
    chat.open();
    mocked(chat.api.get).mockRejectedValueOnce(new ApiError("Sign in first."));
    chat.drop(true);
    expect((await screen.findByRole("alert")).textContent).toContain("Sign in first.");
  });

  it("reopens a closed stream before sending the next message", async () => {
    const chat = fakeChat();
    await ask(chat, "Revenue?");
    chat.open();
    await waitFor(() => {
      expect(chat.sent).toHaveLength(1);
    });
    chat.play({ type: "run_end" });
    chat.drop(true);
    const box = screen.getByRole("textbox");
    typeIn(box, "And yesterday?");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(chat.api.watch).toHaveBeenCalledTimes(2);
    expect(chat.sent).toHaveLength(1);
    chat.open();
    await waitFor(() => {
      expect(chat.sent).toHaveLength(2);
    });
    chat.play({ type: "text", delta: "Yesterday's answer." });
    expect(await screen.findByText("Yesterday's answer.")).toBeTruthy();
  });

  it("tells open charts when the agent changed the brand's events", async () => {
    const changes = renderHook(useEventsChanges);
    const before = changes.result.current;
    const chat = fakeChat();
    await ask(chat, "Add the spring sale.");
    chat.open();
    chat.play({ type: "tool_end", callId: "t1", tool: "event.list", ok: true });
    chat.play({ type: "tool_end", callId: "t2", tool: "event.publish", ok: false, wrote: true });
    expect(changes.result.current).toBe(before);
    chat.play({ type: "tool_end", callId: "t3", tool: "event.publish", ok: true, wrote: true });
    expect(changes.result.current).toBe(before + 1);
  });

  it("tells an open app's page when the agent changed an app, not when it only read one", async () => {
    const changes = renderHook(useDraftChanges);
    const before = changes.result.current;
    const chat = fakeChat();
    await ask(chat, "Make the chart taller.");
    chat.open();
    chat.play({ type: "tool_end", callId: "t1", tool: "app.get", ok: true });
    chat.play({ type: "tool_end", callId: "t2", tool: "app.draft.get", ok: true });
    expect(changes.result.current).toBe(before);
    chat.play({ type: "tool_end", callId: "t3", tool: "app.layout.resize", ok: true, wrote: true });
    expect(changes.result.current).toBe(before + 1);
  });

  it("tells every loaded view when the agent changed anything", async () => {
    const writes = renderHook(useWrites);
    const before = writes.result.current;
    const chat = fakeChat();
    await ask(chat, "Make the margins app green.");
    chat.open();
    chat.play({ type: "tool_end", callId: "t1", tool: "app.list", ok: true });
    expect(writes.result.current).toBe(before);
    chat.play({ type: "tool_end", callId: "t2", tool: "app.set", ok: true, wrote: true });
    expect(writes.result.current).toBe(before + 1);
  });

  it("lists a skill the agent published in the / menu", async () => {
    const chat = fakeChat();
    const weekly = {
      name: "weekly-review",
      kind: "client" as const,
      description: "Last week against the week before.",
    };
    const skills = vi.fn(async () => Promise.resolve([weekly]));
    skills.mockResolvedValueOnce([]);
    const api = { ...chat.api, skills };
    await ask({ ...chat, api }, "Save this as a skill.");
    chat.open();
    chat.play({ type: "tool_end", callId: "t1", tool: "skill.publish", ok: true, wrote: true });
    await waitFor(() => {
      expect(skills).toHaveBeenCalledTimes(2);
    });
    typeIn(screen.getByRole("textbox"), "/");
    expect((await screen.findByRole("option", { name: /weekly-review/ })).textContent).toContain(
      "Last week against the week before.",
    );
  });
});
