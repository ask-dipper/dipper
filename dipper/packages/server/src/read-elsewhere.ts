// Hands a web command to the read workers (read-pool.ts), and sends what they answer.
import {
  CommandError,
  commandDefinition,
  failure,
  type Envelope,
  type Surface,
} from "@dipper/core";
import type { Request, Response } from "express";
import { Value } from "typebox/value";
import { answerCrash } from "./errors.ts";
import { ReadSurface, type ReadJob } from "./read-protocol.ts";
import type { ReadPool } from "./read-pool.ts";
import { closing, sendBytes } from "./replies.ts";
import { currentRequestId, log } from "./telemetry/log.ts";

/** A command call to the web server, from the surface it worked out for the request. */
export interface Asked {
  readonly email: string;
  readonly surface: Surface;
  readonly name: string;
  readonly input: unknown;
}

/** The command as a job for a worker, or undefined for one that only the main thread runs. */
function jobOf({ email, surface, name, input }: Asked): ReadJob | undefined {
  if (!Value.Check(ReadSurface, surface) || commandDefinition(name)?.thread !== true) {
    return undefined;
  }
  const requestId = currentRequestId();
  return { name, input, email, surface, ...(requestId === undefined ? {} : { requestId }) };
}

/**
 * Has a read worker answer the command, and says whether it did. False for one that only the main
 * thread runs, or while no worker is ready.
 */
export async function readElsewhere(
  readers: ReadPool | undefined,
  asked: Asked,
  request: Request,
  response: Response,
): Promise<boolean> {
  const job = jobOf(asked);
  if (job === undefined || readers?.ready() !== true) {
    return false;
  }
  const answer = await readers.run(job, closing(response)).catch(refusalOf);
  if (answer.kind === "needs-main") {
    log("info", "read_worker_needs_main", { command: job.name });
    // Someone who left meanwhile needs no second try.
    return response.destroyed;
  }
  if (response.closed) {
    return true;
  }
  if (answer.kind === "answered") {
    await sendBytes(request, response, { ...answer, name: job.name });
  } else if (answer.kind === "crashed") {
    answerCrash(response, answer.error);
  } else {
    response.json(answer.envelope);
  }
  return true;
}

/** The pool's own refusal, such as of one more read than may wait. */
function refusalOf(error: unknown): { readonly kind: "failed"; readonly envelope: Envelope } {
  if (error instanceof CommandError) {
    return { kind: "failed", envelope: failure(error.code, error.message) };
  }
  throw error;
}
