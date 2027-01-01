// What the person allows in a chat. Dipper makes the changes while it takes the answer. When it
// stops partway, nothing goes on with them: as it starts again, the chat says they may have
// happened (cut-off.ts).
import { buildsOn, parsedJson, type PendingOrigin } from "@dipper/core";
import type { ConversationId } from "@earendil-works/pi-durable";
import Type, { type Static } from "typebox";
import type { Answer, Question } from "../browser.ts";

export const CommandCall = Type.Object({
  command: Type.String(),
  /** Hosted feedback approval also binds the identifying details and private destination. */
  feedback: Type.Optional(Type.String()),
  /** Digest of the evidence (without labels) and correction target shown for approval. */
  noteEvidence: Type.Optional(Type.String()),
  /** For a call to an MCP server, where it goes and as whom, as the question said (mcp-servers.ts). */
  server: Type.Optional(Type.String()),
  /** For function.apply, a yes that lasts until the function's code changes, as the person chose. */
  lasting: Type.Optional(Type.Literal(true)),
  /** The input as canonical JSON, so the same input always gives the same text. */
  input: Type.String(),
});

/** One command call: its name and its input as canonical JSON. */
export type CommandCall = Static<typeof CommandCall>;

/** A write the person answered. */
export interface AllowedWrite {
  /** The set that asked. */
  readonly set: string;
  /** As the person saw them, with what only Dipper adds, such as all that a call sends. */
  readonly questions: Question[];
  readonly calls: CommandCall[];
  readonly answers: Answer[];
  readonly testRun?: boolean;
}

/** What the person was asked, such as "Publish Weekly sales?". */
export const wordsOf = ({ questions }: Pick<AllowedWrite, "questions">): string =>
  questions[0]?.question ?? "";

/** How an allowed call went: whether it worked, and what the AI model reads. */
export interface Ran {
  readonly ok: boolean;
  /** The command's result or error, labeled as a tool result is. */
  readonly result: string;
  readonly openedApp?: { readonly app: string; readonly path: string; readonly title: string };
  readonly openedConversation?: string;
  readonly testRunNote?: string;
}

/** How an allowed call ended. An unconfirmed one broke partway, so it may have happened. */
export type Ended = Ran | "unconfirmed";

/** Who an allowed call runs as, and for which answer. */
export interface AllowedAs {
  readonly conversationId: ConversationId;
  /** Who allowed it, as personKey has them, whose access it runs with. */
  readonly person: string;
  /** Names this one call, so the audit log refuses a second. */
  readonly operationId: string;
  /** The message that led to the question, which the call's use counts towards. */
  readonly activity: PendingOrigin | undefined;
  readonly testRun: boolean;
}

/** Runs one allowed call. One that breaks partway rejects. */
export type RunAllowed = (as: AllowedAs, call: CommandCall) => Promise<Ran>;

const askOf = ({ command, input }: CommandCall) => ({ command, input: parsedJson(input) });

/**
 * Makes the calls in order, since one may build on another. None follows one that may or may not
 * have happened, or one that builds on a change that failed. Those are left out of what it gives.
 */
export async function runEach(
  calls: readonly CommandCall[],
  run: (call: CommandCall, index: number) => Promise<Ran>,
): Promise<Ended[]> {
  const ended: Ended[] = [];
  const failed: CommandCall[] = [];
  for (const [index, call] of calls.entries()) {
    if (failed.some((earlier) => buildsOn(askOf(call), askOf(earlier)))) {
      break;
    }
    try {
      const ran = await run(call, index);
      ended.push(ran);
      if (!ran.ok) {
        failed.push(call);
      }
    } catch {
      // The runner reported it.
      return [...ended, "unconfirmed"];
    }
  }
  return ended;
}
