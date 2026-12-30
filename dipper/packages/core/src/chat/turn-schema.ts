// The parts of a turn a terminal needs, without the page's chart, preview, and editor schemas.
import { WarehouseSource } from "@dipper/contracts";
import Type, { type Static } from "typebox";

/**
 * The question and answer shapes (concept/chat.md#asking-questions), defined once. Strict, they
 * check what the AI model and any client send, with every limit; loose, they are what the chat
 * reads back, since Dipper's own questions (before a write or a new web host) aren't held to the
 * limits of the AI model's.
 */
function questionSchemas(strict: boolean) {
  const limit = <T extends object>(limits: T): T | Record<string, never> => (strict ? limits : {});
  const Option = Type.Object(
    {
      label: Type.String(limit({ minLength: 1, maxLength: 60 })),
      description: Type.String({ description: "One line about the option." }),
      metric: Type.Optional(
        Type.String({
          ...limit({ pattern: "^[a-z_][a-z0-9_]*\\.[a-z_][a-z0-9_]*$" }),
          description: "The Cube member the option means, such as sales.net_revenue.",
        }),
      ),
    },
    limit({ additionalProperties: false }),
  );
  const Question = Type.Object(
    {
      header: Type.String({
        ...limit({ minLength: 1, maxLength: 16 }),
        description: "A short chip label.",
      }),
      question: Type.String(limit({ minLength: 1 })),
      multiSelect: Type.Optional(Type.Boolean()),
      options: Type.Array(Option, limit({ minItems: 2, maxItems: 4 })),
    },
    limit({ additionalProperties: false }),
  );
  const Answer = Type.Object(
    {
      question: strict ? Type.Integer({ minimum: 0 }) : Type.Number(),
      /** The labels picked: one for a single choice, any number for multi-select. */
      picked: Type.Optional(Type.Array(Type.String())),
      /** The text typed under Other. */
      other: Type.Optional(Type.String(limit({ minLength: 1 }))),
      note: Type.Optional(Type.String()),
    },
    limit({ additionalProperties: false }),
  );
  return { Question, Answer };
}

const loose = questionSchemas(false);

/** The same shapes with every limit, for the agent to check what the AI model and clients send. */
export const strictQuestions = questionSchemas(true);

/**
 * One of the agent's multiple-choice questions (concept/chat.md#asking-questions), as the person
 * sees it. Dipper adds the Other choice.
 */
const WarehouseRequest = Type.Object({
  app: Type.String(),
  revision: Type.Integer({ minimum: 1 }),
  source: WarehouseSource,
  preview: Type.String(),
});
export const Question = Type.Object({
  ...loose.Question.properties,
  // Only Dipper can add a preview. Re-read it as the signed-in person instead of storing rows here.
  warehouse: Type.Optional(Type.Array(WarehouseRequest)),
  // All that a call to an outside service would send. Only Dipper can add it.
  sends: Type.Optional(Type.String()),
  // Resolved for the current viewer only, never part of the saved permission question.
  checkingNote: Type.Optional(Type.Literal(true)),
  retryNote: Type.Optional(Type.Boolean()),
  notePreview: Type.Optional(Type.String()),
  // What allowing it does, in Dipper's own plain words.
  effect: Type.Optional(Type.String()),
  // The exact calls, and anything else technical, for whoever wants to check them.
  details: Type.Optional(Type.String()),
  // A fast AI model's short account of it, only to help the person read. Null while it is written.
  summary: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});
export type Question = Static<typeof Question>;

const Kind = Type.Union([
  Type.Literal("ask"),
  Type.Literal("host"),
  Type.Literal("limit"),
  Type.Literal("write"),
]);

/**
 * A set of questions the agent waits on, answered together by its ID. Its kind says who asks: the
 * agent's own `ask`, or Dipper before reading from a new web host, going past a usual limit, or
 * running a write.
 */
export const OpenQuestions = Type.Object({
  id: Type.String(),
  kind: Kind,
  questions: Type.Array(Question),
  /** In a shared chat, the email of the one person who can answer. */
  by: Type.Optional(Type.String()),
});
export type OpenQuestions = Static<typeof OpenQuestions>;

/** The person's answer to one question, by its position. */
export const QuestionAnswer = loose.Answer;
export type QuestionAnswer = Static<typeof QuestionAnswer>;

/** One set of questions with the person's answers to it. */
export const AnsweredSet = Type.Object({
  kind: Kind,
  questions: Type.Array(Question),
  answers: Type.Array(QuestionAnswer),
});
export type AnsweredSet = Static<typeof AnsweredSet>;

/** A conversation as the list of someone in it shows it. */
export const ConversationSummary = Type.Object({
  id: Type.String(),
  title: Type.String(),
  createdAt: Type.String(),
  updatedAt: Type.String(),
  /** Whether the agent has replied since the person last read it (concept/chat.md#conversations). */
  unread: Type.Boolean(),
  /** The opening words of the last unread reply. Older conversations have no preview. */
  preview: Type.Optional(Type.String({ maxLength: 160 })),
  /** Set while Dipper follows a run the agent started in it (concept/chat.md#a-followed-run). */
  waiting: Type.Optional(Type.Literal(true)),
  /** The owner's email, for someone they invited (concept/chat.md#shared-chats). */
  owner: Type.Optional(Type.String()),
  /** Set for the owner while anyone else is in it. */
  shared: Type.Optional(Type.Literal(true)),
});
export type ConversationSummary = Static<typeof ConversationSummary>;

/** The place in a conversation's history a wait reads on from. */
export const HistoryPlace = Type.Integer({
  minimum: 0,
  description: "The place in the history to read on from, for conversation.wait.",
});

/** What conversation.send returns. */
export const Sent = Type.Object({
  conversation: Type.String(),
  message: Type.String({ description: "The message's ID, for conversation.withdraw." }),
  cursor: HistoryPlace,
});

/** The progress and questions common to every conversation.wait reply. */
export const WaitProgress = Type.Object({
  conversation: Type.String(),
  working: Type.Boolean(),
  problem: Type.Optional(
    Type.String({ description: "Why the reply ended unfinished, such as a failed AI model." }),
  ),
  questions: Type.Array(OpenQuestions, {
    description: "What Dipper waits on you for. Answer each by its ID with conversation.answer.",
  }),
  cursor: HistoryPlace,
});
