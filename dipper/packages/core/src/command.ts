// One definition per action (concept/commands.md). Surfaces run commands only through here, so
// the role check and input check apply on every surface.
import type { SendMail } from "./email.ts";
import type { Caps } from "./usage/caps.ts";
export type { Caps } from "./usage/caps.ts";
import type { ChartResult } from "./apps/answer.ts";
import type { InboxWriter } from "./inbox/inbox-writer.ts";
import type { SummaryWriter } from "./apps/summary-writer.ts";
import type { AiCatalog } from "./ai/ai-catalog.ts";
import type { AiHost } from "./ai/host.ts";
import type { AiKeys } from "./ai/keys.ts";
import type { AiNetwork } from "./ai/network.ts";
import type { AttachedFiles } from "./chat/attached-files.ts";
import type { HeldAnswers } from "./apps/held-answers.ts";
import type { Conversations } from "./chat/conversations.ts";
import type { FeedbackStore } from "./feedback/feedback.ts";
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";
import { hasRole, type Person, type Role } from "./access/access.ts";
import type { CubeConnection } from "./cube/client.ts";
import type { DagsterPorts } from "./dagster/client.ts";
import type { Weekday } from "./dates/calendar.ts";
import type { AppDraftStore } from "./apps/drafts/schema.ts";
import type { DraftStores } from "./drafts/stores.ts";
import type { McpServers } from "./mcp/service.ts";
import type { IssueFiler } from "./feedback/issue-filer.ts";
import type { SourceSetup } from "./sources/library.ts";
import type { WarehouseFacts } from "./warehouse/settings.ts";
import { CommandError, type ErrorCode } from "./errors.ts";
import { describeErrors, describeKeys } from "./schema/describe.ts";
import type { Feature } from "./features.ts";
import type { SchemaUpdate } from "./db/tables.ts";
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
import type { RoutineRunner } from "./routines/runner.ts";
import type { RunAsk, ScriptCall } from "./sandbox/protocol.ts";
import type { Sandbox } from "./sandbox/sandbox.ts";
import type { WebReader } from "./web/reader.ts";

/** Read commands are safe to replay. Write and external commands never replay. */
type Effects = "read" | "write" | "external";

/**
 * Where a call comes from (concept/measurement.md#usage-events). On the web, also how Dipper knows
 * who is calling: someone signed in has a session, a script sends a personal token, and a
 * developer on this machine may use the picker. The rules for each surface are in surface.ts.
 */
export type Surface =
  | {
      readonly name: "cli";
      /**
       * How the CLI reached the command: in its own process beside the client repo, through the
       * web server with an operator credential (operator-token.ts), or from another machine with
       * `dipper login` ("signin") or a personal token.
       */
      readonly via: "process" | "operator" | "signin" | "token";
      /** `dipper login --read-only` and every personal token only read. */
      readonly scope: "read" | "write";
    }
  | {
      readonly name: "mcp";
      /**
       * What the caller may do: an app whose sign-in grants `write`, or the picker on this machine,
       * changes things; a personal token and any other sign-in only read. Unset means read.
       */
      readonly scope?: "read" | "write";
      /**
       * Which set of commands the connection is offered (concept/external-mcp.md#profiles):
       * `analyst` for brand staff in Claude or ChatGPT, or `developer`, which adds the data stack,
       * modeling, automation, and access commands. Unset means analyst.
       */
      readonly profile?: McpProfile;
    }
  | { readonly name: "web"; readonly via: "picker" | "session" | "token" | "render" }
  /** Dipper's in-app agent, running a command for the person in a conversation. */
  | { readonly name: "chat" }
  /** Dipper itself, doing work that starts on a schedule, as the person it is for. */
  | { readonly name: "schedule" }
  /** A script in a code run, calling a command as the person who asked (concept/sandbox.md). */
  | {
      readonly name: "sandbox";
      /** The surface that started the run. Its own limits hold for every call the script makes. */
      readonly within?: Exclude<Surface, { readonly name: "sandbox" }>;
      /** True for a script that only reads, such as code.read's. */
      readonly readOnly?: true;
    };

/** The sets of commands an MCP connection can be offered (concept/external-mcp.md#profiles). */
export type McpProfile = "analyst" | "developer";

