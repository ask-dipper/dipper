// The documents Dipper keeps beside each transcript in Pi Durable. Each is committed atomically
// with the work that changes it, so a restart finds them as they were.
import {
  defineDoc,
  defineDocFamily,
  type ConversationDocToken,
  type JsonObject,
} from "@earendil-works/pi-durable";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { ApprovalMode, FollowedRun, Speed } from "../browser.ts";
import { AnswerSchema, AskInput } from "./questions.ts";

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
  /** The speed this conversation asks its AI model's provider for. Left out, Standard. */
  speed: Type.Optional(Speed),
  /** How a conversation saved before Ultrafast existed says it is Fast. */
  fast: Type.Optional(Type.Boolean()),
  /** Turn-1 model routing record, when a fast model and Jev router are configured. */
  routing: Type.Optional(Routing),
  /** True when the person explicitly chose a thinking level in the UI, so the agent won't override or auto-reset it. */
  thinkingPinned: Type.Optional(Type.Boolean()),
  /**
   * How the conversation settles a write that asks first. Saved when it is made. One from before
   * modes has none, and is Auto with a decision model and Manual without (approval-mode.ts).
   */
  approval: Type.Optional(ApprovalMode),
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
    }),
  ),
});

/** A person's conversations by ID, so listing them reads one document. */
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
  scope: Type.Optional(Type.Array(Type.String())),
  /** The page context as the AI model reads it. */
  text: Type.String(),
});

/** The page the person is looking at, as their last message described it. */
export type PageState = Static<typeof Page>;

export const PageDoc = latestDoc<PageState>("dipper.page", "current", () => Value.Create(Page));

const Clock = Type.Object({
  /** When the person last wrote or a scheduled routine started, as an ISO time, or "" before either. */
  at: Type.String(),
});

/** The time the AI model is told (clock.ts). */
export const ClockDoc = latestDoc<Static<typeof Clock>>("dipper.clock", "current", () =>
  Value.Create(Clock),
);

const Call = Type.Object({
  command: Type.String(),
  /** Hosted feedback approval also binds the identifying details and private destination. */
  feedback: Type.Optional(Type.String()),
  /** For a call to an MCP server, where it goes and as whom, as the question said (mcp-servers.ts). */
  server: Type.Optional(Type.String()),
  /** The input as canonical JSON, so the same input always gives the same text. */
  input: Type.String(),
});

/** One command call: its name and its input as canonical JSON. */
export type CommandCall = Static<typeof Call>;

const PendingGrant = Type.Object(
  {
    routineId: Type.String(),
    command: Type.String(),
    target: Type.String(),
    label: Type.String(),
  },
  { additionalProperties: false },
);

/** A standing permission option attached to an open confirmation question in a routine. */
export type PendingGrant = Static<typeof PendingGrant>;

const Open = Type.Object({
  /** The run that should stop for this question. */
  taskId: Type.Optional(Type.Integer()),
  id: Type.String(),
  /**
   * A question from `ask`, or Dipper's own question before reading from a new web host or running
   * a write.
   */
  kind: Type.Union([Type.Literal("ask"), Type.Literal("host"), Type.Literal("write")]),
  questions: AskInput.properties.questions,
  host: Type.Optional(Type.String()),
  /** The write a "write" set asks about. */
  call: Type.Optional(Call),
  /** The writes a "write" set asks about together, as for a code run's changes, in order. */
  calls: Type.Optional(Type.Array(Call)),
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

export const Questions = Type.Object({
  /** Completed answers awaiting admission by Pi, keyed by the set that completed the batch. */
  deliveries: Type.Optional(
    Type.Array(Type.Object({ id: Type.String(), text: Type.String(), sets: Type.Array(Answered) })),
  ),
  /** Unanswered sets in the order asked, including ones from earlier runs. */
  open: Type.Array(Open),
  /** Who settled each set, by its ID, so a later answer is refused by name. */
  closed: Type.Record(Type.String(), Type.String()),
  /** Answers to sets already settled while others stay open, sent with the last answer. */
  pending: Type.Array(Type.String()),
  /** Web hosts the person allowed in this conversation. */
  hosts: Type.Array(Type.String()),
  /**
   * Writes the person allowed that Dipper is running, by their set's ID. The answers wait for
   * their results, and a new message clears them. Optional, since conversations from before it
   * lack it.
   */
  running: Type.Optional(Type.Array(Type.String())),
  /**
   * Writes the person allowed that Dipper ran, by their set's ID, with whether each worked, so the
   * page reads again what one changed. Optional, as `running` is.
   */
  ran: Type.Optional(
    Type.Record(
      Type.String(),
      Type.Object({
        command: Type.String(),
        ok: Type.Boolean(),
        conversation: Type.Optional(Type.String()),
        openedApp: Type.Optional(
          Type.Object({ app: Type.String(), path: Type.String(), title: Type.String() }),
        ),
      }),
    ),
  ),
  /** The sets behind `pending`, with their answers. Optional, as `running` is. */
  settled: Type.Optional(Type.Array(Answered)),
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

const Followed = Type.Object({
  /**
   * By conversation ID: its owner, the runs the agent started there that haven't ended, and how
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
