// Makes the changes a function asks for while it runs, each as it asks and once
// (concept/connections.md#making-changes). Each is written down before it is sent. Once one is
// unsure, or a rule stops the run, nothing more is sent, whatever the function does about it.
import { randomUUID } from "node:crypto";
import { counted } from "@dipper/contracts";
import { CommandError } from "../errors.ts";
import { fieldsOf, parsedJson } from "../json.ts";
import { hasContactMask } from "../privacy/mask.ts";
import type { AuditStore, ChangeEnd, NewChange } from "../usage/audit.ts";
import type { ApiAnswer, ApiRequest, MadeChange } from "./schema.ts";
import type { Connections } from "./service.ts";
import { answerLine, changeWords, recorded } from "./words.ts";

const TOO_MANY = 429;

/** Whether a GraphQL API refused a request it answered with a success, as they do. */
function refusedInside(text: string): boolean {
  const fields = fieldsOf(parsedJson(text));
  const errors = fields.get("errors");
  return Array.isArray(errors) && errors.length > 0 && (fields.get("data") ?? null) === null;
}

function stateOf({ status, text }: ApiAnswer): MadeChange["state"] {
  // Some tools send a redirect once they have made the change, and some instead of making it.
  if (status >= 500 || (status >= 300 && status < 400)) {
    return "unknown";
  }
  return status >= 200 && status < 300 && !refusedInside(text) ? "done" : "failed";
}

interface Maker {
  readonly connections: Connections;
  readonly store: Pick<AuditStore, "addChange" | "endChange">;
  /** Whom the changes are made as, by which function, and as part of which command. */
  readonly by: Pick<NewChange, "person" | "function" | "surface" | "partOf">;
  readonly now: () => Date;
  /** The person's own stop. The run's time limit lets a change under way finish. */
  readonly signal: AbortSignal | undefined;
  /** The most changes one run makes. */
  readonly limit: number;
}

/** How one change ended, with the answer the function gets, or why it gets none. */
type Sent = { readonly end: ChangeEnd } & (
  { readonly answer: ApiAnswer } | { readonly refusal: CommandError }
);

const UNKNOWN: ChangeEnd = { state: "unknown", status: null, answer: null };

const unsure = (request: string) =>
  new CommandError(
    "unsure",
    `Dipper sent this and can't tell whether it happened, so it sent nothing more: ${request}`,
  );

async function send(maker: Maker, request: ApiRequest): Promise<Sent> {
  try {
    const answer = await maker.connections.change(request, maker.signal);
    const end = { state: stateOf(answer), status: answer.status, answer: recorded(answer.text) };
    return { end, answer };
  } catch (error) {
    // Refused before it was sent, as when the connection was removed meanwhile.
    if (error instanceof CommandError && error.code !== "upstream") {
      const end = { state: "failed", status: null, answer: recorded(error.message) } as const;
      return { end, refusal: error };
    }
    return { end: UNKNOWN, refusal: unsure(changeWords(request)) };
  }
}

/** Why the next change isn't sent, or undefined when it may be. */
function refusalOf(
  { limit, by }: Maker,
  made: readonly MadeChange[],
  request: ApiRequest,
): CommandError | undefined {
  const last = made.at(-1);
  if (last?.state === "unknown") {
    return unsure(last.request);
  }
  if (last?.status === TOO_MANY) {
    return new CommandError(
      "upstream",
      `${request.connection} asked Dipper to slow down (429), so Dipper sent nothing more.`,
    );
  }
  if (made.length >= limit) {
    return new CommandError(
      "upstream",
      `${by.function} reached its limit of ${counted(limit, "change")}, so Dipper sent nothing more.`,
    );
  }
  // The function saw [email] where a customer's address was.
  return hasContactMask(JSON.stringify(request))
    ? new CommandError(
        "forbidden",
        "The function would send customers' contact details, which Dipper hides from you. Someone who may see them has to run it.",
      )
    : undefined;
}

/** What one run changes in other tools, as it goes. */
export interface LiveChanges {
  /** Sends one change and gives its answer. Throws once the run may send nothing more. */
  readonly make: (request: ApiRequest) => Promise<ApiAnswer>;
  readonly made: readonly MadeChange[];
  /** Why the run may send nothing more, once it asked for a change that wasn't sent. */
  readonly stop: () => CommandError | undefined;
}

export function liveChanges(maker: Maker): LiveChanges {
  const { store, by, now } = maker;
  const made: MadeChange[] = [];
  let stopped: CommandError | undefined;
  return {
    made,
    stop: () => stopped,
    make: async (request) => {
      stopped ??= refusalOf(maker, made, request);
      if (stopped !== undefined) {
        throw stopped;
      }
      const words = changeWords(request);
      const id = randomUUID();
      const { connection } = request;
      // Holds until this one is written down with its answer, so nothing follows one that isn't.
      stopped = new CommandError("upstream", `Dipper couldn't record a change: ${words}`);
      const at = now().toISOString();
      await store.addChange({ ...by, id, at, connection, request: recorded(words) });
      const sent = await send(maker, request);
      made.push({ request: words, ...sent.end });
      const unknown = sent.end.state === "unknown" ? unsure(words) : undefined;
      stopped = unknown ?? stopped;
      await store.endChange(id, now().toISOString(), sent.end);
      stopped = unknown;
      if (unknown !== undefined) {
        throw unknown;
      }
      if ("refusal" in sent) {
        throw sent.refusal;
      }
      return sent.answer;
    },
  };
}

const listOf = (changes: readonly MadeChange[]): string =>
  changes.map((each) => `- ${answerLine(each)}`).join("\n");

/** Every change so far, so whoever reads why a run stopped knows what it already did. */
function soFar(made: readonly MadeChange[], none: string): string[] {
  const done = made.filter(({ state }) => state === "done");
  const refused = made.filter(({ state }) => state === "failed");
  return [
    done.length === 0
      ? none
      : `${counted(done.length, "change")} already went through, and Dipper doesn't undo ${done.length === 1 ? "it" : "them"}:\n${listOf(done)}`,
    ...(refused.length === 0
      ? []
      : [`The other tool refused ${counted(refused.length, "change")}:\n${listOf(refused)}`]),
  ];
}

const LOOK_FIRST = "A new run starts from the beginning, so look in the other tool first.";

/** Why the run didn't finish, with what it had already changed. */
export function stoppedPartway(
  name: string,
  { made, stop }: LiveChanges,
  error?: CommandError,
): CommandError {
  const why = stop() ?? error;
  const { code = "upstream", message = "" } = why ?? {};
  if (made.length === 0) {
    return new CommandError(code, `Nothing was sent. ${message}`, { cause: error });
  }
  if (code === "unsure") {
    const others = soFar(made, "No other change went through.");
    return new CommandError(code, [message, ...others, LOOK_FIRST].join("\n\n"));
  }
  const changed = made.some(({ state }) => state === "done");
  const parts = [
    `${name} stopped partway.`,
    ...soFar(made, "No change went through."),
    message,
    ...(changed ? [LOOK_FIRST] : []),
  ];
  return new CommandError(changed ? "partway" : code, parts.join("\n\n"));
}

/** Refuses to call a run done when it was stopped, or when the other tool refused every change. */
export function checkMade(name: string, changes: LiveChanges): void {
  if (changes.stop() !== undefined) {
    throw stoppedPartway(name, changes);
  }
  const { made } = changes;
  if (made.length > 0 && made.every(({ state }) => state === "failed")) {
    throw new CommandError("upstream", `The other tool refused every change:\n${listOf(made)}`);
  }
}
