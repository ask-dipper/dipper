// What the chat routes send and the page reads (concept/chat.md), as schemas the page checks every
// reply and event against. The agent's own types come from these. Browser code imports this
// entry, so it reaches nothing but @dipper/core/browser and TypeBox: no Pi and no Node.
import {
  AccentSet,
  AnalysisResult,
  Answer as CoreAnswer,
  ChatOffReason,
  CodeResult,
  CubePreviewResult,
  DraftPreview,
  KeyForm,
  McpServerId,
  McpToolName,
  QueryResult,
  ModeSet,
  SEED_FILE_CAP,
  ThinkingLevel,
  ViewOpened,
  WorkbookSelection,
  WarehouseSource,
} from "@dipper/core/browser";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { BarSelection } from "./attachments/bar-selection.ts";
import { DriverNodeSelection } from "./attachments/node-selection.ts";
import { PlanStatus, statusFrom, type RunStatus } from "./plans/plan-status.ts";

export { BarSelection, DriverNodeSelection, PlanStatus, statusFrom, ThinkingLevel, type RunStatus };

/** The tool of an MCP server that a step called (concept/mcp-servers.md), for the chat to name. */
export const McpToolUsed = Type.Object({ server: McpServerId, tool: McpToolName });
export type McpToolUsed = Static<typeof McpToolUsed>;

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

/** The same shapes with every limit, for questions.ts to check what the AI model and clients send. */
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
});
export type Question = Static<typeof Question>;

const Kind = Type.Union([Type.Literal("ask"), Type.Literal("host"), Type.Literal("write")]);

/**
 * A set of questions the agent waits on, answered together by its ID. Its kind says who asks: the
 * agent's own `ask`, or Dipper before reading from a new web host or running a write.
 */
export const OpenQuestions = Type.Object({
  id: Type.String(),
  kind: Kind,
  questions: Type.Array(Question),
});
export type OpenQuestions = Static<typeof OpenQuestions>;

/** The person's answer to one question, by its position. */
export const Answer = loose.Answer;
export type Answer = Static<typeof Answer>;

/** One set of questions with the person's answers to it. */
const AnsweredSet = Type.Object({
  kind: Kind,
  questions: Type.Array(Question),
  answers: Type.Array(Answer),
});
export type AnsweredSet = Static<typeof AnsweredSet>;

/** A conversation as its owner's list shows it. */
export const ConversationSummary = Type.Object({
  id: Type.String(),
  title: Type.String(),
  createdAt: Type.String(),
  updatedAt: Type.String(),
  /** Whether the agent has replied since the person last read it (concept/chat.md#conversations). */
  unread: Type.Boolean(),
  /** Set while Dipper follows a run the agent started in it (concept/chat.md#a-followed-run). */
  waiting: Type.Optional(Type.Literal(true)),
});
export type ConversationSummary = Static<typeof ConversationSummary>;

/** A run Dipper follows for a conversation: a Dagster run, or a load's history load. */
export const FollowedRun = Type.Union([
  Type.Object({ kind: Type.Literal("run"), id: Type.String() }),
  Type.Object({ kind: Type.Literal("history"), id: Type.String(), load: Type.String() }),
]);
export type FollowedRun = Static<typeof FollowedRun>;

/**
 * A chart or table the agent showed as an answer: the drawing as a one-component app,
 * its source if published or grouping if computed, its rows as they were then, and the
 * time up to which they were complete, or null when that isn't known.
 */
export const ShownAnswer = Type.Object({
  ...CoreAnswer.properties,
  asOf: Type.Union([Type.String(), Type.Null()]),
});
export type ShownAnswer = Static<typeof ShownAnswer>;

/**
 * A query.run result the agent's number tags can point into (concept/chat.md#numbers): its name,
 * columns, first rows, and the time up to which they were complete, or null when that isn't known.
 */
export const SavedQuery = Type.Object({
  name: Type.String(),
  columns: QueryResult.properties.columns,
  rows: QueryResult.properties.rows,
  asOf: Type.Union([Type.String(), Type.Null()]),
});
export type SavedQuery = Static<typeof SavedQuery>;

