import { join } from "node:path";
import { mailOf } from "./email.ts";
import { identityIn } from "./access/access.ts";
import type { AiCatalog } from "./ai/ai-catalog.ts";
import { aiHostOf } from "./ai/host.ts";
import { aiKeysOf } from "./ai/keys.ts";
import { chatOffReason } from "./ai/settings-file.ts";
import { readClientConfig } from "./client-config/file.ts";
import { readAccessFile } from "./access/file.ts";
import { featuresOf } from "./features.ts";
import { folderFiles } from "./chat/attached-files.ts";
import type { Connections } from "./connections/service.ts";
import { chatFileIn, type Conversations } from "./chat/conversations.ts";
import type { Context } from "./command.ts";
import type { Surface } from "./calls/caller.ts";
import { aiNetworkOf, clockOf, pagesUrlOf, pickerIsOn, type Config } from "./config.ts";
import { cubeForRequest } from "./cube/request.ts";
import { dagsterPorts, type DagsterPorts } from "./dagster/client.ts";
import { fileAppDrafts } from "./apps/drafts/draft.ts";
import { signRenderToken, type RenderScope } from "./apps/render-token.ts";
import { fileCheckRuns } from "./apps/custom/check-runs.ts";
import { openDraftStores } from "./commands/draft.ts";
import { fileStore, type Report } from "./drafts/file.ts";
import { githubIssues } from "./github/issues.ts";
import { CommandError } from "./errors.ts";
import { sandboxFor } from "./sandbox/docker.ts";
import type { McpServers } from "./mcp/service.ts";
import { commandStoresOf, type CommandStores, type Stores } from "./store-types.ts";
import type { RoutineRunner } from "./routines/runner.ts";
import type { SignInServices } from "./access/accounts.ts";
import { proxyWebReader } from "./web/proxy-reader.ts";
import type { WebReader } from "./web/reader.ts";
import { pipelineJobs } from "./toolkit/library.ts";

/** What a surface hands contextFor beside the person: where to report bad drafts, stores, and services. */
export interface ContextOptions extends SignInServices {
  /** Told of a draft file that couldn't be read, which the draft list leaves out. */
  readonly report?: Report | undefined;
  /** Told, once a context, that a note was left out because access to it couldn't be checked. */
  readonly reportNoteAccess?: Context["reportNoteAccess"];
  /** Told of a removal of access whose audit record was lost. */
  readonly reportAuditLoss?: Context["reportAuditLoss"];
  /** Where commands record usage, pins, Home's metrics and the ledger. Unset, they keep none. */
  readonly stores?: (CommandStores & Partial<Pick<Stores, "keychain">>) | undefined;
  /** A server with only temporary stores can show Home but cannot keep personal choices. */
  readonly readOnlyHome?: boolean;
  /** Reads the ID of the sign-in the call came from. */
  readonly currentSession?: Context["currentSession"];
  /** Pre-created web reader; defaults from config.outboundProxyUrl when unset. */
  readonly web?: WebReader | undefined;
  /** The process's MCP servers, which hold the sign-ins in progress. */
  readonly mcp?: McpServers | undefined;
  /** The outside APIs functions read through a saved key. */
  readonly connections?: Connections | undefined;
  /** Runner for starting routine turns in chat conversations. */
  readonly routineRunner?: RoutineRunner | undefined;
  /** People's chats, which the web server's agent holds. */
  readonly conversations?: Conversations | undefined;
  /** Lends a chart in no conversation a page to be drawn on. */
  readonly heldAnswers?: Context["heldAnswers"];
  /** Where ratings of the agent's replies are kept. */
  readonly feedback?: Context["feedback"];
  /** What the agent knows of AI models. Unset, the ai.* commands show only what providers say. */
  readonly aiCatalog?: AiCatalog | undefined;
  /** Compiles and checks custom code. Unset, as in the CLI's own process, nothing does. */
  readonly code?: Pick<Context, "bundleCustomApp" | "checkCode"> | undefined;
  /** Captures Dipper pages for view.screenshot. Unset, Chromium does. Tests pass a stand-in. */
  readonly capture?: Context["capture"] | undefined;
  /** Runs scripts. Unset, the config's Docker image does. Tests pass a stand-in. */
  readonly sandbox?: Context["sandbox"];
  /** The scheduled passes this process opened (passes/open.ts). */
  readonly schedule?: Context["schedule"];
  /** Updates the stack's database for stack.migrate (storeMigration). */
  readonly migrateStores?: Context["migrateStores"];
  /** Writes dynamic summaries, with the agent's fast AI model. */
  readonly quickWriter?: Context["quickWriter"];
  readonly summaryWriter?: Context["summaryWriter"];
  /** True when the web server builds the context. */
  readonly served?: boolean | undefined;
}

