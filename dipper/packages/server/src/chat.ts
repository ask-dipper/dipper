// The chat's routes (concept/chat.md), which the page calls. Each runs one conversation.* command as
// the person and sends its result, so the page can do nothing a terminal can't. What stays here is
// what a command's JSON can't carry: a conversation's events as server-sent events, and an image's
// bytes, each sent once a command has let the person read it.
import { addAbortListener } from "node:events";
import { ConversationNotFound, type Agent } from "@dipper/agent";
import { Attachment, type ChatStatus, type StreamEvent } from "@dipper/agent/browser";
import {
  CommandError,
  commandDefinition,
  failure,
  runCommand,
  type Context,
  type ErrorCode,
} from "@dipper/core";
import { Router, type NextFunction, type Request, type Response } from "express";
import Type from "typebox";
import { Value } from "typebox/value";
import { refuseRenderCommand } from "./commands.ts";
import { isInteractive, refuseNobody, type RequestPerson } from "./person.ts";
import { closing } from "./replies.ts";
import { sseWriter } from "./sse-writer.ts";
import { errorName, log } from "./telemetry/log.ts";

const NO_CLI = "The CLI reaches conversations through its commands. Run dipper help conversation.";

/** How long a quiet event stream waits before a comment keeps proxies from closing it. */
const KEEPALIVE_MS = 15_000;

interface ChatOptions {
  /** Sends a conversation's events. Everything else goes through the commands. */
  readonly agent: Agent | undefined;
  readonly whoIs: (request: Request) => Promise<RequestPerson | undefined>;
  /** What the person's commands run with (commands.ts). */
  readonly contextOf: (person: RequestPerson, request: Request) => Promise<Context>;
  /** Whether people sign in, so a missing person is asked to sign in again (401). */
  readonly signsIn: boolean;
  /** Closes event streams when the server shuts down. */
  readonly shutdown?: AbortSignal | undefined;
}

/** The command a route runs, and its input. */
type Call = readonly [name: string, input: object];

interface Exchange {
  readonly request: Request;
  readonly response: Response;
  readonly context: Context;
}
type Reply = (result: unknown, exchange: Exchange) => Promise<void> | void;

type Run = (call: (request: Request) => Call, reply?: Reply) => ReturnType<typeof route>;

/** The route's conversation ID. */
const idOf = (request: Request): string => String(request.params["id"]);
const one = (request: Request) => ({ conversation: idOf(request) });
const shown = (request: Request) => ({ ...one(request), call: String(request.params["callId"]) });

/** The request's body, whose fields the command checks. */
function bodyOf(request: Request): object {
  const body: unknown = request.body;
  return typeof body === "object" && body !== null ? body : {};
}

/** The page reads nothing back from a change, so its reply says only that it was made. */
const made: Reply = (_result, { response }) => {
  done(response);
};

/** Only the status route works without an agent. Every conversation route checks the caller. */
export function chatRoutes(options: ChatOptions): Router {
  const router = Router();
  router.get("/api/chat", async (request, response) => {
    await sendStatus(options, request, response);
  });
  const run: Run = (call, reply) => route(options, call, reply);
  conversationRoutes(router, run);
  peopleRoutes(router, run);
  shownRoutes(router, run);
  eventRoutes(router, run, options);
  replyRoutes(router, run);
  return router;
}

/** The conversations themselves: listed, started, read, changed, and removed. */
function conversationRoutes(router: Router, run: Run): void {
  router.get(
    "/api/chat/conversations",
    run(() => ["conversation.list", {}]),
  );
  router.post(
    "/api/chat/conversations",
    run((request) => ["conversation.create", bodyOf(request)]),
  );
  router.get(
    "/api/chat/conversations/:id",
    run((request) => [
      "conversation.get",
      { ...one(request), quoted_rows: true, note_preview: request.query["note_preview"] ?? false },
    ]),
  );
  router.patch(
    "/api/chat/conversations/:id",
    run((request) => ["conversation.set", { ...bodyOf(request), ...one(request) }], made),
  );
  router.delete(
    "/api/chat/conversations/:id",
    run((request) => ["conversation.remove", one(request)], made),
  );
}

