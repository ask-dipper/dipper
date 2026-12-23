// Each request's ID (concept/measurement.md#errors-logs-and-traces), which every line logged
// while it runs carries (log.ts) and its reply returns, so a person who quotes it can be matched
// to the lines.
import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import { withRequestId } from "./log.ts";

/** Gives each request an ID, which its log lines carry and its reply returns as `x-request-id`. */
export const requestId: RequestHandler = (_request, response, next) => {
  const id = randomUUID();
  response.setHeader("x-request-id", id);
  withRequestId(id, next);
};
