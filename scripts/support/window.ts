// One Chrome native port per developer tab. The extension's isolated world does all session
// and command requests using normal, same-origin web credentials. Pi never receives a cookie.
import { randomUUID } from "node:crypto";
import type { SupportWindow, SupportWorkspace } from "@dipper/agent";
import { type Decider, failure } from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";
import { localChat } from "./chat.ts";
import { subscriptions } from "./events.ts";
import { sessionGuard, type Target } from "./site.ts";

export interface Dialogs {
  readonly approve: (message: string, jev?: boolean, model?: string) => Promise<boolean>;
  readonly approveDraft: (name: string, input: string) => Promise<boolean>;
}

const Review = Type.Object({ review: Type.String() }, { additionalProperties: false });
const Paused = Type.Object({ type: Type.Literal("pause") });
const Connected = Type.Object({ type: Type.Literal("connect") });
const Request = Type.Object({
  type: Type.Literal("page"),
  id: Type.String({ maxLength: 64 }),
  // Set only by the isolated content script, outside the page-supplied data.
  fromComposer: Type.Optional(Type.Boolean()),
  choice: Type.Optional(Type.String()),
  data: Type.Union([
    Type.Object({
      method: Type.String(),
      path: Type.String({ maxLength: 1000 }),
      body: Type.Optional(Type.Unknown()),
    }),
    Type.Object({ watch: Type.Unknown() }),
  ]),
});
const Reply = Type.Object({
  type: Type.Literal("reply"),
  id: Type.String(),
  value: Type.Unknown(),
});
type Send = (message: object) => void;

function workspaceRequests(send: Send) {
  const waiting = new Map<string, ReturnType<typeof Promise.withResolvers<unknown>>>();
  const read = async (name?: string, input?: object): Promise<unknown> => {
    const id = randomUUID();
    const pending = Promise.withResolvers<unknown>();
    const timeout = setTimeout(
      () => {
        pending.reject(new Error("Workspace timed out."));
      },
      name === undefined ? 10000 : 150000,
    );
    waiting.set(id, pending);
    try {
      send({ type: "workspace", id, name, input });
      return await pending.promise;
    } finally {
      clearTimeout(timeout);
      waiting.delete(id);
    }
  };
  return {
    read,
    answer: (id: string, value: unknown) => waiting.get(id)?.resolve(value),
    stop: () => {
      for (const answer of waiting.values()) {
        answer.reject(new Error("The page closed."));
      }
      waiting.clear();
    },
  };
}

const unavailable = failure(
  "upstream",
  "Developer chat is unavailable. Reopen it from the extension.",
);
interface Session {
  readonly receive: (message: unknown) => void;
  readonly close: () => Promise<void>;
}

function access(target: Target, site: ReturnType<typeof workspaceRequests>, send: Send) {
  let closed = false;
  let page = 0;
  let attached = true;
  let marked = false;
  const verify = sessionGuard(
    target,
    async () => {
      if (closed || !attached) {
        throw new Error("The developer session ended.");
      }
      return site.read();
    },
    () => {
      closed = true;
      send({ type: "end" });
    },
  );
  const check = async (): Promise<void> => {
    const started = page;
    await verify();
    if (closed || started !== page) {
      throw new Error("The developer page changed.");
    }
    if (!marked) {
      marked = true;
      send({ type: "ready" });
    }
  };
  const isClosed = (): boolean => closed;
  const attach = async (): Promise<void> => {
    marked = false;
    attached = true;
    const current = page;
    try {
      await check();
    } catch {
      if (!isClosed() && page === current) {
        send({ type: "sign-in" });
      }
    }
  };
  return {
    check,
    attach,
    closed: isClosed,
    page: () => page,
    pause: () => {
      page++;
      attached = false;
    },
    close: () => {
      closed = true;
    },
  };
}

function respond(
  chat: ReturnType<typeof localChat>,
  events: ReturnType<typeof subscriptions>,
  connection: ReturnType<typeof access>,
  send: Send,
) {
  return async (message: unknown): Promise<void> => {
    if (!Value.Check(Request, message)) {
      return;
    }
    const { id, data } = message;
    const page = connection.page();
    const value = await (
      "watch" in data
        ? events.read(data.watch)
        : chat(data.method, data.path, data.body, message.fromComposer, message.choice)
    ).catch(() => unavailable);
    if (!connection.closed() && page === connection.page()) {
      send({ type: "result", id, value });
    }
  };
}

function workspace(
  target: Target,
  site: ReturnType<typeof workspaceRequests>,
  check: () => Promise<void>,
  dialogs: Dialogs,
  discovery?: Decider,
): SupportWorkspace {
  return {
    check,
    approveDraft: dialogs.approveDraft,
    post: async (name, input, options) => {
      const { confirmed, ...details } = options ?? {};
      const body = { expected: target.email, input, ...details };
      const result = await site.read(name, body);
      if (confirmed !== true || !Value.Check(Review, result)) {
        return result;
      }
      await check();
      return site.read(name, { ...body, ticket: result.review });
    },
    ...(discovery ? { discovery } : {}),
  };
}

export async function supportSession(
  target: Target,
  open: Parameters<SupportWindow>[0],
  dialogs: Dialogs,
  send: Send,
  discovery?: Decider,
): Promise<Session> {
  const site = workspaceRequests(send);
  const connection = access(target, site, send);
  const { check } = connection;
  const remote = workspace(target, site, check, dialogs, discovery);
  const agent = await open(remote);
  const chat = localChat({
    agent,
    post: remote.post,
    email: target.email,
    check,
    approve: dialogs.approve,
    jev: discovery !== undefined,
  });
  const events = subscriptions(agent, target.email, check);
  const reply = respond(chat, events, connection, send);
  const dispatch = async (message: unknown): Promise<void> => {
    if (connection.closed()) {
      return;
    }
    if (Value.Check(Reply, message)) {
      site.answer(message.id, message.value);
      return;
    }
    if (Value.Check(Connected, message)) {
      await connection.attach();
      return;
    }
    if (Value.Check(Paused, message)) {
      connection.pause();
      site.stop();
      await events.close();
      return;
    }
    await reply(message);
  };
  return {
    receive: (message) => {
      void dispatch(message).catch(() => {
        connection.close();
        send({ type: "end" });
      });
    },
    close: async () => {
      connection.close();
      site.stop();
      await events.close();
      await agent.close();
    },
  };
}