/** Who is in a shared conversation. */
function peopleRoutes(router: Router, run: Run): void {
  router.get(
    "/api/chat/people",
    run(() => ["person.list", {}]),
  );
  router.post(
    "/api/chat/conversations/:id/people",
    run((request) => ["conversation.invite", { ...bodyOf(request), ...one(request) }]),
  );
  router.delete(
    "/api/chat/conversations/:id/people/:person",
    run(
      (request) => [
        "conversation.person.remove",
        { ...one(request), person: String(request.params["person"]) },
      ],
      made,
    ),
  );
  router.post(
    "/api/chat/conversations/:id/leave",
    run((request) => ["conversation.leave", one(request)], made),
  );
}

/** What a conversation holds besides its words: shown answers and images. */
function shownRoutes(router: Router, run: Run): void {
  router.get(
    "/api/chat/conversations/:id/answers/:callId",
    run((request) => ["conversation.answer.get", shown(request)]),
  );
  router.get(
    "/api/chat/conversations/:id/answers/:callId/png",
    run((request) => ["conversation.answer.export", { ...shown(request), format: "png" }]),
  );
  router.get(
    "/api/chat/conversations/:id/images/:ref",
    run(
      (request) => [
        "conversation.image.get",
        { ...one(request), ref: String(request.params["ref"]) },
      ],
      sendImage,
    ),
  );
}

function eventRoutes(router: Router, run: Run, options: ChatOptions): void {
  // Register HEAD first so Express doesn't open a second stream for a sign-in check.
  router.head(
    "/api/chat/conversations/:id/events",
    run(
      () => ["conversation.options", {}],
      (_result, { response }) => {
        response.status(204).end();
      },
    ),
  );
  router.get(
    "/api/chat/conversations/:id/events",
    // The watch itself refuses a conversation that isn't the person's. Reading the whole of one
    // first would hold up the page, which asks for its history at the same time.
    run(() => ["conversation.options", {}], sendEvents(options)),
  );
}

/** What the person does in a conversation: writing, answering, stopping, and rating. */
function replyRoutes(router: Router, run: Run): void {
  router.post(
    "/api/chat/conversations/:id/messages",
    run((request) => ["conversation.send", { ...bodyOf(request), ...one(request) }], made),
  );
  router.post(
    "/api/chat/conversations/:id/messages/:requestId/withdraw",
    run(
      (request) => [
        "conversation.withdraw",
        { ...one(request), message: String(request.params["requestId"]) },
      ],
      made,
    ),
  );
  router.post(
    "/api/chat/conversations/:id/answers",
    run((request) => ["conversation.answer", { ...bodyOf(request), ...one(request) }], made),
  );
  router.post(
    "/api/chat/conversations/:id/read",
    run((request) => ["conversation.read", one(request)], made),
  );
  router.post(
    "/api/chat/conversations/:id/abort",
    run((request) => ["conversation.stop", one(request)], made),
  );
  router.get(
    "/api/chat/conversations/:id/feedback",
    run((request) => ["conversation.ratings", one(request)]),
  );
  router.post(
    "/api/chat/conversations/:id/feedback/:answer",
    run(
      (request) => [
        "conversation.rate",
        { ...bodyOf(request), ...one(request), answer: placeOf(request) },
      ],
      made,
    ),
  );
}

/** The place of the rated answer, or -1, which the command refuses, for text that isn't one. */
function placeOf(request: Request): number {
  const text = String(request.params["answer"]);
  return /^\d{1,6}$/.test(text) ? Number(text) : -1;
}

const STATUS: Partial<Record<ErrorCode, number>> = {
  not_found: 404,
  forbidden: 403,
  conflict: 409,
  not_set_up: 503,
  upstream: 502,
};

function refuse(response: Response, { code, message }: { code: ErrorCode; message: string }): void {
  if (!response.destroyed && !response.writableEnded) {
    response.status(STATUS[code] ?? 400).json(failure(code, message));
  }
}

