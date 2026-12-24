import { expect, it } from "bun:test";
import { fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import type { ChatApi, ConversationSetting, Watcher } from "./chat-api.ts";
import { ChatSession } from "./chat-session.ts";
import { problemOf } from "./state.ts";
import { ApiError } from "../response.ts";

it("retries an earlier follow-up with its own request ID and page after a later send succeeds", async () => {
  const pending = Promise.withResolvers<undefined>();
  const failed = Promise.withResolvers<undefined>();
  const ids: string[] = [];
  let captures = 0;
  const session = new ChatSession({
    api: fakeChatApi({
      send: async (_id, message) => {
        ids.push(message.requestId);
        if (message.text === "first" && ids.length === 2) {
          await pending.promise;
        }
      },
    }),
    host: {
      pageContext: () => {
        captures += 1;
        return undefined;
      },
    },
  });
  const disconnect = session.connect();
  const unsubscribe = session.subscribe(() => {
    if (session.getSnapshot().retry !== undefined) {
      failed.resolve(undefined);
    }
  });
  try {
    session.select("c1");
    session.send({ text: "start" });
    session.send({ text: "first" });
    session.send({ text: "second" });
    pending.reject(new Error("response lost"));
    await failed.promise;
    session.getSnapshot().retry?.();
    expect(ids).toHaveLength(4);
    expect(ids[3]).toBe(ids[1]);
    expect(captures).toBe(3);
  } finally {
    unsubscribe();
    disconnect();
  }
});

/** A session on conversation c1, whose saves settle when the test says. */
async function opened(calls: Partial<ChatApi> = {}) {
  const saves: {
    id: string;
    setting: ConversationSetting;
    done: PromiseWithResolvers<undefined>;
  }[] = [];
  const change = async (id: string, setting: ConversationSetting): Promise<void> => {
    const done = Promise.withResolvers<undefined>();
    saves.push({ id, setting, done });
    await done.promise;
  };
  const session = new ChatSession({
    api: fakeChatApi({
      get: async (id) =>
        Promise.resolve({
          ...(await fakeChatApi().get(id)),
          speed: "standard",
          speeds: ["standard", "fast"],
          thinking: "low",
          thinkingLevels: ["low", "high"],
          approval: "manual",
          approvals: ["manual", "auto"],
        }),
      watch: (_id, watcher) => {
        queueMicrotask(watcher.onOpen);
        return () => undefined;
      },
      change,
      ...calls,
    }),
  });
  const disconnect = session.connect();
  await settled();
  const shown = () => session.getSnapshot();
  return { session, saves, shown, disconnect };
}

const settled = async (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

it("saves two settings at once, holding each control only while its own save runs", async () => {
  const { session, saves, shown, disconnect } = await opened();
  session.select("c1");
  await settled();
  shown().speed?.cycle();
  shown().thinking?.select("high");
  // Not offered here, already chosen, or being saved: none of these is sent.
  shown().approval?.select("all");
  shown().approval?.select("manual");
  shown().speed?.cycle();
  expect(saves.map(({ id, setting }) => ({ id, setting }))).toEqual([
    { id: "c1", setting: { speed: "fast" } },
    { id: "c1", setting: { thinking: "high" } },
  ]);
  expect(shown()).toMatchObject({
    speed: { speed: "standard", disabled: true },
    thinking: { level: "low", disabled: true },
    approval: { mode: "manual", disabled: false },
  });
  saves[0]?.done.resolve(undefined);
  await settled();
  expect(shown().speed?.disabled).toBe(false);
  expect(shown().thinking?.disabled).toBe(true);
  disconnect();
});

it("says which setting it couldn't change, and keeps the one in force", async () => {
  const { session, saves, shown, disconnect } = await opened();
  session.select("c1");
  await settled();
  const change = [
    () => shown().speed?.cycle(),
    () => shown().thinking?.select("high"),
    () => shown().approval?.select("auto"),
  ];
  const problems: unknown[] = [];
  for (const [index, ask] of change.entries()) {
    ask();
    saves[index]?.done.reject(new Error("offline"));
    await settled();
    problems.push(shown().view.problem);
  }
  expect(problems).toEqual([
    "Couldn't change the speed. Something went wrong.",
    "Couldn't change thinking level. Something went wrong.",
    "Couldn't change the approval mode. Something went wrong.",
  ]);
  expect(shown()).toMatchObject({
    speed: { speed: "standard", disabled: false },
    thinking: { level: "low", disabled: false },
    approval: { mode: "manual", disabled: false },
  });
  disconnect();
});

it("starts a chat with the settings picked before it, and the model's own thinking", async () => {
  const created: unknown[] = [];
  const { session, saves, shown, disconnect } = await opened({
    status: async () =>
      Promise.resolve({
        available: true,
        images: false,
        speeds: ["standard", "fast"],
        approvals: { default: "manual", modes: ["manual", "auto"] },
        models: [
          { id: "gpt-6.2-sol", thinking: { default: "medium", levels: ["low", "medium", "high"] } },
          { id: "gpt-6.3-astra", thinking: { default: "medium", levels: ["low", "medium"] } },
        ],
      }),
    create: async (options) => {
      created.push(options);
      return fakeChatApi().get("c1");
    },
  });
  expect(shown().thinking?.level).toBe("high");
  shown().thinking?.select("low");
  shown().speed?.cycle();
  shown().approval?.select("auto");
  // The model comes with its own thinking level, in place of the one picked for the last model.
  shown().model?.select("gpt-6.3-astra");
  expect(shown().thinking).toMatchObject({ level: "low", levels: ["low", "medium"] });
  shown().thinking?.select("medium");
  session.send({ text: "hello" });
  expect(created).toEqual([
    { speed: "fast", thinking: "medium", approval: "auto", model: "gpt-6.3-astra" },
  ]);
  expect(saves).toEqual([]);
  disconnect();
});

it("sees that an answer ended while nothing watched it, but trusts no idle before a run", async () => {
  let watcher: Watcher | undefined;
  const { session, shown, disconnect } = await opened({
    watch: (_id, watching) => {
      watcher = watching;
      queueMicrotask(watching.onOpen);
      return () => undefined;
    },
  });
  session.select("c1");
  session.send({ text: "How were sales?" });
  await settled();
  watcher?.onEvent({ type: "idle" });
  expect(shown().view.running).toBe(true);
  // The panel goes while chat is off, and comes back once the answer is done.
  disconnect();
  const again = session.connect();
  await settled();
  watcher?.onEvent({ type: "idle" });
  expect(shown().view.running).toBe(false);
  again();
});

/** A session on c1, showing a run, whose server the test takes down and brings back. */
async function onServer(code?: string) {
  let down = false;
  const watchers: Watcher[] = [];
  const { session, shown, disconnect } = await opened({
    get: async (id) =>
      down
        ? Promise.reject(new ApiError("Can't reach Dipper's server.", { code }))
        : fakeChatApi().get(id),
    send: async () => Promise.reject(new ApiError("The message wasn't sent.")),
    watch: (_id, watching) => {
      watchers.push(watching);
      return () => undefined;
    },
  });
  session.select("c1");
  watchers.at(-1)?.onOpen();
  await settled();
  watchers.at(-1)?.onEvent({ type: "run_start" });
  return {
    session,
    disconnect,
    state: () => ({ running: shown().view.running, problem: problemOf(shown().view) }),
    drop: async () => {
      down = true;
      watchers.at(-1)?.onDrop(true);
      await settled();
    },
    /** Waits for the chat to open another stream, and opens it. */
    reopen: async (readable: boolean) => {
      while (watchers.length === 1) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      down = !readable;
      watchers.at(-1)?.onOpen();
      await settled();
    },
  };
}

it("keeps a run going while the server is away, and drops the line once it is back", async () => {
  const { state, drop, reopen, disconnect } = await onServer();
  await drop();
  expect(state()).toEqual({
    running: true,
    problem: "The chat connection closed. Reconnecting…",
  });
  await reopen(false);
  expect(state()).toEqual({ running: true, problem: "Can't reach Dipper's server." });
  await reopen(true);
  expect(state()).toEqual({ running: true, problem: undefined });
  disconnect();
});

it("keeps a failed send's error through a drop and the read that follows", async () => {
  const { session, state, drop, reopen, disconnect } = await onServer();
  session.send({ text: "And returns?" });
  await settled();
  await drop();
  await reopen(true);
  expect(state().problem).toBe("The message wasn't sent.");
  disconnect();
});

it("drops a failed read's error once the person sends a message", async () => {
  const { session, state, drop, reopen, disconnect } = await onServer();
  await drop();
  await reopen(false);
  expect(state().problem).toBe("Can't reach Dipper's server.");
  session.send({ text: "And returns?" });
  expect(state()).toEqual({ running: true, problem: undefined });
  disconnect();
});

it.each(["forbidden", "not_found"])("ends the run and says why on %s", async (code) => {
  const { state, drop, disconnect } = await onServer(code);
  await drop();
  expect(state()).toEqual({ running: false, problem: "Can't reach Dipper's server." });
  disconnect();
});
