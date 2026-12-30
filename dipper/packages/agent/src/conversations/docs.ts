// The documents Dipper keeps beside each transcript in Pi Durable. Each is committed atomically
// with the work that changes it, so a restart finds them as they were.
import type { InboxItem } from "@earendil-works/pi-durable";
import {
  defineDoc,
  defineDocFamily,
  type ConversationDocToken,
  type JsonObject,
} from "@earendil-works/pi-durable";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { CommandCall, PendingGrant } from "@dipper/core";
import {
  ApprovalMode,
  Attachment,
  BarSelection,
  CustomAppError,
  DriverNodeSelection,
  FileRef,
  FollowedRun,
  OpenQuestions,
  PageContext,
} from "../browser.ts";
import { AnswerSchema } from "./questions.ts";

/**
 * A document kept once per conversation. `fork` says whether a copied conversation starts with
 * the current one.
 */
export function latestDoc<T extends JsonObject>(
  kind: string,
  fork: "initial" | "current",
  initial: () => T,
): ConversationDocToken<T> {
  return defineDoc<T>({
    kind,
    version: 1,
    scope: "conversation",
    history: "latest",
    fork,
    initial,
    checkpointWhen: () => true,
  });
}

/** Documents kept by key for the whole storage, across conversations. */
function sessionFamily<T extends JsonObject>(kind: string, initial: () => T) {
  return defineDocFamily<T, null>({
    kind,
    version: 1,
    scope: "session",
    family: true,
    initial,
    checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 50,
  });
}

/** The record with one key taken out. */
export const without = <T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([each]) => each !== key));

const Listing = Type.Object({
  title: Type.String(),
  createdAt: Type.String(),
  updatedAt: Type.String(),
  /** Whether it holds a reply its owner hasn't read. Optional, since older ones lack it. */
  unread: Type.Optional(Type.Boolean()),
});

/** Someone the owner invited (concept/chat.md#shared-chats): who did, and when. */
const Member = Type.Object({
  by: Type.String(),
  at: Type.String(),
  unread: Type.Optional(Type.Boolean()),
});

const Routing = Type.Object({
  cohort: Type.Union([Type.Literal("routed"), Type.Literal("control")]),
  tier: Type.Union([Type.Literal("fast"), Type.Literal("primary")]),
  model: Type.String(),
  baselineModel: Type.String(),
  probability: Type.Optional(Type.Number()),
  fallback: Type.Optional(Type.Boolean()),
  thinkingChanges: Type.Optional(Type.Integer({ minimum: 0 })),
});

export type RoutingRecord = Static<typeof Routing>;

const Info = Type.Object({
  owner: Type.String(),
  ...Listing.properties,
  /** Turn-1 model routing record, when a fast model and Jev router are configured. */
  routing: Type.Optional(Routing),
  /**
   * How the conversation settles a write that asks first. Saved when it is made. One from before
   * modes has none, and is Auto with a decision model and Manual without (approval-mode.ts).
   */
  approval: Type.Optional(Type.Union([ApprovalMode, Type.Literal("all")])),
  /** Set once anyone was ever invited, and never taken away, since it keeps Auto off. */
  shared: Type.Optional(Type.Literal(true)),
  /** Set once the owner left the workspace, so a reused email never inherits this chat. */
  ownerLeft: Type.Optional(Type.Literal(true)),
  /** Who is in it beside its owner, by personKey. */
  members: Type.Optional(Type.Record(Type.String(), Member)),
  /** Persist the provenance across questions, restarts and even deletion of the routine. */
  investigation: Type.Optional(Type.Literal(true)),
  routine: Type.Optional(Type.Object({ id: Type.String(), fromMessage: Type.Boolean() })),
});

export type ConversationInfo = Static<typeof Info>;

/** Who a conversation belongs to, and what it is called. */
export const InfoDoc = latestDoc<ConversationInfo>("dipper.conversation", "initial", () =>
  Value.Create(Info),
);

