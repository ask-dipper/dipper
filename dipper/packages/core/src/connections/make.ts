// Makes the changes a function asked for, once each and in order (concept/connections.md#making-changes).
// Each is written down before it is sent. After one the tool never answered, none of the rest is
// sent, and none is ever sent again by itself.
import { randomUUID } from "node:crypto";
import { counted } from "@dipper/contracts";
import { CommandError } from "../errors.ts";
import { fieldsOf, parsedJson } from "../json.ts";
import type { AuditStore, ChangeEnd, NewChange } from "../usage/audit.ts";
import {
  isToolChange,
  type ApiAnswer,
  type ApiRequest,
  type HeldChange,
  type MadeChange,
} from "./schema.ts";
import type { Connections } from "./service.ts";
import { changeWords, recorded, refusalLine, shortWords, toolWords } from "./words.ts";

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
  /** Sends one, and says what came of it. */
  readonly send: (change: HeldChange) => Promise<ChangeEnd>;
  readonly store: Pick<AuditStore, "addChange" | "endChange">;
  /** Whom the changes are made as, by which function, and as part of which command. */
  readonly by: Pick<NewChange, "person" | "function" | "surface" | "partOf">;
  readonly now: () => Date;
  readonly signal: AbortSignal | undefined;
}

/** Sends a change through a connection. */
export async function sendRequest(
  connections: Connections,
  request: ApiRequest,
  signal: AbortSignal | undefined,
): Promise<ChangeEnd> {
  try {
    const answer = await connections.change(request, signal);
    return { state: stateOf(answer), status: answer.status, answer: recorded(answer.text) };
  } catch (error) {
    // Refused before it was sent, as when the connection was removed meanwhile.
    if (error instanceof CommandError && error.code !== "upstream") {
      return { state: "failed", status: null, answer: recorded(error.message) };
    }
    return { state: "unknown", status: null, answer: null };
  }
}

const isTheirs = (change: HeldChange): boolean => isToolChange(change) && change.own;

/** What the record keeps of a change: only which tool it was, for one made with someone's own sign-in. */
export const requestKept = (change: HeldChange): string =>
  recorded(isToolChange(change) && change.own ? toolWords(change) : changeWords(change));

/** What the record keeps of the answer: nothing of what someone's own account said. */
export const endKept = (change: HeldChange, end: ChangeEnd): ChangeEnd =>
  isTheirs(change) ? { ...end, answer: null } : end;

async function makeOne(maker: Maker, change: HeldChange): Promise<MadeChange> {
  const { store, by, now } = maker;
  const words = changeWords(change);
  const id = randomUUID();
  const through = isToolChange(change)
    ? { connection: change.server, service: "mcp" as const }
    : { connection: change.connection, service: "connection" as const };
  const at = now().toISOString();
  await store.addChange({ ...by, ...through, id, at, request: requestKept(change) });
  const end = await maker.send(change);
  await store.endChange(id, now().toISOString(), endKept(change, end));
  return { request: shortWords(words), ...end };
}

/** Makes the changes until one is unsure, or the tool says to slow down. */
export async function makeChanges(
  maker: Maker,
  requests: readonly HeldChange[],
): Promise<readonly MadeChange[]> {
  const made: MadeChange[] = [];
  for (const request of requests) {
    if (maker.signal?.aborted === true) {
      break;
    }
    const one = await makeOne(maker, request);
    made.push(one);
    if (one.state === "unknown" || one.status === TOO_MANY) {
      break;
    }
  }
  return made;
}

/** Refuses to call a run done when a change may or may not have happened, or when none did. */
export function checkMade(made: readonly MadeChange[], asked: number): void {
  const done = made.filter(({ state }) => state === "done").length;
  const unsure = made.find(({ state }) => state === "unknown");
  const left = asked - made.length;
  if (unsure !== undefined) {
    const others = `${counted(done, "change")} went through before it, and ${counted(left, "change")} after it ${left === 1 ? "wasn't" : "weren't"} sent.`;
    throw new CommandError(
      "unsure",
      `Dipper sent this and can't tell whether it happened: ${unsure.request}. ${others} Look in the other tool before running it again.`,
    );
  }
  if (done === 0 && asked > 0) {
    const refused = made
      .slice(0, 5)
      .map((each) => `- ${refusalLine(each)}`)
      .join("\n");
    throw new CommandError(
      "upstream",
      made.length === 0
        ? "It was stopped before anything was sent."
        : `The other tool refused every change.\n${refused}`,
    );
  }
}