/**
 * A code run the agent made (concept/sandbox.md): its script, and what it printed and returned,
 * which the chat keeps under "View activity" beside the step.
 */
export const Script = Type.Object({ code: Type.String(), result: CodeResult });
export type Script = Static<typeof Script>;

const PlanStep = Type.Object({
  text: Type.String(),
  status: PlanStatus,
  /** The run the step stands for, by its id. Its state is then the run's, not the agent's word. */
  run: Type.Optional(Type.String()),
  /** True while that run waits its turn behind other runs. */
  queued: Type.Optional(Type.Boolean()),
});
export type PlanStep = Static<typeof PlanStep>;

/**
 * The agent's plan for a job of several steps (concept/chat.md#plans), as its last `plan` call
 * left it.
 */
export const Plan = Type.Object({ title: Type.String(), steps: Type.Array(PlanStep) });
export type Plan = Static<typeof Plan>;

/** How many images one message holds. */
export const MAX_IMAGES = 4;

/** How large one image is at most, in bytes, once the page has shrunk it. */
export const MAX_IMAGE_BYTES = 1_500_000;

/** An image the person pasted into a message (concept/chat.md#images), as the page sends it. */
export const Attachment = Type.Object({
  mimeType: Type.Union([
    Type.Literal("image/png"),
    Type.Literal("image/jpeg"),
    Type.Literal("image/webp"),
    Type.Literal("image/gif"),
  ]),
  /** The image's bytes. Base64 is a third longer than they are. */
  base64: Type.String({ minLength: 1, maxLength: 2_000_000 }),
});
export type Attachment = Static<typeof Attachment>;

/** How many CSV files one message holds. */
export const MAX_FILES = 2;

/** How large one CSV file is at most, in bytes: what a dbt seed's file holds. */
export const MAX_FILE_BYTES = SEED_FILE_CAP;

/**
 * A CSV file the person attached to a message (concept/data-stack.md#seeds), as the page sends it.
 * Its name is one line of text.
 */
export const CsvFile = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 200, pattern: "^[^\\u0000-\\u001f\\u007f]+$" }),
  /** The file's bytes. Room for more than a file may hold, so the server can say it is too large. */
  base64: Type.String({ minLength: 1, maxLength: SEED_FILE_CAP * 2 }),
});
export type CsvFile = Static<typeof CsvFile>;

/** A CSV file of a message in the history, by the name it was attached with and its size. */
export const FileRef = Type.Object({ name: Type.String(), bytes: Type.Integer({ minimum: 0 }) });
export type FileRef = Static<typeof FileRef>;

/**
 * An image of a message in the history, pasted by the person or taken by the agent: what its
 * owner's page asks the image route for.
 */
export const ImageRef = Type.Object({ ref: Type.String(), mimeType: Type.String() });
export type ImageRef = Static<typeof ImageRef>;

/** A custom app draft previewed beside chat (concept/custom-apps.md). */
export const CustomAppPreview = Type.Object({
  app: Type.String(),
  title: Type.String(),
  version: Type.Integer({ minimum: 0 }),
  published: Type.Boolean(),
  path: Type.String(),
});
export type CustomAppPreview = Static<typeof CustomAppPreview>;

/** The parts of a tool result that chat can display or use to check its numbers. */
export const ToolDisplay = Type.Object({
  analysis: Type.Optional(AnalysisResult),
  script: Type.Optional(Script),
  answer: Type.Optional(ShownAnswer),
  query: Type.Optional(SavedQuery),
  /** The queries a code run showed, for number tags, named after the run: q3f9a1-1, q3f9a1-2. */
  shown: Type.Optional(Type.Array(SavedQuery)),
  /** A new metric's or segment's numbers, from its preview (concept/metrics.md#adding-a-metric). */
  preview: Type.Optional(DraftPreview),
  /** A new cube and its numbers, from draft.preview (concept/metrics.md#adding-a-cube). */
  cubePreview: Type.Optional(CubePreviewResult),
  /** A custom app draft created or updated in chat for split-pane live preview. */
  customPreview: Type.Optional(CustomAppPreview),
  /** A source's key form, from source.key.form (concept/connectors.md#the-key). */
  keyForm: Type.Optional(KeyForm),
  /** The plan as a `plan` call left it (concept/chat.md#plans). */
  plan: Type.Optional(Plan),
  /** A screenshot the agent took with view.screenshot, by reference. */
  image: Type.Optional(ImageRef),
});
export type ToolDisplay = Static<typeof ToolDisplay>;

