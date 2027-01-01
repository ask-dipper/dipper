// Everything any command can reach, put together from what each area declares, and the command
// machinery (calls/) over it. An area's own code takes its narrower context and imports from calls/.
import type { CallContext } from "./calls/caller.ts";
import {
  defineCommand as define,
  type Command as CommandOver,
  type Commands as CommandsOver,
  type CommandSpec,
} from "./calls/command.ts";
import type { SendMail } from "./email.ts";
import type { AuditLoss, AuditMetadata } from "./usage/audit.ts";
import type { Caps } from "./usage/caps.ts";
import type { ActivityOrigin, ActivityTarget, PendingOrigin } from "./usage/activity.ts";
import type { ChartResult } from "./apps/answer.ts";
import type { QuickWriter } from "./ai-calls/quick-writer.ts";
import type { SummaryWriter } from "./apps/summary-writer.ts";
import type { AiCatalog } from "./ai/ai-catalog.ts";
import type { AiHost } from "./ai/host.ts";
import type { AiKeys } from "./ai/keys.ts";
import type { AiNetwork, SourceSetup } from "./config.ts";
import type { AttachedFiles } from "./chat/attached-files.ts";
import type { HeldAnswers } from "./apps/held-answers.ts";
import type { OnChange } from "./connections/wanted.ts";
import type { Connections } from "./connections/service.ts";
import type { Conversations } from "./chat/conversations.ts";
import type { FunctionRun } from "./functions/schema.ts";
import type { FetchedReleases } from "./github/releases.ts";
import type { FeedbackStore } from "./feedback/feedback.ts";
import type { TSchema } from "typebox";
import type { CubeConnection } from "./cube/client.ts";
import type { DagsterPorts } from "./dagster/client.ts";
import type { Weekday } from "./dates/calendar.ts";
import type { AppDraftStore } from "./apps/drafts/schema.ts";
import type { DraftStores } from "./drafts/stores.ts";
import type { McpServers } from "./mcp/service.ts";
import type { IssueFiler } from "./feedback/issue-filer.ts";
import type { WarehouseFacts } from "./warehouse-settings.ts";
import type { Feature } from "./features.ts";
import type { SchemaUpdate } from "./tables/update.ts";
import type { Quiet } from "./schedule/cron.ts";
import type { Schedule } from "./schedule/passes.ts";
import type { Invites } from "./access/invites.ts";
import type { AccountStore } from "./access/accounts.ts";
import type { TokenStore } from "./access/tokens.ts";
import type { Capture } from "./apps/render.ts";
import type { CheckRunStore } from "./apps/custom/check-runs.ts";
import type { CodeChecker, DrawCheck } from "./apps/components/checks.ts";
import type { CustomBundler } from "./apps/custom/bundler.ts";
import type { RenderScope } from "./apps/render-token.ts";
import type { CommandStores } from "./store-types.ts";
import type { CheckRunner, RoutineRunner } from "./routines/runner.ts";
import type { RunAsk, ScriptCall } from "./sandbox/protocol.ts";
import type { Sandbox } from "./sandbox/sandbox.ts";
import type { WebReader } from "./web/reader.ts";

