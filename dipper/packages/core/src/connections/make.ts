// Makes the changes a function asks for while it runs, each as it asks and once, and one the chat
// makes by itself through an MCP server's tool
// (concept/connections.md#making-changes). Each is written down before it is sent. Once one is
// unsure, or a rule stops the run, nothing more is sent, whatever the function does about it.
import { randomUUID } from "node:crypto";
import { counted } from "@dipper/contracts";
import { CommandError } from "../errors.ts";
import { hasContactMask } from "../privacy/mask.ts";
import type { AuditStore, ChangeEnd, NewChange } from "../usage/audit.ts";
import type { MadeChange } from "./schema.ts";
import type { Sent, WantedChange } from "./wanted.ts";
import { answerLine, recorded, shortWords, tooLongToShow } from "./words.ts";

const TOO_MANY = 429;

interface Recorder {
  readonly store: Pick<AuditStore, "addChange" | "endChange">;
  /** Whom the changes are made as, by which function, and as part of which command. */
  readonly by: Pick<NewChange, "person" | "function" | "surface" | "partOf">;
  readonly now: () => Date;
  /** The person's own stop. The run's time limit lets a change under way finish. */
  readonly signal: AbortSignal | undefined;
}

interface Maker extends Recorder {
  readonly by: Recorder["by"] & { readonly function: string };
  /** The most changes one run makes. */
  readonly limit: number;
  /** Whether a yes that lasts covers changes nobody is shown, so one may be too long to show. */
  readonly unseen: boolean;
}

const UNKNOWN: ChangeEnd = { state: "unknown", status: null, answer: null };

const unsure = (request: string) =>
  new CommandError(
    "unsure",
    `Dipper sent this and can't tell whether it happened, so it sent nothing more: ${request}`,
  );

async function send<T>({ signal }: Recorder, wanted: WantedChange<T>): Promise<Sent<T>> {
  try {
    return await wanted.send(signal);
  } catch (error) {
    // Refused before it was sent, as when the connection was removed meanwhile.
    if (error instanceof CommandError && error.code !== "upstream") {
      const end = { state: "failed", status: null, answer: recorded(error.message) } as const;
      return { end, refusal: error };
    }
    return { end: UNKNOWN, refusal: unsure(shortWords(wanted.words)) };
  }
}

/** Writes a change down before it is sent, and gives what writes down how it ended. */
async function written(
  { store, by, now }: Recorder,
  { tool, service, words, keeps }: WantedChange<unknown>,
): Promise<(end: ChangeEnd) => Promise<void>> {
  const id = randomUUID();
  const at = now().toISOString();
  const request = recorded(keeps ?? words);
  await store.addChange({ ...by, id, at, connection: tool, service, request });
  return async (end) => {
    const kept = keeps === undefined ? end : { ...end, answer: null };
    await store.endChange(id, now().toISOString(), kept);
  };
}

/** Makes one change nobody's function asked for, and gives its answer. */
export async function makeRecorded<T>(recorder: Recorder, wanted: WantedChange<T>): Promise<T> {
  const ended = await written(recorder, wanted);
  const sent = await send(recorder, wanted);
  await ended(sent.end);
  if ("refusal" in sent) {
    throw sent.refusal;
  }
  return sent.answer;
}

/** Why the next change isn't sent, or undefined when it may be. */
function refusalOf(
  { limit, by, unseen }: Maker,
  { made, tool }: { readonly made: readonly MadeChange[]; readonly tool: string },
  { refusal, sends, words }: WantedChange<unknown>,
): CommandError | undefined {
  const last = made.at(-1);
  if (last?.state === "unknown") {
    return unsure(last.request);
  }
  if (last?.status === TOO_MANY) {
    return new CommandError(
      "upstream",
      `${tool} asked Dipper to slow down (429), so Dipper sent nothing more.`,
    );
  }
  if (made.length >= limit) {
    return new CommandError(
      "upstream",
      `${by.function} reached its limit of ${counted(limit, "change")}, so Dipper sent nothing more.`,
    );
  }
  const refused = refusal ?? (unseen ? undefined : tooLongToShow(words));
  if (refused !== undefined) {
    return refused;
  }
  // The function saw [email] where a customer's address was.
  return hasContactMask(JSON.stringify(sends))
    ? new CommandError(
        "forbidden",
        "The function would send customers' contact details, which Dipper hides from you. Someone who may see them has to run it.",
      )
    : undefined;
}

/** What one run changes in other tools, as it goes. */
export interface LiveChanges {
  /** Sends one change and gives its answer. Throws once the run may send nothing more. */
  readonly make: <T>(wanted: WantedChange<T>) => Promise<T>;
  readonly made: readonly MadeChange[];
  /** Why the run may send nothing more, once it asked for a change that wasn't sent. */
  readonly stop: () => CommandError | undefined;
}

export function liveChanges(maker: Maker): LiveChanges {
  const made: MadeChange[] = [];
  /** The tool the last one went to. */
  let last = "";
  let stopped: CommandError | undefined;
  return {
    made,
    stop: () => stopped,
    make: async (wanted) => {
      stopped ??= refusalOf(maker, { made, tool: last }, wanted);
      if (stopped !== undefined) {
        throw stopped;
      }
      const { tool, words } = wanted;
      const request = shortWords(words);
      // Holds until this one is written down with its answer, so nothing follows one that isn't.
      stopped = new CommandError("upstream", `Dipper couldn't record a change: ${request}`);
      const ended = await written(maker, wanted);
      const sent = await send(maker, wanted);
      made.push({ request, ...sent.end });
      last = tool;
      const unknown = sent.end.state === "unknown" ? unsure(request) : undefined;
      stopped = unknown ?? stopped;
      await ended(sent.end);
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
