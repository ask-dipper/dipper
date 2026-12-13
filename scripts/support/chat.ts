// A deliberately small subset of the hosted Ask panel's protocol. Calls never leave the
// Mac. Unsupported routes fail here, including ratings and server-side exports.
import type { Agent } from "@dipper/agent";
import { PageContext, ThinkingLevel } from "@dipper/agent/browser";
import { failure, maskContacts, type Envelope } from "@dipper/core";
import Type from "typebox";
import { Value } from "typebox/value";

const Ask = Type.Object(
  {
    text: Type.String({ minLength: 1, maxLength: 20_000 }),
    typed: Type.Optional(Type.String()),
    page: Type.Optional(PageContext),
    requestId: Type.String({ minLength: 1, maxLength: 200 }),
    images: Type.Optional(Type.Array(Type.Never(), { maxItems: 0 })),
    files: Type.Optional(Type.Array(Type.Never(), { maxItems: 0 })),
  },
  { additionalProperties: false },
);
const Create = Type.Object(
  { thinking: Type.Optional(ThinkingLevel) },
  { additionalProperties: false },
);
const Update = Type.Object({ thinking: ThinkingLevel }, { additionalProperties: false });
const done = (result: unknown = null): Envelope => ({ ok: true, result });
const unsupported = failure("invalid_input", "This action isn't available in developer chat.");

interface Chat {
  readonly agent: Agent;
  readonly email: string;
  readonly check: () => Promise<void>;
  readonly jev?: boolean;
  readonly approve: (message: string, jev?: boolean) => Promise<boolean>;
}

function pageOf(page: PageContext = {}): PageContext {
  const { title, app, hub } = page;
  const place = (value: NonNullable<PageContext["app"]>) => ({
    id: maskContacts(value.id),
    title: maskContacts(value.title),
  });
  // Never send the URL, query string, form values, selected rows or attachments.
  return {
    ...(title !== undefined ? { title: maskContacts(title) } : {}),
    ...(app ? { app: place(app) } : {}),
    ...(hub ? { hub: place(hub) } : {}),
  };
}

function opening(jev?: boolean, typed?: string) {
  return jev === true && typed !== undefined && typed.length <= 4000 && typed.trim() !== ""
    ? typed.trim()
    : undefined;
}

// The first successful send grants this conversation only, in this native host.
// Requests from a different page cannot grant themselves the next turn.
type Approvals = Map<string, Map<string, string>>;

interface Submission {
  readonly text: string;
  readonly page: PageContext;
  readonly requestId: string;
  readonly original: string | undefined;
}

async function submit(
  { agent, email, check, approve }: Chat,
  approvals: Approvals,
  id: string,
  { text, page, requestId, original }: Submission,
  fingerprint: string,
): Promise<Envelope> {
  const accepted = approvals.get(id);
  let typed: string | undefined;
  if (!accepted) {
    const detail = await agent.get(email, id);
    if (!detail) {
      return failure("not_found", "Start a new conversation on this Mac.");
    }
    typed = detail.history.length === 0 ? original : undefined;
    const preview = JSON.stringify({ typeSafeOpeningText: typed, text, page }, null, 2);
    if (!(await approve(preview, typed !== undefined))) {
      return failure("forbidden", "You cancelled this chat on your Mac.");
    }
  }
  await check();
  await agent.send(email, id, { text, requestId, page, ...(typed === undefined ? {} : { typed }) });
  const receipts = accepted ?? new Map<string, string>();
  receipts.set(requestId, fingerprint);
  approvals.set(id, receipts);
  return done();
}

