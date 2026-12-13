// The documents Dipper keeps beside each transcript in Pi Durable. Each is committed atomically
// with the work that changes it, so a restart finds them as they were.
import { defineDoc, defineDocFamily } from "@earendil-works/pi-durable";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { FollowedRun, DiscoveryActivity, Speed } from "../browser.ts";
import { AnswerSchema, AskInput } from "./questions.ts";

const Info = Type.Object({
  owner: Type.String(),
  title: Type.String(),
  createdAt: Type.String(),
  updatedAt: Type.String(),
  /** Whether it holds a reply its owner hasn't read. Optional, since older ones lack it. */
  unread: Type.Optional(Type.Boolean()),
  /** The speed this conversation asks its AI model's provider for. Left out, Standard. */
  speed: Type.Optional(Speed),
  /** How a conversation saved before Ultrafast existed says it is Fast. */
  fast: Type.Optional(Type.Boolean()),
});

/** Who a conversation belongs to, and what it is called. */
export const InfoDoc = defineDoc<Static<typeof Info>>({
  kind: "dipper.conversation",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => Value.Create(Info),
  checkpointWhen: () => true,
});

const OwnerIndex = Type.Object({
  conversations: Type.Record(
    Type.String(),
    Type.Object({
      title: Type.String(),
      createdAt: Type.String(),
      updatedAt: Type.String(),
      unread: Type.Optional(Type.Boolean()),
    }),
  ),
});

/** A person's conversations by ID, so listing them reads one document. */
export const OwnerIndexDoc = defineDocFamily<Static<typeof OwnerIndex>, null>({
  kind: "dipper.owner-conversations",
  version: 1,
  scope: "session",
  family: true,
  initial: () => Value.Create(OwnerIndex),
  checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 50,
});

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
export const UnrecordedDoc = defineDocFamily<Static<typeof Unrecorded>, null>({
  kind: "dipper.unrecorded-runs",
  version: 1,
  scope: "session",
  family: true,
  initial: () => Value.Create(Unrecorded),
  checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 50,
});

export const UNRECORDED = "all";

const Page = Type.Object({
  workbook: Type.Optional(
    Type.Object({ app: Type.String(), revision: Type.Integer(), pending: Type.Boolean() }),
  ),
  /** The page context as the AI model reads it. */
  text: Type.String(),
});

/** The page the person is looking at, as their last message described it. */
export type PageState = Static<typeof Page>;

export const PageDoc = defineDoc<PageState>({
  kind: "dipper.page",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "current",
  initial: () => Value.Create(Page),
  checkpointWhen: () => true,
});

const Clock = Type.Object({
  /** When the person last wrote, as an ISO time, or "" before they have. */
  at: Type.String(),
});

/** The time the AI model is told: when the person last wrote (clock.ts). */
export const ClockDoc = defineDoc<Static<typeof Clock>>({
  kind: "dipper.clock",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "current",
  initial: () => Value.Create(Clock),
  checkpointWhen: () => true,
});

const Call = Type.Object({
  command: Type.String(),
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

const Answered = Type.Object({
  kind: Open.properties.kind,
  questions: Open.properties.questions,
  answers: Type.Array(AnswerSchema),
});

const Questions = Type.Object({
  /** Opening command discovery, kept with the other activity the chat watches. */
  discovery: Type.Optional(DiscoveryActivity),
  /** Every set asked in the last run, in the order asked. One run may ask several. */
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
   * Every message of answers sent to the agent, oldest first, with the sets it answered, so the
   * chat shows the questions and choices in place of the message's words.
   */
  answered: Type.Optional(
    Type.Array(Type.Object({ text: Type.String(), sets: Type.Array(Answered) })),
  ),
  /**
   * Writes Dipper let run without asking, since a decision model said the person's own message
   * asked for them (hooks/auto-allow.ts): the call's ID, the line the chat shows, and the
   * probability of yes for each question the model answered. Optional, as `running` is.
   */
  unasked: Type.Optional(
    Type.Array(
      Type.Object({
        callId: Type.String(),
        line: Type.String(),
        probabilities: Type.Record(Type.String(), Type.Number()),
      }),
    ),
  ),
});

/** Questions the agent asked, waiting for the person, and who settled each. */
export type QuestionsState = Static<typeof Questions>;

export const QuestionsDoc = defineDoc<QuestionsState>({
  kind: "dipper.questions",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => Value.Create(Questions),
  checkpointWhen: () => true,
});

const SetRules = Type.Object({
  /** By command set: the call whose result carried the set's rules (concept/agent-runtime.md#command-sets). */
  delivered: Type.Record(Type.String(), Type.String()),
});

/**
 * The command sets whose rules the conversation's context holds. A compaction may summarize them
 * away, so it empties this, and the rules come again on the next call about each set.
 */
export const SetRulesDoc = defineDoc<Static<typeof SetRules>>({
  kind: "dipper.set-rules",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "current",
  initial: () => Value.Create(SetRules),
  checkpointWhen: () => true,
});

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
export const FollowedDoc = defineDocFamily<FollowedState, null>({
  kind: "dipper.followed-runs",
  version: 1,
  scope: "session",
  family: true,
  initial: () => Value.Create(Followed),
  checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 50,
});

export const FOLLOWED = "all";
