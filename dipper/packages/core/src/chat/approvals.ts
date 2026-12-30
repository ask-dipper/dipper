// What the chat and the kernel pass each other about a write that the person answered
// (chat/allowed.ts): the write itself, how each of its calls ended, and who keeps the answer.
import Type, { type Static } from "typebox";
import type { ActivityOrigin, PendingOrigin } from "../usage/activity.ts";
import { Question, QuestionAnswer } from "./turn-schema.ts";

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

/** A standing permission option attached to an open confirmation question in a routine. */
export const PendingGrant = Type.Object(
  {
    routineId: Type.String(),
    command: Type.String(),
    target: Type.String(),
    label: Type.String(),
  },
  { additionalProperties: false },
);

export type PendingGrant = Static<typeof PendingGrant>;

/** A write the person answered, as the kernel keeps it to carry it out and tell the chat. */
export const AllowedWrite = Type.Object({
  conversation: Type.String(),
  /** Who allowed it, as personKey has them, whose access it runs with. */
  owner: Type.String(),
  /** Who allowed it, where it runs with the access of a routine they look after. */
  approver: Type.Optional(Type.String()),
  /** The set that asked. */
  set: Type.String(),
  /** As the person saw them, with what only Dipper adds, such as all that a call sends. */
  questions: Type.Array(Question),
  calls: Type.Array(CommandCall, { minItems: 1 }),
  answers: Type.Array(QuestionAnswer),
  testRun: Type.Optional(Type.Boolean()),
  /** The standing permission saved with the answer, if the person chose one. */
  grant: Type.Optional(PendingGrant),
});
export type AllowedWrite = Static<typeof AllowedWrite>;

/** How an allowed call went when Dipper ran it: whether it worked, and what the AI model reads. */
export const Ran = Type.Object({
  ok: Type.Boolean(),
  /** The command's result or error, labeled as a tool result is. */
  result: Type.String(),
  openedApp: Type.Optional(
    Type.Object({ app: Type.String(), path: Type.String(), title: Type.String() }),
  ),
  openedConversation: Type.Optional(Type.String()),
  testRunNote: Type.Optional(Type.String()),
});
export type Ran = Static<typeof Ran>;

/** How an allowed call ended: what it gave, or why it gave nothing, null when nobody knows. */
export type Ended = Ran | { readonly ok: false; readonly why: string | null };

/** What the chat does of an allowed write: it runs each call, and hears how it all went. */
export interface ChatWork {
  /** Runs one call as the person who allowed it. One that breaks partway rejects. */
  readonly run: (
    person: string,
    conversation: string,
    call: CommandCall,
    options?: {
      readonly testRun?: boolean | undefined;
      /** Who allowed it, where the person is a routine the workspace owns. */
      readonly approver?: string | undefined;
      readonly activity?: ActivityOrigin | undefined;
      readonly operationId?: string | undefined;
      /** The run that makes the call. */
      readonly partOf?: string | undefined;
    },
  ) => Promise<Ran>;
  /** Gives the chat how it all went. Doing it again changes nothing. */
  readonly tell: (person: string, write: AllowedWrite, ended: readonly Ended[]) => Promise<void>;
}

export interface Decided {
  /** Whether it goes ahead, whoever's answer that was. */
  readonly allowed: boolean;
  /** Whether this answer is the one that counts. */
  readonly mine: boolean;
}

/** What keeps the person's answers about writes, and sees through what they allow. */
export interface Approvals {
  /** Keeps the answer. The first one counts. */
  readonly decide: (write: AllowedWrite, yes: boolean, request?: PendingOrigin) => Promise<Decided>;
  /** Sees an allowed write through to the chat being told. */
  readonly carryOut: (write: AllowedWrite) => Promise<void>;
  /** Those of these sets, which the chat still waits for, that nothing will finish. */
  readonly lost: (conversation: string, sets: readonly string[]) => Promise<string[]>;
}
