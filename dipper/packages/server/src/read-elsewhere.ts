// Hands a web command to the read workers (read-pool.ts), and sends what they answer.
import { CommandError, commandDefinition, failure, type Envelope } from "@dipper/core";
import type { Request, Response } from "express";
import { answerCrash } from "./errors.ts";
import type { RequestPerson } from "./person.ts";
import type { ReadJob } from "./read-protocol.ts";
import type { ReadPool } from "./read-pool.ts";
import { closing, sendBytes } from "./replies.ts";
import { currentRequestId, log } from "./telemetry/log.ts";

/** A command call from the web. */
export interface Asked {
  readonly person: RequestPerson;
  readonly name: string;
  readonly input: unknown;
}

/** The command as a job for a worker, or undefined for one that only the main thread runs. */
function jobOf({ person, name, input }: Asked): ReadJob | undefined {
  if (person.via === "render" || commandDefinition(name)?.thread !== true) {
    return undefined;
  }
  const { email, via } = person;
  const requestId = currentRequestId();
  return { name, input, email, via, ...(requestId === undefined ? {} : { requestId }) };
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