/** Who is calling, and what the command can reach. */
export interface Context extends Partial<CommandStores>, Partial<DagsterPorts> {
  readonly person: Person;
  readonly surface: Surface;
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
  /** Lends a chart in no conversation a page, for answer.export to draw. Only the web server has pages. */
  readonly heldAnswers?: HeldAnswers | undefined;
  /** Where conversation.rate keeps a rating of Dipper's reply. */
  readonly feedback?: Pick<FeedbackStore, "rate" | "rated"> | undefined;
  readonly inboxWriter?: InboxWriter | undefined;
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
  /** The current instant. Tests pass a fixed one. */
  readonly now: () => Date;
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
  /** The workspace's quiet period for alerts, from dipper.config.yaml. Unset, there is none. */
  readonly alertSettings?: { readonly quiet: Quiet | undefined };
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
  /**
   * Fires when the caller stops waiting, such as a browser that gives up on a download. Commands
   * then stop asking Cube. Unset where the caller always waits, as in the CLI.
   */
  readonly signal?: AbortSignal;
  /** Captures Dipper's pages for view.screenshot. Unset, Chromium does. Tests pass a stand-in. */
  readonly capture?: (capture: Capture) => Promise<Buffer>;
  /** Draws an app and says which custom components fail. Unset, Chromium does. Tests pass a stand-in. */
  readonly drawCheck?: DrawCheck;
  /** Type-checks a custom component's code for app.check. Unset where nothing here can. */
  readonly checkCode?: CodeChecker | undefined;
  /** Compiles the code of a custom app or component into an isolated browser bundle. */
  readonly bundleCustomApp?: CustomBundler | undefined;
  /**
   * Starts code runs for code.run, code.read and the stats.* commands. Unset where there is no sandbox, and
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
   * For an mcp.call the person allowed in the chat, where their question said it goes and as whom
   * (whereOf in mcp/file.ts). Only the chat sets it, from their answer, and mcp.call checks it.
   */
  readonly confirmed?: string;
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
  /** The chat conversation a call came from. Unset for a call from anywhere else. */
  readonly origin?: {
    readonly conversation: string;
    readonly routine?: string;
    readonly fromMessage?: boolean;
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
  /** The scheduled passes, for schedule.* and alert.run. Unset where nothing keeps alerts. */
  readonly schedule?: Schedule | undefined;
  /** Brings the stack's database up to this release, for stack.migrate. Unset without one. */
  readonly migrateStores?: (() => Promise<SchemaUpdate>) | undefined;
  /**
   * Which of Dipper's optional features are set up, for stack.config. Worked out when asked for,
   * since it takes settings and services that a read worker leaves on the main thread.
   */
  readonly features?: () => readonly Feature[];
}

/**
 * What every surface gets back. `asOf` is the time up to which a data result is known to be
 * complete; null means unknown, and commands that return no data leave it out.
 */
export type Envelope =
  | { readonly ok: true; readonly result: unknown; readonly asOf?: string | null }
  | { readonly ok: false; readonly error: { readonly code: ErrorCode; readonly message: string } };

/** What a command's run function returns. */
interface Outcome<T> {
  readonly result: T;
  readonly asOf?: string | null;
}

interface CommandSpec<I extends TSchema, O extends TSchema> {
  readonly name: string;
  readonly description: string;
  /** A single sentence about the result, used when browsing commands. */
  readonly summary?: string;
  /** An illustrative input to show in exact command help. */
  readonly example?: Static<I>;
  /**
   * When the in-app agent should reach for the command, in a sentence or two. Its prompt has this
   * line for each typed tool, and command.describe gives it for every command
   * (concept/agent-runtime.md#how-the-agent-sees-commands).
   */
  readonly guidance?: string;
  readonly input: I;
  /**
   * What the in-app agent's typed tool declares in place of input, where input spells the same
   * shape out many times. It must take everything input takes: the command still checks its input
   * against input (concept/agent-runtime.md#how-the-agent-sees-commands).
   */
  readonly toolInput?: TSchema;
  readonly output: O;
  readonly effects: Effects;
  /** The lowest role that may run the command. */
  readonly role: Role;
  /**
   * Which MCP profiles offer the command, so whether Claude, ChatGPT and other hosts can run it
   * (concept/external-mcp.md#profiles): "analyst" for both, "developer" for that one alone, and
   * false for neither. Every command says, so a new one reaches a host only when someone decides.
   */
  readonly mcp: McpProfile | false;
  /** False for a command the in-app agent leaves out, such as token.create (concept/commands.md). */
  readonly agent?: false;
  /** True for a command only the in-app agent and the CLI run, such as answer.chart. */
  readonly chatOnly?: true;
  /** True for a command only agents, in the chat or over MCP, and the CLI run, such as code.run. */
  readonly agentsOnly?: true;
  /** True for commands offered only to someone signed in to the web app, or on a CLI that may write. */
  readonly webSession?: true;
  /** True for a command only a support account may run. */
  readonly support?: true;
  /** True for a command only an admin may run. */
  readonly admin?: true;
  /** True for a command a support account may run whatever its role (concept/access.md#roles). */
  readonly orSupport?: true;
  /** True for a command an admin may run whatever their role (concept/access.md#roles). */
  readonly orAdmin?: true;
  /**
   * True for a write that changes only a draft, of an app, a hub, or a new metric, which the
   * person reviews before publishing, so the in-app agent runs it without asking (concept/agent-runtime.md, "Writes go
   * to drafts").
   */
  readonly draft?: true;
  /**
   * True for a write the in-app agent runs without asking, since nothing it does would ask, such as
   * code.run, whose scripts read and edit drafts (concept/sandbox.md).
   */
  readonly unasked?: true;
  /**
   * True for a read the web server may answer on a worker thread (packages/server's read-pool.ts).
   * It must keep nothing on the main thread, and one that sometimes needs it, such as for SQL in
   * DuckDB, says so before it asks Cube (main-thread.ts).
   */
  readonly thread?: true;
  /**
   * "run" for a command whose result is a run it started in Dagster, such as load.start, which
   * the chat follows and the CLI's --wait waits on (concept/commands.md, following.ts).
   */
  readonly starts?: "run";
  readonly run: (input: Static<I>, context: Context) => Promise<Outcome<Static<O>>>;
}

/** A defined command. Its input is checked against the schema before it runs. */
export interface Command extends Omit<CommandSpec<TSchema, TSchema>, "run"> {
  readonly execute: (input: unknown, context: Context) => Promise<Envelope>;
}

/** Runs a command by name with unchecked input, as every surface does. */
type RunCommand = (name: string, input: unknown, context: Context) => Promise<Envelope>;

/** Registry access for a command that runs other checked commands. */
export interface Commands {
  readonly run: RunCommand;
  readonly find: (name: string) => Command | undefined;
}

export type Failure = Extract<Envelope, { ok: false }>;

/** The result a command gave, or the refusal it answered with, thrown. */
export function resultOf(envelope: Envelope): unknown {
  if (!envelope.ok) {
    throw new CommandError(envelope.error.code, envelope.error.message);
  }
  return envelope.result;
}

export function failure(code: ErrorCode, message: string): Failure {
  return { ok: false, error: { code, message } };
}

/** What decides who may run a command. */
type Gate = Pick<Command, "role" | "support" | "admin" | "orSupport" | "orAdmin">;

/**
 * Whether the person's role is high enough, or they are a support account or an admin and the
 * command lets those in.
 */
function hasRoleFor(person: Person, command: Gate): boolean {
  return (
    hasRole(person, command.role) ||
    (command.orSupport === true && person.support) ||
    (command.orAdmin === true && person.admin)
  );
}

/**
 * Whether the person meets the command's role and any required account flags.
 */
export function mayRun(person: Person, command: Gate): boolean {
  return (
    hasRoleFor(person, command) &&
    (command.support !== true || person.support) &&
    (command.admin !== true || person.admin)
  );
}

/** What the checks read of a command. */
type Checks<I extends TSchema> = Pick<CommandSpec<I, TSchema>, "name" | keyof Gate | "input">;

/** The role a command needs, and who else it lets in. */
function whoRuns({
  name,
  role,
  orAdmin,
  orSupport,
}: Pick<Gate, "role" | "orAdmin" | "orSupport"> & {
  readonly name: string;
}): string {
  const others = [
    ...(orAdmin === true ? ["an admin"] : []),
    ...(orSupport === true ? ["Dipper's support account"] : []),
  ];
  const last = others.pop();
  const listed = others.map((each) => `, ${each}`).join("");
  return `${name} needs the ${role} role or higher${listed}${last === undefined ? "" : `, or ${last}`}.`;
}

/**
 * The checks every command runs first: the caller's role and required account flags, then the
 * input.
 */
function checkCall<I extends TSchema>(
  spec: Checks<I>,
  input: unknown,
  context: Context,
): { readonly ok: true; readonly input: Static<I> } | Failure {
  if (!hasRoleFor(context.person, spec)) {
    return failure("forbidden", whoRuns(spec));
  }
  if (!mayRun(context.person, spec)) {
    const who =
      spec.admin === true && !context.person.admin ? "admins only" : "Dipper's support account";
    return failure("forbidden", `${spec.name} is for ${who}.`);
  }
  if (!Value.Check(spec.input, input)) {
    // The schema's own words can name a wrong key without naming the right one, so the keys follow.
    const keys = describeKeys(spec.input, input);
    const takes = keys === undefined ? "" : `. ${spec.name}'s input takes ${keys}.`;
    return failure("invalid_input", `${describeErrors(spec.input, input)}${takes}`);
  }
  return { ok: true, input };
}

/**
 * Checks the call, then runs it with the checked input. A CommandError thrown on the way is the
 * failure it names. defineCommand runs every command this way, and so does a surface that sends
 * a command's answer in pieces.
 */
export async function checkedCall<I extends TSchema, T>(
  spec: Checks<I>,
  call: { readonly input: unknown; readonly context: Context },
  run: (input: Static<I>) => Promise<T>,
): Promise<T | Failure> {
  const checked = checkCall(spec, call.input, call.context);
  if (!checked.ok) {
    return checked;
  }
  try {
    return await run(checked.input);
  } catch (error) {
    if (error instanceof CommandError) {
      return failure(error.code, error.message);
    }
    throw error;
  }
}

export function defineCommand<const I extends TSchema, const O extends TSchema>(
  spec: CommandSpec<I, O>,
): Command {
  const { run, ...info } = spec;
  return {
    ...info,
    execute: async (raw, context) =>
      checkedCall(spec, { input: raw, context }, async (input) => {
        const { result, asOf } = await run(input, context);
        return asOf === undefined ? { ok: true, result } : { ok: true, result, asOf };
      }),
  };
}
