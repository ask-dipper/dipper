import { expect, it } from "bun:test";
import { fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import type { ConversationDetail } from "@dipper/agent/browser";
import { ApiError } from "../response.ts";
import type { ChatApi, ConversationSetting, Watcher } from "./chat-api.ts";
import { ChatSession } from "./chat-session.ts";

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

it("hides the approval picker when only Manual is available", async () => {
  const { shown, disconnect } = await opened({
    status: async () =>
      Promise.resolve({
        available: true,
        images: false,
        approvals: { default: "manual", modes: ["manual"] },
      }),
  });
  expect(shown().approval).toBeUndefined();
  disconnect();
});

it("holds approval changes while a save runs", async () => {
  const { session, saves, shown, disconnect } = await opened();
  session.select("c1");
  await settled();
  // Already chosen or being saved.
  shown().approval?.select("manual");
  shown().approval?.select("auto");
  shown().approval?.select("auto");
  expect(saves.map(({ id, setting }) => ({ id, setting }))).toEqual([
    { id: "c1", setting: { approval: "auto" } },
  ]);
  expect(shown()).toMatchObject({
    approval: { mode: "manual", disabled: true },
  });
  saves[0]?.done.resolve(undefined);
  await settled();
  expect(shown().approval?.disabled).toBe(false);
  disconnect();
});

it("says which setting it couldn't change, and keeps the one in force", async () => {
  const { session, saves, shown, disconnect } = await opened();
  session.select("c1");
  await settled();
  shown().approval?.select("auto");
  saves[0]?.done.reject(new Error("offline"));
  await settled();
  expect(shown().view.problem).toBe("Couldn't change the approval mode. Something went wrong.");
  expect(shown()).toMatchObject({
    approval: { mode: "manual", disabled: false },
  });
  disconnect();
});

it("starts a chat with only the chosen approval mode", async () => {
  const created: unknown[] = [];
  const { session, saves, shown, disconnect } = await opened({
    status: async () =>
      Promise.resolve({
        available: true,
        images: false,
        approvals: { default: "manual", modes: ["manual", "auto"] },
      }),
    create: async (options) => {
      created.push(options);
      return fakeChatApi().get("c1");
    },
  });
  shown().approval?.select("auto");
  session.send({ text: "hello" });
  expect(created).toEqual([{ approval: "auto" }]);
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

const said = (text: string): ConversationDetail["history"] => [
  { type: "person", text, requestId: text },
];

/** A session whose reads settle when the test says, oldest first, and whose streams never open. */
async function reading(calls: Partial<ChatApi> = {}) {
  const reads: { id: string; done: PromiseWithResolvers<ConversationDetail["history"]> }[] = [];
  const watchers = new Map<string, Watcher>();
  const session = await opened({
    get: async (id) => {
      const done = Promise.withResolvers<ConversationDetail["history"]>();
      reads.push({ id, done });
      return { ...(await fakeChatApi().get(id)), id, history: await done.promise };
    },
    watch: (id, watcher) => {
      watchers.set(id, watcher);
      return () => undefined;
    },
    ...calls,
  });
  const answer = async (index: number, text: string): Promise<void> => {
    reads[index]?.done.resolve(said(text));
    await settled();
  };
  return { ...session, reads, watchers, answer };
}

it("reads a conversation as it opens, without waiting for its stream", async () => {
  const { session, shown, reads, watchers, answer, disconnect } = await reading();
  session.select("c1");
  expect(shown().view.opening).toBe(true);
  expect(reads.map(({ id }) => id)).toEqual(["c1"]);
  await answer(0, "first");
  expect(shown().view.opening).toBeUndefined();
  expect(shown().view.history).toEqual(said("first"));
  // The stream's own read covers what happened before it opened.
  watchers.get("c1")?.onOpen();
  await answer(1, "newer");
  expect(shown().view.history).toEqual(said("newer"));
  disconnect();
});

it("drops the first read once a newer one has answered", async () => {
  const { session, shown, watchers, answer, disconnect } = await reading();
  session.select("c1");
  watchers.get("c1")?.onOpen();
  await answer(1, "newer");
  await answer(0, "first");
  expect(shown().view.history).toEqual(said("newer"));
  disconnect();
});

it("shows a conversation at once when the person goes back to it, then reads it again", async () => {
  const { session, shown, reads, answer, disconnect } = await reading();
  session.select("c1");
  await answer(0, "one");
  session.select("c2");
  expect(shown().view.history).toEqual([]);
  await answer(1, "two");
  session.select("c1");
  expect(shown().view.opening).toBeUndefined();
  const { history } = shown().view;
  expect(history).toEqual(said("one"));
  // The same history read again leaves what is shown alone.
  expect(reads.map(({ id }) => id)).toEqual(["c1", "c2", "c1"]);
  await answer(2, "one");
  expect(shown().view.history).toBe(history);
  disconnect();
});

it("reads ahead a conversation the person points at, and only that one", async () => {
  const { session, shown, reads, answer, disconnect } = await reading();
  session.readAhead("c1");
  session.readAhead("c2");
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(reads.map(({ id }) => id)).toEqual(["c2"]);
  // Choosing it joins the read on its way.
  session.select("c2");
  expect(reads).toHaveLength(1);
  await answer(0, "two");
  expect(shown().view.history).toEqual(said("two"));
  disconnect();
});

it("shows nothing kept of a conversation the person can't have any more", async () => {
  const { session, shown, reads, watchers, answer, disconnect } = await reading();
  session.select("c1");
  await answer(0, "one");
  session.select("c2");
  await answer(1, "two");
  session.select("c1");
  expect(shown().view.history).toEqual(said("one"));
  watchers.get("c1")?.onOpen();
  reads[3]?.done.reject(new ApiError("That conversation is gone.", { code: "not_found" }));
  await settled();
  expect(shown().view.history).toEqual([]);
  expect(shown().view.problem).toBe("That conversation is gone.");
  session.select("c2");
  session.select("c1");
  expect(shown().view.history).toEqual([]);
  disconnect();
});

it("forgets a conversation the person removed", async () => {
  const { session, shown, answer, disconnect } = await reading();
  session.select("c1");
  await answer(0, "one");
  await session.remove("c1");
  session.select("c1");
  expect(shown().view).toMatchObject({ history: [], opening: true });
  disconnect();
});
