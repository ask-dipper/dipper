// Each Ask event stream belongs to a single page in the developer tab.
import type { Agent } from "@dipper/agent";
import type { StreamEvent } from "@dipper/agent/browser";
import Type from "typebox";
import { Value } from "typebox/value";

interface Watcher {
  readonly next: () => Promise<StreamEvent[]>;
  readonly close: () => Promise<void>;
}

export async function watchConversation(agent: Agent, email: string, id: string): Promise<Watcher> {
  let ready = Promise.withResolvers<undefined>();
  let closed = false;
  const isClosed = (): boolean => closed;
  const events: StreamEvent[] = [];
  const send = (event: StreamEvent): void => {
    if (closed) {
      return;
    }
    events.push(event);
    ready.resolve(undefined);
  };
  const stop = await agent.watch(email, id, send);
  const close = async (): Promise<void> => {
    if (closed) {
      return;
    }
    closed = true;
    ready.resolve(undefined);
    await stop();
  };
  void agent.idle(email, id).then(() => {
    send({ type: "idle" });
  }, close);
  return {
    close,
    next: async (): Promise<StreamEvent[]> => {
      if (closed) {
        return [];
      }
      await ready.promise;
      if (isClosed()) {
        return [];
      }
      ready = Promise.withResolvers<undefined>();
      return events.splice(0);
    },
  };
}

const Watch = Type.Object({
  key: Type.String({ maxLength: 64 }),
  id: Type.String({ maxLength: 200 }),
  action: Type.Union([Type.Literal("open"), Type.Literal("next"), Type.Literal("close")]),
});

export function subscriptions(
  agent: Agent,
  email: string,
  check: () => Promise<void>,
): {
  readonly read: (input: unknown) => Promise<StreamEvent[]>;
  readonly close: () => Promise<void>;
} {
  const watches = new Map<string, ReturnType<typeof watchConversation>>();
  const remove = async (key: string): Promise<void> => {
    const watch = watches.get(key);
    watches.delete(key);
    await (await watch)?.close();
  };
  const read = async (input: unknown): Promise<StreamEvent[]> => {
    if (!Value.Check(Watch, input)) {
      throw new Error("Unsupported event request.");
    }
    const { id, key, action } = input;
    if (action === "open") {
      if (watches.size >= 12 || watches.has(key)) {
        throw new Error("This stream is unavailable.");
      }
      const start = check().then(async () => watchConversation(agent, email, id));
      watches.set(key, start);
      await start;
      return [];
    }
    if (action === "close") {
      await remove(key);
      return [];
    }
    return (await watches.get(key))?.next() ?? [];
  };
  return {
    read,
    close: async () => {
      await Promise.allSettled(Array.from(watches.keys(), remove));
    },
  };
}