/** The default thinking level and the levels the chat's AI model supports. */
export const ThinkingOptions = Type.Object({
  default: ThinkingLevel,
  levels: Type.Array(ThinkingLevel, { minItems: 1 }),
});
export type ThinkingOptions = Static<typeof ThinkingOptions>;

/** How quickly the AI model's provider serves a conversation's requests. */
export const Speed = Type.Union([
  Type.Literal("standard"),
  Type.Literal("fast"),
  Type.Literal("ultrafast"),
]);
export type Speed = Static<typeof Speed>;

/**
 * How a conversation settles a write that asks first (concept/commands.md): Manual
 * asks the person every time, Auto lets a decision model spare the question when the person's own
 * recent messages asked for the write, and Approve all runs every write that may run unasked.
 */
export const ApprovalMode = Type.Union([
  Type.Literal("manual"),
  Type.Literal("auto"),
  Type.Literal("all"),
]);
export type ApprovalMode = Static<typeof ApprovalMode>;

/** Whether chat is on, why it isn't, and whether its AI model reads images. */
export const ChatStatus = Type.Object({
  available: Type.Boolean(),
  /** Set while chat isn't available. */
  reason: Type.Optional(ChatOffReason),
  images: Type.Boolean(),
  models: Type.Optional(
    Type.Array(Type.Object({ id: Type.String(), thinking: Type.Optional(ThinkingOptions) })),
  ),
  /** The speeds the person can choose for a new conversation, slowest first. Omitted for no choice. */
  speeds: Type.Optional(Type.Array(Speed, { minItems: 2 })),
  thinking: Type.Optional(ThinkingOptions),
  /** The approval modes a new conversation can have, with the one it starts in. */
  approvals: Type.Optional(
    Type.Object({ default: ApprovalMode, modes: Type.Array(ApprovalMode, { minItems: 2 }) }),
  ),
});
export type ChatStatus = Static<typeof ChatStatus>;

/** One item of a conversation's history, as the chat draws it. */
export const HistoryItem = Type.Union([
  Type.Object({
    type: Type.Literal("person"),
    text: Type.String(),
    /** Matches a saved message to its send. Older messages may not have one. */
    requestId: Type.Optional(Type.String()),
    /** The message's images, by reference. */
    images: Type.Optional(Type.Array(ImageRef)),
    /** The message's CSV files, by name. */
    files: Type.Optional(Type.Array(FileRef)),
    bar: Type.Optional(BarSelection),
    node: Type.Optional(DriverNodeSelection),
  }),
  Type.Object({
    type: Type.Literal("agent"),
    text: Type.String(),
    /** The saved entry that matches the end of a streamed answer. */
    entryId: Type.Optional(Type.String()),
  }),
  Type.Object({
    type: Type.Literal("tool"),
    callId: Type.String(),
    tool: Type.String(),
    mcp: Type.Optional(McpToolUsed),
    /**
     * Set when Dipper let this write run without asking, in Auto since the person's own messages
     * asked for it, or in Approve all: what the chat says of it, such as "Ran without asking:
     * Rename Weekly sales" or "Ran in Approve all: Rename Weekly sales".
     */
    unasked: Type.Optional(Type.String()),
  }),
  Type.Object({
    type: Type.Literal("tool_result"),
    callId: Type.String(),
    ok: Type.Boolean(),
    ...ToolDisplay.properties,
  }),
  /** Questions the person answered, in place of the message their answers were sent as. */
  Type.Object({ type: Type.Literal("answers"), sets: Type.Array(AnsweredSet) }),
  /** Dipper's own line, such as when a run the agent started ended or a scheduled routine ran. */
  Type.Object({
    type: Type.Literal("dipper"),
    text: Type.String(),
    at: Type.Optional(Type.String()),
    quiet: Type.Optional(Type.Boolean()),
  }),
]);
export type HistoryItem = Static<typeof HistoryItem>;

