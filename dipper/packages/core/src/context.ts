import { readFile } from "node:fs/promises";
import { join } from "node:path";
import Type, { type Static } from "typebox";
import { mailOf } from "./email.ts";
import { findPerson } from "./access/access.ts";
import type { AiCatalog } from "./ai/ai-catalog.ts";
import { aiHostOf } from "./ai/host.ts";
import { aiKeysOf } from "./ai/keys.ts";
import {
  aiProvidersOf,
  AiProvidersFile,
  chatOffReason,
  modelsOf,
  ModelsFile,
  type AiProvidersSettings,
  type ClientModels,
} from "./ai/settings-file.ts";
import { parseCron, type Quiet } from "./schedule/cron.ts";
import { DEFAULT_FAILURES, type FailureSettings } from "./alerts/decide.ts";
import { readAccessFile } from "./access/file.ts";
import { featuresOf } from "./features.ts";
import { folderFiles } from "./chat/attached-files.ts";
import type { Conversations } from "./chat/conversations.ts";
import type { Context } from "./command.ts";
import type { Caps } from "./usage/caps.ts";
import type { Surface } from "./kernel/caller.ts";
import { aiNetworkOf, pickerIsOn, serverAddresses, type Config } from "./config.ts";
import { cubeForRequest } from "./cube/request.ts";
import { Weekday } from "./dates/calendar.ts";
import { dagsterPorts, type DagsterPorts } from "./dagster/client.ts";
import { CommandError } from "./errors.ts";
import { fileAppDrafts } from "./apps/drafts/draft.ts";
import { signRenderToken, type RenderScope } from "./apps/render-token.ts";
import { fileCheckRuns } from "./apps/custom/check-runs.ts";
import { openDraftStores } from "./commands/draft.ts";
import { fileStore, type Report } from "./drafts/file.ts";
import { repoText } from "./repo/files.ts";
import { latestParsed } from "./repo/parsed-files.ts";
import { githubIssues } from "./github/issues.ts";
import { dockerSandbox } from "./sandbox/docker.ts";
import { HOME_METRICS } from "./model/metric-result.ts";
import { parseYaml } from "./parse.ts";
import { DbtLayersSettings } from "./marts/layer.ts";
import { SkillsSettings } from "./skills/switch.ts";
import type { McpServers } from "./mcp/service.ts";
import { commandStoresOf, type CommandStores } from "./store-types.ts";
import type { RoutineRunner } from "./routines/runner.ts";
import type { SignInServices } from "./access/accounts.ts";
import { proxyWebReader } from "./web/proxy-reader.ts";
import type { WebReader } from "./web/reader.ts";
import { pipelineJobs } from "./toolkit/library.ts";
import { capsOf, UsageSettings } from "./usage/settings.ts";

