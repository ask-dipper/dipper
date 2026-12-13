// The chat's API (concept/chat.md): a person's conversations with the in-app agent, and each
// conversation's events as server-sent events. Conversations are private, so someone else's answers
// as if it didn't exist. Without an AI model, every route but the status says chat isn't set up.
import { addAbortListener } from "node:events";
import {
  ConversationNotFound,
  SpeedRefused,
  ThinkingLevelRefused,
  UsageCeilingReached,
  type Agent,
} from "@dipper/agent";
import {
  Attachment,
  BarSelection,
  CsvFile,
  DriverNodeSelection,
  MAX_FILES,
  MAX_IMAGES,
  PageContext,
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
} from "@dipper/core";
import { Router, type NextFunction, type Request, type Response } from "express";
import Type, { type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";
import { attachmentRefusal, sendImage } from "./chat-images.ts";
import { refuseNobody, type RequestPerson } from "./person.ts";
import { sseWriter } from "./sse-writer.ts";
import { errorName, log } from "./telemetry/log.ts";

const NO_TOKENS = "The chat needs a signed-in person, not an API token.";
const NO_RENDER = "A render token can only read the chat answer it was minted to draw.";

const NOT_SET_UP =
  "Chat isn't set up. Name the agent's AI model in dipper.config.yaml as models.primary.";

/** A message holds text, images, CSV files, or any of them together. */
const NewMessage = Type.Object({
  text: Type.String({ maxLength: 20_000 }),
  typed: Type.Optional(Type.String({ maxLength: 20_000 })),
  images: Type.Optional(Type.Array(Attachment, { maxItems: MAX_IMAGES })),
  files: Type.Optional(Type.Array(CsvFile, { maxItems: MAX_FILES })),
  bar: Type.Optional(BarSelection),
  node: Type.Optional(DriverNodeSelection),
  page: Type.Optional(PageContext),
  requestId: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
});

const CreateConversation = Type.Object(
  {
    title: Type.Optional(Type.String({ maxLength: 200 })),
    speed: Type.Optional(Speed),
    thinking: Type.Optional(ThinkingLevel),
  },
  { additionalProperties: false },
);
const UpdateConversation = Type.Union([
  Type.Object({ speed: Speed }, { additionalProperties: false }),
  Type.Object({ thinking: ThinkingLevel }, { additionalProperties: false }),
]);

const Answers = Type.Object({ questionsId: Type.String(), answers: Type.Unknown() });

const NewRating = Type.Object({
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

/** The reply to an error a route expects, or undefined for one that is a crash. */
function refusalOf(
  error: unknown,
): { readonly status: number; readonly body: ReturnType<typeof failure> } | undefined {
  if (error instanceof ConversationNotFound) {
    return { status: 404, body: failure("not_found", "There is no such conversation.") };
  }
  if (error instanceof SpeedRefused) {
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

function renderAllowed(person: RequestPerson, request: Request, allowRender: boolean): boolean {
  return (
    allowRender &&
    person.renderScope?.kind === "answer" &&
    person.renderScope.conversation === idOf(request) &&
    person.renderScope.callId === String(request.params["callId"])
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
  if (person.via === "render" && !renderAllowed(person, request, allowRender)) {
    return NO_RENDER;
  }
  return undefined;
}

/**
 * Runs a route as the person, answering a missing person, a missing agent, and a missing ID. A
 * personal API token only reads, and the agent changes things, so a token's caller is refused.
 * A render token is only allowed on the single conversation read it was minted to draw.
 */
function route(options: ChatOptions, handler: Handler, allowRender = false) {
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
    if (options.agent === undefined) {
      response.status(503).json(failure("upstream", NOT_SET_UP));
      return;
    }
    try {
      await handler(options.agent, person.email, request, response);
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

/** Makes a handler a route that runs as the person. */
type As = (handler: Handler) => ReturnType<typeof route>;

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

/** One shown answer from a conversation, for the standalone PNG page. */
const shownAnswer: Handler = async (agent, email, request, response) => {
  const id = idOf(request);
  const callId = String(request.params["callId"]);
  const detail = await agent.get(email, id);
  const answer = detail?.history.flatMap((item) =>
    item.type === "tool_result" && item.callId === callId && item.answer !== undefined
      ? [item.answer]
      : [],
  )[0];
  if (answer === undefined) {
    throw new ConversationNotFound(id);
  }
  done(response, answer);
};

/**
 * A PNG of an answer the agent showed, drawn by the page that shows that answer alone
 * (packages/ui/src/client/chat/answer-page.tsx), which a headless browser opens as the person.
 */
function answerPng({ pagesUrl, renderToken, capture = capturePage }: ChatOptions): Handler {
  return async (agent, email, request, response) => {
    const id = idOf(request);
    const callId = String(request.params["callId"]);
    const detail = await agent.get(email, id);
    const shown = detail?.history.some(
      (item) => item.type === "tool_result" && item.callId === callId && item.answer !== undefined,
    );
    if (shown !== true) {
      throw new ConversationNotFound(id);
    }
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
    done(response, { filename: "answer.png", type: "image/png", base64: bytes.toString("base64") });
  };
}

/** The conversation, which the person must own. */
async function ownedBy(agent: Agent, email: string, id: string) {
  const detail = await agent.get(email, id);
  if (detail === undefined) {
    throw new ConversationNotFound(id);
  }
  return detail;
}

/** The place of an answer among the conversation's, from 0, or undefined when it holds no such. */
function answerOf(text: string, answers: number): number | undefined {
  const answer = /^\d{1,6}$/.test(text) ? Number(text) : Number.NaN;
  return answer < answers ? answer : undefined;
}

/**
 * Thumbs up and down on the agent's answers (concept/chat.md#feedback). What is kept names the
 * conversation and the answer, with the person's comment, and none of the conversation's words.
 */
function feedbackRoutes(router: Router, as: As, feedback: FeedbackStore): void {
  router.get(
    "/api/chat/conversations/:id/feedback",
    as(async (agent, email, request, response) => {
      await ownedBy(agent, email, idOf(request));
      done(response, await feedback.rated(personKey(email), idOf(request)));
    }),
  );
  router.post(
    "/api/chat/conversations/:id/feedback/:answer",
    as(async (agent, email, request, response) => {
      const { history } = await ownedBy(agent, email, idOf(request));
      const answers = history.filter((item) => item.type === "agent").length;
      const answer = answerOf(String(request.params["answer"]), answers);
      if (answer === undefined) {
        response.status(400).json(failure("invalid_input", "The conversation has no such answer."));
        return;
      }
      const body = bodyOf(NewRating, request, response);
      if (body === undefined) {
        return;
      }
      const comment = body.comment?.trim() ?? "";
      await feedback.rate({
        at: new Date().toISOString(),
        person: personKey(email),
        conversation: idOf(request),
        answer,
        rating: body.rating,
        comment: comment === "" ? null : comment,
      });
      done(response);
    }),
  );
}

const isInteractive = (person: RequestPerson | undefined): person is RequestPerson =>
  person !== undefined && (person.via === "picker" || person.via === "session");

async function chatStatus(options: ChatOptions, request: Request): Promise<ChatStatus> {
  const { agent, whoIs } = options;
  const person = agent === undefined ? undefined : await whoIs(request);
  const speeds = isInteractive(person) ? ((await agent?.speeds(person.email)) ?? []) : [];
  const thinking = agent?.thinking();
  return {
    available: agent !== undefined,
    images: agent?.seesImages() ?? false,
    ...(speeds.length > 1 ? { speeds: [...speeds] } : {}),
    ...(thinking === undefined ? {} : { thinking }),
  };
}

const updateConversation: Handler = async (agent, email, request, response) => {
  const body = bodyOf(UpdateConversation, request, response);
  if (body !== undefined) {
    const id = idOf(request);
    if ("speed" in body) {
      await agent.setSpeed(email, id, body.speed);
    } else {
      await agent.setThinking(email, id, body.thinking);
    }
    done(response);
  }
};

/** The chat routes, as the person `whoIs` finds. */
export function chatRoutes(options: ChatOptions): Router {
  const router = Router();
  const as = (handler: Handler) => route(options, handler);
  router.get("/api/chat", async (request, response) => {
    done(response, await chatStatus(options, request));
  });
  router.get(
    "/api/chat/conversations",
    as(async (agent, email, _request, response) => {
      done(response, await agent.list(email));
    }),
  );
  router.post(
    "/api/chat/conversations",
    as(async (agent, email, request, response) => {
      const body = bodyOf(CreateConversation, request, response);
      if (body !== undefined) {
        done(response, await agent.create(email, body));
      }
    }),
  );
  router.get(
    "/api/chat/conversations/:id",
    as(async (agent, email, request, response) => {
      const detail = await agent.get(email, idOf(request));
      if (detail === undefined) {
        throw new ConversationNotFound(idOf(request));
      }
      done(response, detail);
    }),
  );
  router.get("/api/chat/conversations/:id/answers/:callId", route(options, shownAnswer, true));
  router.delete(
    "/api/chat/conversations/:id",
    as(async (agent, email, request, response) => {
      if (!(await agent.remove(email, idOf(request)))) {
        throw new ConversationNotFound(idOf(request));
      }
      done(response);
    }),
  );
  // The browser checks sign-in after EventSource closes, without starting a second stream.
  router.head(
    "/api/chat/conversations/:id/events",
    as(async (_agent, _email, _request, response) => {
      response.status(204).end();
      return Promise.resolve();
    }),
  );
  router.get("/api/chat/conversations/:id/events", as(sendEvents(options.shutdown)));
  router.get("/api/chat/conversations/:id/answers/:callId/png", as(answerPng(options)));
  router.get("/api/chat/conversations/:id/images/:ref", as(sendImage));
  conversationActions(router, as);
  feedbackRoutes(router, as, options.feedback);
  return router;
}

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

/**
 * Sending a message, answering the agent's questions, reading its replies, stopping its run, and
 * taking back a message it hasn't read.
 */
function conversationActions(router: Router, as: As): void {
  router.patch("/api/chat/conversations/:id", as(updateConversation));
  router.post(
    "/api/chat/conversations/:id/messages",
    as(async (agent, email, request, response) => {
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
    }),
  );
  router.post(
    "/api/chat/conversations/:id/answers",
    as(async (agent, email, request, response) => {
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
    }),
  );
  router.post(
    "/api/chat/conversations/:id/read",
    as(async (agent, email, request, response) => {
      if (!(await agent.read(email, idOf(request)))) {
        throw new ConversationNotFound(idOf(request));
      }
      done(response);
    }),
  );
  router.post(
    "/api/chat/conversations/:id/abort",
    as(async (agent, email, request, response) => {
      await agent.abort(email, idOf(request));
      done(response);
    }),
  );
  router.post("/api/chat/conversations/:id/messages/:requestId/withdraw", as(withdraw));
}
