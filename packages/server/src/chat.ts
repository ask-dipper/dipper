// The chat's API (concept/chat.md): a person's conversations with the in-app agent, and each
// conversation's events as server-sent events. Conversations are private, so someone else's answers
// as if it didn't exist. While chat is off, every route but the status says so.
import { addAbortListener } from "node:events";
import {
  ApprovalRefused,
  ConversationNotFound,
  SpeedRefused,
  ThinkingLevelRefused,
  UsageCeilingReached,
  type Agent,
} from "@dipper/agent";
import {
  ApprovalMode,
  NewMessage,
  Speed,
  ThinkingLevel,
  type ChatStatus,
  type StreamEvent,
} from "@dipper/agent/browser";
import {
  ANSWER,
  capturePage,
  CommandError,
  failure,
  personKey,
  Rating,
  type Capture,
  type FeedbackStore,
  type RenderScope,
} from "@dipper/core";
import { Router, type NextFunction, type Request, type Response } from "express";
import Type, { type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";
import type { ChatHost, OpenChat } from "./chat-host.ts";
import { attachmentRefusal, sendImage } from "./chat-images.ts";
import { isInteractive, refuseNobody, type RequestPerson } from "./person.ts";
import { sseWriter } from "./sse-writer.ts";
import { errorName, log } from "./telemetry/log.ts";

const NO_TOKENS = "The chat needs a signed-in person, not an API token.";
const NO_RENDER = "A render token can only read the chat answer it was minted to draw.";

const NOT_AVAILABLE = "AI chat isn't available. An admin can set it up in Settings → AI chat.";

const CreateConversation = Type.Object(
  {
    title: Type.Optional(Type.String({ maxLength: 200 })),
    speed: Type.Optional(Speed),
    thinking: Type.Optional(ThinkingLevel),
    approval: Type.Optional(ApprovalMode),
  },
  { additionalProperties: false },
);
const UpdateConversation = Type.Union([
  Type.Object({ speed: Speed }, { additionalProperties: false }),
  Type.Object({ thinking: ThinkingLevel }, { additionalProperties: false }),
  Type.Object({ approval: ApprovalMode }, { additionalProperties: false }),
]);

const Answers = Type.Object({ questionsId: Type.String(), answers: Type.Unknown() });

export const NewRating = Type.Object({
  rating: Rating,
  comment: Type.Optional(Type.String({ maxLength: 2000 })),
});

/** How long a quiet event stream waits before a comment keeps proxies from closing it. */
const KEEPALIVE_MS = 15_000;

type Handler = (agent: Agent, email: string, request: Request, response: Response) => Promise<void>;

interface ChatOptions {
  /** The agent, when chat is open. Read for each request, since an admin can open or close chat. */
  readonly chat: Pick<ChatHost, "now" | "reason">;
  readonly whoIs: (request: Request) => Promise<RequestPerson | undefined>;
  /** Whether people sign in, so a missing person is asked to sign in again (401). */
  readonly signsIn: boolean;
  /** Where a rating of an answer is kept. */
  readonly feedback: FeedbackStore;
  /** Closes event streams when the server shuts down. */
  readonly shutdown?: AbortSignal | undefined;
  /**
   * The web server's own address, when a headless browser on this machine may open its pages as
   * the person (with a render token or `?as=`). Left out, an answer has no PNG.
   */
  readonly pagesUrl?: string | undefined;
  /** Mints a short-lived render token for an answer PNG when sign-in is configured. */
  readonly renderToken?:
    ((email: string, conversation: string, callId: string) => string) | undefined;
  /** What draws a page's PNG. Left out, a headless browser. */
  readonly capture?: ((capture: Capture) => Promise<Buffer>) | undefined;
}

const NO_PNG =
  "PNG downloads need Dipper's web server on this machine (DIPPER_WEB_URL), so they don't work here yet.";

/** Only the status route works without an agent. Every conversation route checks the caller. */
export function chatRoutes(options: ChatOptions): Router {
  const router = Router();
  const asPerson = (handler: Handler) => route(options, handler);

  router.get("/api/chat", async (request, response) => {
    done(response, await chatStatus(options, request));
  });
  router.get("/api/chat/conversations", asPerson(listConversations));
  router.post("/api/chat/conversations", asPerson(createConversation));
  router.get("/api/chat/conversations/:id", asPerson(getConversation));
  router.get(
    "/api/chat/conversations/:id/answers/:callId",
    route(options, getShownAnswer, { allowRender: true }),
  );
  router.delete("/api/chat/conversations/:id", asPerson(deleteConversation));

  // Register HEAD first so Express doesn't open a second stream for a sign-in check.
  router.head("/api/chat/conversations/:id/events", asPerson(checkSignIn));
  router.get("/api/chat/conversations/:id/events", asPerson(sendEvents(options)));
  router.get("/api/chat/conversations/:id/answers/:callId/png", asPerson(answerPng(options)));
  router.get("/api/chat/conversations/:id/images/:ref", asPerson(sendImage));

  router.patch("/api/chat/conversations/:id", asPerson(updateConversation));
  router.post("/api/chat/conversations/:id/messages", asPerson(sendMessage));
  router.post("/api/chat/conversations/:id/answers", asPerson(answerQuestions));
  router.post("/api/chat/conversations/:id/read", asPerson(markRead));
  router.post("/api/chat/conversations/:id/abort", asPerson(abortRun));
  router.post("/api/chat/conversations/:id/messages/:requestId/withdraw", asPerson(withdraw));

  router.get("/api/chat/conversations/:id/feedback", asPerson(getFeedback(options.feedback)));
  router.post(
    "/api/chat/conversations/:id/feedback/:answer",
    asPerson(rateAnswer(options.feedback)),
  );
  return router;
}

/** A body checked against its schema, or undefined once the reply says what's wrong. */
function bodyOf<T extends TSchema>(
  schema: T,
  request: Request,
  response: Response,
): Static<T> | undefined {
  const body: unknown = request.body ?? {};
  if (!Value.Check(schema, body)) {
    response
      .status(400)
      .json(failure("invalid_input", "The request's body isn't what it expects."));
    return undefined;
  }
  return body;
}

const NOT_AVAILABLE_BODY = failure("upstream", NOT_AVAILABLE);

/** An admin changed chat while the request ran, so its agent closed under it. */
function closedRefusal({ closing }: OpenChat) {
  return closing.aborted ? { status: 503, body: NOT_AVAILABLE_BODY } : undefined;
}

/** The reply to an error a route expects, or undefined for one that is a crash. */
function refusalOf(
  error: unknown,
): { readonly status: number; readonly body: ReturnType<typeof failure> } | undefined {
  if (error instanceof ConversationNotFound) {
    return { status: 404, body: failure("not_found", "There is no such conversation.") };
  }
  if (error instanceof SpeedRefused || error instanceof ApprovalRefused) {
    return { status: 403, body: failure("forbidden", error.message) };
  }
  if (error instanceof ThinkingLevelRefused) {
    return { status: 400, body: failure("invalid_input", error.message) };
  }
  // The month's AI model spend reached the client's ceiling: the panel shows why.
  if (error instanceof UsageCeilingReached) {
    return { status: 429, body: failure("forbidden", error.message) };
  }
  // An answer's PNG the headless browser couldn't draw.
  if (error instanceof CommandError) {
    return { status: 502, body: failure(error.code, error.message) };
  }
  const attachments = attachmentRefusal(error);
  return attachments === undefined ? undefined : { status: 400, body: attachments };
}

export function renderAllowed(scope: RenderScope, request: Request): boolean {
  return (
    scope.kind === "answer" &&
    scope.conversation === idOf(request) &&
    scope.callId === String(request.params["callId"])
  );
}

function credentialRefusal(
  person: RequestPerson,
  request: Request,
  allowRender: boolean,
): string | undefined {
  if (person.via === "token") {
    return NO_TOKENS;
  }
  if (person.via === "render" && (!allowRender || !renderAllowed(person.scope, request))) {
    return NO_RENDER;
  }
  return undefined;
}

/**
 * Run a conversation handler as the person. A personal API token only reads and
 * the agent can make changes. A render token may only read the answer it was minted to draw.
 */
function route(options: ChatOptions, handler: Handler, { allowRender = false } = {}) {
  return async (request: Request, response: Response, next: NextFunction): Promise<void> => {
    const person = await options.whoIs(request);
    if (person === undefined) {
      refuseNobody(response, options.signsIn);
      return;
    }
    const denied = credentialRefusal(person, request, allowRender);
    if (denied !== undefined) {
      response.status(403).json(failure("forbidden", denied));
      return;
    }
    const chat = options.chat.now();
    if (chat === undefined) {
      response.status(503).json(NOT_AVAILABLE_BODY);
      return;
    }
    try {
      await handler(chat.agent, person.email, request, response);
    } catch (error) {
      const refusal = refusalOf(error) ?? closedRefusal(chat);
      if (refusal === undefined || response.headersSent) {
        next(error);
        return;
      }
      if (!response.destroyed && !response.writableEnded) {
        response.status(refusal.status).json(refusal.body);
      }
    }
  };
}

const done = (response: Response, result: unknown = null): void => {
  response.json({ ok: true, result });
};

/** The route's conversation ID. */
const idOf = (request: Request): string => String(request.params["id"]);

/**
 * Sends the conversation's events until the browser leaves. The watch starts before the headers
 * go, so a browser that sees the stream open receives every event after it. Events the watch sends
 * while it starts, such as the answer so far, wait for the headers.
 */
function sendEvents({ chat, shutdown }: ChatOptions): Handler {
  return async (agent, email, request, response) => {
    const ends = [shutdown, chat.now()?.closing].filter((signal) => signal !== undefined);
    const { closed, start, write } = sseWriter(response);
    const send = (event: StreamEvent): void => {
      write(`data: ${JSON.stringify(event)}\n\n`);
    };
    const id = idOf(request);
    const stop = await agent.watch(email, id, send);
    if (ends.some(({ aborted }) => aborted) && !closed()) {
      response.status(503).json(failure("upstream", "Dipper is restarting. Try again shortly."));
    }
    if (closed()) {
      await stop();
      return;
    }
    void agent.idle(email, id).then(
      () => {
        send({ type: "idle" });
      },
      (error: unknown) => {
        log("warn", "chat_watch_idle_failed", { error: errorName(error) });
      },
    );
    response.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-store, no-transform",
      connection: "keep-alive",
    });
    response.flushHeaders();
    watchUntilClosed(
      response,
      (chunk) => {
        write(chunk, false);
      },
      { stop, ends },
    );
    start();
  };
}

