// What a conversation is on the wire (concept/chat.md): its list entry, history, open questions,
// answers, messages, and settings, as the schemas the conversation.* commands take and return and
// the chat page checks. Browser code reads this too, so nothing here reaches a Node module.
import { QueryResult, WorkbookSelection } from "@dipper/contracts";
import Type, { type Static } from "typebox";
import { ChatOffReason } from "../ai/schemas.ts";
import { ShownAnswer } from "../apps/answer.ts";
import { PreferenceReceipt } from "../memory/store.ts";
import { ContextRead } from "../notes/context-source.ts";
import { ConnectionKeyForm } from "../connections/schema.ts";
import { CubePreviewResult } from "../model/cube-preview-result.ts";
import { SEED_FILE_CAP } from "../dbt/seed-csv.ts";
import { FunctionResult } from "../functions/schema.ts";
import { DraftPreview } from "../model/segment-preview-result.ts";
import { McpServerId, McpToolName } from "../mcp/schema.ts";
import { CodeResult } from "../sandbox/protocol.ts";
import { KeyForm } from "../sources/schemas.ts";
import { BarSelection } from "./bar-selection.ts";
import { CustomAppError } from "./app-error.ts";
import { DriverNodeSelection } from "./node-selection.ts";
import { PlanStatus } from "./plan-status.ts";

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
export const Plan = Type.Object({
  title: Type.String(),
  steps: Type.Array(PlanStep),
  /** The long-running kernel run (r_*) backing this plan across conversations, when persisted. */
  workRun: Type.Optional(Type.String()),
});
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
  /** Set when the draft has tables, so what a person saves in its preview is draft data. */
  keepsRecords: Type.Optional(Type.Literal(true)),
});
export type CustomAppPreview = Static<typeof CustomAppPreview>;

/** Which saved preference a receipt stands for. */
export const MemorySaved = Type.Pick(PreferenceReceipt, ["action", "category", "revision"]);
export type MemorySaved = Static<typeof MemorySaved>;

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
  /** An outside API's key form, from connection.key.form (concept/connections.md#saving-one). */
  connectionForm: Type.Optional(ConnectionKeyForm),
  /** What people wrote that the agent read, from recall (concept/chat.md#a-run-in-progress). */
  context: Type.Optional(ContextRead),
  /**
   * A preference Dipper saved, from memory.learn (concept/business-context.md#personal-preferences).
   * The words are read again on opening it, so none stay here after they are forgotten.
   */
  memory: Type.Optional(MemorySaved),
  /** The plan as a `plan` call left it (concept/chat.md#plans). */
  plan: Type.Optional(Plan),
  /** A screenshot the agent took with view.screenshot, by reference. */
  image: Type.Optional(ImageRef),
  /** The pictures of a code run that brought back several, in place of image. */
  images: Type.Optional(Type.Array(ImageRef)),
});
export type ToolDisplay = Static<typeof ToolDisplay>;

/**
 * How a conversation settles a write that asks first (concept/commands.md): Manual
 * asks the person every time, Auto lets a decision model spare the question when the person's own
 * recent messages asked for the write.
 */
export const ApprovalMode = Type.Union([Type.Literal("manual"), Type.Literal("auto")]);
export type ApprovalMode = Static<typeof ApprovalMode>;

/** Whether the chat is set up, and whether its AI model reads images. */
export const ChatStatus = Type.Object({
  available: Type.Boolean(),
  reason: Type.Optional(ChatOffReason),
  images: Type.Boolean(),
  /** Whether the workspace allows inviting people into a chat. */
  sharing: Type.Optional(Type.Boolean()),
  /** The approval modes a new conversation can have, with the one it starts in. */
  approvals: Type.Optional(
    Type.Object({ default: ApprovalMode, modes: Type.Array(ApprovalMode, { minItems: 1 }) }),
  ),
});
export type ChatStatus = Static<typeof ChatStatus>;