/** A conversation with its history and the sets of questions waiting for an answer. */
export const ConversationDetail = Type.Object({
  model: Type.Optional(Type.String()),
  ...ConversationSummary.properties,
  /** Omitted when the person or the conversation's model has no speed choice. */
  speed: Type.Optional(Speed),
  /** The speeds the conversation's model offers, slowest first. Omitted when there is no choice. */
  speeds: Type.Optional(Type.Array(Speed, { minItems: 2 })),
  /** The approval mode in force for the conversation's writes. */
  approval: Type.Optional(ApprovalMode),
  /** The approval modes the conversation can have. */
  approvals: Type.Optional(Type.Array(ApprovalMode, { minItems: 2 })),
  /** Omitted when the conversation's model has no thinking level choice. */
  thinking: Type.Optional(ThinkingLevel),
  /** The thinking levels the conversation's model supports. Omitted when there is no choice. */
  thinkingLevels: Type.Optional(Type.Array(ThinkingLevel, { minItems: 1 })),
  /** The runs Dipper follows for it, while any haven't ended (concept/chat.md#a-followed-run). */
  following: Type.Optional(Type.Array(FollowedRun)),
  history: Type.Array(HistoryItem),
  /** The sets of questions waiting for an answer, each answered on its own. */
  questions: Type.Array(OpenQuestions),
});
export type ConversationDetail = Static<typeof ConversationDetail>;

/**
 * What a chat client sees while a conversation runs, as plain JSON for server-sent events. Tool
 * events name the command, and the end of a call carries the fields selected for chat.
 */
export const AgentEvent = Type.Union([
  Type.Object({ type: Type.Literal("run_start") }),
  Type.Object({ type: Type.Literal("text"), delta: Type.String() }),
  /** The current answer's whole text so far, replacing what the client shows of it. */
  Type.Object({ type: Type.Literal("text_replace"), text: Type.String() }),
  /** The current answer is saved under this entry ID in the conversation history. */
  Type.Object({ type: Type.Literal("text_saved"), entryId: Type.String() }),
  Type.Object({
    type: Type.Literal("tool_start"),
    callId: Type.String(),
    tool: Type.String(),
    mcp: Type.Optional(McpToolUsed),
  }),
  Type.Object({
    type: Type.Literal("tool_end"),
    ...ToolDisplay.properties,
    /** True when the command changes something, so the page reads again what it shows. */
    wrote: Type.Optional(Type.Literal(true)),
    callId: Type.String(),
    tool: Type.String(),
    ok: Type.Boolean(),
  }),
  Type.Object({ type: Type.Literal("questions"), ...OpenQuestions.properties }),
  Type.Object({ type: Type.Literal("questions_closed"), id: Type.String(), by: Type.String() }),
  /**
   * The agent opened a page with view.open: the client goes to `path`, or sets only `inputs` when
   * `app` is the app already open.
   */
  Type.Object({ type: Type.Literal("open"), ...Type.Omit(ViewOpened, ["url"]).properties }),
  /** Dipper created and opened a routine conversation, so the client switches to it. */
  Type.Object({ type: Type.Literal("open_conversation"), conversation: Type.String() }),
  /** The agent switched light and dark mode with view.set: the client shows `mode`. */
  Type.Object({ type: Type.Literal("mode"), ...ModeSet.properties }),
  /** The agent changed the accent color with view.set: the client shows `accent`. */
  Type.Object({ type: Type.Literal("accent"), ...AccentSet.properties }),
  /**
   * The agent read the person's message sent with `requestId`: one sent while it worked now sits
   * where it joined the reply (concept/chat.md#a-run-in-progress).
   */
  Type.Object({ type: Type.Literal("placed"), requestId: Type.String() }),
  /** The person's message sent with `requestId` was taken back before the agent read it. */
  Type.Object({ type: Type.Literal("withdrawn"), requestId: Type.String() }),
  Type.Object({ type: Type.Literal("retry"), attempt: Type.Number(), message: Type.String() }),
  /** Dipper let the write with this call ID run without asking. `text` is what the chat says. */
  Type.Object({ type: Type.Literal("unasked"), callId: Type.String(), text: Type.String() }),
  /** Dipper added its own line, such as when a run the agent started ended. */
  Type.Object({ type: Type.Literal("dipper"), text: Type.String() }),
  /** The AI model failed after Pi Durable's retries. */
  Type.Object({ type: Type.Literal("error"), message: Type.String() }),
  /**
   * The run ended; `stopped` says why it was cut off. The conversation's use so far is
   * Agent.usage's to say.
   */
  Type.Object({
    type: Type.Literal("run_end"),
    stopped: Type.Optional(Type.Literal("turn_limit")),
  }),
]);
export type AgentEvent = Static<typeof AgentEvent>;

