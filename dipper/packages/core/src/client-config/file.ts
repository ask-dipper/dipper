// dipper.config.yaml: its schema, what each setting is when unset, and how it is read together with
// client.yaml's time zone.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Instructions } from "@dipper/contracts";
import Type, { type Static } from "typebox";
import {
  aiProvidersOf,
  AiProvidersFile,
  modelsOf,
  ModelsFile,
  type AiProvidersSettings,
  type ClientModels,
} from "../ai/settings-file.ts";
import { Weekday } from "../dates/calendar.ts";
import { CommandError } from "../errors.ts";
import { DbtLayersSettings } from "../marts/layer.ts";
import { HOME_METRICS } from "../model/metric-result.ts";
import { parseYaml } from "../parse.ts";
import { repoText } from "../repo/files.ts";
import { latestParsed } from "../repo/parsed-files.ts";
import { ConnectionNames } from "../toolkit/connection-names.ts";
import { parseCron, type Quiet } from "../schedule/cron.ts";
import type { Caps } from "../usage/caps.ts";
import { capsOf, UsageSettings } from "../usage/settings.ts";

/** A time of day on a 24-hour clock, such as 22:00. */
const TimeOfDay = Type.String({ pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" });

const RunCount = Type.Integer({ minimum: 1 });

/** The built-in skills the client switches off, from `skills`, which skills/switch.ts reads. */
export const SkillsSettings = Type.Object(
  {
    off: Type.Array(Type.String(), {
      uniqueItems: true,
      description: "The built-in skills this client doesn't want, such as pyramid-principle.",
    }),
  },
  { additionalProperties: false },
);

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
  // Given to the agent before it first changes an app (commands/app-guidance.ts).
  instructions: Type.Optional(Instructions),
  // Read by toolkit/connection-names.ts; checked here for the same reason.
  connection_names: Type.Optional(ConnectionNames),
  // Read by marts/layer.ts; checked here for the same reason.
  dbt_layers: Type.Optional(DbtLayersSettings),
  chat: Type.Optional(
    Type.Object(
      {
        sharing: Type.Optional(
          Type.Boolean({
            description:
              "Whether people can invite coworkers into their chats with Dipper. While it is off, only a chat's owner can open it.",
          }),
        ),
      },
      { additionalProperties: false },
    ),
  ),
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
  /** Whether people can invite coworkers into their chats, from `chat.sharing` in the file. */
  readonly sharedChats: boolean;
  /** How every app must be changed, in Markdown, from `instructions` in the file. */
  readonly instructions: string | undefined;
}

/** How many failed runs in a row the owner hears about, and when failing pauses an alert. */
export interface FailureSettings {
  /** For an alert that runs more than once a day. */
  readonly intraday: number;
  /** For a daily or slower alert. */
  readonly daily: number;
  readonly pauseAfterDays: number;
}

export const DEFAULT_FAILURES: FailureSettings = { intraday: 3, daily: 2, pauseAfterDays: 7 };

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
    sharedChats: file.chat?.sharing ?? true,
    instructions: file.instructions,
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