/** A browser that stops waiting for a read gives up its place in line, as for a picture. */
function stopOnClose(name: string, context: Context, response: Response): Context {
  return commandDefinition(name)?.effects === "read"
    ? { ...context, signal: closing(response) }
    : context;
}

/**
 * Runs the route's command as the person, and sends its result. The command refuses a personal API
 * token, since the agent can make changes, and a render token reads only the answer it was minted
 * to draw.
 */
function route(options: ChatOptions, call: (request: Request) => Call, reply: Reply = sendResult) {
  return async (request: Request, response: Response, next: NextFunction): Promise<void> => {
    const person = await options.whoIs(request);
    if (person === undefined) {
      refuseNobody(response, options.signsIn);
      return;
    }
    if (person.via === "signin" || person.via === "operator") {
      refuse(response, { code: "forbidden", message: NO_CLI });
      return;
    }
    const [name, input] = call(request);
    if (refuseRenderCommand(person, name, input, response)) {
      return;
    }
    try {
      const context = await options.contextOf(person, request);
      const answer = await runCommand(name, input, stopOnClose(name, context, response));
      if (answer.ok) {
        await reply(answer.result, { request, response, context });
      } else {
        refuse(response, answer.error);
      }
    } catch (error) {
      if (response.headersSent || !(error instanceof CommandError)) {
        next(error);
        return;
      }
      refuse(response, error);
    }
  };
}

const done = (response: Response, result: unknown = null): void => {
  response.json({ ok: true, result });
};
const sendResult: Reply = (result, { response }) => {
  done(response, result);
};

const Image = Type.Object({ mimeType: Attachment.properties.mimeType, base64: Type.String() });

/**
 * Sends one image of the person's conversation as its bytes. The owner must still have access on
 * each visit, so this keeps the API’s no-store policy.
 */
const sendImage: Reply = (image, { request, response }) => {
  // Only the types a message may hold are sent, so a stored type can never make a page of it.
  if (!Value.Check(Image, image)) {
    throw new ConversationNotFound(idOf(request));
  }
  response
    .status(200)
    .set({
      "content-type": image.mimeType,
      "content-security-policy": "default-src 'none'",
    })
    .send(Buffer.from(image.base64, "base64"));
};

/**
 * Sends the conversation's events until the browser leaves. The watch starts before the headers
 * go, so a browser that sees the stream open receives every event after it. Events the watch sends
 * while it starts, such as the answer so far, wait for the headers.
 */
function sendEvents({ agent, shutdown }: ChatOptions): Reply {
  return async (_result, { request, response, context }) => {
    // conversation.options answered, so there is an agent, and the person may chat.
    if (agent === undefined) {
      return;
    }
    const { email } = context.person;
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

/** The agent, while a model is chosen for it. An admin may have chosen one since the last request. */
async function agentIfOn(agent: Agent | undefined): Promise<Agent | undefined> {
  await agent?.refresh();
  return agent?.available() === true ? agent : undefined;
}

/**
 * What the page can offer. Someone who can chat gets conversation.options. The page asks before
 * sign-in too, so everyone else reads only whether chat is on and what its AI model takes.
 */
async function sendStatus(
  options: ChatOptions,
  request: Request,
  response: Response,
): Promise<void> {
  const agent = await agentIfOn(options.agent);
  if (agent === undefined) {
    done(response, {
      available: false,
      images: false,
      reason: options.agent?.offReason() ?? "not_set_up",
    });
    return;
  }
  const person = await options.whoIs(request);
  if (isInteractive(person)) {
    try {
      const context = await options.contextOf(person, request);
      response.json(await runCommand("conversation.options", {}, context));
    } catch (error) {
      if (!(error instanceof CommandError)) {
        throw error;
      }
      refuse(response, error);
    }
    return;
  }
  const status: ChatStatus = {
    available: true,
    images: agent.seesImages(),
  };
  done(response, status);
}