function watchUntilClosed(
  response: Response,
  write: (chunk: string) => void,
  { stop, ends }: { stop: () => Promise<void>; ends: readonly AbortSignal[] },
): void {
  const keepAlive = setInterval(() => {
    write(": keep-alive\n\n");
  }, KEEPALIVE_MS);
  const end = () => {
    response.end();
  };
  const listeners = ends.map((signal) => addAbortListener(signal, end));
  response.once("close", () => {
    for (const listener of listeners) {
      listener[Symbol.dispose]();
    }
    clearInterval(keepAlive);
    void stop().catch((error: unknown) => {
      log("warn", "chat_watch_stop_failed", { error: errorName(error) });
    });
  });
}

/** The answer page and its PNG must both belong to this caller and match the same tool call. */
async function shownAnswer(agent: Agent, email: string, request: Request) {
  const id = idOf(request);
  const callId = String(request.params["callId"]);
  const { history } = await ownedConversation(agent, email, id);
  for (const item of history) {
    if (item.type === "tool_result" && item.callId === callId && item.answer !== undefined) {
      return { id, callId, answer: item.answer };
    }
  }
  throw new ConversationNotFound(id);
}

/** One shown answer from a conversation, for the standalone PNG page. */
const getShownAnswer: Handler = async (agent, email, request, response) => {
  const { answer } = await shownAnswer(agent, email, request);
  done(response, answer);
};