const OwnerIndex = Type.Object({
  conversations: Type.Record(
    Type.String(),
    Type.Object({
      ...Listing.properties,
      preview: Type.Optional(Type.String()),
      /** Its owner, in the list of someone they invited. */
      owner: Type.Optional(Type.String()),
      /** Whether anyone else is in it, in its owner's list. */
      shared: Type.Optional(Type.Literal(true)),
    }),
  ),
});

/** A person's conversations by ID, and those they are in, so listing them reads one document. */
export const OwnerIndexDoc = sessionFamily<Static<typeof OwnerIndex>>(
  "dipper.owner-conversations",
  () => Value.Create(OwnerIndex),
);

const Unrecorded = Type.Object({
  /** By conversation ID: its owner, and when the message that started its last run came. */
  conversations: Type.Record(
    Type.String(),
    Type.Object({ owner: Type.String(), at: Type.String() }),
  ),
});

/**
 * The conversations whose last run's use may not be in the usage ledger yet: marked as a message
 * starts a run, cleared once the run is recorded. One document, under the key UNRECORDED.
 */
export const UnrecordedDoc = sessionFamily<Static<typeof Unrecorded>>(
  "dipper.unrecorded-runs",
  () => Value.Create(Unrecorded),
);

export const UNRECORDED = "all";

const Page = Type.Object({
  workbook: Type.Optional(
    Type.Object({ app: Type.String(), revision: Type.Integer(), pending: Type.Boolean() }),
  ),
  /** The page context as the AI model reads it. */
  text: Type.String(),
  /** Whose page it is, so nobody else's turn reads it. The owner's, when left out. */
  by: Type.Optional(Type.String()),
});

/** The page the person is looking at, as their last message described it. */
export type PageState = Static<typeof Page>;

export const PageDoc = latestDoc<PageState>("dipper.page", "current", () => Value.Create(Page));

/** What a waiting message was sent with, once its files are kept (messages.ts, Outgoing). */
const WaitedMessage = Type.Object({
  text: Type.String(),
  typed: Type.Optional(Type.String()),
  images: Type.Optional(Type.Array(Attachment)),
  bar: Type.Optional(BarSelection),
  node: Type.Optional(DriverNodeSelection),
  appError: Type.Optional(CustomAppError),
  page: Type.Optional(PageContext),
  requestId: Type.String(),
  prompt: Type.Optional(Type.String()),
  attached: Type.Optional(
    Type.Array(Type.Object({ type: Type.Literal("text"), text: Type.String() })),
  ),
  shownFiles: Type.Optional(Type.Array(FileRef)),
});
export type WaitedMessage = Static<typeof WaitedMessage>;

/** What a failed run left in Pi's queue, as Pi had it. */
export type LeftInput = Pick<Exclude<InboxItem, { mode: "write" }>, "content" | "entry"> & {
  /** The ID Pi gave it there. */
  readonly submission: string;
};

const WaitingMessage = Type.Object({
  /** The ID it was sent with, or for answers their question set's. */
  id: Type.String(),
  by: Type.String(),
  at: Type.String(),
  /** The message as JSON. Left out for answers, which QuestionsDoc keeps until they are sent. */
  message: Type.Optional(Type.String()),
  /** Set instead for what a failed run never read (left-message.ts). */
  left: Type.Optional(Type.Unsafe<LeftInput>(Type.Object({ submission: Type.String() }))),
});
export type WaitingMessage = Static<typeof WaitingMessage>;

/** The message that waits, or undefined for answers. */
export const waitedMessage = ({
  message,
}: Pick<WaitingMessage, "message">): WaitedMessage | undefined =>
  message === undefined ? undefined : Value.Parse(WaitedMessage, JSON.parse(message));

const WaitingLine = Type.Object({ messages: Type.Array(WaitingMessage) });
export type WaitingState = Static<typeof WaitingLine>;

/**
 * What people sent while the agent worked for someone else, in the order it came. Never Pi's own
 * queue: that places a steer and a follow-up together, so one person's words would run with
 * another's access (floor.ts).
 */
