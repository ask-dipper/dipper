// HTTP errors keep the command envelope. Never echo parser messages or send raw errors
// to the Express fallback, since they can contain form values, request URLs or stack traces.
import { AsyncLocalStorage, AsyncResource } from "node:async_hooks";
import { failure } from "@dipper/core";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import Type from "typebox";
import { Value } from "typebox/value";
import { errorName, log, reportError } from "./telemetry/log.ts";

/** A client error raised before a route runs. Only its status and kind guide the reply. */
const Exposed = Type.Object({
  status: Type.Integer({ minimum: 400, maximum: 499 }),
  expose: Type.Literal(true),
  type: Type.Optional(Type.String()),
});

/**
 * An address with a broken percent escape, such as /%ff. Express's router gives the error a status
 * but doesn't mark it for the caller. A URIError with no status is Dipper's own bug.
 */
const BadAddress = Type.Refine(
  Type.Object({ status: Type.Literal(400), type: Type.Optional(Type.String()) }),
  (error) => error instanceof URIError,
);

function rejection(status: number, kind: string | undefined): string {
  if (status === 413) {
    return "The request body is too large.";
  }
  if (status === 415) {
    return "The request body uses an unsupported format.";
  }
  if (kind === "entity.parse.failed") {
    return "The request body must be valid JSON.";
  }
  return "Dipper couldn’t read this request.";
}

/** Answers a request that ended in a bug, whose error's class is all that is logged. */
export function answerCrash(response: Response, error: string): void {
  log("error", "request_crashed", { error });
  response.status(500).json(failure("upstream", "Dipper couldn’t finish this request. Try again."));
}

/** Express's last handler. It takes four parameters, which is how Express tells it from a route. */
export function answerError(
  error: unknown,
  _request: Request,
  response: Response,
  next: NextFunction,
): void {
  // Keep Express’s required arity without forwarding private errors to its default handler.
  void next;
  if (response.headersSent) {
    reportError("request_crashed", error);
    response.destroy();
    return;
  }
  if (!Value.Check(Exposed, error) && !Value.Check(BadAddress, error)) {
    answerCrash(response, errorName(error));
    return;
  }
  log("warn", "request_rejected", { status: error.status });
  response.status(error.status).json(failure("invalid_input", rejection(error.status, error.type)));
}

/** The reply to the /mcp request under way, so a failure it reports can wait for its status. */
const mcpReplies = new AsyncLocalStorage<Response>();

/** Runs the rest of an /mcp request with its reply at hand for reportMcpError. */
export const keepMcpReply: RequestHandler = (_request, response, next) => {
  mcpReplies.run(response, next);
};

/** A reply the caller caused: a status in the 400s. Anything else is the server's failure. */
const callerCaused = (reply: Response): boolean =>
  reply.headersSent && reply.statusCode >= 400 && reply.statusCode < 500;

/**
 * A failure the /mcp endpoint reports, logged by the error's class. The MCP SDK reports a request
 * it refused, such as one without the Accept header it needs, in an unsupported protocol version,
 * or with a method it doesn't serve, the same way as its own failures, such as an access.yaml it
 * can't read, and with nothing on the error to tell them apart. Its reply does: a status in the
 * 400s is the caller's, logged at warn, and anything else is the server's, at error. So the line
 * waits for the reply to close.
 */
export function reportMcpError(error: Error): void {
  const reply = mcpReplies.getStore();
  const report = AsyncResource.bind((): void => {
    reportError("mcp_failed", error, reply !== undefined && callerCaused(reply) ? "warn" : "error");
  });
  if (reply === undefined || reply.writableFinished || reply.destroyed) {
    report();
    return;
  }
  reply.once("close", report);
}
