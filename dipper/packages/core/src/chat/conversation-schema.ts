// What a conversation is on the wire (concept/chat.md): its list entry, history, open questions,
// answers, messages, and settings, as the schemas the conversation.* commands take and return and
// the chat page checks. Browser code reads this too, so nothing here reaches a Node module.
import { QueryResult, WorkbookSelection } from "@dipper/contracts";
import Type, { type Static } from "typebox";
import { ChatOffReason } from "../ai/schemas.ts";
import { Answer as CoreAnswer } from "../apps/answer.ts";
import { CubePreviewResult } from "../model/cube-preview-result.ts";
import { SEED_FILE_CAP } from "../dbt/seed-csv.ts";
import { FunctionResult } from "../functions/schema.ts";
import { DraftPreview } from "../model/segment-preview-result.ts";
import { McpServerId, McpToolName } from "../mcp/schema.ts";
import { CodeResult } from "../sandbox/protocol.ts";
import { KeyForm } from "../sources/schemas.ts";
import { BarSelection } from "./bar-selection.ts";
import { DriverNodeSelection } from "./node-selection.ts";
import { PlanStatus } from "./plan-status.ts";
import { ThinkingLevel } from "../ai/thinking.ts";

/** The tool of an MCP server that a step called (concept/mcp-servers.md), for the chat to name. */
export const McpToolUsed = Type.Object({ server: McpServerId, tool: McpToolName });
export type McpToolUsed = Static<typeof McpToolUsed>;

import { ConversationSummary, OpenQuestions, WaitProgress, AnsweredSet } from "./turn-schema.ts";
export {
  ConversationSummary,
  HistoryPlace,
  OpenQuestions,
  Question,
  QuestionAnswer,
  Sent,
  strictQuestions,
  type AnsweredSet,
} from "./turn-schema.ts";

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
  analysis: Type.Optional(FunctionResult),
  /** The results of the functions a code run's script ran, at most 10. */
  analyses: Type.Optional(Type.Array(FunctionResult)),
  /** How many more of them were left out. */
  analysesLeftOut: Type.Optional(Type.Integer({ minimum: 1 })),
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
  /** The custom app drafts a code run created or updated, each as its last edit left it. */
  customPreviews: Type.Optional(Type.Array(CustomAppPreview)),
  /** A source's key form, from source.key.form (concept/connectors.md#the-key). */
  keyForm: Type.Optional(KeyForm),
  /** The plan as a `plan` call left it (concept/chat.md#plans). */
  plan: Type.Optional(Plan),
  /** A screenshot the agent took with view.screenshot, by reference. */
  image: Type.Optional(ImageRef),
  /** The pictures of a code run that brought back several, in place of image. */
  images: Type.Optional(Type.Array(ImageRef)),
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

/** Whether the chat is set up, and whether its AI model reads images. */
export const ChatStatus = Type.Object({
  available: Type.Boolean(),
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
    inbox: Type.Optional(Type.String()),
    message: Type.Optional(Type.String()),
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

/** What conversation.wait returns. */
export const Waited = Type.Object({
  ...WaitProgress.properties,
  messages: Type.Array(HistoryItem),
});
