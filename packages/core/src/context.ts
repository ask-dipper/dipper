import { readFile } from "node:fs/promises";
import { join } from "node:path";
import Type, { type Static } from "typebox";
import { findPerson } from "./access/access.ts";
import { parseCron, type Quiet } from "./schedule/cron.ts";
import { DEFAULT_FAILURES, type FailureSettings } from "./alerts/decide.ts";
import { readAccessFile } from "./access/file.ts";
import { featuresOf } from "./features.ts";
import { folderFiles } from "./chat/attached-files.ts";
import { ThinkingLevel } from "./chat/thinking.ts";
import type { Caps, Context, Surface } from "./command.ts";
import { pickerIsOn, serverAddresses, type Config } from "./config.ts";
import { cubeForRequest } from "./cube/request.ts";
import { Weekday } from "./dates/calendar.ts";
import { dagsterPorts, type DagsterPorts } from "./dagster/client.ts";
import { CommandError } from "./errors.ts";
import { fileAppDrafts } from "./apps/drafts/draft.ts";
import { signRenderToken, type RenderScope } from "./apps/render-token.ts";
import { openDraftStores } from "./commands/draft.ts";
import { fileStore, type Report } from "./drafts/file.ts";
import { repoText } from "./repo/files.ts";
import { latestParsed } from "./repo/parsed-files.ts";
import { githubIssues } from "./github/issues.ts";
import { dockerSandbox } from "./sandbox/docker.ts";
import { HOME_METRICS } from "./metrics/result.ts";
import { parseYaml } from "./parse.ts";
import { DbtLayersSettings } from "./marts/layer.ts";
import { SkillsSettings } from "./skills/switch.ts";
import { commandStoresOf, type CommandStores } from "./store-types.ts";
import type { RoutineRunner } from "./routines/runner.ts";
import type { Invites } from "./access/invites.ts";
import type { TokenStore } from "./access/tokens.ts";
import { proxyWebReader } from "./web/proxy-reader.ts";
import type { WebReader } from "./web/reader.ts";
import { pipelineJobs } from "./sources/library.ts";

/** An AI model as pi-ai names it, `provider/model` (concept/models-and-usage.md). */
const ModelName = Type.String({
  pattern: "^[a-z0-9][a-z0-9-]*/\\S+$",
  description: "An AI model as provider/model, such as anthropic/claude-<version>.",
});

/** An amount in US dollars a month (concept/models-and-usage.md#caps). */
const UsdAmount = Type.Number({ minimum: 0 });