function sender(chat: Chat, approvals: Approvals) {
  let pending = false;
  return async (id: string, body: unknown, fromComposer: boolean): Promise<Envelope> => {
    if (!Value.Check(Ask, body) || !body.text.trim()) {
      return failure("invalid_input", "Send text only in developer chat, without attachments.");
    }
    const { requestId, text } = body;
    const page = pageOf(body.page);
    const original = opening(chat.jev, body.typed);
    const accepted = approvals.get(id);
    const fingerprint = JSON.stringify([text, page, original]);
    const previous = accepted?.get(requestId);
    if (previous !== undefined) {
      return previous === fingerprint ? done() : unsupported;
    }
    if (accepted && !fromComposer) {
      return failure("forbidden", "Use Enter or Send in the Ask box to continue this Pi chat.");
    }
    if (pending) {
      return failure("conflict", "Finish the open Mac confirmation first.");
    }
    pending = true;
    try {
      return await submit(chat, approvals, id, { text, requestId, page, original }, fingerprint);
    } finally {
      pending = false;
    }
  };
}

async function conversation(
  { agent, email }: Chat,
  approvals: Approvals,
  id: string,
  method: string,
  body: unknown,
): Promise<Envelope> {
  if (method === "GET") {
    const detail = await agent.get(email, id);
    return detail === undefined
      ? failure("not_found", "This conversation isn't on this Mac.")
      : done(detail);
  }
  if (method === "DELETE") {
    if (!(await agent.remove(email, id))) {
      return unsupported;
    }
    approvals.delete(id);
    return done();
  }
  if (method === "PATCH" && Value.Check(Update, body)) {
    await agent.setThinking(email, id, body.thinking);
    return done();
  }
  return unsupported;
}

async function withdraw(
  { agent, email }: Chat,
  id: string,
  requestId: string | undefined,
): Promise<Envelope> {
  if (requestId === undefined) {
    return unsupported;
  }
  const outcome = await agent.withdraw(email, id, decodeURIComponent(requestId));
  return outcome === "withdrawn"
    ? done()
    : failure("conflict", "This message has already been read.");
}

function actions(chat: Chat) {
  const { agent, email } = chat;
  const approvals: Approvals = new Map();
  const send = sender(chat, approvals);
  return async (
    id: string,
    action: string,
    method: string,
    body: unknown,
    fromComposer: boolean,
  ): Promise<Envelope> => {
    if (action === "") {
      return conversation(chat, approvals, id, method, body);
    }
    if (method === "GET" && action === "feedback") {
      return done([]);
    }
    if (method !== "POST") {
      return unsupported;
    }
    if (action === "messages") {
      return send(id, body, fromComposer);
    }
    if (action === "read") {
      await agent.read(email, id);
    } else if (action === "abort") {
      await agent.abort(email, id);
    } else {
      const requestId = /^messages\/([^/]+)\/withdraw$/.exec(action)?.[1];
      return withdraw(chat, id, requestId);
    }
    return done();
  };
}

async function conversations(
  { agent, email }: Chat,
  method: string,
  body: unknown,
): Promise<Envelope> {
  if (method === "GET") {
    return done(await agent.list(email));
  }
  if (method === "POST" && Value.Check(Create, body)) {
    return done(await agent.create(email, body));
  }
  return unsupported;
}
export function localChat(chat: Chat) {
  const { check, agent } = chat;
  const act = actions(chat);
  return async (
    method: string,
    path: string,
    body: unknown = {},
    fromComposer = false,
  ): Promise<Envelope> => {
    try {
      await check();
      if (method === "GET" && path === "/api/chat") {
        return done({ available: true, images: false, thinking: agent.thinking() });
      }
      if (path === "/api/chat/conversations") {
        return await conversations(chat, method, body);
      }
      const match = /^\/api\/chat\/conversations\/([^/]+)(?:\/(.+))?$/.exec(path);
      if (match?.[1] === undefined) {
        return unsupported;
      }
      return await act(decodeURIComponent(match[1]), match[2] ?? "", method, body, fromComposer);
    } catch {
      return failure(
        "forbidden",
        "Developer chat stopped. Check your support sign-in and the Mac launcher.",
      );
    }
  };
}
