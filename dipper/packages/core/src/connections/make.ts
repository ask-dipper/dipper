// Makes the changes a function asked for, once each and in order (concept/connections.md#making-changes).
// Each is written down before it is sent. After one the tool never answered, none of the rest is
// sent, and none is ever sent again by itself.
import { randomUUID } from "node:crypto";
import { CommandError } from "../errors.ts";
import { fieldsOf, parsedJson } from "../json.ts";
import type { ChangeEnd, ChangeStore } from "./changes.ts";
import type { ApiAnswer, ApiRequest, OutsideChange } from "./schema.ts";
import type { Connections } from "./service.ts";
import { changeWords, recorded } from "./words.ts";

const TOO_MANY = 429;

/** Whether a GraphQL API refused a request it answered with a success, as they do. */
function refusedInside(text: string): boolean {
  const fields = fieldsOf(parsedJson(text));
  const errors = fields.get("errors");
  return Array.isArray(errors) && errors.length > 0 && (fields.get("data") ?? null) === null;
}

function stateOf({ status, text }: ApiAnswer): OutsideChange["state"] {
  // Some tools send a redirect once they have made the change, and some instead of making it.
  if (status >= 500 || (status >= 300 && status < 400)) {
    return "unsure";
  }
  return status >= 200 && status < 300 && !refusedInside(text) ? "made" : "refused";
}

interface Maker {
  readonly connections: Connections;
  readonly store: ChangeStore;
  readonly person: string;
  readonly function: string;
  readonly now: () => Date;
  readonly signal: AbortSignal | undefined;
}

type Made = Pick<OutsideChange, "request" | "state" | "status" | "answer">;

async function sent(maker: Maker, request: ApiRequest): Promise<ChangeEnd> {
  try {
    const answer = await maker.connections.change(request, maker.signal);
    return { state: stateOf(answer), status: answer.status, answer: recorded(answer.text) };
  } catch (error) {
    // Refused before it was sent, as when the connection was removed meanwhile.
    if (error instanceof CommandError && error.code !== "upstream") {
      return { state: "refused", status: null, answer: recorded(error.message) };
    }
    return { state: "unsure", status: null, answer: null };
  }
}

async function makeOne(maker: Maker, request: ApiRequest): Promise<Made> {
  const { store, person, now } = maker;
  const words = changeWords(request);
  const id = randomUUID();
  const nothing = { state: "unsure", status: null, answer: null } as const;
  await store.add({
    ...{ id, at: now().toISOString(), person, function: maker.function },
    ...{ connection: request.connection, request: recorded(words), ...nothing },
  });
  const end = await sent(maker, request);
  await store.end(id, end);
  return { request: words, ...end };
}

/** Makes the changes until one is unsure, or the tool says to slow down. */
export async function makeChanges(
  maker: Maker,
  requests: readonly ApiRequest[],
): Promise<readonly Made[]> {
  const made: Made[] = [];
  for (const request of requests) {
    if (maker.signal?.aborted === true) {
      break;
    }
    const one = await makeOne(maker, request);
    made.push(one);
    if (one.state === "unsure" || one.status === TOO_MANY) {
      break;
    }
  }
  return made;
}

const plural = (count: number, one: string): string =>
  `${String(count)} ${one}${count === 1 ? "" : "s"}`;

const refusalLine = ({ request, status, answer }: Made): string =>
  [`- ${request}`, status === null ? "" : `(${String(status)})`, answer ?? ""]
    .filter((part) => part !== "")
    .join(" ");

/** Refuses to call a run done when a change may or may not have happened, or when none did. */
export function checkMade(made: readonly Made[], asked: number): void {
  const done = made.filter(({ state }) => state === "made").length;
  const unsure = made.find(({ state }) => state === "unsure");
  const left = asked - made.length;
  if (unsure !== undefined) {
    const others = `${plural(done, "change")} went through before it, and ${plural(left, "change")} after it ${left === 1 ? "wasn't" : "weren't"} sent.`;
    throw new CommandError(
      "unsure",
      `Dipper sent this and can't tell whether it happened: ${unsure.request}. ${others} Look in the other tool before running it again.`,
    );
  }
  if (done === 0 && asked > 0) {
    const refused = made.slice(0, 5).map(refusalLine).join("\n");
    throw new CommandError(
      "upstream",
      made.length === 0
        ? "It was stopped before anything was sent."
        : `The other tool refused every change.\n${refused}`,
    );
  }
}