/** One item of a conversation's history, as the chat draws it. */
export const HistoryItem = Type.Union([
  Type.Object({
    type: Type.Literal("person"),
    text: Type.String(),
    /** Who wrote it, in a chat that was shared. */
    by: Type.Optional(Type.String()),
    /** Matches a saved message to its send. Older messages may not have one. */
    requestId: Type.Optional(Type.String()),
    /** The message's images, by reference. */
    images: Type.Optional(Type.Array(ImageRef)),
    /** The message's CSV files, by name. */
    files: Type.Optional(Type.Array(FileRef)),
    bar: Type.Optional(BarSelection),
    node: Type.Optional(DriverNodeSelection),
    appError: Type.Optional(CustomAppError),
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
    /** The activity line for a write Dipper ran without asking. */
    unasked: Type.Optional(Type.String()),
  }),
  Type.Object({
    type: Type.Literal("tool_result"),
    callId: Type.String(),
    ok: Type.Boolean(),
    ...ToolDisplay.properties,
  }),
  /** Questions the person answered, in place of the message their answers were sent as. */
  Type.Object({
    type: Type.Literal("answers"),
    sets: Type.Array(AnsweredSet),
    by: Type.Optional(Type.String()),
  }),
  /** Dipper's own line, such as when a run the agent started ended or a scheduled routine ran. */
  Type.Object({
    type: Type.Literal("dipper"),
    inbox: Type.Optional(Type.String()),
    message: Type.Optional(Type.String()),
    text: Type.String(),
    analysis: Type.Optional(FunctionResult),
    at: Type.Optional(Type.String()),
    quiet: Type.Optional(Type.Boolean()),
  }),
]);
export type HistoryItem = Static<typeof HistoryItem>;

/** A message that waits while Dipper answers someone else (concept/chat.md#shared-chats). */
export const QueuedMessage = Type.Object({
  /** The message's ID, for conversation.withdraw. */
  message: Type.String(),
  by: Type.String(),
  at: Type.String(),
  text: Type.String(),
  images: Type.Integer({ minimum: 0 }),
  files: Type.Array(FileRef),
});
export type QueuedMessage = Static<typeof QueuedMessage>;

/** Someone in a shared chat, or who was. */
export const ChatPerson = Type.Object({
  email: Type.String(),
  name: Type.Optional(Type.String()),
  owner: Type.Optional(Type.Literal(true)),
  /** They look after the routine whose chat it is, so nobody invited them and nobody removes them. */
  keeps: Type.Optional(Type.Literal(true)),
  /** They wrote here and are no longer in it. */
  left: Type.Optional(Type.Literal(true)),
});
export type ChatPerson = Static<typeof ChatPerson>;

/** A coworker as anyone in the workspace may know them: no role and no scopes. */
export const Coworker = Type.Object({
  email: Type.String(),
  name: Type.Optional(Type.String()),
  teams: Type.Array(Type.String(), { description: "The groups in access.yaml they are in." }),
  you: Type.Optional(Type.Literal(true, { description: "Set on the person asking." })),
});
export type Coworker = Static<typeof Coworker>;

/** What a chat that was ever shared has beside its history. */
export const Sharing = Type.Object({
  /** Who is reading, as the emails here have it. */
  you: Type.String(),
  /** Set for someone who looks after the routine whose chat it is, so they do what its owner would. */
  runs: Type.Optional(Type.Literal(true)),
  /** Its owner first. */
  people: Type.Array(ChatPerson),
  /** The messages waiting their turn, next first. */
  queue: Type.Array(QueuedMessage),
  /** Whose turn Dipper is on, while it works. */
  answering: Type.Optional(Type.String()),
  /** Set once the owner left the workspace, so nobody can write in it. */
  readOnly: Type.Optional(Type.Literal(true)),
});
export type Sharing = Static<typeof Sharing>;

/** A conversation with its history and the sets of questions waiting for an answer. */
export const ConversationDetail = Type.Object({
  ...ConversationSummary.properties,
  /** The approval mode in force for the conversation's writes. */
  approval: Type.Optional(ApprovalMode),
  /** The approval modes the conversation can have. */
  approvals: Type.Optional(Type.Array(ApprovalMode, { minItems: 1 })),
  /** The runs Dipper follows for it, while any haven't ended (concept/chat.md#a-followed-run). */
  following: Type.Optional(Type.Array(FollowedRun)),
  /** Left out for a chat that was never shared. */
  sharing: Type.Optional(Sharing),
  history: Type.Array(HistoryItem),
  /** The sets of questions waiting for an answer, each answered on its own. */
  questions: Type.Array(OpenQuestions),
});
export type ConversationDetail = Static<typeof ConversationDetail>;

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
    appError: Type.Optional(CustomAppError),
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