export const WaitingDoc = latestDoc<WaitingState>("dipper.waiting", "initial", () =>
  Value.Create(WaitingLine),
);

const Clock = Type.Object({
  /** When the person last wrote or a scheduled routine started, as an ISO time, or "" before either. */
  at: Type.String(),
});

/** The time the AI model is told (clock.ts). */
export const ClockDoc = latestDoc<Static<typeof Clock>>("dipper.clock", "current", () =>
  Value.Create(Clock),
);

const Open = Type.Object({
  /** The run that should stop for this question. */
  taskId: Type.Optional(Type.Integer()),
  id: Type.String(),
  /** Whose turn asked, who alone can answer. One from before chats were shared has none: the owner. */
  by: Type.Optional(Type.String()),
  /**
   * A question from `ask`, or Dipper's own question before reading from a new web host, going past
   * a usual limit, or running a write.
   */
  kind: Type.Union([
    Type.Literal("ask"),
    Type.Literal("host"),
    Type.Literal("limit"),
    Type.Literal("write"),
  ]),
  /** An `ask` was checked as it was asked. Dipper's own questions say more than one may. */
  questions: OpenQuestions.properties.questions,
  host: Type.Optional(Type.String()),
  /** The call a "limit" set asks about, as hooks/past-limit.ts names it. */
  longer: Type.Optional(Type.String()),
  /** Native transcript entry the write answers, scoped to this chat and only while open. */
  said: Type.Optional(Type.Integer({ minimum: 1 })),
  /** The write a "write" set asks about. */
  call: Type.Optional(CommandCall),
  /** The writes a "write" set asks about together, as for a code run's changes, in order. */
  calls: Type.Optional(Type.Array(CommandCall)),
  /** The target-scoped routine grant promoted if the owner picks Allow always for this routine. */
  routineGrant: Type.Optional(PendingGrant),
  /** True when answering Create & test now on a recurring routine.create should run it right away. */
  testRun: Type.Optional(Type.Boolean()),
});

/** One set of questions waiting for the person. */
export type OpenSet = Static<typeof Open>;

export const Answered = Type.Object({
  kind: Open.properties.kind,
  questions: Open.properties.questions,
  answers: Type.Array(AnswerSchema),
});

export const Unasked = Type.Object({
  callId: Type.String(),
  line: Type.String(),
  probabilities: Type.Record(Type.String(), Type.Number()),
  /** The mode that let it run: none on a record from before modes, which was Auto's. */
  mode: Type.Optional(Type.Union([Type.Literal("auto"), Type.Literal("all")])),
});

/** What one person has settled that the AI model hasn't been told yet, and what they allowed. */
const Answering = Type.Object({
  /** Answers to sets already settled while others stay open, sent with the last answer. */
  pending: Type.Array(Type.String()),
  /** Web hosts the person allowed in this conversation, for their own turns. */
  hosts: Type.Array(Type.String()),
  /**
   * The calls the person let go past a usual limit, each until it runs, or ANY_LONGER for all in
   * this conversation. Optional, as `running` is.
   */
  longer: Type.Optional(Type.Array(Type.String())),
  /**
   * Writes the person allowed that the kernel is seeing through (allowed-work.ts), by their set's
   * ID. The answers wait for their results. Optional, since conversations from before it
   * lack it.
   */
  running: Type.Optional(Type.Array(Type.String())),
  /** The sets behind `pending`, with their answers. Optional, as `running` is. */
  settled: Type.Optional(Type.Array(Answered)),
});
export type AnsweringState = Static<typeof Answering>;