/** Who is calling, and what the command can reach. */
export interface Context extends CallContext, Partial<CommandStores>, Partial<DagsterPorts> {
  /** Supplied by the trusted executor, not derived from the caller's input or surface. */
  readonly activity?: PendingOrigin | undefined;
  /** Current access identity. Null means ambiguous, undefined means an older workspace. */
  readonly principalId?: string | null | undefined;
  /**
   * Who allowed this one call, by email in lowercase, where it runs as a routine the workspace owns.
   * Only the chat sets it, from their answer.
   */
  readonly approvedBy?: string | undefined;
  readonly activityTarget?: ((target: ActivityTarget) => void) | undefined;
  /** An owner recognized a previously admitted request after checking the caller. */
  readonly activityRetry?: ((original: ActivityOrigin) => void) | undefined;
  /** Says that work of its own does this and is recorded instead (commands/run-apart.ts). */
  readonly activityMoved?: (() => void) | undefined;
  /** Deferred commands reserve once the owner checks the subject or identifies the effect. */
  readonly beforeEffect?: ((metadata?: AuditMetadata) => Promise<void>) | undefined;
  /** The audit log's name for this call, which the registry reserves before the effect. */
  readonly auditOperation?: (() => string | undefined) | undefined;
  /** Tells the audit what the command learned by running, such as a new token's ID. */
  readonly auditDetails?: ((metadata: AuditMetadata) => void) | undefined;
  /**
   * access.edit says whether its change only takes access away, under its lock and before writing.
   * Throws when it doesn't and the audit couldn't reserve it.
   */
  readonly confirmRemoval?: ((narrows: boolean) => void) | undefined;
  /** Told that taking access away went ahead although its audit record couldn't be written. */
  readonly reportAuditLoss?: ((loss: AuditLoss) => void) | undefined;
  /** A single logical effect across retries. Nested calls must not inherit this key. */
  readonly operationId?: string | undefined;
  /** The run that carries this call out (concept/work.md), which the log links it to. */
  readonly partOf?: string | undefined;
  /**
   * Told that a note was left out because access to it couldn't be checked. It takes nothing, so no
   * log can name the note, and one context passes it on only once.
   */
  readonly reportNoteAccess?: (() => void) | undefined;
  readonly cube: CubeConnection;
  /**
   * The folder Dipper writes Cube drafts to, which the stack's Cube mounts (model/cube-draft.ts).
   * Unset where there is nowhere to keep them, and draft.publish says so.
   */
  readonly cubeDrafts?: string;
  /**
   * Model files as open drafts have them, by path, for a preview that reads those drafts: planners
   * read them in place of the live files, and Cube drafts hold them. Never set for a publish.
   */
  readonly modelEdits?: ReadonlyMap<string, string>;
  /** The reporting time zone, from client.yaml on Dipper Connectors or dipper.config.yaml standalone. */
  readonly timezone: string;
  /** The first day of the client's weeks, from dipper.config.yaml. */
  readonly weekStart: Weekday;
  /** The metrics on Home until a person chooses their own, from dipper.config.yaml. */
  readonly homeMetrics?: readonly string[];
  /** The client repo, which holds apps/<id>/app.yaml. */
  readonly repoDir: string;
  /** Private skill records, outside the client repo. */
  readonly libraryDir?: string;
  /**
   * People's chats, for conversation.*, which only the running web server holds. Unset anywhere
   * else, and where no AI model is set.
   */
  readonly conversations?: Conversations | undefined;
  /** Where the web server keeps people's chats. No file there means nobody has chatted yet. */
  readonly chatFile?: string;
  /** Lends a chart in no conversation a page, for answer.export to draw. Only the web server has pages. */
  readonly heldAnswers?: HeldAnswers | undefined;
  /** Where conversation.rate keeps a rating of Dipper's reply. */
  readonly feedback?: Pick<FeedbackStore, "rate" | "rated"> | undefined;
  readonly quickWriter?: QuickWriter | undefined;
  readonly summaryWriter?: SummaryWriter | undefined;
  /**
   * True in the web server, whatever surface the call came from, so a refusal can say what the
   * server lacks. Unset in any other process, which has none of the server's services.
   */
  readonly served?: boolean | undefined;
  /** The keys admins entered for AI providers, and whether the server has one (ai/keys.ts). */
  readonly aiKeys?: AiKeys | undefined;
  /** What whoever hosts Dipper lets the server's own AI keys be used for (ai/host.ts). */
  readonly aiHost?: AiHost | undefined;
  /** What AI requests may reach beside the public internet. Unset, nothing. */
  readonly aiNetwork?: AiNetwork | undefined;
  /** What Dipper knows of AI models, from the agent. Unset where no agent runs, as in the CLI. */
  readonly aiCatalog?: AiCatalog | undefined;
  /** Dipper's web server, which export.app opens pages on. Unset where nothing serves pages. */
  readonly webUrl?: string;
  /**
   * Mints a short-lived, read-only render token for Chromium when the server uses sign-in instead
   * of the local picker.
   */
  readonly renderToken?: (scope: RenderScope) => string;
  /** Where people open Dipper's pages, for links such as view.open's. Unset where it isn't known. */
  readonly pagesUrl?: string | undefined;
  /** Whether people sign in to this Dipper, even where sign-in's stores below aren't at hand. */
  readonly signsIn?: boolean;
  /** On this stack an agent's person may come from the local picker, not a sign-in. */
  readonly pickerEnabled?: boolean;
  /**
   * Personal API tokens, which sign-in keeps. Unset where nobody signs in, and outside the web
   * server. The token commands also check the surface (signedIn in surface.ts).
   */
  readonly tokens?: TokenStore | undefined;
  /** Names, connected apps, and sign-ins, which sign-in keeps. Unset where `tokens` is. */
  readonly accounts?: AccountStore | undefined;
  /** The ID of the sign-in this call came from, for session.list. Never its token. */
  readonly currentSession?: (() => Promise<string | undefined>) | undefined;
  /**
   * Invite emails, and who has signed in, which sign-in keeps. Unset where nobody signs in, and
   * outside the web server.
   */
  readonly invites?: Invites | undefined;
  /** The workspace's quiet period for checks, from dipper.config.yaml. Unset, there is none. */
  readonly alertSettings?: { readonly quiet: Quiet | undefined };
  /**
   * Whether any connection is kept, for a process that can't open them, such as the CLI in its own
   * process. Unset where there is nowhere to keep them.
   */
  readonly keepsConnections?: (() => Promise<boolean>) | undefined;
  /** The client's monthly AI model amounts, from dipper.config.yaml. Unset, nothing is capped. */
  readonly caps?: Caps | undefined;
  /**
   * The apps' shared drafts (concept/edit-lifecycle.md#app-drafts). Unset where there is
   * nowhere to keep them, and then the draft commands say so.
   */
  readonly drafts?: AppDraftStore;
  /** How each custom app's saved checks last went. Unset where there is nowhere to keep them. */
  readonly checkRuns?: CheckRunStore;
  /** Versioned drafts, shared by the people who may edit each kind. */
  readonly draftStores?: DraftStores;
  /** Captures Dipper's pages for view.screenshot. Unset, Chromium does. Tests pass a stand-in. */
  readonly capture?: (capture: Capture) => Promise<Buffer>;
  /** Draws an app and says which custom components fail. Unset, Chromium does. Tests pass a stand-in. */
  readonly drawCheck?: DrawCheck;
  /** Type-checks a custom component's code for app.check. Unset where nothing here can. */
  readonly checkCode?: CodeChecker | undefined;
  /** Compiles the code of a custom app or component into an isolated browser bundle. */
  readonly bundleCustomApp?: CustomBundler | undefined;
  /**
   * Starts code runs for code.run, code.read, and function.run. Unset where there is no sandbox, and
   * they say so.
   */
  readonly sandbox?: Sandbox | undefined;
  /** Why `sandbox` is unset, so sandbox-backed commands explain the actual missing setting. */
  readonly sandboxUnavailable?: "no_image" | "no_runtime" | undefined;
  /** Exact calls from a successful script, for approval before model-facing masking. */
  readonly onCodeAsks?: (asks: readonly RunAsk[]) => void;
  /**
   * Told of each call a script made that worked, as it happens, so its effects aren't lost when the
   * script fails later. The script waits for it.
   */
  readonly onScriptCall?: (call: ScriptCall) => Promise<void>;
  /** Reads web pages for web.read. Unset where nothing reads the web, and web.read says so. */
  readonly web?: WebReader | undefined;
  /**
   * The MCP servers' live side: sign-ins, tools, and calls. Unset where nothing reaches them, as in
   * the CLI, and the commands that need it say so (concept/mcp-servers.md).
   */
  readonly mcp?: McpServers | undefined;
  /**
   * The outside APIs functions reach through a saved key. Unset where nothing reaches them, as in the
   * CLI's own process (concept/connections.md).
   */
  readonly connections?: Connections | undefined;
  /**
   * Takes a change a function asked another tool for: function.apply makes it and gives the
   * answer, and function.run only keeps it. Only a function's run sets it (connections/make.ts).
   */
  readonly onChange?: OnChange;
  /**
   * Set in a function's own run, which nobody waits for, so it has a place and more room than a
   * script (functions/background.ts).
   */
  readonly functionRun?: FunctionRun | undefined;
  /** Set where the person's own function.run of the last minutes will do (commands/run-apart.ts). */
  readonly recentRun?: boolean | undefined;
  /**
   * Set when the person answered the chat's question about a function.apply with a yes that lasts
   * until the function's code changes. Only the chat sets it, from their answer.
   */
  readonly lastingYes?: boolean | undefined;
  /**
   * For an mcp.call the person allowed in the chat, where their question said it goes and as whom
   * (whereOf in mcp/file.ts). Only the chat sets it, from their answer, and mcp.call checks it.
   */
  readonly confirmed?: string;
  /** Internal note.get for the author's publication card. No command argument can set either field. */
  readonly previewEvidence?: (digest: string, published: boolean) => void;
  /** Evidence and correction preview the author approved, from the card's stored call. */
  readonly approvedEvidence?: string;
  readonly inboxMail?: SendMail | undefined;
  /** Only the agent's executor of a stored, answered call sets this. */
  readonly inboxApproved?: boolean;
  /** Files issues for feedback.file. Unset where it isn't set up, and feedback.file says so. */
  readonly issues?: IssueFiler;
  /** The connector library and settings folder for source.*. Unset where they aren't set up. */
  readonly sources?: SourceSetup | undefined;
  /**
   * The warehouse by kind and name, for warehouse.get, never anything that signs in to it. Unset,
   * it is DuckDB.
   */
  readonly warehouse?: WarehouseFacts | undefined;
  /**
   * Dipper Connectors' CHANGELOG.md, for toolkit.get. Unset, toolkit.get gives the pinned version alone.
   */
  readonly toolkitNotes?: string | undefined;
  /** Dipper's local CHANGELOG.md fallback, for stack.get (tests override this). */
  readonly dipperNotes?: string | undefined;
  /** Fetches Dipper and Connectors releases from GitHub (tests override this). */
  readonly fetchReleases?:
    ((refresh: boolean, signal?: AbortSignal) => Promise<FetchedReleases | undefined>) | undefined;
  /** The chat conversation a call came from. Unset for a call from anywhere else. */
  readonly origin?: {
    readonly conversation: string;
    /** The chat was shared, even if the last guest has since left. Only the agent sets this. */
    readonly shared?: true;
    readonly routine?: string;
    readonly fromMessage?: boolean;
    /** Dipper started this turn itself, so it only reads (unattended.ts). Only the agent sets this. */
    readonly unattended?: true;
  };
  /** Reads a saved table by name, only from the conversation this call came from. */
  readonly chartResult?: (ref: string) => Promise<ChartResult | undefined>;
  /**
   * The CSV files people attached to chat messages, which dbt.seed.draft reads by ID. Unset where
   * there is nowhere to keep them, and a message can't hold files.
   */
  readonly attachedFiles?: AttachedFiles;
  /** Runs scheduled prompts and skills in chat conversations (concept/routines.md). */
  readonly routineRunner?: RoutineRunner | undefined;
  /** The scheduled passes, for schedule.* and routine.run. Unset where nothing keeps routines. */
  readonly schedule?: (Schedule & CheckRunner) | undefined;
  /** Brings the stack's database up to this release, for stack.migrate. Unset without one. */
  readonly migrateStores?: ((check?: "context") => Promise<SchemaUpdate>) | undefined;
  /**
   * Which of Dipper's optional features are set up, for stack.config. Worked out when asked for,
   * since it takes settings and services that a read worker leaves on the main thread.
   */
  readonly features?: () => readonly Feature[];
}

/** A command as the registry holds it, whatever part of the context it reaches. */
export type Command = CommandOver<Context>;

/** Registry access for a command that runs other checked commands. */
export type Commands = CommandsOver<Context>;

/** Defines a command that may reach the whole context. */
export function defineCommand<const I extends TSchema, const O extends TSchema>(
  spec: CommandSpec<I, O, Context>,
): Command {
  return define(spec);
}