/**
 * A PNG of an answer the agent showed, drawn by the page that shows that answer alone
 * (packages/ui/src/client/chat/answer-page.tsx), which a headless browser opens as the person.
 */
function answerPng(options: ChatOptions): Handler {
  return async (agent, email, request, response) => {
    const { id, callId } = await shownAnswer(agent, email, request);
    done(response, await renderAnswer(options, email, id, callId));
  };
}

export type AnswerSite = Pick<
  ChatOptions,
  "whoIs" | "feedback" | "pagesUrl" | "renderToken" | "capture"
>;

export async function renderAnswer(
  { pagesUrl, renderToken, capture = capturePage }: AnswerSite,
  email: string,
  id: string,
  callId: string,
): Promise<{ filename: string; type: string; base64: string }> {
  if (pagesUrl === undefined) {
    throw new CommandError("upstream", NO_PNG);
  }
  const page = `/chat/${encodeURIComponent(id)}/answers/${encodeURIComponent(callId)}`;
  const target =
    renderToken === undefined
      ? { url: `${pagesUrl}${page}?as=${encodeURIComponent(email)}` }
      : { url: `${pagesUrl}${page}`, renderToken: renderToken(email, id, callId) };
  const bytes = await capture({
    ...target,
    format: "png",
    component: ANSWER,
  });
  return { filename: "answer.png", type: "image/png", base64: bytes.toString("base64") };
}