/**
 * What a conversation's event stream sends: the agent's events, and `idle` once the agent isn't
 * working on the conversation, so a page that missed a run's end while its stream was down stops
 * waiting.
 */
export const StreamEvent = Type.Union([
  ...AgentEvent.anyOf,
  Type.Object({ type: Type.Literal("idle") }),
]);
export type StreamEvent = Static<typeof StreamEvent>;

/** Where in an open Document app the person asked Dipper to insert or edit a block. */
export const DocumentFocus = Type.Object({
  /** Zero-based index in document.blocks where the person is inserting or editing. */
  position: Type.Optional(Type.Integer({ minimum: 0 })),
  /** Block id being edited or replaced when targeting a specific block. */
  blockId: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
  /** Component id when targeting an existing component block. */
  componentId: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
  /** True when the block at `position` is an empty paragraph that should be replaced. */
  replace: Type.Optional(Type.Boolean()),
});
export type DocumentFocus = Static<typeof DocumentFocus>;

/**
 * What the person is looking at when they send a message (concept/chat.md): the page's address and
 * title, and on an app, the open app, the hub whose tab shows it, its current input values, and the
 * selected component.
 */
export const PageContext = Type.Object({
  /** The page's address in the web app, such as /metrics#sales.net_revenue. */
  path: Type.Optional(Type.String({ maxLength: 2000 })),
  /** The page's title, as its browser tab shows it without "Dipper", such as "Tokens · Settings". */
  title: Type.Optional(Type.String({ maxLength: 300 })),
  app: Type.Optional(Type.Object({ id: Type.String(), title: Type.String() })),
  /** The hub whose tab shows the open app. */
  hub: Type.Optional(Type.Object({ id: Type.String(), title: Type.String() })),
  /** Every input of the open app with its current value. */
  inputs: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  /** The component of the open app the message is about. */
  selected: Type.Optional(Type.String()),
  workbook: Type.Optional(WorkbookSelection),
  document: Type.Optional(DocumentFocus),
  inspected: Type.Optional(Type.String({ minLength: 1, maxLength: 320 })),
});
export type PageContext = Static<typeof PageContext>;

/** A message holds text, images, CSV files, or any of them together. */
export const NewMessage = Type.Object(
  {
    text: Type.String({ maxLength: 20_000 }),
    typed: Type.Optional(Type.String({ maxLength: 20_000 })),
    images: Type.Optional(Type.Array(Attachment, { maxItems: MAX_IMAGES })),
    files: Type.Optional(Type.Array(CsvFile, { maxItems: MAX_FILES })),
    bar: Type.Optional(BarSelection),
    node: Type.Optional(DriverNodeSelection),
    page: Type.Optional(PageContext),
    requestId: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
  },
  { additionalProperties: false },
);

const displayKeys = Object.keys(ToolDisplay.properties).filter((key): key is keyof ToolDisplay =>
  Object.hasOwn(ToolDisplay.properties, key),
);

/** Keeps the defined display fields from an event already checked against the wire schema. */
export function toolDisplayOf(result: Readonly<ToolDisplay>): ToolDisplay {
  const display: ToolDisplay = {};
  for (const key of displayKeys) {
    const value = result[key];
    if (value !== undefined) {
      Object.assign(display, { [key]: value });
    }
  }
  return display;
}

/**
 * An event from the stream, or undefined for one the page doesn't know, such as a kind a newer
 * server sends, which the page skips.
 */
export function eventOf(data: unknown): StreamEvent | undefined {
  return Value.Check(StreamEvent, data) ? data : undefined;
}
