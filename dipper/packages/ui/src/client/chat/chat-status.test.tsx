// Whether the shell has chat, as an admin turns it on. It uses the real chat calls, which keep the
// server's first answer, over a made-up server.
import type { StreamEvent } from "@dipper/agent/browser";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, spyOn } from "bun:test";
import type { ReactNode } from "react";
import { AI_NEW, sampleAi } from "../../../stories/sample-ai.ts";
import { sampleApi } from "../../../stories/sample.ts";
import { followedByChat } from "../pages/settings/api/page-state.ts";
import { fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import { useAnswers, useDraftChanges, useWrites } from "../data/change-signal.ts";
import { openAppStore } from "../data/open-app.ts";
import { chatApi, forgetStatus, type Watcher } from "./chat-api.ts";
import { useChatDock } from "./dock.tsx";
import { useChat, useChatSession } from "./use-chat.ts";

const noop = (): void => undefined;

let available = false;
let asked = 0;

beforeEach(() => {
  available = false;
  asked = 0;
  forgetStatus();
  const answer = async (input: string | URL | Request): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.endsWith("/api/chat")) {
      return Promise.resolve(Response.json({ ok: true, result: [] }));
    }
    asked += 1;
    return Promise.resolve(Response.json({ ok: true, result: { available, images: false } }));
  };
  spyOn(globalThis, "fetch").mockImplementation(answer);
});
afterEach(() => {
  spyOn(globalThis, "fetch").mockRestore();
});

const PERSON = {
  editor: false,
  copyId: false,
  writesSkills: false,
  makesNotebooks: false,
  pins: { pinned: [], recent: [] },
};

function Shell(): ReactNode {
  const { toggle } = useChatDock(chatApi, PERSON);
  return toggle === undefined ? <p>No chat</p> : <button type="button">Ask</button>;
}

it("has chat as soon as Settings turns it on", async () => {
  render(<Shell />);
  await waitFor(() => {
    expect(asked).toBe(1);
  });
  expect(screen.getByText("No chat")).toBeTruthy();
  available = true;
  await act(async () => {
    await followedByChat(sampleApi(sampleAi(AI_NEW))).setAiModels({
      regular: { model: AI_NEW.regular.model },
    });
  });
  expect(await screen.findByRole("button", { name: "Ask" })).toBeTruthy();
});

it("has chat once the person comes back to a tab where it was off", async () => {
  render(<Shell />);
  await waitFor(() => {
    expect(asked).toBe(1);
  });
  await act(async () => Promise.resolve());
  available = true;
  act(() => {
    window.dispatchEvent(new Event("focus"));
  });
  expect(await screen.findByRole("button", { name: "Ask" })).toBeTruthy();
});

it("has no chat once the person comes back to a tab after an admin turned it off", async () => {
  available = true;
  render(<Shell />);
  expect(await screen.findByRole("button", { name: "Ask" })).toBeTruthy();
  available = false;
  act(() => {
    window.dispatchEvent(new Event("focus"));
  });
  expect(await screen.findByText("No chat")).toBeTruthy();
});

/** Opens a conversation, and answers with what its stream sends events to. */
async function openChat(): Promise<(event: StreamEvent) => void> {
  let watcher: Watcher | undefined;
  const api = fakeChatApi({
    watch: (_id, watching) => {
      watcher = watching;
      return () => undefined;
    },
  });
  const [store, list] = [openAppStore(), { conversations: [], failure: undefined, refresh: noop }];
  function Chat(): ReactNode {
    const chat = useChat(api, useChatSession(api, store, noop), list);
    return (
      <button
        type="button"
        onClick={() => {
          chat.select("c1");
        }}
      >
        Open
      </button>
    );
  }
  render(<Chat />);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    await Promise.resolve();
  });
  return (event) => {
    act(() => watcher?.onEvent(event));
  };
}

it("asks about chat again after the agent changes the models", async () => {
  available = true;
  await chatApi.status();
  const send = await openChat();
  const ran = { type: "tool_end", callId: "1", ok: true, wrote: true } as const;
  send({ ...ran, tool: "app.set" });
  await chatApi.status();
  expect(asked).toBe(1);
  send({ ...ran, tool: "ai.models.set" });
  await chatApi.status();
  expect(asked).toBe(2);
});

it("reads again what a script changed, even when the script then failed", async () => {
  const seen = renderHook(() => ({ drafts: useDraftChanges(), writes: useWrites() }));
  const before = seen.result.current;
  const send = await openChat();
  const ran = { type: "tool_end", callId: "1", tool: "code.run", wrote: true } as const;
  send({ ...ran, ok: false });
  expect(seen.result.current).toEqual(before);
  send({ ...ran, ok: false, changed: ["app.edit"] });
  expect(seen.result.current.drafts).not.toEqual(before.drafts);
  expect(seen.result.current.writes).not.toEqual(before.writes);
});

it("says when an answer ended, without having every page read again", async () => {
  const seen = renderHook(() => ({ answers: useAnswers(), writes: useWrites() }));
  const before = seen.result.current;
  const send = await openChat();
  send({ type: "run_start" });
  expect(seen.result.current).toEqual(before);
  send({ type: "run_end" });
  expect(seen.result.current).toEqual({ ...before, answers: before.answers + 1 });
});

it("asks about chat again once the server refuses because it went off", async () => {
  available = true;
  render(<Shell />);
  expect(await screen.findByRole("button", { name: "Ask" })).toBeTruthy();
  await act(async () => Promise.resolve());
  available = false;
  spyOn(globalThis, "fetch").mockImplementationOnce(async () =>
    Promise.resolve(
      Response.json(
        { ok: false, error: { code: "not_set_up", message: "An admin turned AI chat off." } },
        { status: 503 },
      ),
    ),
  );
  const refused = await chatApi.abort("c1").catch((error: unknown) => error);
  expect(refused).toMatchObject({ message: "An admin turned AI chat off." });
  expect(await screen.findByText("No chat")).toBeTruthy();
  expect(asked).toBe(2);
});