/** The conversation, which the person must own. */
async function ownedConversation(agent: Agent, email: string, id: string) {
  const detail = await agent.get(email, id);
  if (detail === undefined) {
    throw new ConversationNotFound(id);
  }
  return detail;
}

/** The place of an answer among the conversation's, from 0, or undefined when it holds no such. */
function feedbackAnswerIndex(text: string, answers: number): number | undefined {
  const answer = /^\d{1,6}$/.test(text) ? Number(text) : Number.NaN;
  return answer < answers ? answer : undefined;
}

export async function saveRating(
  feedback: FeedbackStore,
  email: string,
  conversation: string,
  answer: number,
  body: Static<typeof NewRating>,
): Promise<void> {
  const comment = body.comment?.trim() ?? "";
  await feedback.rate({
    at: new Date().toISOString(),
    person: personKey(email),
    conversation,
    answer,
    rating: body.rating,
    comment: comment === "" ? null : comment,
  });
}

/**
 * Thumbs up and down on the agent's answers (concept/chat.md#feedback). What is kept names the
 * conversation and the answer, with the person's comment, and none of the conversation's words.
 */
function getFeedback(feedback: FeedbackStore): Handler {
  return async (agent, email, request, response) => {
    const id = idOf(request);
    await ownedConversation(agent, email, id);
    done(response, await feedback.rated(personKey(email), id));
  };
}

function rateAnswer(feedback: FeedbackStore): Handler {
  return async (agent, email, request, response) => {
    const id = idOf(request);
    const { history } = await ownedConversation(agent, email, id);
    const answers = history.filter((item) => item.type === "agent").length;
    const answer = feedbackAnswerIndex(String(request.params["answer"]), answers);
    if (answer === undefined) {
      response.status(400).json(failure("invalid_input", "The conversation has no such answer."));
      return;
    }
    const body = bodyOf(NewRating, request, response);
    if (body === undefined) {
      return;
    }
    await saveRating(feedback, email, id, answer, body);
    done(response);
  };
}

/** The approval modes, for a person who can chat. */
function approvalsFor(
  agent: Agent | undefined,
  person: Awaited<ReturnType<ChatOptions["whoIs"]>> | undefined,
): Pick<ChatStatus, "approvals"> {
  return agent !== undefined && isInteractive(person) ? { approvals: agent.approvals() } : {};
}

