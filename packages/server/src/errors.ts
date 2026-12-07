// A request the caller got wrong outside a command, such as a body that isn't JSON or is over the
// size limit, gets a failure envelope like a command's, never Express's HTML page with a stack
// trace. A crash in Dipper's own code is reported with its request's ID (reportError), and goes
// on to Express, which records it in the terminal.
import { AsyncLocalStorage, AsyncResource } from "node:async_hooks";
import { failure } from "@dipper/core";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import Type from "typebox";
import { Value } from "typebox/value";
import { log, reportError } from "./telemetry/log.ts";

/** An HTTP error, such as Express's body parser throws, whose message is safe to show. */
const Exposed = Type.Object({
  status: Type.Integer(),
  expose: Type.Literal(true),
  message: Type.String(),
});

/** Express's last handler. It takes four parameters, which is how Express tells it from a route. */
export function answerError(
  error: unknown,
  _request: Request,
  response: Response,
  next: NextFunction,
): void {
  // Express's own handler also closes a reply that has already started.
  if (response.headersSent || !Value.Check(Exposed, error)) {
    reportError("request_crashed", error);
    next(error);
    return;
  }
  log("warn", "request_rejected", { status: error.status });
  response.status(error.status).json(failure("invalid_input", error.message));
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