/** A time of day on a 24-hour clock, such as 22:00. */
const TimeOfDay = Type.String({ pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" });

const RunCount = Type.Integer({ minimum: 1 });

// The part of dipper.config.yaml this module reads. Other keys are allowed and ignored.
const ClientConfigFile = Type.Object({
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
        metrics: Type.Array(Type.String(), {
          maxItems: HOME_METRICS,
          uniqueItems: true,
          description: "Home's default number tiles, such as sales.net_revenue.",
        }),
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
  models: Type.Optional(
    Type.Object(
      {
        primary: Type.Optional(ModelName),
        fast: Type.Optional(ModelName),
        fallback: Type.Optional(ModelName),
        overview: Type.Optional(Type.String()),
        thinking: Type.Optional(ThinkingLevel),
        fast_thinking: Type.Optional(ThinkingLevel),
        router: Type.Optional(
          Type.Object(
            {
              sample_rate: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
              threshold: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
            },
            {
              additionalProperties: false,
              description:
                "Turn-1 binary model routing settings: fraction of conversations routed (0..1) and Jev probability threshold for routing to the primary model (0..1).",
            },
          ),
        ),
      },
      {
        description:
          "The AI models the in-app agent runs on: the primary, an optional fast model for Turn-1 routing, one for failures, and their default thinking levels.",
      },
    ),
  ),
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
  usage: Type.Optional(
    Type.Object(
      { fair_use: UsdAmount, ceiling: UsdAmount },
      {
        description:
          "The client's monthly AI model amounts in US dollars: use above fair_use is overage, and new agent runs stop at the ceiling.",
      },
    ),
  ),
});

/** The only part of Pipelines' client.yaml that the client settings need. */
const PipelinesTimeZone = Type.Object({ reporting_time_zone: Type.String() });

/** The client settings commands use, including the shared time zone when Pipelines is present. */
export interface ClientConfig {
  readonly timezone: string;
  /** Monday when unset, as in Cube and Shopify. */
  readonly weekStart: Weekday;
  /** The theme file, such as ./themes/acme.yaml. Charts use the dipper palette when unset. */
  readonly theme: string | undefined;
  /** The in-app agent's AI models. Unset, the host names one. */
  readonly models:
    | {
        readonly primary: string;
        readonly fast?: string;
        readonly fallback?: string;
        readonly overview?: string;
        readonly thinking?: ThinkingLevel;
        readonly fastThinking?: ThinkingLevel;
        readonly router?: {
          readonly sampleRate?: number;
          readonly threshold?: number;
        };
      }
    | undefined;
  /** The monthly AI model amounts, from `usage` in the file. Unset, nothing is capped. */
  readonly caps: Caps | undefined;
  /** The metrics on Home until a person chooses their own, from `home.metrics` in the file. */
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
      : parseYaml(PipelinesTimeZone, clientYaml, "client.yaml").reporting_time_zone;
  if (timezone === undefined) {
    throw new Error("Set timezone in dipper.config.yaml.");
  }
  if (!isTimeZone(timezone)) {
    const file = clientYaml === undefined ? "dipper.config.yaml" : "client.yaml";
    throw new Error(`${file} names an unknown time zone: ${timezone}.`);
  }
  return timezone;
}

const currentSettings = latestParsed(settingsOf);

/** Reads Dipper's settings and the time zone from the client repo. Throws if invalid. */
export async function readClientConfig(repoDir: string): Promise<ClientConfig> {
  const [text, clientYaml] = await Promise.all([
    readFile(join(repoDir, "dipper.config.yaml"), "utf8"),
    repoText(repoDir, "client.yaml"),
  ]);
  return structuredClone(currentSettings(text, clientYaml));
}

function settingsOf(text: string, clientYaml?: string): ClientConfig {
  const file = parseYaml(ClientConfigFile, text, "dipper.config.yaml");
  return {
    timezone: timeZoneOf(clientYaml, file.timezone),
    weekStart: file.week_start ?? "monday",
    theme: file.theme,
    models: modelsOf(file.models),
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

/** Default chat model when the workspace leaves `models.primary` unset. */
export const DEFAULT_PRIMARY_MODEL = "openai/gpt-6.2-sol";

/** Maps `models` from dipper.config.yaml, normalizing snake_case router keys. */
function modelsOf(models: Static<typeof ClientConfigFile>["models"]): ClientConfig["models"] {
  if (models === undefined) {
    return undefined;
  }
  const { router, primary = DEFAULT_PRIMARY_MODEL, fast_thinking: fastThinking, ...rest } = models;
  const settings = { primary, ...rest, ...(fastThinking === undefined ? {} : { fastThinking }) };
  if (router === undefined) {
    return settings;
  }
  return {
    ...settings,
    router: {
      ...(router.sample_rate === undefined ? {} : { sampleRate: router.sample_rate }),
      ...(router.threshold === undefined ? {} : { threshold: router.threshold }),
    },
  };
}

/** The caps from the file's `usage`, read under another name, since a context's `usage` is its log. */
function capsOf(usage: { fair_use: number; ceiling: number } | undefined): Caps | undefined {
  if (usage === undefined) {
    return undefined;
  }
  if (usage.fair_use > usage.ceiling) {
    throw new Error("dipper.config.yaml is invalid: usage.fair_use can't be above usage.ceiling.");
  }
  return { fairUseUsd: usage.fair_use, ceilingUsd: usage.ceiling };
}

/** What a surface hands contextFor beside the person: where to report bad drafts, stores, and services. */
interface ContextOptions {
  /** Told of a draft file that couldn't be read, which the draft list leaves out. */
  readonly report?: Report | undefined;
  /** Where commands record usage, pins, Home's metrics and the ledger. Unset, they keep none. */
  readonly stores?: CommandStores | undefined;
  /** Personal API tokens, which sign-in keeps. */
  readonly tokens?: TokenStore | undefined;
  /** Invite emails and sign-ins, which sign-in keeps. */
  readonly invites?: Invites | undefined;
  /** Pre-created web reader; defaults from config.outboundProxyUrl when unset. */
  readonly web?: WebReader | undefined;
  /** Runner for starting routine turns in chat conversations. */
  readonly routineRunner?: RoutineRunner | undefined;
  /** Captures Dipper pages for view.screenshot. Unset, Chromium does. Tests pass a stand-in. */
  readonly capture?: Context["capture"] | undefined;
  /** The scheduled passes this process opened (schedule/open.ts). */
  readonly schedule?: Context["schedule"];
  /** Updates the stack's database for stack.migrate (storeMigration). */
  readonly migrateStores?: Context["migrateStores"];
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
    attachedFiles: folderFiles(join(dir, "attached-files")),
  };
}

function servicesOf(
  config: Config,
  { stores, tokens, invites, web, routineRunner }: ContextOptions,
): Pick<Context, keyof CommandStores | "tokens" | "invites" | "web" | "routineRunner"> {
  const reader =
    web ??
    (config.outboundProxyUrl === undefined ? undefined : proxyWebReader(config.outboundProxyUrl));
  return {
    ...(stores === undefined ? {} : commandStoresOf(stores)),
    ...(tokens === undefined ? {} : { tokens }),
    ...(invites === undefined ? {} : { invites }),
    ...(reader === undefined ? {} : { web: reader }),
    ...(routineRunner === undefined ? {} : { routineRunner }),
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
    cube: cubeForRequest(config.cube),
    // Code runs and statistics each start a container (concept/sandbox.md).
    ...(config.sandbox === undefined
      ? config.sandboxUnavailable === undefined
        ? {}
        : { sandboxUnavailable: config.sandboxUnavailable }
      : { sandbox: dockerSandbox(config.sandbox) }),
    ...clientConfig,
    repoDir: config.repoDir,
    ...renderingOf(config, person.email, surface, now),
    ...(options.capture === undefined ? {} : { capture: options.capture }),
    pagesUrl,
    now,
    ...draftsOf(config.dataDir, options.report),
    ...servicesOf(config, options),
    ...issuesOf(config),
    ...dagsterOf(config),
    sources: config.sources,
    warehouse: config.warehouse,
    toolkitNotes: config.pipelinesChangelog,
    schedule: options.schedule,
    migrateStores: options.migrateStores,
    features: featuresOf(config, { aiModel: clientConfig.models !== undefined }),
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