function once(tell: (() => void) | undefined): Context["reportNoteAccess"] {
  if (tell === undefined) {
    return undefined;
  }
  let told = false;
  return () => {
    if (!told) {
      told = true;
      tell();
    }
  };
}

/** What the load, run, and check commands reach Dagster through, where the stack has one. */
function dagsterOf({ dagsterUrl, sources }: Config): Partial<DagsterPorts> {
  if (dagsterUrl === undefined) {
    return {};
  }
  return dagsterPorts(
    dagsterUrl,
    sources === undefined ? undefined : async () => pipelineJobs(sources),
  );
}

function draftsOf(dir: string | undefined, report: Report | undefined) {
  if (dir === undefined) {
    return {};
  }
  return {
    libraryDir: join(dir, "library"),
    cubeDrafts: join(dir, "cube-drafts"),
    draftStores: openDraftStores((folder, isBody) =>
      fileStore(join(dir, folder), isBody, report, true),
    ),
    drafts: fileAppDrafts(join(dir, "drafts"), report),
    checkRuns: fileCheckRuns(join(dir, "app-checks"), report),
    attachedFiles: folderFiles(join(dir, "attached-files")),
  };
}

type SignInPorts = keyof SignInServices | "currentSession";

/** Whether people sign in here, and what sign-in keeps, where the web server hands it over. */
function signInOf(
  { auth }: Config,
  { tokens, accounts, invites, currentSession }: Pick<ContextOptions, SignInPorts>,
): Pick<Context, "signsIn" | SignInPorts> {
  return { signsIn: auth !== undefined, tokens, accounts, invites, currentSession };
}

function availableStores(
  stores: CommandStores | undefined,
  readOnlyHome: boolean,
): Partial<CommandStores> {
  if (stores === undefined) {
    return {};
  }
  const commands = commandStoresOf(stores);
  if (!readOnlyHome) {
    return commands;
  }
  const { homeDesks: _homeDesks, pulse: _pulse, ...others } = commands;
  return others;
}

function servicesOf(
  config: Config,
  {
    stores,
    readOnlyHome = false,
    web,
    mcp,
    connections,
    routineRunner,
    conversations,
    heldAnswers,
    feedback,
    summaryWriter,
    quickWriter,
    served,
    ...signIn
  }: ContextOptions,
): Pick<
  Context,
  | keyof CommandStores
  | "signsIn"
  | SignInPorts
  | "web"
  | "mcp"
  | "connections"
  | "keepsConnections"
  | "routineRunner"
  | "conversations"
  | "heldAnswers"
  | "feedback"
  | "summaryWriter"
  | "quickWriter"
  | "served"
> {
  const reader =
    web ??
    (config.outboundProxyUrl === undefined ? undefined : proxyWebReader(config.outboundProxyUrl));
  const keychain = stores?.keychain;
  return {
    ...availableStores(stores, readOnlyHome),
    ...(keychain === undefined
      ? {}
      : { keepsConnections: async () => (await keychain.list("connection")).length > 0 }),
    ...signInOf(config, signIn),
    web: reader,
    mcp,
    connections,
    routineRunner,
    conversations,
    heldAnswers,
    feedback,
    summaryWriter,
    quickWriter,
    served,
  };
}

