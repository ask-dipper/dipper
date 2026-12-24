// The chat's API (concept/chat.md): a person's conversations with the in-app agent, and each
// conversation's events as server-sent events. Conversations are private, so someone else's answers
// as if it didn't exist. Until an admin chooses an AI model, and while one has turned chat off, the
// routes say why there is no chat: all but the status, and the ones that read an open conversation or stop its answer.
import { addAbortListener } from "node:events";
import {
  ApprovalRefused,
  ConversationNotFound,
  ModelNotReady,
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
  CHAT_OFF,
  CommandError,
  failure,
  personKey,
  Rating,
  type Capture,
  type ChatOffReason,
  type FeedbackStore,
  type RenderScope,
} from "@dipper/core";
import { Router, type NextFunction, type Request, type Response } from "express";
import Type, { type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";
import { attachmentRefusal, sendImage } from "./chat-images.ts";
import { isInteractive, refuseNobody, type RequestPerson } from "./person.ts";
import { sseWriter } from "./sse-writer.ts";
import { errorName, log } from "./telemetry/log.ts";

const NO_TOKENS = "The chat needs a signed-in person, not an API token.";
const NO_RENDER = "A render token can only read the chat answer it was minted to draw.";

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
  readonly agent: Agent | undefined;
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
  // A panel left open keeps the conversation it shows, and an answer under way ends in it.
  const evenOff = (handler: Handler) => route(options, handler, { evenOff: true });

  router.get("/api/chat", async (request, response) => {
    done(response, await chatStatus(options, request));
  });
  router.get("/api/chat/conversations", asPerson(listConversations));
  router.post("/api/chat/conversations", asPerson(createConversation));
  router.get("/api/chat/conversations/:id", evenOff(getConversation));
  router.get(
    "/api/chat/conversations/:id/answers/:callId",
    route(options, getShownAnswer, { allowRender: true, evenOff: true }),
  );
  router.delete("/api/chat/conversations/:id", asPerson(deleteConversation));

  // Register HEAD first so Express doesn't open a second stream for a sign-in check.
  router.head("/api/chat/conversations/:id/events", evenOff(checkSignIn));
  router.get("/api/chat/conversations/:id/events", evenOff(sendEvents(options.shutdown)));
  router.get("/api/chat/conversations/:id/answers/:callId/png", evenOff(answerPng(options)));
  router.get("/api/chat/conversations/:id/images/:ref", evenOff(sendImage));

  router.patch("/api/chat/conversations/:id", asPerson(updateConversation));
  router.post("/api/chat/conversations/:id/messages", asPerson(sendMessage));
  router.post("/api/chat/conversations/:id/answers", asPerson(answerQuestions));
  router.post("/api/chat/conversations/:id/read", evenOff(markRead));
  router.post("/api/chat/conversations/:id/abort", evenOff(abortRun));
  router.post("/api/chat/conversations/:id/messages/:requestId/withdraw", evenOff(withdraw));

  router.get("/api/chat/conversations/:id/feedback", evenOff(getFeedback(options.feedback)));
  router.post(
    "/api/chat/conversations/:id/feedback/:answer",
    evenOff(rateAnswer(options.feedback)),
  );
  return router;
}

/** A request the route can't take, answered 400 with this message. */
class BadRequest extends Error {}

/** The request's body, checked against its schema. */
function bodyOf<T extends TSchema>(schema: T, request: Request): Static<T> {
  const body: unknown = request.body ?? {};
  if (!Value.Check(schema, body)) {
    throw new BadRequest("The request's body isn't what it expects.");
  }
  return body;
}