/** Why chat is off, for someone signed in. Anyone else learns only that it is. */
function reasonFor(
  chat: ChatOptions["chat"],
  person: RequestPerson | undefined,
): Pick<ChatStatus, "reason"> {
  const reason = chat.now() === undefined ? chat.reason() : undefined;
  return reason !== undefined && isInteractive(person) ? { reason } : {};
}

async function chatStatus(options: ChatOptions, request: Request): Promise<ChatStatus> {
  const agent = options.chat.now()?.agent;
  const person = await options.whoIs(request);
  const speeds = isInteractive(person) ? ((await agent?.speeds(person.email)) ?? []) : [];
  const thinking = agent?.thinking();
  return {
    available: agent !== undefined,
    ...reasonFor(options.chat, person),
    images: agent?.seesImages() ?? false,
    ...(speeds.length > 1 ? { speeds: [...speeds] } : {}),
    ...(thinking === undefined ? {} : { thinking }),
    ...approvalsFor(agent, person),
  };
}

const listConversations: Handler = async (agent, email, _request, response) => {
  done(response, await agent.list(email));
};

const createConversation: Handler = async (agent, email, request, response) => {
  const body = bodyOf(CreateConversation, request, response);
  if (body === undefined) {
    return;
  }
  done(response, await agent.create(email, body));
};

const getConversation: Handler = async (agent, email, request, response) => {
  done(response, await ownedConversation(agent, email, idOf(request)));
};

const deleteConversation: Handler = async (agent, email, request, response) => {
  const id = idOf(request);
  if (!(await agent.remove(email, id))) {
    throw new ConversationNotFound(id);
  }
  done(response);
};

const checkSignIn: Handler = async (_agent, _email, _request, response) => {
  response.status(204).end();
  return Promise.resolve();
};

const updateConversation: Handler = async (agent, email, request, response) => {
  const body = bodyOf(UpdateConversation, request, response);
  if (body === undefined) {
    return;
  }
  const id = idOf(request);
  if ("speed" in body) {
    await agent.setSpeed(email, id, body.speed);
  } else if ("thinking" in body) {
    await agent.setThinking(email, id, body.thinking);
  } else {
    await agent.setApproval(email, id, body.approval);
  }
  done(response);
};

const sendMessage: Handler = async (agent, email, request, response) => {
  const body = bodyOf(NewMessage, request, response);
  if (body === undefined) {
    return;
  }
  if (body.text === "" && (body.images ?? []).length + (body.files ?? []).length === 0) {
    response
      .status(400)
      .json(failure("invalid_input", "A message needs text, an image, or a file."));
    return;
  }
  await agent.send(email, idOf(request), body);
  done(response);
};

const answerQuestions: Handler = async (agent, email, request, response) => {
  const body = bodyOf(Answers, request, response);
  if (body === undefined) {
    return;
  }
  const outcome = await agent.answer(email, idOf(request), body.questionsId, body.answers);
  if (outcome.ok) {
    done(response);
  } else {
    // Closed questions took an earlier answer, which stands, so the page shows no failure.
    const code = outcome.closed === true ? "conflict" : "invalid_input";
    response.status(409).json(failure(code, outcome.message));
  }
};

const markRead: Handler = async (agent, email, request, response) => {
  const id = idOf(request);
  if (!(await agent.read(email, id))) {
    throw new ConversationNotFound(id);
  }
  done(response);
};

const abortRun: Handler = async (agent, email, request, response) => {
  await agent.abort(email, idOf(request));
  done(response);
};

/**
 * Takes back a message the agent hasn't read yet (concept/chat.md#a-run-in-progress). One the agent
 * already read stays, so the page shows no failure for it.
 */
const withdraw: Handler = async (agent, email, request, response) => {
  const requestId = String(request.params["requestId"]);
  const outcome = await agent.withdraw(email, idOf(request), requestId);
  if (outcome === "withdrawn") {
    done(response);
  } else if (outcome === "read") {
    response.status(409).json(failure("conflict", "Dipper has already read this message."));
  } else {
    response.status(404).json(failure("not_found", "There is no such message."));
  }
};