/** A time of day on a 24-hour clock, such as 22:00. */
const TimeOfDay = Type.String({ pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" });

const RunCount = Type.Integer({ minimum: 1 });

// dipper.config.yaml's settings. settings.list and settings.set are made from this schema, so a key
// added here can be read and changed by command (settings/keys.ts). Other keys are allowed and ignored.
export const ClientConfigFile = Type.Object({
  timezone: Type.Optional(Type.String()),
  week_start: Type.Optional(Weekday),
  theme: Type.Optional(
    Type.String({
      pattern: "^\\./themes/[a-z0-9][a-z0-9-]*\\.yaml$",
      description: "A theme file in the repo's themes folder, such as ./themes/acme.yaml.",
    }),
  ),
  home: Type.Optional(
    Type.Object(
      {
        metrics: Type.Optional(
          Type.Array(Type.String(), {
            maxItems: HOME_METRICS,
            uniqueItems: true,
            description: "Home's default number tiles, such as sales.net_revenue.",
          }),
        ),
        refresh: Type.Optional(
          Type.String({
            description:
              "When the Home mirror reads its tiles again, as a cron line in the client's time zone, such as 0 6 * * * for 6 a.m. each day. Unset, five past each midnight.",
          }),
        ),
      },
      { additionalProperties: false },
    ),
  ),
  ai_providers: Type.Optional(AiProvidersFile),
  models: Type.Optional(ModelsFile),
  // Read by skills/switch.ts; checked here so an invalid list fails like the rest of the file.
  skills: Type.Optional(SkillsSettings),
  // Read by marts/layer.ts; checked here for the same reason.
  dbt_layers: Type.Optional(DbtLayersSettings),
  alerts: Type.Optional(
    Type.Object(
      {
        quiet: Type.Optional(
          Type.Object(
            { start: TimeOfDay, end: TimeOfDay },
            {
              additionalProperties: false,
              description:
                "Hours in the client's time zone when no alert's check runs, such as 22:00 to 06:00.",
            },
          ),
        ),
        failures: Type.Optional(
          Type.Object(
            {
              intraday: Type.Optional(RunCount),
              daily: Type.Optional(RunCount),
              pause_after_days: Type.Optional(RunCount),
            },
            {
              additionalProperties: false,
              description:
                "How many failed runs in a row an alert's owner hears about, for an alert that runs more than once a day and for a slower one, and after how many days of only failures an alert pauses.",
            },
          ),
        ),
      },
      { additionalProperties: false },
    ),
  ),
  usage: Type.Optional(UsageSettings),
});

/** The only part of Dipper Connectors' client.yaml that the client settings need. */
const ClientTimeZone = Type.Object({ reporting_time_zone: Type.String() });

/** The client settings commands use, including the shared time zone when Dipper Connectors is present. */
export interface ClientConfig {
  readonly timezone: string;
  /** Monday when unset, as in Cube and Shopify. */
  readonly weekStart: Weekday;
  /** The theme file, such as ./themes/acme.yaml. Charts use the dipper palette when unset. */
  readonly theme: string | undefined;
  /** The in-app agent's AI models. Unset, the host names one. */
  readonly models: ClientModels | undefined;
  /** The AI providers admins added or gave another address, by ID, from `ai_providers`. */
  readonly aiProviders: AiProvidersSettings;
  /**
   * The monthly AI model amounts, from `usage` in the file, under another name since a context's
   * `usage` is its log. Unset, nothing is capped.
   */
  readonly caps: Caps | undefined;
  /** Starting numbers from `home.metrics` until an admin publishes a team layout. */
  readonly homeMetrics: readonly string[];
  /** When the Home mirror reads its tiles again, from `home.refresh` in the file, as a cron line. */
  readonly homeRefresh: string;
  /** When alerts' checks don't run, and what failed runs do, from `alerts` in the file. */
  readonly alertSettings: AlertSettings;
}

/** The workspace's settings for alerts (concept/alerts.md#schedule, #failed-runs). */
interface AlertSettings {
  /** The quiet period, in the client's time zone. Unset, checks run at any hour. */
  readonly quiet: Quiet | undefined;
  readonly failures: FailureSettings;
}

function timeZoneOf(clientYaml: string | undefined, standalone: string | undefined): string {
  if (clientYaml !== undefined && standalone !== undefined) {
    throw new Error(
      "Remove timezone from dipper.config.yaml; set reporting_time_zone only in client.yaml.",
    );
  }
  const timezone =
    clientYaml === undefined
      ? standalone
      : parseYaml(ClientTimeZone, clientYaml, "client.yaml").reporting_time_zone;
  if (timezone === undefined) {
    throw new Error("Set timezone in dipper.config.yaml.");
  }
  if (!isTimeZone(timezone)) {
    const file = clientYaml === undefined ? "dipper.config.yaml" : "client.yaml";
    throw new Error(`${file} names an unknown time zone: ${timezone}.`);
  }
  return timezone;
}

const currentSettings = latestParsed(clientSettingsOf);

/** Reads Dipper's settings and the time zone from the client repo. Throws if invalid. */
export async function readClientConfig(repoDir: string): Promise<ClientConfig> {
  const [text, clientYaml] = await Promise.all([
    readFile(join(repoDir, "dipper.config.yaml"), "utf8"),
    repoText(repoDir, "client.yaml"),
  ]);
  return structuredClone(currentSettings(text, clientYaml));
}

/** The settings a command would write to dipper.config.yaml. Throws if Dipper couldn't read it. */
export async function checkClientConfig(repoDir: string, text: string): Promise<ClientConfig> {
  return clientSettingsOf(text, await repoText(repoDir, "client.yaml"));
}

/** The settings the two files give together. Throws if either is invalid. */
export function clientSettingsOf(text: string, clientYaml?: string): ClientConfig {
  const file = parseYaml(ClientConfigFile, text, "dipper.config.yaml");
  return {
    timezone: timeZoneOf(clientYaml, file.timezone),
    weekStart: file.week_start ?? "monday",
    theme: file.theme,
    models: modelsOf(file.models),
    aiProviders: aiProvidersOf(file.ai_providers),
    caps: capsOf(file.usage),
    homeMetrics: file.home?.metrics ?? [],
    homeRefresh: homeRefreshOf(file.home?.refresh),
    alertSettings: alertSettingsOf(file.alerts),
  };
}

/** Five past midnight, once the day the tiles count back from has changed. */
const HOME_REFRESH = "5 0 * * *";

/** The file's `home.refresh`, or the default. Throws for a line that isn't a schedule. */
function homeRefreshOf(refresh: string | undefined): string {
  if (refresh === undefined) {
    return HOME_REFRESH;
  }
  try {
    return parseCron(refresh).source;
  } catch (error) {
    if (error instanceof CommandError) {
      throw new Error(`dipper.config.yaml is invalid: home.refresh: ${error.message}`, {
        cause: error,
      });
    }
    throw error;
  }
}

/** The file's `alerts`, with the numbers it leaves out (concept/alerts.md#failed-runs). */
function alertSettingsOf(alerts: Static<typeof ClientConfigFile>["alerts"]): AlertSettings {
  const {
    intraday = DEFAULT_FAILURES.intraday,
    daily = DEFAULT_FAILURES.daily,
    pause_after_days: pauseAfterDays = DEFAULT_FAILURES.pauseAfterDays,
  } = alerts?.failures ?? {};
  return { quiet: alerts?.quiet, failures: { intraday, daily, pauseAfterDays } };
}

/** What a surface hands contextFor beside the person: where to report bad drafts, stores, and services. */
export interface ContextOptions extends SignInServices {
  /** Told of a draft file that couldn't be read, which the draft list leaves out. */
  readonly report?: Report | undefined;
  /** Where commands record usage, pins, Home's metrics and the ledger. Unset, they keep none. */
  readonly stores?: CommandStores | undefined;
  /** A server with only temporary stores can show Home but cannot keep personal choices. */
  readonly readOnlyHome?: boolean;
  /** Reads the ID of the sign-in the call came from. */
  readonly currentSession?: Context["currentSession"];
  /** Pre-created web reader; defaults from config.outboundProxyUrl when unset. */
  readonly web?: WebReader | undefined;
  /** The process's MCP servers, which hold the sign-ins in progress. */
  readonly mcp?: McpServers | undefined;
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
  readonly inboxWriter?: Context["inboxWriter"];
  readonly summaryWriter?: Context["summaryWriter"];
  /** True when the web server builds the context. */
  readonly served?: boolean | undefined;
}

/** The address people open Dipper's pages at: the public one, or else the web server's. */
export function pagesUrlOf(config: Config): string | undefined {
  return serverAddresses(config)[0];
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
    draftStores: openDraftStores((folder, isBody) => fileStore(join(dir, folder), isBody, report)),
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
  const { homeDesks, homeOffers, ...others } = commands;
  return others;
}

function servicesOf(
  config: Config,
  {
    stores,
    readOnlyHome = false,
    web,
    mcp,
    routineRunner,
    conversations,
    heldAnswers,
    feedback,
    summaryWriter,
    inboxWriter,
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
  | "routineRunner"
  | "conversations"
  | "heldAnswers"
  | "feedback"
  | "summaryWriter"
  | "inboxWriter"
  | "served"
> {
  const reader =
    web ??
    (config.outboundProxyUrl === undefined ? undefined : proxyWebReader(config.outboundProxyUrl));
  return {
    ...availableStores(stores, readOnlyHome),
    ...signInOf(config, signIn),
    web: reader,
    mcp,
    routineRunner,
    conversations,
    heldAnswers,
    feedback,
    summaryWriter,
    inboxWriter,
    served,
  };
}

function renderingOf(
  config: Config,
  email: string,
  surface: Surface,
  now: () => Date,
): Pick<Context, "webUrl" | "renderToken"> {
  // A headless browser rendering a page never spawns another one.
  if ((surface.name === "web" && surface.via === "render") || config.webUrl === undefined) {
    return {};
  }
  if (config.auth !== undefined) {
    const { secret } = config.auth;
    return {
      webUrl: config.webUrl,
      renderToken: (scope: RenderScope) => signRenderToken(secret, { email, scope }, now),
    };
  }
  return pickerIsOn(config) ? { webUrl: config.webUrl } : {};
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
  const person = findPerson(access, email);
  const now = () => new Date();
  const pagesUrl = pagesUrlOf(config);
  return {
    person,
    surface,
    cube: { ...cubeForRequest(config.cube), owner: person.email },
    // Code runs and functions each start a container (concept/sandbox.md).
    ...(config.sandbox === undefined
      ? config.sandboxUnavailable === undefined
        ? {}
        : { sandboxUnavailable: config.sandboxUnavailable }
      : { sandbox: dockerSandbox(config.sandbox) }),
    ...clientConfig,
    repoDir: config.repoDir,
    ...renderingOf(config, person.email, surface, now),
    ...options.code,
    ...(options.capture === undefined ? {} : { capture: options.capture }),
    ...(options.sandbox === undefined ? {} : { sandbox: options.sandbox }),
    aiKeys: aiKeysOf(config),
    aiHost: aiHostOf(config),
    aiNetwork: aiNetworkOf(config),
    aiCatalog: options.aiCatalog,
    pagesUrl,
    inboxMail: mailOf(config),
    now,
    ...draftsOf(config.dataDir, options.report),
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

/** Whether a name is a time zone this runtime knows, such as America/New_York. */
export function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch (error) {
    if (error instanceof RangeError) {
      return false;
    }
    throw error;
  }
}