function renderingOf(
  config: Config,
  email: string,
  surface: Surface,
): Pick<Context, "webUrl" | "renderToken"> {
  // A headless browser rendering a page never spawns another one.
  if ((surface.name === "web" && surface.via === "render") || config.webUrl === undefined) {
    return {};
  }
  if (config.auth !== undefined) {
    const { secret } = config.auth;
    return {
      webUrl: config.webUrl,
      // Render tokens are verified against the server's real wall clock, never a simulated clock.
      renderToken: (scope: RenderScope) => signRenderToken(secret, { email, scope }),
    };
  }
  return pickerIsOn(config) ? { webUrl: config.webUrl } : {};
}

/** Where Dipper itself works for a routine the workspace owns: its turns, tasks and pictures. */
const runsRoutines = (surface: Surface): boolean =>
  surface.name === "schedule" ||
  surface.name === "chat" ||
  (surface.name === "web" && surface.via === "render");

/** Who is calling, by email, or a routine's key where Dipper runs its work. */
function callerIn(access: string, email: string, surface: Surface): ReturnType<typeof identityIn> {
  const found = identityIn(access, email);
  if (found.person.routine !== undefined && !runsRoutines(surface)) {
    throw new CommandError("forbidden", "Nobody can use Dipper as a routine.");
  }
  return found;
}

/**
 * Builds the context for a person in the configured client repo, calling from the surface. Throws
 * if they aren't listed.
 */
export async function contextFor(
  config: Config,
  email: string,
  surface: Surface,
  options: ContextOptions = {},
): Promise<Context> {
  const [access, clientConfig] = await Promise.all([
    readAccessFile(config.repoDir),
    readClientConfig(config.repoDir),
  ]);
  const { person, principalId } = callerIn(access, email, surface);
  const now = clockOf(config);
  const pagesUrl = pagesUrlOf(config);
  return {
    person,
    principalId,
    surface,
    cube: { ...cubeForRequest(config.cube), owner: person.email },
    // Code runs and functions each start a container (concept/sandbox.md).
    ...(config.sandbox === undefined
      ? config.sandboxUnavailable === undefined
        ? {}
        : { sandboxUnavailable: config.sandboxUnavailable }
      : { sandbox: sandboxFor(config.sandbox) }),
    ...clientConfig,
    repoDir: config.repoDir,
    ...renderingOf(config, person.email, surface),
    ...options.code,
    ...(options.capture === undefined ? {} : { capture: options.capture }),
    ...(options.sandbox === undefined ? {} : { sandbox: options.sandbox }),
    aiKeys: aiKeysOf(config, { keychain: options.stores?.keychain }),
    aiHost: aiHostOf(config),
    aiNetwork: aiNetworkOf(config),
    aiCatalog: options.aiCatalog,
    pagesUrl,
    inboxMail: mailOf(config),
    now,
    ...(config.simClockFile === undefined ? {} : { simulatedClock: true }),
    ...draftsOf(config.dataDir, options.report),
    ...(config.dataDir === undefined ? {} : { chatFile: chatFileIn(config.dataDir) }),
    reportNoteAccess: once(options.reportNoteAccess),
    reportAuditLoss: options.reportAuditLoss,
    ...servicesOf(config, options),
    pickerEnabled: pickerIsOn(config),
    ...issuesOf(config),
    ...dagsterOf(config),
    sources: config.sources,
    warehouse: config.warehouse,
    toolkitNotes: config.connectorsChangelog,
    schedule: options.schedule,
    migrateStores: options.migrateStores,
    features: () =>
      featuresOf(config, {
        chat: chatOffReason(clientConfig.models, options.aiCatalog?.pinnedModel) === undefined,
      }),
  };
}

/**
 * What files feedback.file's issues, where its settings are set. Each issue names the client and
 * the release, when they are set.
 */
function issuesOf({ feedback, client, release }: Config): Pick<Context, "issues"> {
  if (feedback === undefined) {
    return {};
  }
  return {
    issues: githubIssues({ ...feedback, client, release }),
  };
}