export const Questions = Type.Object({
  /** The owner's own. Everyone else's are in `others`. */
  ...Answering.properties,
  others: Type.Optional(Type.Record(Type.String(), Answering)),
  /** Completed answers awaiting admission by Pi, keyed by the set that completed the batch. */
  deliveries: Type.Optional(
    Type.Array(
      Type.Object({
        id: Type.String(),
        by: Type.Optional(Type.String()),
        /** Who answered, where that is on behalf of a routine they look after. */
        approver: Type.Optional(Type.String()),
        text: Type.String(),
        sets: Type.Array(Answered),
      }),
    ),
  ),
  /** Unanswered sets in the order asked, including ones from earlier runs. */
  open: Type.Array(Open),
  /** Who settled each set, by its ID, so a later answer is refused by name. */
  closed: Type.Record(Type.String(), Type.String()),
  /**
   * Writes the person allowed that Dipper ran, by their set's ID, with whether each worked, so the
   * page reads again what one changed. Optional, as `running` is.
   */
  ran: Type.Optional(
    Type.Record(
      Type.String(),
      Type.Object({
        /** Who allowed it. */
        by: Type.Optional(Type.String()),
        command: Type.String(),
        ok: Type.Boolean(),
        conversation: Type.Optional(Type.String()),
        openedApp: Type.Optional(
          Type.Object({ app: Type.String(), path: Type.String(), title: Type.String() }),
        ),
      }),
    ),
  ),
  /**
   * Legacy messages refer to these sets by index. New messages carry their own sets.
   */
  answered: Type.Optional(
    Type.Array(Type.Object({ text: Type.String(), sets: Type.Array(Answered) })),
  ),
  /**
   * Writes Dipper let run without asking (hooks/auto-allow.ts): the call's ID, the line the chat
   * shows, the mode that let it run, and, in Auto, the probability of yes for each question the
   * decision model answered. Optional, as `running` is.
   */
  unasked: Type.Optional(Type.Array(Unasked)),
  /** Recent notifications. The older unasked field is read only for pre-upgrade history. */
  recentUnasked: Type.Optional(Type.Array(Unasked)),
});

/** Questions the agent asked, waiting for the person, and who settled each. */
export type QuestionsState = Static<typeof Questions>;

const SetRules = Type.Object({
  /** By command set: the call whose result carried the set's rules (concept/agent-runtime.md#command-sets). */
  delivered: Type.Record(Type.String(), Type.String()),
});

/**
 * The command sets whose rules the conversation's context holds. A compaction may summarize them
 * away, so it empties this, and the rules come again on the next call about each set.
 */
export const SetRulesDoc = latestDoc<Static<typeof SetRules>>("dipper.set-rules", "current", () =>
  Value.Create(SetRules),
);

const ActiveWork = Type.Object({
  /** The kernel run (r_*) backing this conversation's current plan, if any. */
  run: Type.Optional(Type.String()),
});

/** Tracks which long-running kernel run backs this conversation's active plan. */
export const ActiveWorkDoc = latestDoc<Static<typeof ActiveWork>>(
  "dipper.active-work",
  "initial",
  () => Value.Create(ActiveWork),
);

const Followed = Type.Object({
  /**
   * By conversation ID: who started a run there first, the runs the agent started there that haven't ended, and how
   * many times in a row Dipper carried on after a run ended with no message from the person.
   */
  conversations: Type.Record(
    Type.String(),
    Type.Object({
      owner: Type.String(),
      runs: Type.Array(FollowedRun),
      quiet: Type.Integer(),
      /**
       * By run, as `kind:id`: the ID of the entry holding the person's instruction in the turn
       * that started it, which a write after it ends is judged on. A run with none isn't listed.
       */
      said: Type.Optional(Type.Record(Type.String(), Type.Integer({ minimum: 1 }))),
      /** By run, as in `said`: who started it, whose access Dipper reads it and carries on with. */
      by: Type.Optional(Type.Record(Type.String(), Type.String())),
    }),
  ),
});

export type FollowedState = Static<typeof Followed>;

/**
 * The runs the in-app agent started and Dipper follows for its conversations
 * (concept/data-stack.md#runs, "Followed runs"), committed with the call that started them, so a
 * restart finds them. One document, under the key FOLLOWED.
 */
export const FollowedDoc = sessionFamily<FollowedState>("dipper.followed-runs", () =>
  Value.Create(Followed),
);

export const FOLLOWED = "all";