/** The reply when no model can answer: chat went off, or an admin has a key or a model to set. */
const notReady = ({ off, message }: ModelNotReady) => ({
  status: 503,
  body: failure(off === undefined ? "upstream" : "not_set_up", message),
});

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
  if (error instanceof BadRequest || error instanceof ThinkingLevelRefused) {
    return { status: 400, body: failure("invalid_input", error.message) };
  }
  // The workspace or the person reached a spending limit: the panel shows why.
  if (error instanceof UsageCeilingReached) {
    return { status: 429, body: failure("forbidden", error.message) };
  }
  if (error instanceof ModelNotReady) {
    return notReady(error);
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

interface RouteOptions {
  /** Whether a render token may read it. */
  readonly allowRender?: boolean;
  /** Whether it works while chat is off, as reading a conversation or stopping its answer does. */
  readonly evenOff?: boolean;
}

/** The agent, or why there is no chat. An admin may have turned it on or off since the last request. */
async function agentNow(
  agent: Agent | undefined,
  { evenOff = false }: RouteOptions = {},
): Promise<Agent | ChatOffReason> {
  if (agent === undefined) {
    return "not_set_up";
  }
  if (evenOff) {
    return agent;
  }
  await agent.refresh();
  return agent.offReason() ?? agent;
}

/**
 * Run a conversation handler as the person. A personal API token only reads and
 * the agent can make changes. A render token may only read the answer it was minted to draw.
 */
function route(options: ChatOptions, handler: Handler, settings: RouteOptions = {}) {
  return async (request: Request, response: Response, next: NextFunction): Promise<void> => {
    const person = await options.whoIs(request);
    if (person === undefined) {
      refuseNobody(response, options.signsIn);
      return;
    }
    const denied = credentialRefusal(person, request, settings.allowRender === true);
    if (denied !== undefined) {
      response.status(403).json(failure("forbidden", denied));
      return;
    }
    const agent = await agentNow(options.agent, settings);
    if (typeof agent === "string") {
      response.status(503).json(failure("not_set_up", CHAT_OFF[agent]));
      return;
    }
    try {
      await handler(agent, person.email, request, response);
    } catch (error) {
      const refusal = refusalOf(error);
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
function sendEvents(shutdown: AbortSignal | undefined): Handler {
  return async (agent, email, request, response) => {
    const { closed, start, write } = sseWriter(response);
    const send = (event: StreamEvent): void => {
      write(`data: ${JSON.stringify(event)}\n\n`);
    };
    const id = idOf(request);
    const stop = await agent.watch(email, id, send);
    if (shutdown?.aborted === true && !closed()) {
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
      { stop, shutdown },
    );
    start();
  };
}

function watchUntilClosed(
  response: Response,
  write: (chunk: string) => void,
  { stop, shutdown }: { stop: () => Promise<void>; shutdown: AbortSignal | undefined },
): void {
  const keepAlive = setInterval(() => {
    write(": keep-alive\n\n");
  }, KEEPALIVE_MS);
  const end = () => {
    response.end();
  };
  const abort = shutdown === undefined ? undefined : addAbortListener(shutdown, end);
  response.once("close", () => {
    abort?.[Symbol.dispose]();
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
    // A browser that stops waiting gives up its place in line for the render.
    const stop = new AbortController();
    response.once("close", () => {
      stop.abort();
    });
    const caller = { owner: email, signal: stop.signal };
    done(response, await renderAnswer(options, caller, id, callId));
  };
}

export type AnswerSite = Pick<
  ChatOptions,
  "whoIs" | "feedback" | "pagesUrl" | "renderToken" | "capture"
>;

export async function renderAnswer(
  { pagesUrl, renderToken, capture = capturePage }: AnswerSite,
  caller: Pick<Capture, "owner" | "signal">,
  id: string,
  callId: string,
): Promise<{ filename: string; type: string; base64: string }> {
  if (pagesUrl === undefined) {
    throw new CommandError("upstream", NO_PNG);
  }
  const { owner: email } = caller;
  const page = `/chat/${encodeURIComponent(id)}/answers/${encodeURIComponent(callId)}`;
  const target =
    renderToken === undefined
      ? { url: `${pagesUrl}${page}?as=${encodeURIComponent(email)}` }
      : { url: `${pagesUrl}${page}`, renderToken: () => renderToken(email, id, callId) };
  const bytes = await capture({
    ...target,
    ...caller,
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
      throw new BadRequest("The conversation has no such answer.");
    }
    await saveRating(feedback, email, id, answer, bodyOf(NewRating, request));
    done(response);
  };
}

async function chatStatus(options: ChatOptions, request: Request): Promise<ChatStatus> {
  const agent = await agentNow(options.agent);
  if (typeof agent === "string") {
    return { available: false, reason: agent, images: false };
  }
  const person = await options.whoIs(request);
  const chats = isInteractive(person);
  const speeds = chats ? await agent.speeds(person.email) : [];
  const thinking = agent.thinking();
  return {
    available: true,
    images: agent.seesImages(),
    ...(speeds.length > 1 ? { speeds: [...speeds] } : {}),
    ...(thinking === undefined ? {} : { thinking }),
    ...(chats ? { approvals: agent.approvals() } : {}),
  };
}

const listConversations: Handler = async (agent, email, _request, response) => {
  done(response, await agent.list(email));
};

const createConversation: Handler = async (agent, email, request, response) => {
  done(response, await agent.create(email, bodyOf(CreateConversation, request)));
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
  const body = bodyOf(UpdateConversation, request);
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
  const body = bodyOf(NewMessage, request);
  if (body.text === "" && (body.images ?? []).length + (body.files ?? []).length === 0) {
    throw new BadRequest("A message needs text, an image, or a file.");
  }
  await agent.send(email, idOf(request), body);
  done(response);
};

const answerQuestions: Handler = async (agent, email, request, response) => {
  const body = bodyOf(Answers, request);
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
